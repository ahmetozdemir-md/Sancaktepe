-- Personal assistant PINs, server-enforced permissions and scoped schedule writes.
-- Apply after 015. No initial PIN is stored in plaintext; provisioning returns it once.
begin;

create table if not exists public.portal_accounts (
  id text primary key check (length(id) between 1 and 200),
  name text not null check (length(btrim(name)) between 1 and 160),
  pin_hash text not null,
  permissions jsonb not null default '{"full":false,"library":false,"daily":false,"duty":false}'::jsonb,
  enabled boolean not null default true,
  must_change_password boolean not null default true,
  temporary_expires_at timestamptz,
  session_version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz,
  constraint portal_account_permissions_valid check (
    jsonb_typeof(permissions)='object'
    and permissions - array['full','library','daily','duty'] = '{}'::jsonb
    and jsonb_typeof(permissions->'full')='boolean'
    and jsonb_typeof(permissions->'library')='boolean'
    and jsonb_typeof(permissions->'daily')='boolean'
    and jsonb_typeof(permissions->'duty')='boolean'
    and permissions ?& array['full','library','daily','duty']
  )
);
create table if not exists public.portal_personal_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  account_id text not null references public.portal_accounts(id) on delete cascade,
  version bigint not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists portal_personal_sessions_account on public.portal_personal_sessions(account_id);
create table if not exists public.portal_access_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  attempts integer not null default 0 check (attempts>=0)
);
create table if not exists public.portal_access_audit (
  id bigint generated always as identity primary key,
  actor_id text,
  actor_name text,
  action text not null,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.portal_accounts enable row level security;
alter table public.portal_personal_sessions enable row level security;
alter table public.portal_access_limits enable row level security;
alter table public.portal_access_audit enable row level security;
revoke all on public.portal_accounts,public.portal_personal_sessions,public.portal_access_limits,public.portal_access_audit from public,anon,authenticated;
grant all on public.portal_accounts,public.portal_personal_sessions,public.portal_access_limits,public.portal_access_audit to service_role;
grant usage,select on sequence public.portal_access_audit_id_seq to service_role;

create or replace function public.portal_request_token(p_token text default null)
returns text language sql stable set search_path=pg_catalog as $$
  select coalesce(nullif(p_token,''),nullif(coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-portal-token',''));
$$;
revoke all on function public.portal_request_token(text) from public,anon,authenticated;

create or replace function public.portal_active_registry_entry(p_id text)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select payload#>array['plannerState','assistantRegistry',p_id] from public.portal_state
   where id=1 and jsonb_typeof(payload#>array['plannerState','assistantRegistry',p_id])='object'
     and coalesce((payload#>>array['plannerState','assistantRegistry',p_id,'archived'])::boolean,false)=false
     and coalesce(payload#>'{plannerState,assistants}','[]'::jsonb) @>
       jsonb_build_array(payload#>>array['plannerState','assistantRegistry',p_id,'name']);
$$;
revoke all on function public.portal_active_registry_entry(text) from public,anon,authenticated;

-- An explicit/header personal token ALWAYS wins over a remembered Supabase admin JWT.
-- An invalid personal token never falls back to admin privileges.
create or replace function public.portal_actor(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare v_token text:=public.portal_request_token(p_token); a public.portal_accounts%rowtype; entry jsonb;
begin
  if v_token is not null then
    if v_token !~ '^[0-9a-f]{64}$' then return null; end if;
    select accounts.* into a from public.portal_personal_sessions sessions
      join public.portal_accounts accounts on accounts.id=sessions.account_id and accounts.session_version=sessions.version
      where sessions.token_hash=encode(extensions.digest(v_token,'sha256'),'hex')
        and sessions.expires_at>now() and accounts.enabled
        and (not accounts.must_change_password or accounts.temporary_expires_at>now());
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
revoke all on function public.portal_actor(text) from public,anon,authenticated;
grant execute on function public.portal_actor(text) to anon,authenticated,service_role;

create or replace function public.portal_has_permission(p_permission text,p_token text default null)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare a jsonb:=public.portal_actor(p_token);
begin
  if p_permission is null or p_permission not in ('full','library','daily','duty') or a is null
    or coalesce((a->>'must_change_password')::boolean,true) then return false; end if;
  return coalesce((a->>'is_admin')::boolean,false) or coalesce((a#>>'{permissions,full}')::boolean,false)
    or coalesce((a#>>array['permissions',p_permission])::boolean,false);
end;
$$;
revoke all on function public.portal_has_permission(text,text) from public,anon,authenticated;
grant execute on function public.portal_has_permission(text,text) to anon,authenticated,service_role;
create or replace function public.is_portal_admin()
returns boolean language sql security definer set search_path=pg_catalog,public as $$
  select public.portal_has_permission('full');
$$;
revoke all on function public.is_portal_admin() from public,anon,authenticated;
grant execute on function public.is_portal_admin() to anon,authenticated,service_role;

create or replace function public.portal_account_json(p_id text)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('id',id,'name',name,'permissions',permissions,'enabled',enabled,
    'must_change_password',must_change_password,'temporary_expires_at',temporary_expires_at,
    'last_login_at',last_login_at,'created_at',created_at) from public.portal_accounts where id=p_id;
$$;
revoke all on function public.portal_account_json(text) from public,anon,authenticated;

create or replace function public.portal_sync_account_registry()
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  update public.portal_accounts a set name=entry.value->>'name',updated_at=now()
    from public.portal_state s cross join lateral jsonb_each(coalesce(s.payload#>'{plannerState,assistantRegistry}','{}'::jsonb)) entry
    where s.id=1 and a.id=entry.key and a.name is distinct from entry.value->>'name';
  update public.portal_accounts a set enabled=false,session_version=session_version+1,updated_at=now()
    where enabled and public.portal_active_registry_entry(a.id) is null;
  delete from public.portal_personal_sessions s using public.portal_accounts a
    where a.id=s.account_id and (not a.enabled or a.session_version<>s.version or s.expires_at<now());
end;
$$;
revoke all on function public.portal_sync_account_registry() from public,anon,authenticated;
create or replace function public.portal_sync_account_registry_trigger()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin perform public.portal_sync_account_registry(); return new; end;
$$;
revoke all on function public.portal_sync_account_registry_trigger() from public,anon,authenticated;
drop trigger if exists portal_sync_account_registry on public.portal_state;
create trigger portal_sync_account_registry after insert or update of payload on public.portal_state
  for each row execute function public.portal_sync_account_registry_trigger();

create or replace function public.portal_login_directory()
returns jsonb language sql security definer set search_path=pg_catalog,public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]'::jsonb)
    from public.portal_accounts where enabled and public.portal_active_registry_entry(id) is not null;
$$;
revoke all on function public.portal_login_directory() from public,anon,authenticated;
grant execute on function public.portal_login_directory() to anon,authenticated;

create or replace function public.portal_list_accounts(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
  if not public.portal_has_permission('full',p_token) then raise exception 'Yetkilendirme için tam yetki gerekir.' using errcode='42501'; end if;
  perform public.portal_sync_account_registry();
  select coalesce(jsonb_agg(public.portal_account_json(id) order by name),'[]'::jsonb) into result from public.portal_accounts;
  return result;
end;
$$;

create or replace function public.portal_random_pin()
returns text language sql volatile set search_path=pg_catalog,extensions as $$
  select lpad((1 + (('x'||encode(extensions.gen_random_bytes(4),'hex'))::bit(32)::bigint % 9999))::text,4,'0');
$$;
revoke all on function public.portal_random_pin() from public,anon,authenticated;

-- No plaintext PIN index: compare a candidate with the existing bcrypt hashes. Provisioning
-- captures pre-existing hashes once; same-batch plaintext values remain transaction-local.
create or replace function public.portal_unique_temporary_pin(p_existing_hashes text[],p_reserved text[] default '{}')
returns text language plpgsql volatile set search_path=pg_catalog,public,extensions as $$
declare candidate text; attempts integer:=0;
begin
  loop
    attempts:=attempts+1;
    if attempts>10000 then raise exception 'Benzersiz geçici şifre üretilemedi. Yeniden dene.' using errcode='54000'; end if;
    candidate:=public.portal_random_pin();
    if candidate=any(coalesce(p_reserved,'{}'::text[])) then continue; end if;
    if not exists(select 1 from unnest(coalesce(p_existing_hashes,'{}'::text[])) existing(hash)
      where hash is not null and extensions.crypt(candidate,hash)=hash) then return candidate; end if;
  end loop;
end;
$$;
revoke all on function public.portal_unique_temporary_pin(text[],text[]) from public,anon,authenticated;

create or replace function public.portal_provision_accounts(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare actor jsonb:=public.portal_actor(p_token); entry record; pin text; pins text[]:='{}'; credentials jsonb:='[]'; existing_hashes text[]; previous_hash text;
begin
  if not public.portal_has_permission('full',p_token) then raise exception 'Hesap oluşturmak için tam yetki gerekir.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('portal-account-provision',0));
  perform public.portal_sync_account_registry();
  select coalesce(array_agg(pin_hash),'{}'::text[]) into existing_hashes from public.portal_accounts
    where enabled and must_change_password and temporary_expires_at>now();
  for entry in select key,value from public.portal_state s
      cross join lateral jsonb_each(coalesce(s.payload#>'{plannerState,assistantRegistry}','{}'::jsonb))
      where s.id=1 and public.portal_active_registry_entry(key) is not null
      and not exists(select 1 from public.portal_accounts where id=key and enabled) order by key loop
    if cardinality(pins)>=9999 then raise exception 'Tek seferde oluşturulabilecek hesap sınırı aşıldı.' using errcode='22023'; end if;
    select pin_hash into previous_hash from public.portal_accounts where id=entry.key;
    pin:=public.portal_unique_temporary_pin(existing_hashes||array[previous_hash],pins);
    pins:=array_append(pins,pin);
    insert into public.portal_accounts(id,name,pin_hash,temporary_expires_at)
      values(entry.key,entry.value->>'name',extensions.crypt(pin,extensions.gen_salt('bf',12)),now()+interval '7 days')
      on conflict(id) do update set name=excluded.name,pin_hash=excluded.pin_hash,enabled=true,
        must_change_password=true,temporary_expires_at=excluded.temporary_expires_at,
        session_version=public.portal_accounts.session_version+1,updated_at=now(),
        permissions='{"full":false,"library":false,"daily":false,"duty":false}'::jsonb;
    credentials:=credentials||jsonb_build_array(jsonb_build_object('id',entry.key,'name',entry.value->>'name','temporaryPin',pin));
    insert into public.portal_access_audit(actor_id,actor_name,action,target_id)
      values(actor->>'id',actor->>'name','account-provision',entry.key);
  end loop;
  return jsonb_build_object('accounts',public.portal_list_accounts(p_token),'credentials',credentials);
end;
$$;

create or replace function public.portal_set_permissions(p_account_id text,p_permissions jsonb,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token); previous jsonb;
begin
  if not public.portal_has_permission('full',p_token) then raise exception 'Yetki değiştirmek için tam yetki gerekir.' using errcode='42501'; end if;
  if jsonb_typeof(p_permissions) is distinct from 'object'
    or p_permissions-array['full','library','daily','duty']<>'{}'::jsonb
    or not p_permissions ?& array['full','library','daily','duty']
    or exists(select 1 from jsonb_each(p_permissions) where jsonb_typeof(value)<>'boolean') then
    raise exception 'Yetki seçenekleri geçersiz.' using errcode='22023';
  end if;
  select permissions into previous from public.portal_accounts where id=p_account_id and enabled for update;
  if not found or public.portal_active_registry_entry(p_account_id) is null then raise exception 'Aktif asistan hesabı bulunamadı.' using errcode='22023'; end if;
  update public.portal_accounts set permissions=p_permissions,updated_at=now() where id=p_account_id;
  insert into public.portal_access_audit(actor_id,actor_name,action,target_id,details)
    values(actor->>'id',actor->>'name','permissions-change',p_account_id,jsonb_build_object('before',previous,'after',p_permissions));
  return public.portal_account_json(p_account_id);
end;
$$;

create or replace function public.portal_reset_pin(p_account_id text,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare actor jsonb:=public.portal_actor(p_token); pin text; account_name text; previous_hash text; existing_hashes text[];
begin
  if not public.portal_has_permission('full',p_token) then raise exception 'Şifre sıfırlamak için tam yetki gerekir.' using errcode='42501'; end if;
  if public.portal_active_registry_entry(p_account_id) is null then raise exception 'Aktif asistan bulunamadı.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('portal-account-provision',0));
  select pin_hash into previous_hash from public.portal_accounts where id=p_account_id for update;
  if not found then raise exception 'Önce asistan hesabını oluştur.' using errcode='22023'; end if;
  select coalesce(array_agg(pin_hash),'{}'::text[]) into existing_hashes from public.portal_accounts
    where id<>p_account_id and enabled and must_change_password and temporary_expires_at>now();
  pin:=public.portal_unique_temporary_pin(existing_hashes||array[previous_hash]);
  update public.portal_accounts set pin_hash=extensions.crypt(pin,extensions.gen_salt('bf',12)),
    must_change_password=true,temporary_expires_at=now()+interval '7 days',session_version=session_version+1,
    enabled=true,updated_at=now() where id=p_account_id returning name into account_name;
  if not found then raise exception 'Önce asistan hesabını oluştur.' using errcode='22023'; end if;
  delete from public.portal_personal_sessions where account_id=p_account_id;
  delete from public.portal_access_limits where key in ('account-short:'||p_account_id,'account-day:'||p_account_id);
  insert into public.portal_access_audit(actor_id,actor_name,action,target_id)
    values(actor->>'id',actor->>'name','pin-reset',p_account_id);
  return jsonb_build_object('id',p_account_id,'name',account_name,'temporaryPin',pin);
end;
$$;

-- Atomic limits live in the database, so changing browser/device state does not reset them.
create or replace function public.portal_take_access_limit(p_key text,p_limit integer,p_seconds integer)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare count_now integer;
begin
  insert into public.portal_access_limits(key,attempts) values(p_key,1)
    on conflict(key) do update set attempts=case when public.portal_access_limits.window_start <= now()-make_interval(secs=>p_seconds) then 1 else public.portal_access_limits.attempts+1 end,
      window_start=case when public.portal_access_limits.window_start <= now()-make_interval(secs=>p_seconds) then now() else public.portal_access_limits.window_start end
    returning attempts into count_now;
  return count_now<=p_limit;
end;
$$;
revoke all on function public.portal_take_access_limit(text,integer,integer) from public,anon,authenticated;

-- Login is callable ONLY by the Edge service; p_ip_hash is never accepted from a browser RPC.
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
    or public.portal_active_registry_entry(p_account_id) is null
    or (a.must_change_password and (a.temporary_expires_at is null or a.temporary_expires_at<=now())) then
    return jsonb_build_object('error','invalid_login','message','İsim veya şifre hatalı; geçici şifrenin süresi dolmuş olabilir.');
  end if;
  if a.pin_hash is distinct from extensions.crypt(p_pin,a.pin_hash) then
    return jsonb_build_object('error','invalid_login','message','İsim veya şifre hatalı; geçici şifrenin süresi dolmuş olabilir.');
  end if;
  delete from public.portal_access_limits where key in ('account-short:'||p_account_id,'account-day:'||p_account_id);
  delete from public.portal_personal_sessions where expires_at<now();
  token:=encode(extensions.gen_random_bytes(32),'hex');
  expiry:=case when a.must_change_password then least(now()+interval '30 minutes',a.temporary_expires_at) else now()+interval '30 days' end;
  insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at)
    values(encode(extensions.digest(token,'sha256'),'hex'),a.id,a.session_version,expiry);
  update public.portal_accounts set last_login_at=now() where id=a.id;
  insert into public.login_events(person_name,ip_hash) values(a.name,p_ip_hash);
  delete from public.login_events where created_at<now()-interval '14 days';
  actor:=public.portal_actor(token);
  return jsonb_build_object('token',token,'actor',actor);
end;
$$;
revoke all on function public.portal_pin_login(text,text,text) from public,anon,authenticated;
grant execute on function public.portal_pin_login(text,text,text) to service_role;

create or replace function public.portal_change_pin(p_new_pin text,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare actor jsonb:=public.portal_actor(p_token); a public.portal_accounts%rowtype; token text; version bigint;
begin
  if actor is null or (actor->>'is_admin')::boolean then raise exception 'Kişisel asistan girişi gerekir.' using errcode='42501'; end if;
  if p_new_pin is null or p_new_pin !~ '^[0-9]{4}$' then raise exception 'Yeni şifre tam 4 rakam olmalı.' using errcode='22023'; end if;
  select * into a from public.portal_accounts where id=actor->>'id' for update;
  if public.portal_actor(p_token) is null then raise exception 'Oturumun sona erdi. Yeniden giriş yap.' using errcode='42501'; end if;
  if a.pin_hash=extensions.crypt(p_new_pin,a.pin_hash) then raise exception 'Yeni şifre önceki şifreden farklı olmalı.' using errcode='22023'; end if;
  update public.portal_accounts set pin_hash=extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),
    must_change_password=false,temporary_expires_at=null,session_version=session_version+1,updated_at=now()
    where id=a.id returning session_version into version;
  delete from public.portal_personal_sessions where account_id=a.id;
  token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at)
    values(encode(extensions.digest(token,'sha256'),'hex'),a.id,version,now()+interval '30 days');
  insert into public.portal_access_audit(actor_id,actor_name,action,target_id)
    values(a.id,a.name,'pin-change',a.id);
  return jsonb_build_object('token',token,'actor',public.portal_actor(token));
end;
$$;

create or replace function public.portal_logout(p_token text default null)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare token text:=public.portal_request_token(p_token);
begin
  if token ~ '^[0-9a-f]{64}$' then delete from public.portal_personal_sessions where token_hash=encode(extensions.digest(token,'sha256'),'hex'); end if;
  return true;
end;
$$;
revoke all on function public.portal_list_accounts(text),public.portal_provision_accounts(text),public.portal_set_permissions(text,jsonb,text),public.portal_reset_pin(text,text),public.portal_change_pin(text,text),public.portal_logout(text) from public,anon,authenticated;
grant execute on function public.portal_list_accounts(text),public.portal_provision_accounts(text),public.portal_set_permissions(text,jsonb,text),public.portal_reset_pin(text,text),public.portal_change_pin(text,text),public.portal_logout(text) to anon,authenticated;

-- Revoke all old shared assistant identities. The shared password remains available ONLY
-- as the specialist read-only gate. New shared sessions are not personal actors.
delete from public.assistant_access_sessions;
delete from public.assistant_access_attempts;
delete from public.assistant_passkey_credentials;
delete from public.assistant_passkey_challenges;
delete from public.library_contributor_sessions;

create or replace function public.portal_schedule_read_allowed(p_access_token text default null)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare actor jsonb; token text:=public.portal_request_token(p_access_token);
begin
  actor:=public.portal_actor(p_access_token);
  if actor is not null then return not coalesce((actor->>'must_change_password')::boolean,true); end if;
  -- A shared expert token grants published-schedule reads, never writes or approval.
  return coalesce(token ~ '^[0-9a-f]{64}$' and exists(
    select 1 from public.assistant_access_sessions s join public.assistant_access_config c on c.id=1 and s.password_version=c.password_version
    where s.token_hash=encode(extensions.digest(token,'sha256'),'hex') and (s.expires_at is null or s.expires_at>now())
  ),false);
end;
$$;
revoke all on function public.portal_schedule_read_allowed(text) from public,anon,authenticated;

-- A duty editor may cause only this derived daily-list change: people assigned on a changed
-- duty day are removed from NORMAL rooms on the following day. No additions, leave edits,
-- holiday normalization or unrelated-day cleanup are authorized by this helper.
create or replace function public.portal_post_duty_cleanup(p_state jsonb,p_old_roster jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare roster jsonb:=coalesce(p_state->'dutyRoster','{}'::jsonb); manual jsonb:=coalesce(p_state->'manualAssignments','{}'::jsonb);
  duty record; room record; item jsonb; next_day text; next_names jsonb; date_value date;
begin
  if jsonb_typeof(roster)<>'object' or jsonb_typeof(manual)<>'object' then
    raise exception 'Nöbet veya günlük çalışma listesi geçersiz.' using errcode='22023';
  end if;
  for duty in select key,value from jsonb_each(roster) where value is distinct from p_old_roster->key loop
    if duty.key !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' or jsonb_typeof(duty.value)<>'array' then
      raise exception 'Nöbet günü veya kişi listesi geçersiz.' using errcode='22023';
    end if;
    begin date_value:=duty.key::date;
    exception when datetime_field_overflow or invalid_datetime_format then
      raise exception 'Nöbet tarihi geçersiz.' using errcode='22023';
    end;
    for item in select value from jsonb_array_elements(duty.value) loop
      if jsonb_typeof(item)<>'object' or jsonb_typeof(item->'name') is distinct from 'string'
        or item->>'site' not in ('Sancaktepe','Feriha Öz','Çekmeköy') or item->>'site' is null
        or not coalesce(p_state->'assistants','[]'::jsonb) @> jsonb_build_array(item->>'name') then
        raise exception 'Nöbet kaydında tanınmayan asistan veya hastane var.' using errcode='22023';
      end if;
    end loop;
    next_day:=to_char(date_value+1,'YYYY-MM-DD');
    if manual->next_day is null then continue; end if;
    if jsonb_typeof(manual->next_day)<>'object' then raise exception 'Ertesi gün çalışma listesi geçersiz.' using errcode='22023'; end if;
    for room in select key,value from jsonb_each(manual->next_day) loop
      if exists(select 1 from jsonb_array_elements(coalesce(p_state->'locations','[]'::jsonb)) where value->>'id'=room.key and value->>'kind'='normal') then
        if jsonb_typeof(room.value)<>'array' or exists(select 1 from jsonb_array_elements(room.value) where jsonb_typeof(value)<>'string') then
          raise exception 'Çalışma odası listesi geçersiz.' using errcode='22023';
        end if;
        select coalesce(jsonb_agg(person.value order by person.ordinal),'[]'::jsonb) into next_names
          from jsonb_array_elements(room.value) with ordinality person(value,ordinal)
          where not exists(select 1 from jsonb_array_elements(duty.value) assigned
            where public.duty_planner_name_key(assigned->>'name')=public.duty_planner_name_key(person.value#>>'{}'));
        manual:=jsonb_set(manual,array[next_day,room.key],next_names,false);
      end if;
    end loop;
  end loop;
  return jsonb_set(p_state,'{manualAssignments}',manual,true);
end;
$$;
revoke all on function public.portal_post_duty_cleanup(jsonb,jsonb) from public,anon,authenticated;

create or replace function public.portal_save_state(p_payload jsonb,p_expected_revision timestamptz,p_source text default 'manual',p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token); old_payload jsonb; revision timestamptz; next_revision timestamptz;
  allowed text[]:='{}'; key text; changes jsonb:='[]';
begin
  if actor is null or (actor->>'must_change_password')::boolean then raise exception 'Geçerli kişisel giriş gerekir.' using errcode='42501'; end if;
  if p_payload is null or jsonb_typeof(p_payload)<>'object' or jsonb_typeof(p_payload->'plannerState') is distinct from 'object'
    or octet_length(p_payload::text)>10485760 then raise exception 'Liste içeriği geçersiz veya çok büyük.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('public.portal_state',0));
  select payload,updated_at into old_payload,revision from public.portal_state where id=1 for update;
  if not found then raise exception 'Başlangıç liste kaydı bulunamadı.' using errcode='22023'; end if;
  if p_expected_revision is distinct from revision then raise exception 'Liste başka bir pencerede değişti. Yeniden yükleyin.' using errcode='40001'; end if;
  if not public.portal_has_permission('full',p_token) then
    if public.portal_has_permission('daily',p_token) then
      allowed:=allowed||array['manualAssignments','specialistWorkAssignments','rotatorRoster','rotatorAssignments','locationOwners','locationOwnersByMonth','postDutyPoolByMonth','weekStartISO'];
    end if;
    if public.portal_has_permission('duty',p_token) then allowed:=allowed||array['dutyRoster','specialistDutyRoster']; end if;
    if cardinality(allowed)=0 then raise exception 'Liste düzenleme yetkin bulunmuyor.' using errcode='42501'; end if;
    if (p_payload-'plannerState') is distinct from (old_payload-'plannerState')
      or ((p_payload->'plannerState')-allowed) is distinct from ((old_payload->'plannerState')-allowed) then
      raise exception 'Yetkinin dışındaki alanlar değiştirilemez.' using errcode='42501';
    end if;
  end if;
  if p_payload=old_payload then return jsonb_build_object('payload',old_payload,'updatedAt',revision); end if;
  -- Check the caller's scope BEFORE adding the derived room cleanup. A duty-only caller
  -- must submit the unchanged daily data; only the server computes permitted removals.
  if p_payload#>'{plannerState,dutyRoster}' is distinct from old_payload#>'{plannerState,dutyRoster}' then
    p_payload:=jsonb_set(p_payload,'{plannerState}',public.portal_post_duty_cleanup(p_payload->'plannerState',coalesce(old_payload#>'{plannerState,dutyRoster}','{}'::jsonb)));
  end if;
  for key in select jsonb_object_keys((old_payload->'plannerState')||(p_payload->'plannerState')) loop
    if old_payload#>array['plannerState',key] is distinct from p_payload#>array['plannerState',key] then
      changes:=changes||to_jsonb(key);
      if key in ('manualAssignments','specialistWorkAssignments','rotatorRoster','rotatorAssignments','locationOwners','locationOwnersByMonth','postDutyPoolByMonth','dutyRoster','specialistDutyRoster')
        and jsonb_typeof(p_payload#>array['plannerState',key]) is distinct from 'object' then
        raise exception 'Liste alanı geçersiz: %.',key using errcode='22023';
      end if;
    end if;
  end loop;
  next_revision:=greatest(clock_timestamp(),revision+interval '1 microsecond');
  insert into public.portal_state_history(state_id,payload,saved_at,source)
    values(1,old_payload,next_revision,left('personal:'||coalesce(p_source,'manual'),160));
  update public.portal_state set payload=p_payload,updated_at=next_revision where id=1;
  insert into public.portal_access_audit(actor_id,actor_name,action,details)
    values(actor->>'id',actor->>'name','schedule-save',jsonb_build_object('fields',changes,'source',left(coalesce(p_source,'manual'),160)));
  return jsonb_build_object('payload',p_payload,'updatedAt',next_revision);
end;
$$;
revoke all on function public.portal_save_state(jsonb,timestamptz,text,text) from public,anon,authenticated;
grant execute on function public.portal_save_state(jsonb,timestamptz,text,text) to anon,authenticated;

-- Keep old full-admin UI paths working for full personal actors, with the SAME server guard.
drop policy if exists portal_state_read_for_admins on public.portal_state;
drop policy if exists portal_state_read_guard on public.portal_state;
drop policy if exists portal_state_insert_for_admins on public.portal_state;
drop policy if exists portal_state_update_for_admins on public.portal_state;
create policy portal_state_read_for_admins on public.portal_state for select to anon,authenticated using ((select public.is_portal_admin()));
create policy portal_state_read_guard on public.portal_state as restrictive for select to anon,authenticated using ((select public.is_portal_admin()));
create policy portal_state_insert_for_admins on public.portal_state for insert to anon,authenticated with check (id=1 and (select public.is_portal_admin()));
create policy portal_state_update_for_admins on public.portal_state for update to anon,authenticated using (id=1 and (select public.is_portal_admin())) with check (id=1 and (select public.is_portal_admin()));
grant select,insert,update on public.portal_state to anon,authenticated;
drop policy if exists portal_state_history_select_for_admins on public.portal_state_history;
drop policy if exists portal_state_history_insert_for_admins on public.portal_state_history;
create policy portal_state_history_select_for_admins on public.portal_state_history for select to anon,authenticated using((select public.is_portal_admin()));
create policy portal_state_history_insert_for_admins on public.portal_state_history for insert to anon,authenticated with check(state_id=1 and (select public.is_portal_admin()));
grant select,insert on public.portal_state_history to anon,authenticated;
grant usage,select on sequence public.portal_state_history_id_seq to anon,authenticated;
drop policy if exists login_events_select_for_admins on public.login_events;
create policy login_events_select_for_admins on public.login_events for select to anon,authenticated using((select public.is_portal_admin()));
drop policy if exists portal_audit_read_for_admins on public.portal_access_audit;
create policy portal_audit_read_for_admins on public.portal_access_audit for select to anon,authenticated using((select public.is_portal_admin()));
grant select on public.portal_access_audit to anon,authenticated;

-- Update the existing carefully validated duty functions in place. Only their authorization
-- predicate changes; their roster checks, optimistic locks, backups and recovery logic remain.
do $migration$
declare definition text; original text; proc regprocedure;
begin
  foreach proc in array array['public.save_duty_planner(jsonb,bigint)'::regprocedure,
    'public.publish_duty_planner_base(text,bigint,timestamptz,jsonb)'::regprocedure,
    'public.publish_duty_planner_v2(text,bigint,timestamptz,jsonb,uuid[])'::regprocedure] loop
    original:=pg_get_functiondef(proc);
    definition:=regexp_replace(original,'auth\.uid\(\) is null or not exists\s*\(select 1 from public\.portal_admins where user_id\s*=\s*auth\.uid\(\)\)',
      'not public.portal_has_permission(''duty'')','gi');
    -- The original 008 includes whitespace immediately after the opening parenthesis.
    definition:=regexp_replace(definition,'auth\.uid\(\) is null or not exists\s*\(\s*select 1 from public\.portal_admins where user_id\s*=\s*auth\.uid\(\)\s*\)',
      'not public.portal_has_permission(''duty'')','gi');
    if definition=original and position('portal_has_permission(''duty'')' in original)=0 then
      raise exception 'Nöbet yetki kontrolü beklenen biçimde değil: %.',proc;
    end if;
    execute definition;
  end loop;
  original:=pg_get_functiondef('public.change_assistant_access_password(text)'::regprocedure);
  definition:=regexp_replace(original,'auth\.uid\(\) is null\s+or not exists\s*\(\s*select 1\s+from public\.portal_admins\s+where user_id\s*=\s*auth\.uid\(\)\s*\)',
    'not public.is_portal_admin()','gi');
  if definition=original and position('is_portal_admin()' in original)=0 then raise exception 'Uzman ortak şifre kontrolü doğrulanamadı.'; end if;
  execute definition;
end;
$migration$;
grant execute on function public.change_assistant_access_password(text),public.save_duty_planner(jsonb,bigint),public.publish_duty_planner_v2(text,bigint,timestamptz,jsonb,uuid[]),public.publish_duty_planner(text,bigint,timestamptz,jsonb) to anon,authenticated;

create or replace function public.read_duty_planner(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
  if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekir.' using errcode='42501'; end if;
  select jsonb_build_object('state',state,'revision',revision) into result from public.duty_planner_state where id=1;
  return result;
end;
$$;
create or replace function public.read_duty_planner_history(p_id uuid default null,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
  if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekir.' using errcode='42501'; end if;
  if p_id is not null then
    select jsonb_build_object('state',state,'revision',revision) into result from public.duty_planner_history where id=p_id;
  else
    select coalesce(jsonb_agg(to_jsonb(h) order by h.saved_at desc),'[]'::jsonb) into result
      from (select id,kind,revision,saved_at,month from public.duty_planner_history order by saved_at desc limit 1000) h;
  end if;
  return result;
end;
$$;
create or replace function public.read_duty_rotation_source(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
  if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekir.' using errcode='42501'; end if;
  select jsonb_build_object('plannerState',jsonb_build_object(
    'assistants',payload#>'{plannerState,assistants}',
    'assistantRanks',payload#>'{plannerState,assistantRanks}',
    'assistantRegistry',payload#>'{plannerState,assistantRegistry}',
    'locations',payload#>'{plannerState,locations}',
    'locationOwnersByMonth',payload#>'{plannerState,locationOwnersByMonth}',
    'postDutyPoolByMonth',payload#>'{plannerState,postDutyPoolByMonth}')) into result
    from public.portal_state where id=1;
  return result;
end;
$$;
create or replace function public.read_duty_planner_room_changes(p_month text,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
  if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekir.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(c) order by date,name),'[]'::jsonb) into result from public.duty_planner_room_changes c where publication_month=p_month;
  return result;
end;
$$;
-- Wrappers bind explicit opaque credentials for the existing nested duty helpers.
-- request.headers is transaction-local and cannot be set by an arbitrary public RPC.
create or replace function public.portal_bind_request_token(p_token text)
returns void language plpgsql set search_path=pg_catalog,public as $$
declare headers jsonb:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
begin
  if p_token is not null and p_token<>'' then
    perform set_config('request.headers',(headers||jsonb_build_object('x-portal-token',p_token))::text,true);
  end if;
end;
$$;
revoke all on function public.portal_bind_request_token(text) from public,anon,authenticated;
create or replace function public.portal_save_duty_planner(p_state jsonb,p_revision bigint,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekir.' using errcode='42501'; end if;
  perform public.portal_bind_request_token(p_token);
  return public.save_duty_planner(p_state,p_revision);
end;
$$;
create or replace function public.portal_publish_duty_planner_v2(p_month text,p_draft_revision bigint,p_portal_revision timestamptz,p_month_duties jsonb,p_restore_ids uuid[] default '{}',p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekir.' using errcode='42501'; end if;
  perform public.portal_bind_request_token(p_token);
  return public.publish_duty_planner_v2(p_month,p_draft_revision,p_portal_revision,p_month_duties,p_restore_ids);
end;
$$;
revoke all on function public.read_duty_planner(text),public.read_duty_planner_history(uuid,text),public.read_duty_rotation_source(text),public.read_duty_planner_room_changes(text,text),public.portal_save_duty_planner(jsonb,bigint,text),public.portal_publish_duty_planner_v2(text,bigint,timestamptz,jsonb,uuid[],text) from public,anon,authenticated;
grant execute on function public.read_duty_planner(text),public.read_duty_planner_history(uuid,text),public.read_duty_rotation_source(text),public.read_duty_planner_room_changes(text,text),public.portal_save_duty_planner(jsonb,bigint,text),public.portal_publish_duty_planner_v2(text,bigint,timestamptz,jsonb,uuid[],text) to anon,authenticated;

notify pgrst,'reload schema';
commit;
