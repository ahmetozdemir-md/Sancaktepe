-- Run after 021 (personal accounts with nonexpiring temporary PINs). All staff, credentials and writes roll back.
begin;
create function pg_temp.personal_assert(ok boolean,message text) returns void language plpgsql as $$
begin
  if not coalesce(ok,false) then raise exception 'Personal access assertion failed: %',message; end if;
  perform set_config('qa.personal_assertions',(coalesce(nullif(current_setting('qa.personal_assertions',true),''),'0')::integer+1)::text,true);
end;
$$;
do $$ declare admin_id text; v_payload jsonb; result jsonb; pin text; begin
  select user_id::text into admin_id from public.portal_admins limit 1;
  perform pg_temp.personal_assert(admin_id is not null,'admin fixture required');
  perform set_config('qa.admin',admin_id,true);
  perform set_config('request.headers','{}',true);
  perform set_config('request.jwt.claim.sub',admin_id,true);
  select p.payload into v_payload from public.portal_state p where id=1;
  perform set_config('qa.original_state',v_payload::text,true);
  v_payload:=jsonb_set(v_payload,'{plannerState,assistants}','["QA Asistan A","QA Asistan B","QA Asistan C"]');
  v_payload:=jsonb_set(v_payload,'{plannerState,assistantRegistry}',
    '{"qa-personal-a":{"name":"QA Asistan A","dutyEnabled":true,"archived":false},"qa-personal-b":{"name":"QA Asistan B","dutyEnabled":true,"archived":false},"qa-personal-c":{"name":"QA Asistan C","dutyEnabled":true,"archived":false}}');
  update public.portal_state p set payload=v_payload where p.id=1;
  result:=public.portal_provision_accounts();
  perform pg_temp.personal_assert(jsonb_array_length(result->'credentials')=3,'three new accounts provisioned');
  perform pg_temp.personal_assert((select count(distinct value->>'temporaryPin')=3 from jsonb_array_elements(result->'credentials')),'initial batch PINs are unique');
  perform pg_temp.personal_assert(not exists(select 1 from jsonb_array_elements(result->'credentials') where value->>'temporaryPin' !~ '^[0-9]{4}$' or value->>'temporaryPin'='0000'),'four-digit random initial PINs exclude 0000');
  for result in select value from jsonb_array_elements(result->'credentials') loop
    perform set_config('qa.pin.'||right(result->>'id',1),result->>'temporaryPin',true);
  end loop;
  perform pg_temp.personal_assert(jsonb_array_length(public.portal_provision_accounts()->'credentials')=0,'provisioning existing accounts does not reset their PINs');
  perform pg_temp.personal_assert((select pin_hash<>current_setting('qa.pin.a') from public.portal_accounts where id='qa-personal-a'),'PIN stored only as hash');
  perform pg_temp.personal_assert(jsonb_array_length(public.portal_login_directory())=3,'directory contains active provisioned accounts only');
  perform set_config('request.jwt.claim.sub','',true);
  delete from public.portal_access_limits;
end $$;

-- Deterministically force collisions across SEPARATE calls. Random happy-path samples alone
-- would almost never exercise this condition. The private generator is restored afterward.
do $$ declare v_payload jsonb; result jsonb; free_pin text; number integer:=9001; begin
  perform set_config('request.jwt.claim.sub',current_setting('qa.admin'),true);
  perform set_config('qa.random_pin_definition',pg_get_functiondef('public.portal_random_pin()'::regprocedure),true);
  loop
    free_pin:=lpad(number::text,4,'0');number:=number+1;
    exit when free_pin not in (current_setting('qa.pin.a'),current_setting('qa.pin.b'),current_setting('qa.pin.c'));
  end loop;
  perform set_config('qa.collision_first',current_setting('qa.pin.b'),true);
  perform set_config('qa.collision_next',free_pin,true);
  perform set_config('qa.collision_calls','0',true);
  execute $definition$create or replace function public.portal_random_pin() returns text language plpgsql volatile set search_path=pg_catalog as $fn$
    declare calls integer:=current_setting('qa.collision_calls')::integer+1;
    begin
      perform set_config('qa.collision_calls',calls::text,true);
      return case when calls=1 then current_setting('qa.collision_first') else current_setting('qa.collision_next') end;
    end;
    $fn$;$definition$;
  select payload into v_payload from public.portal_state where id=1;
  v_payload:=jsonb_set(v_payload,'{plannerState,assistants}',(v_payload#>'{plannerState,assistants}')||'"QA Asistan D"'::jsonb);
  v_payload:=jsonb_set(v_payload,'{plannerState,assistantRegistry,qa-personal-d}','{"name":"QA Asistan D","dutyEnabled":true,"archived":false}');
  update public.portal_state set payload=v_payload where id=1;
  result:=public.portal_provision_accounts();
  perform pg_temp.personal_assert(jsonb_array_length(result->'credentials')=1,'separate provision creates only the new assistant');
  perform pg_temp.personal_assert(result#>>'{credentials,0,temporaryPin}'=free_pin,'separate provision skips another live temporary PIN');
  perform pg_temp.personal_assert(current_setting('qa.collision_calls')::integer=2,'provision collision path was exercised');
  perform set_config('qa.pin.d',free_pin,true);
  loop
    free_pin:=lpad(number::text,4,'0');number:=number+1;
    exit when free_pin not in (current_setting('qa.pin.a'),current_setting('qa.pin.b'),current_setting('qa.pin.c'),current_setting('qa.pin.d'));
  end loop;
  perform set_config('qa.collision_first',current_setting('qa.pin.d'),true);
  perform set_config('qa.collision_next',free_pin,true);
  perform set_config('qa.collision_calls','0',true);
  result:=public.portal_reset_pin('qa-personal-b');
  perform pg_temp.personal_assert(result->>'temporaryPin'=free_pin,'reset skips another live temporary PIN');
  perform pg_temp.personal_assert(current_setting('qa.collision_calls')::integer=2,'reset collision path was exercised');
  perform set_config('qa.pin.b',free_pin,true);
  execute current_setting('qa.random_pin_definition');
  perform set_config('request.jwt.claim.sub','',true);
end $$;

set local role anon;
do $$ begin
  begin perform pin_hash from public.portal_accounts; raise exception 'anon read PIN hashes'; exception when insufficient_privilege then null; end;
  begin perform public.portal_pin_login('qa-personal-a','1234',repeat('a',64)); raise exception 'anon bypassed Edge IP boundary'; exception when insufficient_privilege then null; end;
  begin perform public.portal_list_accounts(); raise exception 'anon read account management'; exception when insufficient_privilege then null; end;
  perform pg_temp.personal_assert(public.portal_actor() is null,'anonymous actor absent');
  perform pg_temp.personal_assert(not public.portal_has_permission('full'),'anonymous full permission denied');
end $$;
reset role;

do $$ declare result jsonb; token text; begin
  result:=public.portal_pin_login('qa-personal-a',current_setting('qa.pin.a'),repeat('a',64));
  token:=result->>'token';perform pg_temp.personal_assert(token ~ '^[0-9a-f]{64}$','personal token issued');
  perform set_config('qa.initial_token',token,true);
  perform pg_temp.personal_assert(result#>>'{actor,id}'='qa-personal-a','session bound to stable identity');
  perform pg_temp.personal_assert((result#>>'{actor,must_change_password}')::boolean,'initial PIN requires change');
  perform set_config('request.headers',jsonb_build_object('x-portal-token',token)::text,true);
end $$;
set local role anon;
do $$ declare result jsonb; new_pin text; begin
  perform pg_temp.personal_assert(not public.portal_has_permission('daily'),'temporary session cannot edit');
  begin perform public.read_portal_state(); raise exception 'temporary session read schedules'; exception when insufficient_privilege then null; end;
  begin perform public.portal_set_permissions('qa-personal-a','{"full":true,"library":true,"daily":true,"duty":true}'); raise exception 'temporary session elevated itself'; exception when insufficient_privilege then null; end;
  begin perform public.portal_change_pin('12'); raise exception 'short PIN accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.portal_change_pin(current_setting('qa.pin.a')); raise exception 'same PIN accepted'; exception when invalid_parameter_value then null; end;
  new_pin:=case when current_setting('qa.pin.a')='2468' then '1357' else '2468' end;
  result:=public.portal_change_pin(new_pin);
  perform set_config('qa.active_pin',new_pin,true);
  perform set_config('qa.active_token',result->>'token',true);
  perform set_config('request.headers',jsonb_build_object('x-portal-token',result->>'token')::text,true);
  perform pg_temp.personal_assert(not (result#>>'{actor,must_change_password}')::boolean,'PIN change unlocks personal session');
  perform pg_temp.personal_assert(public.portal_actor(current_setting('qa.initial_token')) is null,'old token revoked after PIN change');
  perform pg_temp.personal_assert(public.read_portal_state() ? 'payload','personal account reads schedules');
  perform pg_temp.personal_assert((select count(*)=0 from public.portal_state),'ordinary personal account cannot bypass RPC with raw table read');
  begin perform public.portal_reset_pin('qa-personal-b'); raise exception 'ordinary account reset another PIN'; exception when insufficient_privilege then null; end;
  begin perform public.read_duty_planner(); raise exception 'ordinary account read private duty drafts'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- A remembered admin JWT never overrides the personal actor or an invalid personal token.
do $$ begin
  perform set_config('request.jwt.claim.sub',current_setting('qa.admin'),true);
  perform pg_temp.personal_assert(public.portal_actor()->>'id'='qa-personal-a','personal token takes precedence over admin JWT');
  perform pg_temp.personal_assert(not public.is_portal_admin(),'ordinary personal session is not elevated by admin JWT');
  perform set_config('request.headers','{"x-portal-token":"bad-token"}',true);
  perform pg_temp.personal_assert(public.portal_actor() is null,'invalid personal token does not fall back to admin JWT');
  perform pg_temp.personal_assert(not public.is_portal_admin(),'invalid personal token denies full access');
  perform set_config('request.headers','{}',true);
  perform pg_temp.personal_assert(public.is_portal_admin(),'native admin works without personal header');
  perform public.portal_set_permissions('qa-personal-a','{"full":false,"library":false,"daily":true,"duty":false}');
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.headers',jsonb_build_object('x-portal-token',current_setting('qa.active_token'))::text,true);
end $$;
set local role anon;
do $$ declare current_state jsonb; revision timestamptz; changed jsonb; saved jsonb; begin
  perform pg_temp.personal_assert(public.portal_has_permission('daily') and not public.portal_has_permission('duty'),'scoped permissions isolated');
  current_state:=public.read_portal_state();revision:=(current_state->>'updatedAt')::timestamptz;
  changed:=jsonb_set(current_state->'payload','{plannerState,weekStartISO}','"2030-01-07"');
  saved:=public.portal_save_state(changed,revision,'qa-daily');
  perform pg_temp.personal_assert(saved#>>'{payload,plannerState,weekStartISO}'='2030-01-07','daily permitted field writes');
  begin perform public.portal_save_state(changed,revision,'qa-stale'); raise exception 'stale revision accepted'; exception when serialization_failure then null; end;
  revision:=(saved->>'updatedAt')::timestamptz;
  changed:=jsonb_set(saved->'payload','{plannerState,assistantRanks}','{"QA Asistan A":99}');
  begin perform public.portal_save_state(changed,revision,'qa-escalation'); raise exception 'daily changed protected ranks'; exception when insufficient_privilege then null; end;
  changed:=jsonb_set(saved->'payload','{plannerState,dutyRoster}','{}');
  -- Ensure a material unauthorized change even when the original roster was empty.
  changed:=jsonb_set(changed,'{plannerState,dutyRoster}','{"2030-01-01":[{"name":"QA Asistan A","site":"Sancaktepe"}]}');
  begin perform public.portal_save_state(changed,revision,'qa-duty'); raise exception 'daily changed duties'; exception when insufficient_privilege then null; end;
  begin perform public.portal_set_permissions('qa-personal-a','{"full":true,"library":true,"daily":true,"duty":true}'); raise exception 'daily escalated itself'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- A duty-only write returns server-derived NEXT-DAY/NORMAL-room cleanup, without granting
-- arbitrary daily-list editing or touching same-day assignments and leave cells.
do $$ declare v_payload jsonb; begin
  perform set_config('request.headers','{}',true);
  perform set_config('request.jwt.claim.sub',current_setting('qa.admin'),true);
  perform public.portal_set_permissions('qa-personal-a','{"full":false,"library":false,"daily":false,"duty":true}');
  select payload into v_payload from public.portal_state where id=1;
  v_payload:=jsonb_set(v_payload,'{plannerState,locations}',(v_payload#>'{plannerState,locations}')||'[{"id":"qa-normal","name":"QA Normal","site":"Sancaktepe","kind":"normal","tone":"sage"},{"id":"qa-leave","name":"QA İzin","site":"Sancaktepe","kind":"leave","tone":"sage"}]'::jsonb);
  v_payload:=jsonb_set(v_payload,'{plannerState,manualAssignments,2030-01-05}','{"qa-normal":["QA Asistan A","QA Asistan B"]}');
  v_payload:=jsonb_set(v_payload,'{plannerState,manualAssignments,2030-01-06}','{"qa-normal":["QA Asistan A","QA Asistan B"],"qa-leave":["QA Asistan A"]}');
  v_payload:=jsonb_set(v_payload,'{plannerState,manualAssignments,2030-01-07}','{"qa-normal":["QA Asistan A","QA Asistan B"]}');
  update public.portal_state set payload=v_payload where id=1;
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.headers',jsonb_build_object('x-portal-token',current_setting('qa.active_token'))::text,true);
end $$;
set local role anon;
do $$ declare state jsonb; changed jsonb; result jsonb; begin
  state:=public.read_portal_state();
  changed:=jsonb_set(state->'payload','{plannerState,dutyRoster,2030-01-05}','[{"name":"QA Asistan A","site":"Sancaktepe"}]');
  result:=public.portal_save_state(changed,(state->>'updatedAt')::timestamptz,'qa-duty-cleanup');
  perform pg_temp.personal_assert(result#>'{payload,plannerState,manualAssignments,2030-01-06,qa-normal}'='["QA Asistan B"]'::jsonb,'duty change removes only the new post-duty person from next-day normal room');
  perform pg_temp.personal_assert(result#>'{payload,plannerState,manualAssignments,2030-01-06,qa-leave}'='["QA Asistan A"]'::jsonb,'duty cleanup preserves leave cell');
  perform pg_temp.personal_assert(result#>'{payload,plannerState,manualAssignments,2030-01-05,qa-normal}'='["QA Asistan A","QA Asistan B"]'::jsonb,'duty cleanup preserves same-day assignments');
  perform pg_temp.personal_assert(result#>'{payload,plannerState,manualAssignments,2030-01-07,qa-normal}'='["QA Asistan A","QA Asistan B"]'::jsonb,'duty cleanup preserves unrelated day');
  changed:=jsonb_set(result->'payload','{plannerState,manualAssignments,2030-01-06,qa-normal}','["QA Asistan A","QA Asistan B"]');
  begin perform public.portal_save_state(changed,(result->>'updatedAt')::timestamptz,'qa-unauthorized-daily'); raise exception 'duty-only changed daily list directly'; exception when insufficient_privilege then null; end;
end $$;
reset role;

do $$ begin
  perform set_config('request.headers','{}',true);
  perform set_config('request.jwt.claim.sub',current_setting('qa.admin'),true);
  perform public.portal_set_permissions('qa-personal-a','{"full":true,"library":false,"daily":false,"duty":false}');
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.headers',jsonb_build_object('x-portal-token',current_setting('qa.active_token'))::text,true);
end $$;
set local role anon;
do $$ declare result jsonb; begin
  perform pg_temp.personal_assert(public.is_portal_admin(),'full personal actor passes full guard');
  perform pg_temp.personal_assert(public.portal_has_permission('duty') and public.portal_has_permission('library'),'full grants all capabilities');
  perform pg_temp.personal_assert((select count(*)=1 from public.portal_state),'full actor reads legacy admin table path');
  perform pg_temp.personal_assert(jsonb_array_length(public.portal_list_accounts())>=3,'full actor manages accounts');
  result:=public.portal_reset_pin('qa-personal-b');
  perform set_config('qa.reset_pin_b',result->>'temporaryPin',true);
  perform pg_temp.personal_assert(result->>'temporaryPin' ~ '^[0-9]{4}$','full actor receives one-time reset PIN');
  perform pg_temp.personal_assert(result->>'temporaryPin'<>current_setting('qa.pin.b'),'reset PIN differs from old PIN');
  update public.portal_state set updated_at=updated_at where id=1;
end $$;
reset role;

-- Failed attempts survive returned errors and are keyed by account, not browser/device.
do $$ declare i integer; result jsonb; correct_pin text:=current_setting('qa.reset_pin_b'); wrong_pin text; begin
  perform set_config('request.headers','{}',true);
  wrong_pin:=case when correct_pin='9999' then '8888' else '9999' end;
  for i in 1..5 loop result:=public.portal_pin_login('qa-personal-b',wrong_pin,md5(i::text)||md5(i::text)); end loop;
  result:=public.portal_pin_login('qa-personal-b',correct_pin,repeat('e',64));
  perform pg_temp.personal_assert(result->>'error'='rate_limited','rotating IP cannot bypass account limit');
  perform set_config('request.jwt.claim.sub',current_setting('qa.admin'),true);
  result:=public.portal_reset_pin('qa-personal-b');
  perform set_config('qa.reset_pin_b',result->>'temporaryPin',true);
  perform set_config('request.jwt.claim.sub','',true);
  result:=public.portal_pin_login('qa-personal-b',current_setting('qa.reset_pin_b'),repeat('e',64));
  perform pg_temp.personal_assert(result ? 'token','admin reset clears account lockout');
  perform set_config('qa.token_b',result->>'token',true);
  update public.portal_accounts set temporary_expires_at=now()-interval '1 second' where id='qa-personal-b';
  perform pg_temp.personal_assert(public.portal_actor(current_setting('qa.token_b'))->>'id'='qa-personal-b','legacy temporary PIN expiry no longer invalidates an active first-change session');
  update public.portal_personal_sessions set expires_at=now()-interval '1 second' where account_id='qa-personal-b';
  perform pg_temp.personal_assert(public.portal_actor(current_setting('qa.token_b')) is null,'temporary authentication session still expires');
  result:=public.portal_pin_login('qa-personal-b',current_setting('qa.reset_pin_b'),repeat('e',64));
  perform pg_temp.personal_assert(result ? 'token' and (result#>>'{actor,must_change_password}')::boolean,'same initial PIN can start another mandatory-change session after session expiry');
end $$;

-- Renaming keeps stable identity; archiving revokes existing sessions immediately.
do $$ declare v_payload jsonb; begin
  select p.payload into v_payload from public.portal_state p where id=1;
  v_payload:=jsonb_set(v_payload,'{plannerState,assistants}','["QA Asistan A Yeni","QA Asistan B","QA Asistan C"]');
  v_payload:=jsonb_set(v_payload,'{plannerState,assistantRegistry,qa-personal-a,name}','"QA Asistan A Yeni"');
  update public.portal_state p set payload=v_payload where p.id=1;
  perform pg_temp.personal_assert(public.portal_actor(current_setting('qa.active_token'))->>'id'='qa-personal-a','rename preserves account identity');
  perform pg_temp.personal_assert(public.portal_actor(current_setting('qa.active_token'))->>'name'='QA Asistan A Yeni','rename updates actor display name');
  v_payload:=jsonb_set(v_payload,'{plannerState,assistantRegistry,qa-personal-a,archived}','true');
  v_payload:=jsonb_set(v_payload,'{plannerState,assistantRegistry,qa-personal-a,dutyEnabled}','false');
  update public.portal_state p set payload=v_payload where p.id=1;
  perform pg_temp.personal_assert(public.portal_actor(current_setting('qa.active_token')) is null,'archiving revokes full personal account');
  perform pg_temp.personal_assert(not exists(select 1 from jsonb_array_elements(public.portal_login_directory()) where value->>'id'='qa-personal-a'),'archived account removed from directory');
end $$;

select jsonb_build_object('assertions',current_setting('qa.personal_assertions')::integer,'fixtures_rolled_back',true) as personal_accounts_test;
rollback;
