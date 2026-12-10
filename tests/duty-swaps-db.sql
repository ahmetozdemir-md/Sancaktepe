-- Apply 016 and 018 first. Fixtures, state replacements and account sessions all roll back.
begin;
create temp table duty_swap_test_results(label text);
create function pg_temp.swap_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Duty swap assertion: %',label; end if; insert into pg_temp.duty_swap_test_results values(label); end;
$$;
do $tests$
declare
 d1 date:=(clock_timestamp() at time zone 'Europe/Istanbul')::date+10;d2 date:=d1+5;d3 date:=d1+10;
 t1 text:=repeat('a',64);t2 text:=repeat('b',64);t3 text:=repeat('c',64);tf text:=repeat('d',64);tl text:=repeat('e',64);
 p jsonb;draft jsonb;r jsonb;r2 jsonb;prev jsonb;result jsonb;bad jsonb;before_p jsonb;before_d jsonb;
 v_id uuid;v_id2 uuid;stamp timestamptz:=clock_timestamp(); n integer;err boolean;
begin
 perform set_config('request.jwt.claim.sub','',true);perform set_config('request.jwt.claims','{}',true);perform set_config('request.headers','{}',true);
 p:=jsonb_build_object('keepRoot','untouched','plannerState',jsonb_build_object(
   'assistants',jsonb_build_array('QA A','QA B','QA C','QA Full','QA Limited'),
   'assistantRegistry',jsonb_build_object('qa-swap-a',jsonb_build_object('name','QA A','dutyEnabled',true,'plannerPersonId','qa-pa'),'qa-swap-b',jsonb_build_object('name','QA B','dutyEnabled',true,'plannerPersonId','qa-pb'),'qa-swap-c',jsonb_build_object('name','QA C','dutyEnabled',true,'plannerPersonId','qa-pc'),'qa-swap-full',jsonb_build_object('name','QA Full','dutyEnabled',false),'qa-swap-limited',jsonb_build_object('name','QA Limited','dutyEnabled',false)),
   'assistantRanks',jsonb_build_object('QA A',1,'QA B',2,'QA C',3),
   'locations',jsonb_build_array(jsonb_build_object('id','room','name','Oda','site','Sancaktepe','kind','normal'),jsonb_build_object('id','leave','name','İzin','site','Diğer','kind','leave')),
   'manualAssignments',jsonb_build_object(to_char(d1+1,'YYYY-MM-DD'),jsonb_build_object('room',jsonb_build_array('QA B','QA C'),'leave',jsonb_build_array('QA B')),to_char(d2+1,'YYYY-MM-DD'),jsonb_build_object('room',jsonb_build_array('QA A','QA C'))),
   'dutyRoster',jsonb_build_object(to_char(d1,'YYYY-MM-DD'),jsonb_build_array(jsonb_build_object('name','QA A','site','Sancaktepe')),to_char(d2,'YYYY-MM-DD'),jsonb_build_array(jsonb_build_object('name','QA B','site','Feriha Öz')),to_char(d3,'YYYY-MM-DD'),jsonb_build_array(jsonb_build_object('name','QA C','site','Çekmeköy'))),
   'specialistDutyRoster',jsonb_build_object('preserved',true),'specialistWorkAssignments',jsonb_build_object('preserved',true),'rotatorRoster',jsonb_build_object('preserved',true)));
 draft:=jsonb_build_object('schemaVersion',1,'updatedAt',stamp,'keepDraft','untouched','people',jsonb_build_array(
   jsonb_build_object('id','qa-pa','name','QA A','groupId','qa-g1','from','2020-01-01','until',null),jsonb_build_object('id','qa-pb','name','QA B','groupId','qa-g2','from','2020-01-01','until',null),jsonb_build_object('id','qa-pc','name','QA C','groupId','qa-g3','from','2020-01-01','until',null)),
   'groups',jsonb_build_array(jsonb_build_object('id','qa-g1','order',1,'from','2020-01','until',null),jsonb_build_object('id','qa-g2','order',2,'from','2020-01','until',null),jsonb_build_object('id','qa-g3','order',3,'from','2020-01','until',null)),
   'assignments',jsonb_build_array(jsonb_build_object('id','qa-da','personId','qa-pa','date',d1,'site','Sancaktepe','overrides','[]'::jsonb),jsonb_build_object('id','qa-db','personId','qa-pb','date',d2,'site','Feriha Öz','overrides','[]'::jsonb),jsonb_build_object('id','qa-dc','personId','qa-pc','date',d3,'site','Çekmeköy','overrides','[]'::jsonb)),
   'absences','[]'::jsonb,'requests','[]'::jsonb,'rotations','[]'::jsonb,'targets','[]'::jsonb,'holidays','[]'::jsonb,'months',jsonb_build_object(to_char(d1,'YYYY-MM'),jsonb_build_object('completedAt',null),to_char(d2,'YYYY-MM'),jsonb_build_object('completedAt',null),to_char(d3,'YYYY-MM'),jsonb_build_object('completedAt',null)));
 update public.portal_state set payload=p,updated_at=stamp where id=1;
 update public.duty_planner_state set state=draft,revision=4000,updated_at=stamp where id=1;
 if not found then insert into public.duty_planner_state(id,state,revision,updated_at) values(1,draft,4000,stamp); end if;
 insert into public.portal_accounts(id,name,pin_hash,must_change_password,permissions) values
 ('qa-swap-a','QA A','test-only',false,'{"full":false,"library":false,"daily":false,"duty":false}'),
 ('qa-swap-b','QA B','test-only',false,'{"full":false,"library":false,"daily":false,"duty":false}'),
 ('qa-swap-c','QA C','test-only',false,'{"full":false,"library":false,"daily":false,"duty":false}'),
 ('qa-swap-full','QA Full','test-only',false,'{"full":true,"library":false,"daily":false,"duty":false}'),
 ('qa-swap-limited','QA Limited','test-only',false,'{"full":false,"library":false,"daily":false,"duty":true}');
 insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at) values
 (encode(extensions.digest(t1,'sha256'),'hex'),'qa-swap-a',1,now()+interval '1 hour'),(encode(extensions.digest(t2,'sha256'),'hex'),'qa-swap-b',1,now()+interval '1 hour'),(encode(extensions.digest(t3,'sha256'),'hex'),'qa-swap-c',1,now()+interval '1 hour'),(encode(extensions.digest(tf,'sha256'),'hex'),'qa-swap-full',1,now()+interval '1 hour'),(encode(extensions.digest(tl,'sha256'),'hex'),'qa-swap-limited',1,now()+interval '1 hour');
 begin perform public.portal_duty_swaps_list(null);raise exception 'unauthorized list succeeded'; exception when insufficient_privilege then null; end;
 perform pg_temp.swap_assert(true,'anonymous session cannot read swap data');
 r:=public.portal_duty_swaps_create('qa-swap-b',d1,d2,t1);v_id:=(r->>'id')::uuid;
 perform pg_temp.swap_assert(r->>'status'='awaiting_partner','new request waits for the partner');
 perform pg_temp.swap_assert((select count(*)=0 from jsonb_array_elements(public.portal_duty_swaps_list(t3)->'requests') x where x->>'id'=v_id::text),'unrelated assistant cannot see requests');
 perform pg_temp.swap_assert((select (x->>'actionRequired')::boolean from jsonb_array_elements(public.portal_duty_swaps_list(t2)->'requests') x where x->>'id'=v_id::text),'partner receives actionable notification');
 perform pg_temp.swap_assert((select not (x->>'actionRequired')::boolean from jsonb_array_elements(public.portal_duty_swaps_list(tf)->'requests') x where x->>'id'=v_id::text),'admin cannot skip partner consent');
 begin perform public.portal_duty_swaps_respond(v_id,'accept','',t1);raise exception 'requester accepted for partner';exception when insufficient_privilege then null;end;
 begin perform public.portal_duty_swaps_preview(v_id,tf);raise exception 'preview before partner accepted';exception when serialization_failure then null;end;
 perform pg_temp.swap_assert(true,'requester cannot impersonate partner and approval cannot precede consent');
 begin perform public.portal_duty_swaps_create('qa-swap-b',d1,d2,t1);raise exception 'duplicate request accepted';exception when invalid_parameter_value then null;end;
 perform pg_temp.swap_assert(true,'duplicate pending pair is rejected');
 r2:=public.portal_duty_swaps_create('qa-swap-c',d1,d3,t1);v_id2:=(r2->>'id')::uuid;
 r:=public.portal_duty_swaps_respond(v_id,'accept','',t2);
 perform pg_temp.swap_assert(r->>'status'='awaiting_admin','partner consent advances to manager approval');
 perform pg_temp.swap_assert((select (x->>'actionRequired')::boolean from jsonb_array_elements(public.portal_duty_swaps_list(tf)->'requests') x where x->>'id'=v_id::text),'manager receives pending approval notification');
 begin perform public.portal_duty_swaps_preview(v_id,tl);raise exception 'duty-only actor could approve';exception when insufficient_privilege then null;end;
 perform pg_temp.swap_assert(true,'duty-only permission cannot approve swap');
 prev:=public.portal_duty_swaps_preview(v_id,tf);
 perform pg_temp.swap_assert(jsonb_array_length(prev->'dailyChanges')=2,'preview includes both next-day normal-room removals');
 perform pg_temp.swap_assert(jsonb_array_length(prev->'warnings')>=2,'cross-site and cross-seniority swaps are allowed with warnings');
 before_p:=(select payload from public.portal_state where id=1);before_d:=(select state from public.duty_planner_state where id=1);
 begin perform public.portal_duty_swaps_approve(v_id,(prev->>'portalRevision')::timestamptz,4000,false,tf);raise exception 'unchecked preview applied';exception when invalid_parameter_value then null;end;
 begin perform public.portal_duty_swaps_approve(v_id,(prev->>'portalRevision')::timestamptz,3999,true,tf);raise exception 'stale draft preview applied';exception when serialization_failure then null;end;
 begin perform public.portal_duty_swaps_approve(v_id,(prev->>'portalRevision')::timestamptz-interval '1 second',4000,true,tf);raise exception 'stale portal preview applied';exception when serialization_failure then null;end;
 perform pg_temp.swap_assert((select payload=before_p from public.portal_state where id=1) and (select state=before_d from public.duty_planner_state where id=1),'stale and unconfirmed approvals change neither list');
 result:=public.portal_duty_swaps_approve(v_id,(prev->>'portalRevision')::timestamptz,4000,true,tf);
 perform pg_temp.swap_assert((result->>'applied')::boolean and result#>>'{request,status}'='approved','manager approval applies request');
 perform pg_temp.swap_assert((select payload#>>array['plannerState','dutyRoster',to_char(d1,'YYYY-MM-DD'),'0','name']='QA B' and payload#>>array['plannerState','dutyRoster',to_char(d2,'YYYY-MM-DD'),'0','name']='QA A' from public.portal_state where id=1),'published portal roster swaps both people');
 perform pg_temp.swap_assert((select state#>>'{assignments,0,personId}'='qa-pb' and state#>>'{assignments,1,personId}'='qa-pa' and revision=4001 from public.duty_planner_state where id=1),'separate duty planner swaps both stable assignment slots atomically');
 perform pg_temp.swap_assert((select payload#>array['plannerState','manualAssignments',to_char(d1+1,'YYYY-MM-DD'),'room']='["QA C"]'::jsonb and payload#>array['plannerState','manualAssignments',to_char(d2+1,'YYYY-MM-DD'),'room']='["QA C"]'::jsonb and payload#>array['plannerState','manualAssignments',to_char(d1+1,'YYYY-MM-DD'),'leave']='["QA B"]'::jsonb from public.portal_state where id=1),'only normal next-day work removed; leave and others remain');
 perform pg_temp.swap_assert((select payload->>'keepRoot'='untouched' and payload#>'{plannerState,specialistDutyRoster}'=p#>'{plannerState,specialistDutyRoster}' from public.portal_state where id=1) and (select state->>'keepDraft'='untouched' from public.duty_planner_state where id=1),'unrelated fields survive swap');
 perform pg_temp.swap_assert((select status='conflict' from public.portal_duty_swaps where id=v_id2),'competing request becomes stale instead of applying twice');
 perform pg_temp.swap_assert(exists(select 1 from public.portal_duty_swap_events where request_id=v_id and action='approved') and exists(select 1 from public.portal_state_history where source='duty-swap:'||v_id::text),'approval has audit and rollback snapshot');
 begin perform public.portal_duty_swaps_approve(v_id,(result->>'portalRevision')::timestamptz,4001,true,tf);raise exception 'same request approved twice';exception when serialization_failure then null;end;
 perform pg_temp.swap_assert((select revision=4001 from public.duty_planner_state where id=1),'double approval cannot change revision again');
 -- Pure plan checks operate against the original fixture and request.
 bad:=jsonb_set(draft,'{assignments}',draft->'assignments'||jsonb_build_array(jsonb_build_object('id','qa-extra','personId','qa-pa','date',d2+1,'site','Sancaktepe','overrides','[]'::jsonb)));
 begin perform public.portal_duty_swap_plan(p,bad,r);raise exception 'consecutive duty accepted';exception when invalid_parameter_value then null;end;
 perform pg_temp.swap_assert(true,'consecutive duty is rejected in rich planner');
 bad:=jsonb_set(p,array['plannerState','dutyRoster',to_char(d2+1,'YYYY-MM-DD')],jsonb_build_array(jsonb_build_object('name','QA A','site','Sancaktepe')),true);
 begin perform public.portal_duty_swap_plan(bad,draft,r);raise exception 'published-only consecutive duty accepted';exception when invalid_parameter_value then null;end;
 perform pg_temp.swap_assert(true,'published-only adjacent duty is independently rejected');
 bad:=jsonb_set(draft,'{assignments,0,site}','"Çekmeköy"'::jsonb);
 begin perform public.portal_duty_swap_plan(p,bad,r);raise exception 'drifted selected draft accepted';exception when serialization_failure then null;end;
 perform pg_temp.swap_assert(true,'drift in selected draft duty cannot silently overwrite');
 -- Restore fixtures within this transaction to exercise cancellation/rejection.
 update public.portal_state set payload=p,updated_at=clock_timestamp() where id=1;update public.duty_planner_state set state=draft where id=1;
 r:=public.portal_duty_swaps_create('qa-swap-b',d1,d2,t1);v_id:=(r->>'id')::uuid;
 r:=public.portal_duty_swaps_respond(v_id,'cancel','',t1);perform pg_temp.swap_assert(r->>'status'='cancelled','requester can cancel pending request');
 r:=public.portal_duty_swaps_create('qa-swap-b',d1,d2,t1);v_id:=(r->>'id')::uuid;
 r:=public.portal_duty_swaps_respond(v_id,'reject','Uygun değil',t2);perform pg_temp.swap_assert(r->>'status'='rejected' and r->>'review_note'='Uygun değil','partner can decline with explanation');
end;
$tests$;
select count(*) assertions_passed,jsonb_agg(label) passed_cases from pg_temp.duty_swap_test_results;
rollback;
select true synthetic_changes_rolled_back;
