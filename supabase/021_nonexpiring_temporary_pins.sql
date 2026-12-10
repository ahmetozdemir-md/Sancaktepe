-- Initial/reset PINs remain valid until changed. Authentication sessions still expire.
-- Requires 019. Existing PIN hashes, fingerprints, permissions and sessions are preserved.
begin;


create or replace function public.portal_actor(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare v_token text:=public.portal_request_token(p_token); a public.portal_accounts%rowtype; entry jsonb;
begin
  if v_token is not null then
    if v_token !~ '^[0-9a-f]{64}$' then return null; end if;
    select accounts.* into a from public.portal_personal_sessions sessions
      join public.portal_accounts accounts on accounts.id=sessions.account_id and accounts.session_version=sessions.version
      where sessions.token_hash=encode(extensions.digest(v_token,'sha256'),'hex')
        and sessions.expires_at>now() and accounts.enabled;
    if not found then return null; end if;
    entry:=public.portal_active_registry_entry(a.id);
    if entry is null then return null; end if;
    return jsonb_build_object('id',a.id,'name',entry->>'name','is_admin',false,
      'permissions',a.permissions,'must_change_password',a.must_change_password);
  end if;
  if auth.uid() is not null and exists(select 1 from public.portal_admins where user_id=auth.uid()) then
    return jsonb_build_object('id','admin:'||auth.uid()::text,'name','Admin','is_admin',true,
      'permissions','{"full":true,"library":true,"daily":true,"duty":true}'::jsonb,'must_change_password',false);
  end if;
  return null;
end;
$$;

create or replace function public.portal_pin_login(p_account_id text,p_pin text,p_ip_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare a public.portal_accounts%rowtype; token text; expiry timestamptz; actor jsonb;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' or length(coalesce(p_account_id,''))>200 then
    return jsonb_build_object('error','invalid_login','message','Giriş bilgileri geçersiz.');
  end if;
  if not public.portal_take_access_limit('global-login',300,60)
    or not public.portal_take_access_limit('ip:'||p_ip_hash,60,3600)
    or not public.portal_take_access_limit('account-short:'||coalesce(p_account_id,''),5,900)
    or not public.portal_take_access_limit('account-day:'||coalesce(p_account_id,''),20,86400) then
    return jsonb_build_object('error','rate_limited','message','Çok fazla giriş denemesi yapıldı. Daha sonra tekrar dene veya yöneticinden şifre sıfırlamasını iste.');
  end if;
  if random()<0.01 then delete from public.portal_access_limits where window_start<now()-interval '2 days'; end if;
  select * into a from public.portal_accounts where id=p_account_id for update;
  if not found or not a.enabled or p_pin is null or p_pin !~ '^[0-9]{4}$'
    or public.portal_active_registry_entry(p_account_id) is null then
    return jsonb_build_object('error','invalid_login','message','İsim veya şifre hatalı.');
  end if;
  if a.pin_hash is distinct from extensions.crypt(p_pin,a.pin_hash) then
    return jsonb_build_object('error','invalid_login','message','İsim veya şifre hatalı.');
  end if;
  delete from public.portal_access_limits where key in ('account-short:'||p_account_id,'account-day:'||p_account_id);
  delete from public.portal_personal_sessions where expires_at<now();
  token:=encode(extensions.gen_random_bytes(32),'hex');
  expiry:=case when a.must_change_password then now()+interval '30 minutes' else now()+interval '30 days' end;
  insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at)
    values(encode(extensions.digest(token,'sha256'),'hex'),a.id,a.session_version,expiry);
  update public.portal_accounts set last_login_at=now() where id=a.id;
  insert into public.login_events(person_name,ip_hash) values(a.name,p_ip_hash);
  delete from public.login_events where created_at<now()-interval '14 days';
  actor:=public.portal_actor(token);
  return jsonb_build_object('token',token,'actor',actor);
end;
$$;

create or replace function public.portal_next_temporary_pin(p_previous_hash text default null,p_reserved text[] default '{}')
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
    and enabled and must_change_password) then continue;end if;
  -- Compatibility only for pre-019 temporary accounts awaiting the owner backfill.
  if exists(select 1 from public.portal_accounts where temporary_pin_fingerprint is null
    and enabled and must_change_password
    and pin_hash=extensions.crypt(candidate,pin_hash)) then continue;end if;
  if p_previous_hash is not null and p_previous_hash=extensions.crypt(candidate,p_previous_hash) then continue;end if;
  return candidate;
 end loop;
end;$$;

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
      values(entry.key,entry.value->>'name',extensions.crypt(pin,extensions.gen_salt('bf',12)),null,public.portal_temporary_pin_fingerprint(pin))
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
    temporary_pin_fingerprint=public.portal_temporary_pin_fingerprint(pin),must_change_password=true,temporary_expires_at=null,session_version=session_version+1,
    enabled=true,updated_at=now() where id=p_account_id returning name into account_name;
  if not found then raise exception 'Önce asistan hesabını oluştur.' using errcode='22023'; end if;
  delete from public.portal_personal_sessions where account_id=p_account_id;
  delete from public.portal_access_limits where key in ('account-short:'||p_account_id,'account-day:'||p_account_id);
  insert into public.portal_access_audit(actor_id,actor_name,action,target_id)
    values(actor->>'id',actor->>'name','pin-reset',p_account_id);
  return jsonb_build_object('id',p_account_id,'name',account_name,'temporaryPin',pin);
end;
$$;


-- Keep the existing browser/Edge boundaries explicit after replacing the functions.
revoke all on function public.portal_actor(text) from public,anon,authenticated,service_role;
grant execute on function public.portal_actor(text) to anon,authenticated,service_role;
revoke all on function public.portal_pin_login(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.portal_pin_login(text,text,text) to service_role;
revoke all on function public.portal_next_temporary_pin(text,text[]) from public,anon,authenticated,service_role;
revoke all on function public.portal_provision_accounts(text),public.portal_reset_pin(text,text) from public,anon,authenticated,service_role;
grant execute on function public.portal_provision_accounts(text),public.portal_reset_pin(text,text) to anon,authenticated,service_role;

-- Include previously expired temporary PINs. Do not change updated_at/session_version,
-- rehash credentials, rotate fingerprints or modify accounts that already chose a PIN.
update public.portal_accounts set temporary_expires_at=null
 where must_change_password and temporary_expires_at is not null;

notify pgrst, 'reload schema';
commit;
