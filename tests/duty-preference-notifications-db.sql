-- Run after 024 and 025. All synthetic workflow and receipt changes roll back.
begin;
create temp table duty_preference_notification_results(label text);
create function pg_temp.preference_notification_assert(ok boolean,label text) returns void language plpgsql security definer as $$
begin
  if ok is distinct from true then raise exception 'Preference notification assertion: %',label;end if;
  insert into pg_temp.duty_preference_notification_results values(label);
end;$$;

do $fixtures$
declare p jsonb; person text; token text; request_id uuid:=gen_random_uuid(); other_id uuid:=gen_random_uuid();
  guide_id uuid:=gen_random_uuid(); swap_id uuid:=gen_random_uuid(); target_month text:=to_char((clock_timestamp() at time zone 'Europe/Istanbul')::date+interval '1 month','YYYY-MM');
begin
  perform set_config('request.headers','{}',true);
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);
  perform set_config('qa.pref_notification_admin',(select user_id::text from public.portal_admins limit 1),true);
  select payload into p from public.portal_state where id=1;
  foreach person in array array['owner','other','manager','full','daily'] loop
    p:=jsonb_set(p,'{plannerState,assistants}',coalesce(p#>'{plannerState,assistants}','[]'::jsonb)||jsonb_build_array('QA Preference '||person));
    p:=jsonb_set(p,array['plannerState','assistantRegistry','qa-npref-'||person],jsonb_build_object('name','QA Preference '||person,'dutyEnabled',true));
    p:=jsonb_set(p,array['plannerState','assistantRanks','QA Preference '||person],'1'::jsonb);
  end loop;
  update public.portal_state set payload=p where id=1;
  foreach person in array array['owner','other','manager','full','daily'] loop
    insert into public.portal_accounts(id,name,pin_hash,must_change_password,permissions)
      values('qa-npref-'||person,'QA Preference '||person,'test-only',false,
      jsonb_build_object('full',person='full','library',false,'daily',person='daily','duty',person='manager'));
    token:=encode(extensions.gen_random_bytes(32),'hex');
    insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at)
      values(encode(extensions.digest(token,'sha256'),'hex'),'qa-npref-'||person,1,now()+interval '1 hour');
    perform set_config('qa.pref_notification_'||person,token,true);
  end loop;
  insert into public.portal_duty_preferences(id,account_id,account_name,month,wanted_dates,avoided_dates,note,status,version,review_note,submitted_at,updated_at)
    values(request_id,'qa-npref-owner','QA Preference owner',target_month,array[(target_month||'-03')::date],array[(target_month||'-05')::date],'Ek istek','pending',1,'',clock_timestamp(),clock_timestamp()),
          (other_id,'qa-npref-other','QA Preference other',target_month,'{}','{}','Diğer kişinin isteği','pending',1,'',clock_timestamp(),clock_timestamp());
  insert into public.portal_library_revisions(id,entry_id,action,proposed_entry,author_id,author_name)
    values(guide_id,gen_random_uuid(),'create','{"title":"QA unrelated guide"}','qa-npref-other','QA Preference other');
  insert into public.portal_duty_swaps(id,requester_id,requester_name,partner_id,partner_name,requester_date,partner_date,requester_site,partner_site,requester_person_id,partner_person_id,requester_assignment_id,partner_assignment_id)
    values(swap_id,'qa-npref-owner','QA Preference owner','qa-npref-other','QA Preference other',(target_month||'-10')::date,(target_month||'-12')::date,'Sancaktepe','Çekmeköy','qa-npref-p-a','qa-npref-p-b','qa-npref-a-1','qa-npref-b-1');
  perform set_config('qa.pref_notification_request',request_id::text,true);
  perform set_config('qa.pref_notification_other_request',other_id::text,true);
  perform set_config('qa.pref_notification_hidden_guide',guide_id::text,true);
  perform set_config('qa.pref_notification_hidden_swap',swap_id::text,true);
end;
$fixtures$;

set local role anon;
do $visibility$
declare request_id uuid:=current_setting('qa.pref_notification_request')::uuid;
  other_id uuid:=current_setting('qa.pref_notification_other_request')::uuid;
  guide_id text:=current_setting('qa.pref_notification_hidden_guide');swap_id text:=current_setting('qa.pref_notification_hidden_swap');
  result jsonb; item jsonb;
begin
  begin perform public.portal_notifications();raise exception 'anonymous inbox read succeeded';exception when insufficient_privilege then perform pg_temp.preference_notification_assert(true,'anonymous inbox stays blocked');end;
  result:=public.portal_notifications(current_setting('qa.pref_notification_owner'));
  select value into item from jsonb_array_elements(result->'items') where value->>'kind'='duty_preference' and value->>'id'=request_id::text;
  perform pg_temp.preference_notification_assert(item is not null and not (item->>'showOnOpen')::boolean and not (item->>'actionRequired')::boolean,'owner sees own pending request without an approval popup');
  perform pg_temp.preference_notification_assert(not exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=other_id::text),'ordinary owner cannot see another assistant preference');
  begin perform public.portal_notification_action('duty_preference',other_id,'read',current_setting('qa.pref_notification_owner'));raise exception 'other preference receipt succeeded';exception when insufficient_privilege then perform pg_temp.preference_notification_assert(true,'receipt write enforces preference ownership');end;
  result:=public.portal_notifications(current_setting('qa.pref_notification_manager'));
  perform pg_temp.preference_notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=request_id::text and (value->>'showOnOpen')::boolean and (value->>'actionRequired')::boolean),'duty-only manager receives actionable pending preference popup');
  perform pg_temp.preference_notification_assert(not exists(select 1 from jsonb_array_elements(result->'items') where value->>'id' in(guide_id,swap_id)),'duty-only manager does not inherit full guide or swap visibility');
  begin perform public.portal_notification_action('guide',guide_id::uuid,'read',current_setting('qa.pref_notification_manager'));raise exception 'duty manager read unrelated guide';exception when insufficient_privilege then perform pg_temp.preference_notification_assert(true,'duty-only receipt cannot read unrelated guide');end;
  begin perform public.portal_notification_action('duty',swap_id::uuid,'read',current_setting('qa.pref_notification_manager'));raise exception 'duty manager read unrelated swap';exception when insufficient_privilege then perform pg_temp.preference_notification_assert(true,'duty-only receipt cannot read unrelated swap');end;
  result:=public.portal_notifications(current_setting('qa.pref_notification_daily'));
  perform pg_temp.preference_notification_assert(not exists(select 1 from jsonb_array_elements(result->'items') where value->>'id' in(request_id::text,other_id::text)),'daily-only management does not reveal preference requests');
  result:=public.portal_notifications(current_setting('qa.pref_notification_full'));
  perform pg_temp.preference_notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=request_id::text and (value->>'actionRequired')::boolean),'full manager receives pending preferences');
  perform pg_temp.preference_notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=guide_id),'existing full guide visibility is preserved');
  begin perform public.portal_notification_items_with_preferences('qa-npref-owner',true,true);raise exception 'private projection executed';exception when insufficient_privilege then perform pg_temp.preference_notification_assert(true,'preference projection is private');end;
  begin select to_jsonb(x) into item from public.portal_notification_receipts x limit 1;raise exception 'receipt table read succeeded';exception when insufficient_privilege then perform pg_temp.preference_notification_assert(true,'receipt table remains private');end;
end;
$visibility$;
reset role;

do $receipts$
declare request_id uuid:=current_setting('qa.pref_notification_request')::uuid; before_row jsonb; result jsonb; item jsonb;
begin
  select to_jsonb(p) into before_row from public.portal_duty_preferences p where id=request_id;
  result:=public.portal_notification_action('duty_preference',request_id,'read',current_setting('qa.pref_notification_manager'));
  perform pg_temp.preference_notification_assert(result->>'readAt' is not null and not (result->>'showOnOpen')::boolean,'manager read receipt hides pending popup');
  result:=public.portal_notifications(current_setting('qa.pref_notification_manager'));
  perform pg_temp.preference_notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=request_id::text and value->>'readAt' is not null),'pending read persists on reload');
  result:=public.portal_notification_action('duty_preference',request_id,'later',current_setting('qa.pref_notification_manager'));
  perform pg_temp.preference_notification_assert(result->>'readAt' is null and (result->>'showOnOpen')::boolean,'later keeps pending manager reminder unread');
  perform pg_temp.preference_notification_assert((select to_jsonb(p)=before_row from public.portal_duty_preferences p where id=request_id),'read and later do not approve or modify preferences');
  -- Native admin has separate receipts; they do not alter the personal reviewer's receipt.
  perform set_config('request.jwt.claim.sub',current_setting('qa.pref_notification_admin'),true);
  perform public.portal_notification_action('duty_preference',request_id,'read');
  perform pg_temp.preference_notification_assert(exists(select 1 from public.portal_notification_receipts where actor_id='admin:'||current_setting('qa.pref_notification_admin') and kind='duty_preference' and notification_id=request_id and read_at is not null),'native admin uses its own persistent receipt');
  perform set_config('request.jwt.claim.sub','',true);
  perform public.portal_notification_action('duty_preference',request_id,'read',current_setting('qa.pref_notification_owner'));
  update public.portal_duty_preferences set status='approved',version=version+1,review_note='Uygundur.',reviewed_at=clock_timestamp(),reviewed_by='qa-npref-manager',updated_at=clock_timestamp() where id=request_id;
  result:=public.portal_notifications(current_setting('qa.pref_notification_owner'));
  select value into item from jsonb_array_elements(result->'items') where value->>'kind'='duty_preference' and value->>'id'=request_id::text;
  perform pg_temp.preference_notification_assert(item->>'readAt' is null and (item->>'showOnOpen')::boolean and item->>'status'='approved','approval becomes a new unread owner popup');
  perform pg_temp.preference_notification_assert(item->>'body' like '%Uygundur.%' and item->>'body' like '%kesinleştirildiğinde%','approval body carries reviewer note and pending-transfer meaning');
  perform public.portal_notification_action('duty_preference',request_id,'read',current_setting('qa.pref_notification_owner'));
  update public.portal_duty_preferences set applied_version=version,applied_at=clock_timestamp() where id=request_id;
  result:=public.portal_notifications(current_setting('qa.pref_notification_owner'));
  select value into item from jsonb_array_elements(result->'items') where value->>'id'=request_id::text and value->>'kind'='duty_preference';
  perform pg_temp.preference_notification_assert(item->>'readAt' is null and (item->>'showOnOpen')::boolean and item->>'title' like '%programa aktarıldı','transfer completion is visible even when reviewed status does not change');
  perform public.portal_notification_action('duty_preference',request_id,'read',current_setting('qa.pref_notification_owner'));
  update public.portal_duty_preferences set status='changes_requested',version=version+1,review_note='<b>Tercihlerini düzenle</b>',applied_version=null,applied_at=null,updated_at=clock_timestamp() where id=request_id;
  result:=public.portal_notifications(current_setting('qa.pref_notification_owner'));
  select value into item from jsonb_array_elements(result->'items') where value->>'id'=request_id::text and value->>'kind'='duty_preference';
  perform pg_temp.preference_notification_assert(item->>'readAt' is null and (item->>'showOnOpen')::boolean and (item->>'actionRequired')::boolean,'requested revision produces actionable owner notification');
  perform pg_temp.preference_notification_assert(item->>'body' like '%<b>Tercihlerini düzenle</b>%','review note remains literal text for escaped client rendering');
  perform public.portal_notification_action('duty_preference',request_id,'read',current_setting('qa.pref_notification_owner'));
  update public.portal_duty_preferences set status='rejected',version=version+1,review_note='Tarihleri yeniden değerlendir.',updated_at=clock_timestamp() where id=request_id;
  result:=public.portal_notifications(current_setting('qa.pref_notification_owner'));
  select value into item from jsonb_array_elements(result->'items') where value->>'id'=request_id::text and value->>'kind'='duty_preference';
  perform pg_temp.preference_notification_assert(item->>'readAt' is null and (item->>'showOnOpen')::boolean and item->>'status'='rejected' and not (item->>'actionRequired')::boolean,'rejection is a new owner popup with view/edit access');
  perform public.portal_notification_action('duty_preference',request_id,'read',current_setting('qa.pref_notification_manager'));
  update public.portal_duty_preferences set status='pending',version=version+1,review_note='',updated_at=clock_timestamp() where id=request_id;
  result:=public.portal_notifications(current_setting('qa.pref_notification_manager'));
  perform pg_temp.preference_notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=request_id::text and value->>'readAt' is null and (value->>'showOnOpen')::boolean),'resubmission resets manager reminder');
  update public.portal_accounts set permissions='{"full":false,"library":false,"daily":false,"duty":false}' where id='qa-npref-manager';
  result:=public.portal_notifications(current_setting('qa.pref_notification_manager'));
  perform pg_temp.preference_notification_assert(not exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=request_id::text),'revoked duty permission hides unrelated request immediately');
  begin perform public.portal_notification_action('duty_preference',request_id,'read',current_setting('qa.pref_notification_manager'));raise exception 'revoked reviewer read receipt succeeded';exception when insufficient_privilege then perform pg_temp.preference_notification_assert(true,'old receipt does not preserve revoked access');end;
  update public.portal_accounts set must_change_password=true where id='qa-npref-owner';
  begin perform public.portal_notifications(current_setting('qa.pref_notification_owner'));raise exception 'mandatory PIN gate bypassed';exception when insufficient_privilege then perform pg_temp.preference_notification_assert(true,'mandatory PIN change still blocks inbox');end;
  perform pg_temp.preference_notification_assert(not has_function_privilege('service_role','public.portal_notification_items_with_preferences(text,boolean,boolean)','execute'),'service role cannot directly spoof notification projection flags');
end;
$receipts$;
select count(*) assertions_passed,jsonb_agg(label) passed_cases from pg_temp.duty_preference_notification_results;
rollback;
select true synthetic_changes_rolled_back;
