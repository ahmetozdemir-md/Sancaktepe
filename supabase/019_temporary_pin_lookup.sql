-- Fast uniqueness checks for temporary PINs. Permanent PINs remain bcrypt cost 12.
-- HMAC uses an owner-only random server key; neither key nor lookup function is public.
-- Existing temporary credentials can be backfilled by the database owner without changing PINs.
begin;
create table public.portal_access_private_config (
 id boolean primary key default true check(id),
 temporary_pin_key bytea not null check(octet_length(temporary_pin_key)=32)
);
insert into public.portal_access_private_config(id,temporary_pin_key) values(true,extensions.gen_random_bytes(32));
alter table public.portal_access_private_config enable row level security;
revoke all on public.portal_access_private_config from public,anon,authenticated,service_role;

alter table public.portal_accounts add column temporary_pin_fingerprint text
 check(temporary_pin_fingerprint is null or temporary_pin_fingerprint ~ '^[0-9a-f]{64}$');
create index portal_accounts_temporary_fingerprint on public.portal_accounts(temporary_pin_fingerprint)
 where enabled and must_change_password and temporary_pin_fingerprint is not null;

create function public.portal_temporary_pin_fingerprint(p_pin text)
returns text language sql stable security definer set search_path=pg_catalog,public,extensions as $$
 select encode(extensions.hmac(convert_to(p_pin,'UTF8'),temporary_pin_key,'sha256'),'hex')
 from public.portal_access_private_config where id;
$$;
revoke all on function public.portal_temporary_pin_fingerprint(text) from public,anon,authenticated,service_role;

-- Clearing the temporary lookup on permanent changes prevents a fast permanent-PIN index.
create function public.portal_clear_temporary_pin_fingerprint()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if not new.must_change_password then new.temporary_pin_fingerprint:=null;
 elsif tg_op='UPDATE' and new.pin_hash is distinct from old.pin_hash
   and new.temporary_pin_fingerprint is not distinct from old.temporary_pin_fingerprint then
   new.temporary_pin_fingerprint:=null;
 end if;
 return new;
end;$$;
revoke all on function public.portal_clear_temporary_pin_fingerprint() from public,anon,authenticated,service_role;
create trigger portal_accounts_clear_temporary_fingerprint before insert or update on public.portal_accounts
for each row execute function public.portal_clear_temporary_pin_fingerprint();

create function public.portal_next_temporary_pin(p_previous_hash text default null,p_reserved text[] default '{}')
returns text language plpgsql volatile security definer set search_path=pg_catalog,public,extensions as $$
declare candidate text; fingerprint text; attempts integer:=0;
begin
 loop
  attempts:=attempts+1;
  if attempts>10000 then raise exception 'Benzersiz geçici şifre üretilemedi. Yeniden dene.' using errcode='54000';end if;
  candidate:=public.portal_random_pin();
  if candidate=any(coalesce(p_reserved,'{}'::text[])) then continue;end if;
  fingerprint:=public.portal_temporary_pin_fingerprint(candidate);
  if exists(select 1 from public.portal_accounts where temporary_pin_fingerprint=fingerprint
    and enabled and must_change_password and temporary_expires_at>now()) then continue;end if;
  -- Compatibility only for pre-019 temporary accounts awaiting the owner backfill.
  if exists(select 1 from public.portal_accounts where temporary_pin_fingerprint is null
    and enabled and must_change_password and temporary_expires_at>now()
    and pin_hash=extensions.crypt(candidate,pin_hash)) then continue;end if;
  if p_previous_hash is not null and p_previous_hash=extensions.crypt(candidate,p_previous_hash) then continue;end if;
  return candidate;
 end loop;
end;$$;
revoke all on function public.portal_next_temporary_pin(text,text[]) from public,anon,authenticated,service_role;

create or replace function public.portal_provision_accounts(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare actor jsonb:=public.portal_actor(p_token); entry record; pin text; pins text[]:='{}'; credentials jsonb:='[]'; previous_hash text; has_more boolean;
begin
  if not public.portal_has_permission('full',p_token) then raise exception 'Hesap oluşturmak için tam yetki gerekir.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('portal-account-provision',0));
  perform public.portal_sync_account_registry();
  for entry in select key,value from public.portal_state s
      cross join lateral jsonb_each(coalesce(s.payload#>'{plannerState,assistantRegistry}','{}'::jsonb))
      where s.id=1 and public.portal_active_registry_entry(key) is not null
      and not exists(select 1 from public.portal_accounts where id=key and enabled) order by key limit 3 loop
    if cardinality(pins)>=9999 then raise exception 'Tek seferde oluşturulabilecek hesap sınırı aşıldı.' using errcode='22023'; end if;
    select pin_hash into previous_hash from public.portal_accounts where id=entry.key;
    pin:=public.portal_next_temporary_pin(previous_hash,pins);
    pins:=array_append(pins,pin);
    insert into public.portal_accounts(id,name,pin_hash,temporary_expires_at,temporary_pin_fingerprint)
      values(entry.key,entry.value->>'name',extensions.crypt(pin,extensions.gen_salt('bf',12)),now()+interval '7 days',public.portal_temporary_pin_fingerprint(pin))
      on conflict(id) do update set name=excluded.name,pin_hash=excluded.pin_hash,temporary_pin_fingerprint=excluded.temporary_pin_fingerprint,enabled=true,
        must_change_password=true,temporary_expires_at=excluded.temporary_expires_at,
        session_version=public.portal_accounts.session_version+1,updated_at=now(),
        permissions='{"full":false,"library":false,"daily":false,"duty":false}'::jsonb;
    credentials:=credentials||jsonb_build_array(jsonb_build_object('id',entry.key,'name',entry.value->>'name','temporaryPin',pin));
    insert into public.portal_access_audit(actor_id,actor_name,action,target_id)
      values(actor->>'id',actor->>'name','account-provision',entry.key);
  end loop;
  select exists(select 1 from public.portal_state s
    cross join lateral jsonb_each(coalesce(s.payload#>'{plannerState,assistantRegistry}','{}'::jsonb)) registry_entry
    where s.id=1 and public.portal_active_registry_entry(registry_entry.key) is not null
      and not exists(select 1 from public.portal_accounts where id=registry_entry.key and enabled)) into has_more;
  return jsonb_build_object('accounts',public.portal_list_accounts(p_token),'credentials',credentials,'hasMore',has_more);
end;
$$;

create or replace function public.portal_reset_pin(p_account_id text,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare actor jsonb:=public.portal_actor(p_token); pin text; account_name text; previous_hash text;
begin
  if not public.portal_has_permission('full',p_token) then raise exception 'Şifre sıfırlamak için tam yetki gerekir.' using errcode='42501'; end if;
  if public.portal_active_registry_entry(p_account_id) is null then raise exception 'Aktif asistan bulunamadı.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('portal-account-provision',0));
  select pin_hash into previous_hash from public.portal_accounts where id=p_account_id for update;
  if not found then raise exception 'Önce asistan hesabını oluştur.' using errcode='22023'; end if;
  pin:=public.portal_next_temporary_pin(previous_hash);
  update public.portal_accounts set pin_hash=extensions.crypt(pin,extensions.gen_salt('bf',12)),
    temporary_pin_fingerprint=public.portal_temporary_pin_fingerprint(pin),must_change_password=true,temporary_expires_at=now()+interval '7 days',session_version=session_version+1,
    enabled=true,updated_at=now() where id=p_account_id returning name into account_name;
  if not found then raise exception 'Önce asistan hesabını oluştur.' using errcode='22023'; end if;
  delete from public.portal_personal_sessions where account_id=p_account_id;
  delete from public.portal_access_limits where key in ('account-short:'||p_account_id,'account-day:'||p_account_id);
  insert into public.portal_access_audit(actor_id,actor_name,action,target_id)
    values(actor->>'id',actor->>'name','pin-reset',p_account_id);
  return jsonb_build_object('id',p_account_id,'name',account_name,'temporaryPin',pin);
end;
$$;

notify pgrst, 'reload schema';
commit;
