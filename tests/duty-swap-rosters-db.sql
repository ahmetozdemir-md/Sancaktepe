-- Apply 023 first. All synthetic accounts, reads, roster edits and requests roll back.
begin;
create temp table duty_swap_roster_test_results(label text);
create function pg_temp.swap_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Duty swap roster assertion: %',label; end if; insert into pg_temp.duty_swap_roster_test_results values(label); end;
$$;
do $tests$
declare
 d1 date:=(clock_timestamp() at time zone 'Europe/Istanbul')::date+10;d2 date:=d1+5;d3 date:=d1+10;
 t1 text:=repeat('a',64);t2 text:=repeat('b',64);t3 text:=repeat('c',64);tf text:=repeat('d',64);tl text:=repeat('e',64);
 p jsonb;draft jsonb;r jsonb;r2 jsonb;prev jsonb;result jsonb;bad jsonb;before_p jsonb;before_d jsonb;
 days jsonb; listed jsonb; expected_dates jsonb; before_requests jsonb;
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

 -- Include every published colleague, even an unregistered historical name; do not infer
 -- teams from the account picker or from the separate planner's unpublished draft.
 p:=jsonb_set(p,array['plannerState','dutyRoster',d1::text],p#>array['plannerState','dutyRoster',d1::text]||jsonb_build_array(
   jsonb_build_object('name','QA C','site','Çekmeköy'),jsonb_build_object('name','QA historical','site','Sancaktepe')),false);
 p:=jsonb_set(p,'{plannerState,specialistDutyRoster}',jsonb_build_object(d1::text,jsonb_build_array(jsonb_build_object('name','QA Specialist','site','Feriha C123'))),false);
 update public.portal_state set payload=p where id=1;
 r:=public.portal_duty_swaps_create('qa-swap-b',d1,d2,t1);v_id:=(r->>'id')::uuid;
 listed:=public.portal_duty_swaps_list(tf);
 select x into days from jsonb_array_elements(listed->'rosterDays') x where x->>'date'=d1::text;
 perform pg_temp.swap_assert(jsonb_array_length(days->'assistants')=3,'manager sees complete published team, including non-account colleagues');
 perform pg_temp.swap_assert(days#>>'{assistants,0,accountId}'='qa-swap-a' and days#>>'{assistants,0,rank}'='1','stable identity and positive numeric rank accompany each matched assistant');
 perform pg_temp.swap_assert(days#>'{assistants,2,accountId}'='null'::jsonb and days#>'{assistants,2,rank}'='null'::jsonb,'unregistered names remain visible with null identity and rank');
 perform pg_temp.swap_assert(days#>>'{assistants,1,site}'='Çekmeköy','other hospitals are included in published daily team');
 perform pg_temp.swap_assert(days#>>'{specialists,0,name}'='QA Specialist' and days#>>'{specialists,0,site}'='Feriha C123','published specialists keep their unit labels');
 perform pg_temp.swap_assert((listed->>'rosterRevision')::timestamptz=stamp,'list returns the revision belonging to its published snapshot');
 select coalesce(jsonb_agg(d order by d),'[]'::jsonb) into expected_dates from (select distinct d from jsonb_array_elements(listed->'requests') x cross join lateral(values(x->>'requester_date'),(x->>'partner_date')) ds(d)) dates;
 perform pg_temp.swap_assert((select jsonb_agg(x->>'date' order by x->>'date') from jsonb_array_elements(listed->'rosterDays') x)=expected_dates,'manager context contains only unique dates of returned requests');
 perform pg_temp.swap_assert(public.portal_duty_swaps_list(t1)->'rosterDays'='[]'::jsonb and public.portal_duty_swaps_list(t1)->'rosterRevision'='null'::jsonb,'ordinary requester receives no manager roster context');
 perform pg_temp.swap_assert(public.portal_duty_swaps_list(tl)->'rosterDays'='[]'::jsonb,'duty-only permission does not grant manager roster context');
 begin perform public.portal_duty_swaps_list(null);raise exception 'unauthorized list succeeded';exception when insufficient_privilege then null;end;
 perform pg_temp.swap_assert(true,'unauthenticated list access stays blocked');
 perform pg_temp.swap_assert(not has_function_privilege('anon','public.portal_duty_swap_roster_days(jsonb,text[])','execute') and not has_function_privilege('authenticated','public.portal_duty_swap_roster_days(jsonb,text[])','execute') and not has_function_privilege('service_role','public.portal_duty_swap_roster_days(jsonb,text[])','execute'),'pure roster helper is not directly callable by API roles');
 update public.portal_accounts set must_change_password=true where id='qa-swap-full';
 begin perform public.portal_duty_swaps_list(tf);raise exception 'forced password-change list succeeded';exception when insufficient_privilege then null;end;
 perform pg_temp.swap_assert(true,'full-permission account must complete mandatory password change');
 update public.portal_accounts set must_change_password=false where id='qa-swap-full';
 -- Same-date requests and duplicate dates render a single complete team.
 days:=public.portal_duty_swap_roster_days(p,array[d1::text,d1::text]);
 perform pg_temp.swap_assert(jsonb_array_length(days)=1 and jsonb_array_length(days#>'{0,assistants}')=3,'same-day date deduplication retains all colleagues');
 days:=public.portal_duty_swap_roster_days(p,array[(d1-100)::text]);
 perform pg_temp.swap_assert(days#>'{0,assistants}'='[]'::jsonb and days#>'{0,specialists}'='[]'::jsonb,'missing published dates are explicit empty teams');
 perform pg_temp.swap_assert(public.portal_duty_swap_roster_days(p,null)='[]'::jsonb,'no requested dates produces no roster context');
 bad:=jsonb_set(p,'{plannerState,assistantRegistry,qa-duplicate}',jsonb_build_object('name','QA A'));
 days:=public.portal_duty_swap_roster_days(bad,array[d1::text]);
 perform pg_temp.swap_assert(days#>'{0,assistants,0,accountId}'='null'::jsonb,'ambiguous normalized registry name never selects an arbitrary identity');
 bad:=jsonb_set(p,'{plannerState,assistantRegistry,qa-swap-a,name}','"  qa a  "'::jsonb);
 days:=public.portal_duty_swap_roster_days(bad,array[d1::text]);
 perform pg_temp.swap_assert(days#>>'{0,assistants,0,accountId}'='qa-swap-a','registry identity lookup uses canonical duty-name normalization');
 for bad in select jsonb_set(p,'{plannerState,assistantRanks,QA A}',x) from jsonb_array_elements('[0,-1,1.5,"1",null,99999999999999999999]'::jsonb) x loop
   days:=public.portal_duty_swap_roster_days(bad,array[d1::text]);
   perform pg_temp.swap_assert(days#>'{0,assistants,0,rank}'='null'::jsonb,'invalid, nonnumeric or unsupported rank safely becomes null');
 end loop;
 r:=public.portal_duty_swaps_respond(v_id,'accept','',t2);
 before_p:=(select payload from public.portal_state where id=1);before_d:=(select state from public.duty_planner_state where id=1);
 select jsonb_agg(to_jsonb(s) order by s.id) into before_requests from public.portal_duty_swaps s;
 prev:=public.portal_duty_swaps_preview(v_id,tf);
 perform pg_temp.swap_assert(jsonb_array_length(prev->'rosterDays')=2,'approval preview includes both affected published days');
 perform pg_temp.swap_assert(prev#>>'{rosterDays,0,assistants,0,name}'='QA A' and prev#>>'{duties,0,after}'='QA B','preview separates current published team from proposed replacement');
 perform pg_temp.swap_assert((prev->>'portalRevision')::timestamptz=stamp,'preview roster belongs to the revision used for approval checks');
 perform pg_temp.swap_assert((select payload=before_p from public.portal_state where id=1) and (select state=before_d from public.duty_planner_state where id=1) and (select jsonb_agg(to_jsonb(s) order by s.id)=before_requests from public.portal_duty_swaps s),'list and preview do not mutate rosters or requests');
 begin perform public.portal_duty_swaps_preview(v_id,tl);raise exception 'limited actor read manager preview';exception when insufficient_privilege then null;end;
 perform pg_temp.swap_assert(true,'limited role cannot access full approval preview');
 -- Simulate a past request without permitting an actual past-date swap.
 update public.portal_duty_swaps set requester_date=d1-100,partner_date=d2-100,status='approved' where id=v_id;
 p:=jsonb_set(p,array['plannerState','dutyRoster',(d1-100)::text],jsonb_build_array(jsonb_build_object('name','QA historical','site','Sancaktepe')),true);
 update public.portal_state set payload=p,updated_at=stamp+interval '1 second' where id=1;
 listed:=public.portal_duty_swaps_list(tf);
 perform pg_temp.swap_assert(exists(select 1 from jsonb_array_elements(listed->'rosterDays') x where x->>'date'=(d1-100)::text and x#>>'{assistants,0,name}'='QA historical'),'history roster context does not filter out past dates');
 perform pg_temp.swap_assert((listed->>'rosterRevision')::timestamptz=stamp+interval '1 second','fresh list reflects new published revision');
 -- Native admin follows the same manager route without a personal token.
 select user_id into v_id2 from public.portal_admins limit 1;
 if v_id2 is not null then
   perform set_config('request.jwt.claim.sub',v_id2::text,true);
   perform set_config('request.jwt.claims',jsonb_build_object('sub',v_id2::text,'role','authenticated')::text,true);
   listed:=public.portal_duty_swaps_list(null);
   perform pg_temp.swap_assert((listed->>'canApprove')::boolean and jsonb_array_length(listed->'rosterDays')>0,'native admin receives full published roster context');
 end if;
end;
$tests$;
select count(*) assertions_passed,jsonb_agg(label) passed_cases from pg_temp.duty_swap_roster_test_results;
rollback;
select true synthetic_changes_rolled_back;
