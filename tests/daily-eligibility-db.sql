-- Run after 020. All state/account/audit fixtures roll back.
begin;
create function pg_temp.daily_assert(ok boolean,message text) returns void language plpgsql as $$
begin
  if not coalesce(ok,false) then raise exception 'Daily eligibility assertion failed: %',message; end if;
  perform set_config('qa.daily_assertions',(coalesce(nullif(current_setting('qa.daily_assertions',true),''),'0')::integer+1)::text,true);
end;
$$;
do $$ declare p jsonb; begin
  perform set_config('request.headers','{}',true);
  perform set_config('request.jwt.claim.sub',(select user_id::text from public.portal_admins limit 1),true);
  perform pg_temp.daily_assert(public.is_portal_admin(),'native admin fixture');
  select payload into p from public.portal_state where id=1;
  p:=jsonb_set(p,'{plannerState,assistants}','["QA Günlük A","QA Günlük B"]');
  p:=jsonb_set(p,'{plannerState,assistantRegistry}','{"qa-daily-a":{"name":"QA Günlük A","dutyEnabled":true},"qa-daily-b":{"name":"QA Günlük B","dutyEnabled":true}}');
  p:=jsonb_set(p,'{plannerState,assistantRanks}','{"QA Günlük A":1,"QA Günlük B":2}');
  p:=jsonb_set(p,'{plannerState,manualAssignments}','{"2030-01-02":{"qa-room":["QA Günlük A"]}}');
  p:=jsonb_set(p,'{plannerState,locationOwners}','{"qa-room":["QA Günlük A"]}');
  p:=jsonb_set(p,'{plannerState,locationOwnersByMonth}','{"2030-01":{"qa-room":["QA Günlük A"],"qa-month-only":["QA Günlük A"]}}');
  p:=jsonb_set(p,'{plannerState,postDutyPoolByMonth}','{"2030-01":["QA Günlük A"]}');
  p:=jsonb_set(p,'{plannerState,dutyRoster}','{}');
  update public.portal_state set payload=p where id=1;
  perform set_config('qa.daily_before',p::text,true);
  p:=jsonb_set(p,'{plannerState,assistantRegistry,qa-daily-a,dailyExcluded}','true');
  update public.portal_state set payload=p where id=1;
  perform pg_temp.daily_assert((select payload#>'{plannerState,manualAssignments}'=current_setting('qa.daily_before')::jsonb#>'{plannerState,manualAssignments}' from public.portal_state where id=1),'exclusion preserves existing daily assignments');
end;
$$;

-- Exercise the direct admin table path as well as the personal save RPC.
set local role authenticated;
do $$ declare p jsonb; candidate jsonb; path text[]; result jsonb; begin
  select payload into p from public.portal_state where id=1;
  update public.portal_state set payload=p where id=1;
  perform pg_temp.daily_assert(true,'unchanged excluded assignments save');
  foreach path slice 1 in array array[
    array['plannerState','manualAssignments','2030-01-02','qa-other'],
    array['plannerState','locationOwnersByMonth','2030-01','qa-other']
  ] loop
    candidate:=jsonb_set(p,path,'["QA Günlük A"]');
    begin
      update public.portal_state set payload=candidate where id=1;
      raise exception 'excluded new daily assignment accepted';
    exception when invalid_parameter_value then perform pg_temp.daily_assert(true,'new nested daily assignment rejected'); end;
  end loop;
  foreach path slice 1 in array array[
    array['plannerState','locationOwners','qa-other'],
    array['plannerState','postDutyPoolByMonth','2030-02']
  ] loop
    candidate:=jsonb_set(p,path,'["QA Günlük A"]');
    begin
      update public.portal_state set payload=candidate where id=1;
      raise exception 'excluded new distribution assignment accepted';
    exception when invalid_parameter_value then perform pg_temp.daily_assert(true,'new distribution assignment rejected'); end;
  end loop;
  candidate:=jsonb_set(p,'{plannerState,manualAssignments,2030-01-03}','{"qa-room":["QA Günlük A"]}');
  begin
    perform public.portal_save_state(candidate,(select updated_at from public.portal_state where id=1),'qa-excluded-rpc');
    raise exception 'RPC allowed excluded daily assignment';
  exception when invalid_parameter_value then perform pg_temp.daily_assert(true,'RPC also rejects excluded daily addition'); end;
  candidate:=jsonb_set(p,'{plannerState,locationOwners,qa-month-only}','["QA Günlük A"]');
  update public.portal_state set payload=candidate where id=1;
  perform pg_temp.daily_assert(true,'existing monthly owner can be mirrored into legacy projection');
  p:=candidate;
  candidate:=jsonb_set(p,'{plannerState,locationOwnersByMonth,2030-02}','{"qa-month-only":["QA Günlük A"]}');
  begin
    update public.portal_state set payload=candidate where id=1;
    raise exception 'excluded owner copied into new month';
  exception when invalid_parameter_value then perform pg_temp.daily_assert(true,'existing owner cannot be copied into new month'); end;
  candidate:=jsonb_set(p,'{plannerState,dutyRoster,2030-01-05}','[{"name":"QA Günlük A","site":"Sancaktepe"}]');
  result:=public.portal_save_state(candidate,(select updated_at from public.portal_state where id=1),'qa-excluded-duty');
  perform pg_temp.daily_assert(result#>'{payload,plannerState,dutyRoster,2030-01-05}'=candidate#>'{plannerState,dutyRoster,2030-01-05}','excluded assistant remains eligible for duty');
  p:=result->'payload';
  candidate:=jsonb_set(p,'{plannerState,manualAssignments,2030-01-03}','{"qa-room":["QA Günlük B"]}');
  update public.portal_state set payload=candidate where id=1;
  perform pg_temp.daily_assert(true,'other eligible assistants can be added');
  p:=candidate;
  candidate:=p#-'{plannerState,assistantRegistry,qa-daily-a,dailyExcluded}';
  update public.portal_state set payload=candidate where id=1;
  perform pg_temp.daily_assert((select payload#>'{plannerState,assistantRegistry,qa-daily-a,dailyExcluded}'='true'::jsonb from public.portal_state where id=1),'older client cannot erase exclusion');
  candidate:=jsonb_set(candidate,'{plannerState,manualAssignments,2030-01-04}','{"qa-room":["QA Günlük A"]}');
  begin
    update public.portal_state set payload=candidate where id=1;
    raise exception 'legacy client bypassed daily exclusion';
  exception when invalid_parameter_value then perform pg_temp.daily_assert(true,'legacy missing flag cannot bypass new assignment check'); end;
  candidate:=jsonb_set(p,'{plannerState,assistantRegistry,qa-daily-a,dailyExcluded}','"true"');
  begin
    update public.portal_state set payload=candidate where id=1;
    raise exception 'nonboolean dailyExcluded accepted';
  exception when invalid_parameter_value then perform pg_temp.daily_assert(true,'nonboolean flag rejected'); end;
end;
$$;
reset role;

-- Renaming the same stable identity is not a new assignment; removing entries is allowed.
do $$ declare p jsonb; before_duties jsonb; begin
  select payload into p from public.portal_state where id=1;
  p:=replace(p::text,'QA Günlük A','QA Günlük Yeni')::jsonb;
  update public.portal_state set payload=p where id=1;
  perform pg_temp.daily_assert((select payload#>'{plannerState,manualAssignments,2030-01-02,qa-room}'='["QA Günlük Yeni"]'::jsonb from public.portal_state where id=1),'renaming excluded identity retains existing daily entries');
  before_duties:=p#>'{plannerState,dutyRoster}';
  p:=jsonb_set(p,'{plannerState,manualAssignments,2030-01-02,qa-room}','[]');
  update public.portal_state set payload=p where id=1;
  perform pg_temp.daily_assert((select payload#>'{plannerState,dutyRoster}'=before_duties from public.portal_state where id=1),'daily removal preserves duty roster');
  p:=jsonb_set(p,'{plannerState,assistantRegistry,qa-daily-a,dailyExcluded}','false');
  p:=jsonb_set(p,'{plannerState,manualAssignments,2030-01-04}','{"qa-room":["QA Günlük Yeni"]}');
  update public.portal_state set payload=p where id=1;
  perform pg_temp.daily_assert(true,'explicit re-inclusion permits new daily additions');
end;
$$;
select current_setting('qa.daily_assertions') as passed_daily_eligibility_assertions;
rollback;
select 'Daily exclusion, history preservation, legacy client protection, rename, duty independence and re-inclusion passed; all fixtures rolled back.' as result;
