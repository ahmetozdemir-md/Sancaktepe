-- Run after migration 024. All fixture writes and request decisions are rolled back.
begin;
create temp table duty_preference_checks(label text);
create function pg_temp.pref_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Duty preference check failed: %',label;end if;insert into pg_temp.duty_preference_checks values(label);end;$$;
do $tests$
declare
 m text:=(public.portal_duty_preference_next_months())[1];m2 text:=(public.portal_duty_preference_next_months())[2];m3 text:=(public.portal_duty_preference_next_months())[3];d1 date;d2 date;d3 date;
 a text:=repeat('a',64);b text:=repeat('b',64);manager text:=repeat('c',64);daily text:=repeat('d',64);full_token text:=repeat('e',64);
 p jsonb;draft jsonb;request_a jsonb;request_b jsonb;other_month jsonb;note_request jsonb;result jsonb;plan jsonb;old_plan jsonb;state_before jsonb;stale_state jsonb;stamp timestamptz:=clock_timestamp();rev bigint;row_id uuid;native_admin uuid;kept_note text;
begin
 d1:=(m||'-03')::date;d2:=(m||'-10')::date;d3:=(m||'-17')::date;
 perform set_config('request.jwt.claim.sub','',true);perform set_config('request.jwt.claims','{}',true);perform set_config('request.headers','{}',true);
 -- Isolate this new feature's fixtures inside this transaction, never committing.
 delete from public.portal_duty_preference_events;delete from public.portal_duty_preference_applied;delete from public.portal_duty_preference_months;delete from public.portal_duty_preferences;
 p:=jsonb_build_object('keepRoot','original','plannerState',jsonb_build_object(
  'assistants',jsonb_build_array('QA Pref A','QA Pref B','QA Pref Manager','QA Pref Daily','QA Pref Full'),
  'assistantRegistry',jsonb_build_object(
   'qa-dpref-a',jsonb_build_object('name','QA Pref A','dutyEnabled',true,'plannerPersonId','qa-dp-a'),
   'qa-dpref-b',jsonb_build_object('name','QA Pref B','dutyEnabled',true,'plannerPersonId','qa-dp-b'),
   'qa-dpref-manager',jsonb_build_object('name','QA Pref Manager','dutyEnabled',true),
   'qa-dpref-daily',jsonb_build_object('name','QA Pref Daily','dutyEnabled',true),
   'qa-dpref-full',jsonb_build_object('name','QA Pref Full','dutyEnabled',true)),
  'assistantRanks',jsonb_build_object('QA Pref A',1,'QA Pref B',2),'locations','[]'::jsonb,'manualAssignments','{}'::jsonb,'dutyRoster','{}'::jsonb));
 draft:=jsonb_build_object('schemaVersion',1,'updatedAt',stamp,'keepDraft','original',
  'people',jsonb_build_array(jsonb_build_object('id','qa-dp-a','name','QA Pref A','groupId','qa-dp-group','from','2020-01-01','until',null),jsonb_build_object('id','qa-dp-b','name','QA Pref B','groupId','qa-dp-group','from','2020-01-01','until',null)),
  'groups',jsonb_build_array(jsonb_build_object('id','qa-dp-group','order',1,'from','2020-01','until',null)),
  'assignments',jsonb_build_array(jsonb_build_object('id','qa-untouched-assignment','personId','qa-dp-a','date',d1,'site','Sancaktepe','overrides','[]'::jsonb)),
  'targets','[]'::jsonb,'absences','[]'::jsonb,'rotations','[]'::jsonb,'holidays','[]'::jsonb,
  'requests',jsonb_build_array(jsonb_build_object('id','qa-manual','personId','qa-dp-a','kind','avoid','start',d3,'end',d3,'note','Keep manual')),
  'months','{}'::jsonb);
 update public.portal_state set payload=p,updated_at=stamp where id=1;
 update public.duty_planner_state set state=draft,revision=8000,updated_at=stamp where id=1;
 if not found then insert into public.duty_planner_state(id,state,revision,updated_at) values(1,draft,8000,stamp);end if;
 insert into public.portal_accounts(id,name,pin_hash,must_change_password,permissions) values
 ('qa-dpref-a','QA Pref A','fixture-only',false,'{"full":false,"library":false,"daily":false,"duty":false}'),
 ('qa-dpref-b','QA Pref B','fixture-only',false,'{"full":false,"library":false,"daily":false,"duty":false}'),
 ('qa-dpref-manager','QA Pref Manager','fixture-only',false,'{"full":false,"library":false,"daily":false,"duty":true}'),
 ('qa-dpref-daily','QA Pref Daily','fixture-only',false,'{"full":false,"library":false,"daily":true,"duty":false}'),
 ('qa-dpref-full','QA Pref Full','fixture-only',false,'{"full":true,"library":false,"daily":false,"duty":false}');
 insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at) values
 (encode(extensions.digest(a,'sha256'),'hex'),'qa-dpref-a',1,now()+interval '1 hour'),
 (encode(extensions.digest(b,'sha256'),'hex'),'qa-dpref-b',1,now()+interval '1 hour'),
 (encode(extensions.digest(manager,'sha256'),'hex'),'qa-dpref-manager',1,now()+interval '1 hour'),
 (encode(extensions.digest(daily,'sha256'),'hex'),'qa-dpref-daily',1,now()+interval '1 hour'),
 (encode(extensions.digest(full_token,'sha256'),'hex'),'qa-dpref-full',1,now()+interval '1 hour');

 result:=public.portal_duty_preferences_list(null,null,a);
 perform pg_temp.pref_assert(jsonb_array_length(result->'nextMonths')=3 and result#>>'{nextMonths,0}'=to_char(date_trunc('month',now() at time zone 'Europe/Istanbul')+interval '1 month','YYYY-MM'),'next three months exclude current Istanbul month');
 perform pg_temp.pref_assert(result->>'canManage'='false' and result->>'canSubmit'='true','ordinary active assistant has own submission rights only');
 perform pg_temp.pref_assert(public.portal_duty_preferences_list(m,null,manager)->>'canManage'='true','duty permission grants monthly review');
 perform pg_temp.pref_assert(public.portal_duty_preferences_list(m,null,full_token)->>'canManage'='true','full permission grants monthly review');
 perform pg_temp.pref_assert(public.portal_duty_preferences_list(m,null,daily)->>'canManage'='false','daily-only permission does not grant review');
 begin perform public.portal_duty_preferences_list(m,null,null);raise exception 'anonymous accepted';exception when insufficient_privilege then perform pg_temp.pref_assert(true,'anonymous access is blocked');end;
 update public.portal_accounts set must_change_password=true where id='qa-dpref-a';
 begin perform public.portal_duty_preferences_submit(m,array[d1],array[d2],'',null,a);raise exception 'forced PIN accepted';exception when insufficient_privilege then perform pg_temp.pref_assert(true,'forced PIN change blocks submission');end;
 update public.portal_accounts set must_change_password=false where id='qa-dpref-a';
 begin perform public.portal_duty_preferences_submit(to_char(now() at time zone 'Europe/Istanbul','YYYY-MM'),array[d1],'{}','',null,a);raise exception 'current month accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'current month is not a new submission month');end;
 begin perform public.portal_duty_preferences_submit(m,array[(m2||'-03')::date],'{}','',null,a);raise exception 'cross month accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'cross-month dates are rejected');end;
 begin perform public.portal_duty_preferences_submit(m,array[d1],array[d1],'',null,a);raise exception 'overlap accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'wanted and avoided dates cannot overlap');end;
 begin perform public.portal_duty_preferences_submit(m,array[null::date],'{}','',null,a);raise exception 'null date accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'null dates are rejected');end;
 begin perform public.portal_duty_preferences_submit(m,array[d1],'{}',repeat('x',2001),null,a);raise exception 'long note accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'notes enforce length limit');end;
 begin perform public.portal_duty_preferences_submit(m,'{}','{}','   ',null,a);raise exception 'empty accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'submission requires dates or a nonempty note');end;
 request_a:=public.portal_duty_preferences_submit(m,array[d1,d1],array[d2],'A extra note',null,a);row_id:=(request_a->>'id')::uuid;
 perform pg_temp.pref_assert(request_a->>'account_id'='qa-dpref-a' and request_a->>'status'='pending' and request_a->>'version'='1','submission identity is derived from the current actor');
 perform pg_temp.pref_assert(jsonb_array_length(request_a->'wanted_dates')=1,'duplicate dates are canonicalized');
 request_b:=public.portal_duty_preferences_submit(m,array[d3],'{}','B extra note',null,b);
 perform pg_temp.pref_assert(jsonb_array_length(public.portal_duty_preferences_list(m,null,a)->'requests')=1,'ordinary user sees only own monthly request');
 perform pg_temp.pref_assert(jsonb_array_length(public.portal_duty_preferences_list(m,null,manager)->'requests')=2,'manager sees all monthly requests');
 begin perform public.portal_duty_preferences_list(null,(request_b->>'id')::uuid,a);raise exception 'other request exposed';exception when insufficient_privilege then perform pg_temp.pref_assert(true,'notification deep-link cannot expose another user request');end;
 begin perform public.portal_duty_preferences_submit(m,array[d1],'{}','',null,a);raise exception 'duplicate create accepted';exception when serialization_failure then perform pg_temp.pref_assert(true,'duplicate creation requires the existing row version');end;
 begin perform public.portal_duty_preferences_review(row_id,'approve','',1,a);raise exception 'ordinary review accepted';exception when insufficient_privilege then perform pg_temp.pref_assert(true,'ordinary user cannot approve');end;
 begin perform public.portal_duty_preferences_review(row_id,'reject','',1,manager);raise exception 'empty reject accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'rejection requires explanation');end;
 begin perform public.portal_duty_preferences_review(row_id,'request_changes','',1,manager);raise exception 'empty change request accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'revision request requires explanation');end;
 request_a:=public.portal_duty_preferences_review(row_id,'request_changes','Please adjust',1,manager);
 perform pg_temp.pref_assert(request_a->>'status'='changes_requested' and request_a->>'review_note'='Please adjust' and request_a->>'version'='2','revision decision and note persist with fresh version');
 begin perform public.portal_duty_preferences_review(row_id,'approve','',1,manager);raise exception 'stale review accepted';exception when serialization_failure then perform pg_temp.pref_assert(true,'review uses optimistic version guard');end;
 request_a:=public.portal_duty_preferences_submit(m,array[d1],array[d2],'Adjusted',2,a);
 perform pg_temp.pref_assert(request_a->>'status'='pending' and request_a->>'version'='3' and request_a->>'review_note'='','resubmission resets review and requires approval again');
 request_a:=public.portal_duty_preferences_review(row_id,'approve','Approved',3,manager);
 plan:=public.portal_duty_preferences_preview_month(m,manager);
 perform pg_temp.pref_assert(plan->>'approvedCount'='1' and plan->>'unresolvedCount'='1' and plan->>'entryCount'='2','month preview separates approved and unresolved requests');
 perform pg_temp.pref_assert(plan->>'willCreateMonth'='true' and jsonb_array_length(plan->'blockers')=0,'missing month is scheduled for automatic creation');
 begin perform public.portal_duty_preferences_finalize(m,plan->>'previewToken',false,manager);raise exception 'unresolved bypassed';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'unresolved warning requires explicit override');end;
 select state into state_before from public.duty_planner_state where id=1;
 result:=public.portal_duty_preferences_finalize(m,plan->>'previewToken',true,manager);
 perform pg_temp.pref_assert(result->>'appliedCount'='1' and result->>'skippedCount'='1','override transfers only approved requests');
 select state,revision into draft,rev from public.duty_planner_state where id=1;
 perform pg_temp.pref_assert(draft->'months' ? m and draft#>array['months',m,'completedAt']='null'::jsonb,'finalization creates target month without marking schedule complete');
 perform pg_temp.pref_assert(draft->'assignments'=state_before->'assignments' and draft->>'keepDraft'='original','transfer does not mutate scheduled duties or unrelated metadata');
 perform pg_temp.pref_assert(exists(select 1 from jsonb_array_elements(draft->'requests') x where x->>'id'='qa-manual' and x->>'note'='Keep manual'),'manual requests survive transfer');
 perform pg_temp.pref_assert((select count(*) from jsonb_array_elements(draft->'requests') x where x->>'source'='portal-duty-preference')=2,'exactly one prefer and one avoid entry are imported');
 perform pg_temp.pref_assert((select count(*) from jsonb_array_elements(draft->'requests') x where x->>'sourceAccountId'='qa-dpref-b')=0,'pending user entries never enter planner');
 perform pg_temp.pref_assert((select payload=p from public.portal_state where id=1),'published portal roster is untouched');
 perform pg_temp.pref_assert(draft#>>'{portalDutyPreferences,version}'='1','canonical source marker is returned');
 stale_state:=draft;
 plan:=public.portal_duty_preferences_preview_month(m,manager);
 result:=public.portal_duty_preferences_finalize(m,plan->>'previewToken',true,manager);
 perform pg_temp.pref_assert(result->>'changed'='false' and (result->>'plannerRevision')::bigint=rev,'repeated finalization is idempotent without duplicate entries or revision churn');

 -- Historical/other months stay independent.
 other_month:=public.portal_duty_preferences_submit(m2,array[(m2||'-05')::date],'{}','Other month',null,a);
 other_month:=public.portal_duty_preferences_review((other_month->>'id')::uuid,'approve','',(other_month->>'version')::integer,manager);
 plan:=public.portal_duty_preferences_preview_month(m2,manager);perform public.portal_duty_preferences_finalize(m2,plan->>'previewToken',false,manager);
 plan:=public.portal_duty_preferences_preview_month(m,manager);old_plan:=plan;
 request_a:=public.portal_duty_preferences_submit(m,array[d3],'{}','Changed approved request',(request_a->>'version')::integer,a);
 perform pg_temp.pref_assert(request_a->>'status'='pending' and request_a->'applied_version'='null'::jsonb,'editing an approved request clears applied status');
 select state,revision into draft,rev from public.duty_planner_state where id=1;
 perform pg_temp.pref_assert(not exists(select 1 from jsonb_array_elements(draft->'requests') x where x->>'sourceRequestId'=row_id::text),'editing immediately removes old applied preferences');
 perform pg_temp.pref_assert(exists(select 1 from jsonb_array_elements(draft->'requests') x where x->>'sourceRequestId'=other_month->>'id'),'editing one month preserves applied preferences from other months');
 perform pg_temp.pref_assert(exists(select 1 from jsonb_array_elements(draft->'requests') x where x->>'id'='qa-manual'),'editing removes no manual requests');
 perform pg_temp.pref_assert(public.portal_duty_preferences_list(m,null,manager)#>>'{finalization,stale}'='true','monthly finalization becomes stale after a user edit');
 begin perform public.portal_duty_preferences_finalize(m,old_plan->>'previewToken',true,manager);raise exception 'stale finalize accepted';exception when serialization_failure then perform pg_temp.pref_assert(true,'stale month preview cannot transfer changed requests');end;

 -- Restore an older planner copy; reserved IDs must not resurrect withdrawn preferences.
 stale_state:=jsonb_set(stale_state,array['months',m,'completedAt'],'"obsolete-completion"'::jsonb);
 stale_state:=jsonb_set(stale_state,'{months,2020-01}','{"completedAt":"unrelated-completion"}'::jsonb,true);
 result:=public.portal_save_duty_planner(stale_state,rev,manager);
 draft:=result->'state';rev:=(result->>'revision')::bigint;
 perform pg_temp.pref_assert(jsonb_typeof(draft)='object' and not exists(select 1 from jsonb_array_elements(draft->'requests') x where x->>'sourceRequestId'=row_id::text),'old backup cannot reintroduce withdrawn preferences and save returns actual state');
 perform pg_temp.pref_assert(exists(select 1 from jsonb_array_elements(draft->'requests') x where x->>'sourceRequestId'=other_month->>'id'),'old backup retains other canonical applied preferences');
 perform pg_temp.pref_assert(draft#>array['months',m,'completedAt']='null'::jsonb and draft#>>'{months,2020-01,completedAt}'='unrelated-completion','restoring changed source preferences clears only affected month completion');
 state_before:=draft;
 draft:=jsonb_set(draft,'{requests}',draft->'requests'||jsonb_build_array(
   jsonb_build_object('id','portal-pref:spoof','personId','qa-dp-a','kind','prefer','start',d1,'end',d1,'note','spoof'),
   jsonb_build_object('id','unreserved-spoof','personId','qa-dp-a','kind','prefer','start',d1,'end',d1,'note','spoof','sourceRequestId',row_id)),false);
 result:=public.portal_save_duty_planner(draft,rev,manager);draft:=result->'state';rev:=(result->>'revision')::bigint;
 perform pg_temp.pref_assert(not exists(select 1 from jsonb_array_elements(draft->'requests') x where x->>'id' in ('portal-pref:spoof','unreserved-spoof')),'reserved-prefix and sourceRequestId spoof rows are both removed');
 begin perform public.portal_save_duty_planner(jsonb_set(draft,'{people}','[]'::jsonb),rev,manager);raise exception 'dangling refs accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'canonical preferences cannot reference missing restored people');end;

 -- Source protection is on the table, not only the new wrapper.
 perform public.portal_bind_request_token(manager);
 result:=public.save_duty_planner(jsonb_set(draft,'{requests}','[]'::jsonb),rev);rev:=(result->>'revision')::bigint;
 perform pg_temp.pref_assert(exists(select 1 from public.duty_planner_state s cross join lateral jsonb_array_elements(s.state->'requests') x where x->>'sourceRequestId'=other_month->>'id'),'direct legacy save also retains canonical preferences');
 request_a:=public.portal_duty_preferences_review(row_id,'reject','Cannot accommodate',(request_a->>'version')::integer,manager);
 perform pg_temp.pref_assert(request_a->>'status'='rejected' and request_a->>'review_note'='Cannot accommodate','rejection remains visible with its note');
 plan:=public.portal_duty_preferences_preview_month(m,manager);
 perform pg_temp.pref_assert(plan->>'approvedCount'='0' and plan->>'unresolvedCount'='2','rejected and pending requests both appear as unresolved warning items');

 -- A missing or ambiguous identity blocks transfer rather than guessing a person.
 request_a:=public.portal_duty_preferences_submit(m,array[d1],'{}','Retry',(request_a->>'version')::integer,a);
 request_a:=public.portal_duty_preferences_review(row_id,'approve','',(request_a->>'version')::integer,manager);
 update public.portal_state set payload=jsonb_set(payload,'{plannerState,assistantRegistry,qa-dpref-a,plannerPersonId}','"missing-person"'::jsonb) where id=1;
 plan:=public.portal_duty_preferences_preview_month(m,manager);
 perform pg_temp.pref_assert(jsonb_array_length(plan->'blockers')=1,'unmatched stable person identity is a blocking transfer issue');
 begin perform public.portal_duty_preferences_finalize(m,plan->>'previewToken',true,manager);raise exception 'mapping blocker ignored';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'manager cannot override identity blockers');end;
 update public.portal_state set payload=p where id=1;

 -- A general request without selected dates remains visible in the planner.
 note_request:=public.portal_duty_preferences_submit(m3,'{}','{}','Please avoid consecutive weekends',null,b);
 note_request:=public.portal_duty_preferences_review((note_request->>'id')::uuid,'approve','',(note_request->>'version')::integer,manager);
 plan:=public.portal_duty_preferences_preview_month(m3,manager);
 perform pg_temp.pref_assert(plan->>'approvedCount'='1' and plan->>'entryCount'='0','note-only approval does not fabricate dated requests');
 perform public.portal_duty_preferences_finalize(m3,plan->>'previewToken',false,manager);
 select state,revision into draft,rev from public.duty_planner_state where id=1;
 perform pg_temp.pref_assert(exists(select 1 from jsonb_array_elements(draft#>'{portalDutyPreferences,notes}') x where x->>'requestId'=note_request->>'id' and x->>'note'='Please avoid consecutive weekends' and x->>'month'=m3),'approved note-only preference is visible in the canonical planner marker');
 stale_state:=jsonb_set(draft,array['months',m3,'completedAt'],'"obsolete-note-completion"'::jsonb);
 note_request:=public.portal_duty_preferences_submit(m3,'{}','{}','Updated general request',(note_request->>'version')::integer,b);
 select state,revision into draft,rev from public.duty_planner_state where id=1;
 perform pg_temp.pref_assert(not exists(select 1 from jsonb_array_elements(draft#>'{portalDutyPreferences,notes}') x where x->>'requestId'=note_request->>'id'),'editing removes an earlier applied note immediately');
 result:=public.portal_save_duty_planner(stale_state,rev,manager);draft:=result->'state';rev:=(result->>'revision')::bigint;
 perform pg_temp.pref_assert(not exists(select 1 from jsonb_array_elements(draft#>'{portalDutyPreferences,notes}') x where x->>'requestId'=note_request->>'id') and draft#>array['months',m3,'completedAt']='null'::jsonb,'old backup cannot resurrect note-only text or its completed month flag');
 note_request:=public.portal_duty_preferences_review((note_request->>'id')::uuid,'approve','',(note_request->>'version')::integer,manager);
 plan:=public.portal_duty_preferences_preview_month(m3,manager);perform public.portal_duty_preferences_finalize(m3,plan->>'previewToken',false,manager);
 select state,revision into draft,rev from public.duty_planner_state where id=1;
 perform pg_temp.pref_assert(exists(select 1 from jsonb_array_elements(draft#>'{portalDutyPreferences,notes}') x where x->>'requestId'=note_request->>'id' and x->>'note'='Updated general request' and x->>'sourceVersion'=note_request->>'version'),'review and finalization replace the note with the current approved version');
 begin perform public.portal_duty_preferences_submit('2020-01',array['2020-01-03'::date],'{}','Past',null,a);raise exception 'historical submit accepted';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'historical user submission is read-only');end;
 perform pg_temp.pref_assert(public.portal_duty_preferences_list('2020-01',null,manager)->>'canManage'='true','manager can inspect historical months');
 insert into public.portal_duty_preference_events(request_id,actor_id,action,detail)
 select row_id,'qa-dpref-a','submit','{"fixtureRateLimit":true}'::jsonb from generate_series(1,30);
 begin perform public.portal_duty_preferences_submit(m,array[d2],'{}','Too many',(request_a->>'version')::integer,a);raise exception 'rate limit bypassed';exception when invalid_parameter_value then perform pg_temp.pref_assert(true,'hourly personal submission quota is enforced');end;
 delete from public.portal_duty_preference_events where detail->>'fixtureRateLimit'='true';

 -- Table and helper access remain private, including service-role RPC exposure.
 perform pg_temp.pref_assert(not has_table_privilege('anon','public.portal_duty_preferences','select') and not has_table_privilege('authenticated','public.portal_duty_preferences','update'),'direct request table read/write is unavailable to app roles');
 perform pg_temp.pref_assert(not has_table_privilege('service_role','public.portal_duty_preference_applied','insert') and not has_function_privilege('anon','public.portal_duty_preference_transfer_plan(text)','execute'),'canonical snapshots and private transfer projection cannot be called directly');
 select user_id into native_admin from public.portal_admins limit 1;
 if native_admin is not null then
   perform set_config('request.headers','{}',true);perform set_config('request.jwt.claim.sub',native_admin::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',native_admin::text,'role','authenticated')::text,true);
   result:=public.portal_duty_preferences_list(m,null,null);
   perform pg_temp.pref_assert(result->>'canManage'='true' and result->>'canSubmit'='false','native admin can review but does not impersonate an assistant submission');
 end if;
end;
$tests$;
select count(*) assertions_passed,jsonb_agg(label) passed_cases from duty_preference_checks;
rollback;
select true all_fixture_changes_rolled_back;
