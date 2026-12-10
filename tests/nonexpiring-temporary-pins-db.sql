-- Run after 021. Credentials, sessions, generated-PIN overrides and fixtures roll back.
begin;
create function pg_temp.nonexpiring_pin_assert(ok boolean,message text) returns void language plpgsql as $$
begin
 if not coalesce(ok,false) then raise exception 'Nonexpiring PIN assertion failed: %',message;end if;
 perform set_config('qa.nonexpiring_assertions',(coalesce(nullif(current_setting('qa.nonexpiring_assertions',true),''),'0')::integer+1)::text,true);
end;$$;
do $$ declare p jsonb; result jsonb; item jsonb; begin
 perform set_config('request.headers','{}',true);
 perform set_config('request.jwt.claim.sub',(select user_id::text from public.portal_admins limit 1),true);
 perform set_config('qa.nonexpiring_admin',current_setting('request.jwt.claim.sub'),true);
 select payload into p from public.portal_state where id=1;
 p:=jsonb_set(p,'{plannerState,assistants}','["QA Süresiz A","QA Süresiz B","QA Süresiz C"]');
 p:=jsonb_set(p,'{plannerState,assistantRegistry}','{"qa-nonexpiring-a":{"name":"QA Süresiz A","dutyEnabled":false},"qa-nonexpiring-b":{"name":"QA Süresiz B","dutyEnabled":false},"qa-nonexpiring-c":{"name":"QA Süresiz C","dutyEnabled":false}}');
 update public.portal_state set payload=p where id=1;
 result:=public.portal_provision_accounts();
 perform pg_temp.nonexpiring_pin_assert(jsonb_array_length(result->'credentials')=3,'three temporary accounts provisioned');
 perform pg_temp.nonexpiring_pin_assert((select bool_and(temporary_expires_at is null and must_change_password) from public.portal_accounts where id like 'qa-nonexpiring-%'),'all newly provisioned PINs have no deadline and require change');
 for item in select value from jsonb_array_elements(result->'credentials') loop
  perform set_config('qa.nonexpiring_pin_'||right(item->>'id',1),item->>'temporaryPin',true);
 end loop;
 perform public.portal_set_permissions('qa-nonexpiring-a','{"full":true,"library":true,"daily":true,"duty":true}');
 -- Legacy expiry metadata must have no effect, even for a PIN issued months ago.
 update public.portal_accounts set temporary_expires_at=now()-interval '60 days',created_at=now()-interval '90 days' where id in ('qa-nonexpiring-a','qa-nonexpiring-c');
 perform set_config('request.jwt.claim.sub','',true);
 delete from public.portal_access_limits;
 result:=public.portal_pin_login('qa-nonexpiring-a',current_setting('qa.nonexpiring_pin_a'),repeat('a',64));
 perform pg_temp.nonexpiring_pin_assert(result ? 'token' and (result#>>'{actor,must_change_password}')::boolean,'months-old initial PIN logs in and still forces first change');
 perform set_config('qa.nonexpiring_initial_token',result->>'token',true);
 perform pg_temp.nonexpiring_pin_assert((select expires_at=now()+interval '30 minutes' from public.portal_personal_sessions where account_id='qa-nonexpiring-a'),'first-change session remains exactly thirty minutes');
 perform pg_temp.nonexpiring_pin_assert(not public.portal_schedule_read_allowed(result->>'token') and not public.portal_has_permission('full',result->>'token'),'temporary full account cannot bypass mandatory change');
 update public.portal_personal_sessions set expires_at=now()-interval '1 second' where account_id='qa-nonexpiring-a';
 perform pg_temp.nonexpiring_pin_assert(public.portal_actor(current_setting('qa.nonexpiring_initial_token')) is null,'expired authentication session remains rejected');
 result:=public.portal_pin_login('qa-nonexpiring-a',current_setting('qa.nonexpiring_pin_a'),repeat('a',64));
 perform pg_temp.nonexpiring_pin_assert(result ? 'token','same initial PIN can open a fresh change session after session expiry');
 perform set_config('qa.nonexpiring_initial_token',result->>'token',true);
 perform set_config('qa.nonexpiring_permanent_pin',case when current_setting('qa.nonexpiring_pin_a')='6789' then '6790' else '6789' end,true);
 result:=public.portal_change_pin(current_setting('qa.nonexpiring_permanent_pin'),result->>'token');
 perform set_config('qa.nonexpiring_permanent_token',result->>'token',true);
 perform pg_temp.nonexpiring_pin_assert(not (result#>>'{actor,must_change_password}')::boolean,'choosing personal PIN ends first-change requirement');
 perform pg_temp.nonexpiring_pin_assert(public.portal_actor(current_setting('qa.nonexpiring_initial_token')) is null,'change revokes temporary session');
 perform pg_temp.nonexpiring_pin_assert((select expires_at=now()+interval '30 days' from public.portal_personal_sessions where account_id='qa-nonexpiring-a'),'regular authentication session remains thirty days');
 perform pg_temp.nonexpiring_pin_assert((select temporary_expires_at is null and temporary_pin_fingerprint is null and pin_hash like '$2a$12$%' from public.portal_accounts where id='qa-nonexpiring-a'),'permanent PIN retains bcrypt12 without temporary fingerprint');
 perform set_config('request.jwt.claim.sub',current_setting('qa.nonexpiring_admin'),true);
 result:=public.portal_reset_pin('qa-nonexpiring-a');
 perform set_config('qa.nonexpiring_reset_pin',result->>'temporaryPin',true);
 perform pg_temp.nonexpiring_pin_assert((select temporary_expires_at is null and must_change_password from public.portal_accounts where id='qa-nonexpiring-a'),'reset PIN also has no expiry and requires change');
 perform pg_temp.nonexpiring_pin_assert(public.portal_actor(current_setting('qa.nonexpiring_permanent_token')) is null,'reset still revokes all earlier sessions');
 perform pg_temp.nonexpiring_pin_assert((select (permissions->>'full')::boolean from public.portal_accounts where id='qa-nonexpiring-a'),'reset preserves granted permissions');
 perform set_config('request.jwt.claim.sub','',true);
 result:=public.portal_pin_login('qa-nonexpiring-a',current_setting('qa.nonexpiring_reset_pin'),repeat('a',64));
 perform pg_temp.nonexpiring_pin_assert(result ? 'token' and (result#>>'{actor,must_change_password}')::boolean,'reset PIN with NULL deadline authenticates');
end;$$;

-- Deterministic collision checks include both NULL and already-past legacy timestamps.
do $$ declare free_pin text; candidate_number integer:=7000; original_generator text; begin
 loop
  free_pin:=lpad(candidate_number::text,4,'0');candidate_number:=candidate_number+1;
  exit when free_pin not in(current_setting('qa.nonexpiring_pin_b'),current_setting('qa.nonexpiring_pin_c'),current_setting('qa.nonexpiring_reset_pin'));
 end loop;
 perform set_config('qa.nonexpiring_free_pin',free_pin,true);
 perform set_config('qa.nonexpiring_calls','0',true);
 original_generator:=pg_get_functiondef('public.portal_random_pin()'::regprocedure);
 execute $def$create or replace function public.portal_random_pin() returns text language plpgsql volatile set search_path=pg_catalog as $fn$
 declare calls integer:=current_setting('qa.nonexpiring_calls')::integer+1;
 begin
  perform set_config('qa.nonexpiring_calls',calls::text,true);
  return case when calls=1 then current_setting('qa.nonexpiring_pin_b') when calls=2 then current_setting('qa.nonexpiring_pin_c') else current_setting('qa.nonexpiring_free_pin') end;
 end;$fn$;$def$;
 perform pg_temp.nonexpiring_pin_assert(public.portal_next_temporary_pin()=free_pin,'indexed generator skips both NULL-expiry and past-expiry temporary credentials');
 perform pg_temp.nonexpiring_pin_assert(current_setting('qa.nonexpiring_calls')::integer=3,'indexed collision cases were exercised');
 update public.portal_accounts set temporary_pin_fingerprint=null where id in ('qa-nonexpiring-b','qa-nonexpiring-c');
 perform set_config('qa.nonexpiring_calls','0',true);
 perform pg_temp.nonexpiring_pin_assert(public.portal_next_temporary_pin()=free_pin,'legacy bcrypt fallback also skips NULL-expiry and past-expiry credentials');
 perform pg_temp.nonexpiring_pin_assert(current_setting('qa.nonexpiring_calls')::integer=3,'legacy collision cases were exercised');
 execute original_generator;
end;$$;
set local role anon;
do $$ begin
 begin perform public.portal_pin_login('qa-nonexpiring-a','1234',repeat('a',64));raise exception 'anon bypassed Edge';exception when insufficient_privilege then perform pg_temp.nonexpiring_pin_assert(true,'browser cannot directly call login');end;
 begin perform public.portal_next_temporary_pin();raise exception 'anon accessed generator';exception when insufficient_privilege then perform pg_temp.nonexpiring_pin_assert(true,'browser cannot access generator');end;
end;$$;
reset role;
select current_setting('qa.nonexpiring_assertions')::integer as nonexpiring_pin_assertions;
rollback;
