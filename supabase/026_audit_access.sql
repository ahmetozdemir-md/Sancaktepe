-- Audit: bounded shared-expert login, consistent token expiry, authoritative save
-- responses and permission revalidation after blocking write locks. Requires 025.
begin;

create index if not exists assistant_access_attempts_updated_at_idx
  on public.assistant_access_attempts(updated_at);

create or replace function public.verify_assistant_access(
  p_password text,
  p_device_hash text
)
returns table (
  success boolean,
  access_token text,
  blocked_until timestamptz,
  attempts_remaining integer,
  status_message text
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_config public.assistant_access_config%rowtype;
  v_attempt public.assistant_access_attempts%rowtype;
  v_failed_attempts integer;
  v_blocked_until timestamptz;
  v_access_token text;
begin
  if p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then
    return query
      select false, null::text, null::timestamptz, 0, 'invalid-device'::text;
    return;
  end if;

  if p_password is null or char_length(p_password) not between 1 and 128 then
    return query select false, null::text, null::timestamptz, 0, 'invalid-password'::text;
    return;
  end if;
  -- Client-chosen device IDs are not a trusted rate-limit boundary. This shared
  -- ceiling remains effective across rotated devices and bounds expensive bcrypt work.
  if not public.portal_take_access_limit('expert-login-global',120,60) then
    select window_start+interval '1 minute' into v_blocked_until from public.portal_access_limits where key='expert-login-global';
    return query select false, null::text, v_blocked_until, 0, 'blocked'::text;
    return;
  end if;
  if random()<0.01 then delete from public.assistant_access_attempts where updated_at<now()-interval '2 days';end if;

  insert into public.assistant_access_attempts (device_hash)
  values (p_device_hash)
  on conflict (device_hash) do nothing;

  select *
  into v_attempt
  from public.assistant_access_attempts
  where device_hash = p_device_hash
  for update;

  if v_attempt.blocked_until is not null and v_attempt.blocked_until > now() then
    return query
      select false, null::text, v_attempt.blocked_until, 0, 'blocked'::text;
    return;
  end if;

  if v_attempt.blocked_until is not null then
    update public.assistant_access_attempts
    set failed_attempts = 0,
        blocked_until = null,
        updated_at = now()
    where device_hash = p_device_hash;
    v_attempt.failed_attempts := 0;
    v_attempt.blocked_until := null;
  end if;

  select *
  into strict v_config
  from public.assistant_access_config
  where id = 1;

  if coalesce(p_password, '') <> ''
     and v_config.password_hash = extensions.crypt(p_password, v_config.password_hash) then
    delete from public.assistant_access_attempts
    where device_hash = p_device_hash;

    delete from public.assistant_access_sessions
    where password_version <> v_config.password_version;

    v_access_token := encode(extensions.gen_random_bytes(32), 'hex');

    insert into public.assistant_access_sessions (
      token_hash,
      password_version
    )
    values (
      encode(extensions.digest(v_access_token, 'sha256'), 'hex'),
      v_config.password_version
    );

    return query
      select true, v_access_token, null::timestamptz, 5, 'verified'::text;
    return;
  end if;

  v_failed_attempts := coalesce(v_attempt.failed_attempts, 0) + 1;

  if v_failed_attempts >= 5 then
    v_blocked_until := now() + interval '1 hour';
    update public.assistant_access_attempts
    set failed_attempts = 0,
        blocked_until = v_blocked_until,
        updated_at = now()
    where device_hash = p_device_hash;

    return query
      select false, null::text, v_blocked_until, 0, 'blocked'::text;
    return;
  end if;

  update public.assistant_access_attempts
  set failed_attempts = v_failed_attempts,
      blocked_until = null,
      updated_at = now()
  where device_hash = p_device_hash;

  return query
    select false, null::text, null::timestamptz, 5 - v_failed_attempts, 'invalid-password'::text;
end;
$$;

-- Edge-only passkey gate: browser-provided hashes cannot call this RPC directly.
create or replace function public.portal_passkey_gate(p_ip_hash text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then return false;end if;
  return public.portal_take_access_limit('passkey-global',600,60)
    and public.portal_take_access_limit('passkey-ip:'||p_ip_hash,120,60);
end;$$;
revoke all on function public.portal_passkey_gate(text) from public,anon,authenticated,service_role;
grant execute on function public.portal_passkey_gate(text) to service_role;

-- Preserve existing validation and business logic; these exact, fail-closed patches
-- only replace the identified authorization/response seams. Reapplying is safe.
do $audit$
declare definition text; original text; proc regprocedure; needle text; replacement text;
begin
  -- Many assistants share a hospital's outward IP. Keep the independent account
  -- brute-force limits unchanged while allowing normal shared-network sign-ins.
  proc:='public.portal_pin_login(text,text,text)'::regprocedure;
  definition:=pg_get_functiondef(proc);
  needle:='public.portal_take_access_limit(''ip:''||p_ip_hash,60,3600)';
  replacement:='public.portal_take_access_limit(''ip:''||p_ip_hash,600,3600)';
  if position(replacement in definition)=0 then
    if position(needle in definition)=0 then raise exception 'Unexpected personal login definition';end if;
    execute replace(definition,needle,replacement);
  end if;

  proc:='public.portal_save_state(jsonb,timestamptz,text,text)'::regprocedure;
  definition:=pg_get_functiondef(proc);
  needle:='update public.portal_state set payload=p_payload,updated_at=next_revision where id=1;';
  replacement:='update public.portal_state set payload=p_payload,updated_at=next_revision where id=1 returning payload,updated_at into p_payload,next_revision;';
  if position(replacement in definition)=0 then
    if position(needle in definition)=0 then raise exception 'Unexpected save-state definition';end if;
    execute replace(definition,needle,replacement);
  end if;

  -- A full-access session can be revoked while waiting for a different target's row
  -- lock. Recheck after that wait before revealing a reset PIN or changing privileges.
  for proc,needle in select * from (values
    ('public.portal_set_permissions(text,jsonb,text)'::regprocedure,'update public.portal_accounts set permissions=p_permissions,updated_at=now() where id=p_account_id;'),
    ('public.portal_reset_pin(text,text)'::regprocedure,'pin:=public.portal_next_temporary_pin(previous_hash);'),
    ('public.portal_provision_accounts(text)'::regprocedure,'perform public.portal_sync_account_registry();')
  ) patches(proc,needle) loop
    definition:=pg_get_functiondef(proc);
    replacement:='-- audit: revalidate full access after write lock'||chr(10)||
      '  if not public.portal_has_permission(''full'',p_token) then raise exception ''Yetkin değişti. İşlemi yeniden başlat.'' using errcode=''42501'';end if;'||chr(10)||'  '||needle;
    if position('-- audit: revalidate full access after write lock' in definition)=0 then
      if position(needle in definition)=0 then raise exception 'Unexpected account function definition: %',proc;end if;
      execute replace(definition,needle,replacement);
    end if;
  end loop;

  proc:='public.portal_duty_preferences_submit(text,date[],date[],text,integer,text)'::regprocedure;
  definition:=pg_get_functiondef(proc);
  needle:='select * into row from public.portal_duty_preferences where account_id=actor->>''id'' and month=p_month for update;';
  replacement:=needle||chr(10)||' -- audit: revalidate personal actor after write locks'||chr(10)||
    ' actor:=public.portal_actor(p_token);'||chr(10)||
    ' if actor is null or coalesce((actor->>''must_change_password'')::boolean,true) then raise exception ''Oturumun sona erdi. Yeniden giriş yap.'' using errcode=''42501'';end if;'||chr(10)||
    ' select payload#>array[''plannerState'',''assistantRegistry'',actor->>''id''] into registry from public.portal_state where id=1;';
  if position('-- audit: revalidate personal actor after write locks' in definition)=0 then
    if position(needle in definition)=0 then raise exception 'Unexpected preference submission definition';end if;
    execute replace(definition,needle,replacement);
  end if;

  for proc,needle in select * from (values
    ('public.portal_duty_preferences_review(uuid,text,text,integer,text)'::regprocedure,'if row.version is distinct from p_expected_version then'),
    ('public.portal_duty_preferences_finalize(text,text,boolean,text)'::regprocedure,'plan:=public.portal_duty_preference_transfer_plan(p_month);')
  ) patches(proc,needle) loop
    definition:=pg_get_functiondef(proc);
    replacement:='-- audit: revalidate duty access after write locks'||chr(10)||
      ' if not public.portal_has_permission(''duty'',p_token) then raise exception ''Nöbet yönetimi yetkin değişti. İşlemi yeniden başlat.'' using errcode=''42501'';end if;'||chr(10)||
      ' actor:=public.portal_actor(p_token);'||chr(10)||' '||needle;
    if position('-- audit: revalidate duty access after write locks' in definition)=0 then
      if position(needle in definition)=0 then raise exception 'Unexpected preference management definition: %',proc;end if;
      execute replace(definition,needle,replacement);
    end if;
  end loop;
end;
$audit$;


create or replace function public.validate_assistant_access(
  p_access_token text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_token_hash text;
  v_valid boolean := false;
begin
  if p_access_token is null or p_access_token !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  v_token_hash := encode(extensions.digest(p_access_token, 'sha256'), 'hex');

  update public.assistant_access_sessions as sessions
  set last_used_at = now()
  from public.assistant_access_config as config
  where config.id = 1
    and sessions.token_hash = v_token_hash
    and sessions.password_version = config.password_version
    and (sessions.expires_at is null or sessions.expires_at > now())
  returning true into v_valid;

  return coalesce(v_valid, false);
end;
$$;


notify pgrst,'reload schema';
commit;
