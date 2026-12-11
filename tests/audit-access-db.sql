-- Run after 026. Synthetic credentials never leave this transaction; every change rolls back.
begin;
create temp table audit_access_checks(label text);
create function pg_temp.audit_access_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Access audit assertion failed: %',label;end if;insert into pg_temp.audit_access_checks values(label);end;$$;
do $tests$
declare item record; current_payload jsonb; input_payload jsonb; saved jsonb; actual jsonb; revision timestamptz; i integer; allowed_count integer:=0;
 full_token text:=repeat('6',64); user_token text:=repeat('7',64); duty_token text:=repeat('8',64); expired_token text:=repeat('9',64);
 pref jsonb; month_value text:=(public.portal_duty_preference_next_months())[1]; permission_definition text; actor_definition text;
begin
 perform set_config('request.headers','{}',true);perform set_config('request.jwt.claim.sub','',true);perform set_config('request.jwt.claims','{}',true);
 delete from public.portal_access_limits where key in ('expert-login-global','passkey-global','passkey-ip:'||repeat('4',64));
 update public.assistant_access_config set password_hash=extensions.crypt('QA-audit-only-secret',extensions.gen_salt('bf',4)) where id=1;
 delete from public.assistant_access_attempts where device_hash in (repeat('1',64),repeat('2',64),repeat('3',64));
 for i in 1..5 loop select * into item from public.verify_assistant_access('wrong-fixture',repeat('1',64));end loop;
 perform pg_temp.audit_access_assert(not item.success and item.status_message='blocked','existing five-attempt device limit remains active');
 insert into public.portal_access_limits(key,window_start,attempts) values('expert-login-global',now(),120)
 on conflict(key) do update set window_start=excluded.window_start,attempts=excluded.attempts;
 select * into item from public.verify_assistant_access('QA-audit-only-secret',repeat('2',64));
 perform pg_temp.audit_access_assert(not item.success and item.status_message='blocked' and item.blocked_until>now(),'rotated device cannot bypass the shared server limit');
 update public.portal_access_limits set window_start=now()-interval '61 seconds' where key='expert-login-global';
 select * into item from public.verify_assistant_access('QA-audit-only-secret',repeat('2',64));
 perform pg_temp.audit_access_assert(item.success and public.validate_assistant_access(item.access_token),'short global window recovers automatically and remembered sessions still work');
 select * into item from public.verify_assistant_access(repeat('x',129),repeat('3',64));
 perform pg_temp.audit_access_assert(not item.success and item.status_message='invalid-password','oversized passwords fail before bcrypt');
 insert into public.assistant_access_sessions(token_hash,password_version,expires_at)
 select encode(extensions.digest(expired_token,'sha256'),'hex'),password_version,now()-interval '1 minute' from public.assistant_access_config where id=1;
 perform pg_temp.audit_access_assert(not public.validate_assistant_access(expired_token) and not public.portal_schedule_read_allowed(expired_token),'expired remembered-token validation and published-read gate agree');
 perform pg_temp.audit_access_assert(not public.validate_assistant_access('malformed'),'malformed remembered token is denied');
 perform pg_temp.audit_access_assert(not public.portal_passkey_gate('invalid'),'passkey gate rejects untrusted hash formats');
 for i in 1..120 loop if public.portal_passkey_gate(repeat('4',64)) then allowed_count:=allowed_count+1;end if;end loop;
 perform pg_temp.audit_access_assert(allowed_count=120,'passkey allows its shared-network request window');
 perform pg_temp.audit_access_assert(not public.portal_passkey_gate(repeat('4',64)),'passkey per-IP burst limit blocks further challenge creation');
 update public.portal_access_limits set attempts=600,window_start=now() where key='passkey-global';
 perform pg_temp.audit_access_assert(not public.portal_passkey_gate(repeat('5',64)),'passkey global burst limit also covers rotated network identities');
 perform pg_temp.audit_access_assert(not has_function_privilege('anon','public.portal_passkey_gate(text)','execute') and not has_function_privilege('authenticated','public.portal_passkey_gate(text)','execute') and has_function_privilege('service_role','public.portal_passkey_gate(text)','execute'),'passkey admission RPC is Edge-only');

 -- Append synthetic identities without altering any existing staff account or schedule.
 select payload into current_payload from public.portal_state where id=1;
 current_payload:=jsonb_set(current_payload,'{plannerState,assistants}',coalesce(current_payload#>'{plannerState,assistants}','[]')||'["QA Audit Full","QA Audit User","QA Audit Duty"]'::jsonb);
 current_payload:=jsonb_set(current_payload,'{plannerState,assistantRegistry}',coalesce(current_payload#>'{plannerState,assistantRegistry}','{}')||
   '{"qa-audit-full":{"name":"QA Audit Full","dutyEnabled":true},"qa-audit-user":{"name":"QA Audit User","dutyEnabled":true,"dailyExcluded":true},"qa-audit-duty":{"name":"QA Audit Duty","dutyEnabled":true}}'::jsonb);
 update public.portal_state set payload=current_payload,updated_at=clock_timestamp() where id=1;
 insert into public.portal_accounts(id,name,pin_hash,must_change_password,permissions) values
 ('qa-audit-full','QA Audit Full','fixture-only',false,'{"full":true,"library":false,"daily":false,"duty":false}'),
 ('qa-audit-user','QA Audit User','fixture-only',false,'{"full":false,"library":false,"daily":false,"duty":false}'),
 ('qa-audit-duty','QA Audit Duty','fixture-only',false,'{"full":false,"library":false,"daily":false,"duty":true}');
 insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at) values
 (encode(extensions.digest(full_token,'sha256'),'hex'),'qa-audit-full',1,now()+interval '1 hour'),
 (encode(extensions.digest(user_token,'sha256'),'hex'),'qa-audit-user',1,now()+interval '1 hour'),
 (encode(extensions.digest(duty_token,'sha256'),'hex'),'qa-audit-duty',1,now()+interval '1 hour');
 update public.portal_accounts set pin_hash=extensions.crypt('2468',extensions.gen_salt('bf',4)) where id='qa-audit-user';
 delete from public.portal_access_limits where key in ('global-login','account-short:qa-audit-user','account-day:qa-audit-user');
 insert into public.portal_access_limits(key,window_start,attempts) values('ip:'||repeat('a',64),now(),60)
 on conflict(key) do update set window_start=excluded.window_start,attempts=excluded.attempts;
 saved:=public.portal_pin_login('qa-audit-user','2468',repeat('a',64));
 perform pg_temp.audit_access_assert(saved ? 'token','shared hospital network can exceed sixty legitimate personal sign-ins per hour');
 select payload,updated_at into current_payload,revision from public.portal_state where id=1;
 input_payload:=current_payload#-'{plannerState,assistantRegistry,qa-audit-user,dailyExcluded}';
 input_payload:=jsonb_set(input_payload,'{plannerState,weekStartISO}','"2030-02-04"'::jsonb,true);
 saved:=public.portal_save_state(input_payload,revision,'qa-authoritative-response',full_token);
 select payload into actual from public.portal_state where id=1;
 perform pg_temp.audit_access_assert(actual#>'{plannerState,assistantRegistry,qa-audit-user,dailyExcluded}'='true'::jsonb,'old-window write keeps existing daily exclusion');
 perform pg_temp.audit_access_assert(saved->'payload'=actual,'save RPC returns trigger-normalized authoritative payload');
 perform pg_temp.audit_access_assert(saved#>'{payload,plannerState,assistantRegistry,qa-audit-user,dailyExcluded}'='true'::jsonb,'saved UI response includes the preserved exclusion');
 pref:=public.portal_duty_preferences_submit(month_value,array[(month_value||'-05')::date],'{}','Audit preference',null,user_token);

 -- Simulate a revocation while a write waits for its target lock. The first permission
 -- check passes and every subsequent check fails, without revoking a real account.
 permission_definition:=pg_get_functiondef('public.portal_has_permission(text,text)'::regprocedure);
 execute $permission$create or replace function public.portal_has_permission(p_permission text,p_token text default null)
 returns boolean language plpgsql security definer set search_path=pg_catalog,public as $fn$
 declare calls integer:=coalesce(nullif(current_setting('qa.audit_permission_calls',true),''),'0')::integer+1;
 begin perform set_config('qa.audit_permission_calls',calls::text,true);return calls=1;end;$fn$;$permission$;
 perform set_config('qa.audit_permission_calls','0',true);
 begin perform public.portal_set_permissions('qa-audit-user','{"full":true,"library":false,"daily":false,"duty":false}',full_token);raise exception 'revoked grant accepted';exception when insufficient_privilege then perform pg_temp.audit_access_assert(true,'permission grant rechecks authority after target lock');end;
 perform set_config('qa.audit_permission_calls','0',true);
 begin perform public.portal_reset_pin('qa-audit-user',full_token);raise exception 'revoked reset accepted';exception when insufficient_privilege then perform pg_temp.audit_access_assert(true,'PIN reset rechecks authority after target lock');end;
 perform set_config('qa.audit_permission_calls','0',true);
 begin perform public.portal_provision_accounts(full_token);raise exception 'revoked provision accepted';exception when insufficient_privilege then perform pg_temp.audit_access_assert(true,'provisioning rechecks authority after serialization lock');end;
 perform set_config('qa.audit_permission_calls','0',true);
 begin perform public.portal_duty_preferences_review((pref->>'id')::uuid,'approve','',1,duty_token);raise exception 'revoked review accepted';exception when insufficient_privilege then perform pg_temp.audit_access_assert(true,'preference review rechecks authority after write locks');end;
 perform set_config('qa.audit_permission_calls','0',true);
 begin perform public.portal_duty_preferences_finalize(month_value,'unused-preview',true,duty_token);raise exception 'revoked finalize accepted';exception when insufficient_privilege then perform pg_temp.audit_access_assert(true,'preference finalization rechecks authority before computing transfer');end;
 execute permission_definition;

 -- The personal submission path uses identity instead of a manager permission.
 actor_definition:=pg_get_functiondef('public.portal_actor(text)'::regprocedure);
 perform set_config('qa.audit_actor_calls','0',true);
 execute $actor$create or replace function public.portal_actor(p_token text default null)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $fn$
 declare calls integer:=coalesce(nullif(current_setting('qa.audit_actor_calls',true),''),'0')::integer+1;
 begin perform set_config('qa.audit_actor_calls',calls::text,true);
 return case when calls=1 then '{"id":"qa-audit-user","name":"QA Audit User","is_admin":false,"must_change_password":false,"permissions":{"full":false,"library":false,"daily":false,"duty":false}}'::jsonb else null end;end;$fn$;$actor$;
 begin perform public.portal_duty_preferences_submit(month_value,array[(month_value||'-06')::date],'{}','Changed',1,user_token);raise exception 'revoked submit accepted';exception when insufficient_privilege then perform pg_temp.audit_access_assert(true,'personal preference submission revalidates session after write locks');end;
 execute actor_definition;
 perform pg_temp.audit_access_assert((select version=1 and status='pending' from public.portal_duty_preferences where id=(pref->>'id')::uuid),'denied queued operations leave original request unchanged');
 perform pg_temp.audit_access_assert((select not (permissions->>'full')::boolean from public.portal_accounts where id='qa-audit-user'),'denied permission grant leaves target privileges unchanged');
end;
$tests$;
select count(*) assertions_passed,jsonb_agg(label) passed_cases from audit_access_checks;
rollback;
