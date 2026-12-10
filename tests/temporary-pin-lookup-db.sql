-- After 019. All fixtures, forced collision generators and credentials roll back.
begin;
create function pg_temp.fast_pin_assert(ok boolean,message text) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'Temporary PIN lookup assertion failed: %',message;end if;end;$$;
do $$ declare p jsonb; result jsonb; item jsonb; i integer; pin text; begin
 perform set_config('request.headers','{}',true);
 perform set_config('request.jwt.claim.sub',(select user_id::text from public.portal_admins limit 1),true);
 perform set_config('qa.fast.admin',current_setting('request.jwt.claim.sub'),true);
 select payload into p from public.portal_state where id=1;
 p:=jsonb_set(p,'{plannerState,assistants}','["QA Fast A","QA Fast B"]');
 p:=jsonb_set(p,'{plannerState,assistantRegistry}','{"qa-fast-a":{"name":"QA Fast A","dutyEnabled":false,"archived":false},"qa-fast-b":{"name":"QA Fast B","dutyEnabled":false,"archived":false}}');
 update public.portal_state set payload=p where id=1;
 result:=public.portal_provision_accounts();
 perform pg_temp.fast_pin_assert(jsonb_array_length(result->'credentials')=2,'new accounts provisioned');
 for item in select value from jsonb_array_elements(result->'credentials') loop
  perform set_config('qa.fast.pin.'||right(item->>'id',1),item->>'temporaryPin',true);
  perform pg_temp.fast_pin_assert((select temporary_pin_fingerprint=public.portal_temporary_pin_fingerprint(item->>'temporaryPin') and pin_hash like '$2a$12$%' from public.portal_accounts where id=item->>'id'),'new temporary PIN gets private lookup and bcrypt12');
 end loop;
 -- Indexed rows must never be fed through the legacy bcrypt collision scan. A deliberately
 -- non-bcrypt marker makes an accidental hash scan fail deterministically, without timing.
 for i in 1..100 loop
  pin:=lpad(i::text,4,'0');
  insert into public.portal_accounts(id,name,pin_hash,temporary_expires_at,temporary_pin_fingerprint)
  values('qa-fast-index-'||i,'QA Fast Index '||i,'not-a-bcrypt-hash',now()+interval '1 day',public.portal_temporary_pin_fingerprint(pin));
 end loop;
 perform set_config('qa.fast.original_random',pg_get_functiondef('public.portal_random_pin()'::regprocedure),true);
 perform set_config('qa.fast.calls','0',true);
 execute $def$create or replace function public.portal_random_pin() returns text language plpgsql volatile set search_path=pg_catalog as $fn$
 declare n integer:=current_setting('qa.fast.calls')::integer+1;
 begin perform set_config('qa.fast.calls',n::text,true);return case when n=1 then '0007' else '9876' end;end;$fn$;$def$;
 -- Ensure the deterministic second candidate isn't occupied by one of the two random fixtures.
 update public.portal_accounts set temporary_pin_fingerprint=null,pin_hash=extensions.crypt('5544',extensions.gen_salt('bf',4))
 where id in ('qa-fast-a','qa-fast-b');
 result:=public.portal_reset_pin('qa-fast-b');
 perform pg_temp.fast_pin_assert(result->>'temporaryPin'='9876','reset skips indexed collision and succeeds without scanning 100 bcrypt hashes');
 perform pg_temp.fast_pin_assert(current_setting('qa.fast.calls')::integer=2,'indexed collision branch exercised');
 perform pg_temp.fast_pin_assert((select temporary_pin_fingerprint=public.portal_temporary_pin_fingerprint('9876') from public.portal_accounts where id='qa-fast-b'),'reset refreshes temporary lookup');
 -- Compatibility for an old temporary row that has not yet been backfilled.
 perform set_config('qa.fast.calls','0',true);
 execute $def$create or replace function public.portal_random_pin() returns text language plpgsql volatile set search_path=pg_catalog as $fn$
 declare n integer:=current_setting('qa.fast.calls')::integer+1;
 begin perform set_config('qa.fast.calls',n::text,true);return case when n=1 then '5544' else '8765' end;end;$fn$;$def$;
 perform pg_temp.fast_pin_assert(public.portal_next_temporary_pin()='8765','legacy temporary bcrypt fallback still avoids collisions');
 perform pg_temp.fast_pin_assert(current_setting('qa.fast.calls')::integer=2,'legacy collision branch exercised');
 execute current_setting('qa.fast.original_random');
 perform set_config('request.jwt.claim.sub','',true);
 result:=public.portal_pin_login('qa-fast-b','9876',repeat('f',64));
 perform pg_temp.fast_pin_assert(result ? 'token','temporary PIN still authenticates using bcrypt');
 result:=public.portal_change_pin('6789',result->>'token');
 perform pg_temp.fast_pin_assert((select temporary_pin_fingerprint is null and pin_hash like '$2a$12$%' from public.portal_accounts where id='qa-fast-b'),'permanent PIN retains bcrypt12 and has no fast lookup');
 perform pg_temp.fast_pin_assert(not (public.portal_account_json('qa-fast-b') ? 'temporary_pin_fingerprint'),'account API never returns private lookup');
 -- A larger import is split into three-account requests without resetting completed rows.
 perform set_config('request.jwt.claim.sub',current_setting('qa.fast.admin'),true);
 select payload into p from public.portal_state where id=1;
 for i in 1..5 loop
  p:=jsonb_set(p,'{plannerState,assistants}',(p#>'{plannerState,assistants}')||jsonb_build_array('QA Fast Batch '||i));
  p:=jsonb_set(p,'{plannerState,assistantRegistry}',(p#>'{plannerState,assistantRegistry}')||
    jsonb_build_object('qa-fast-batch-'||i,jsonb_build_object('name','QA Fast Batch '||i,'dutyEnabled',false,'archived',false)));
 end loop;
 update public.portal_state set payload=p where id=1;
 result:=public.portal_provision_accounts();
 perform pg_temp.fast_pin_assert(jsonb_array_length(result->'credentials')=3 and (result->>'hasMore')::boolean,'large import returns first bounded batch and hasMore');
 result:=public.portal_provision_accounts();
 perform pg_temp.fast_pin_assert(jsonb_array_length(result->'credentials')=2 and not (result->>'hasMore')::boolean,'second batch returns only remaining credentials');
 result:=public.portal_provision_accounts();
 perform pg_temp.fast_pin_assert(jsonb_array_length(result->'credentials')=0 and not (result->>'hasMore')::boolean,'completed batches do not reset accounts');
end;$$;
set local role anon;
do $$ begin
 begin perform * from public.portal_access_private_config;raise exception 'anon read private key';exception when insufficient_privilege then null;end;
 begin perform public.portal_temporary_pin_fingerprint('1234');raise exception 'anon accessed PIN oracle';exception when insufficient_privilege then null;end;
 begin perform public.portal_next_temporary_pin();raise exception 'anon generated private PIN';exception when insufficient_privilege then null;end;
end;$$;
reset role;
set local role authenticated;
do $$ begin
 begin perform * from public.portal_access_private_config;raise exception 'authenticated read private key';exception when insufficient_privilege then null;end;
 begin perform public.portal_temporary_pin_fingerprint('1234');raise exception 'authenticated accessed PIN oracle';exception when insufficient_privilege then null;end;
end;$$;
reset role;
set local role service_role;
do $$ begin
 begin perform * from public.portal_access_private_config;raise exception 'service role read private key';exception when insufficient_privilege then null;end;
 begin perform public.portal_temporary_pin_fingerprint('1234');raise exception 'service role accessed PIN oracle';exception when insufficient_privilege then null;end;
end;$$;
reset role;
rollback;
select 'Private temporary PIN lookup, deterministic indexed collision, legacy fallback and permanent-PIN isolation passed; fixtures rolled back.' as result;
