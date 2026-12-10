-- After 022. All account/message/workflow fixtures and receipts are rolled back.
begin;
create function pg_temp.notification_assert(ok boolean,message text) returns void language plpgsql as $$
begin
 if not coalesce(ok,false) then raise exception 'Notification assertion failed: %',message;end if;
 perform set_config('qa.notification_assertions',(coalesce(nullif(current_setting('qa.notification_assertions',true),''),'0')::integer+1)::text,true);
end;$$;
do $$ declare p jsonb; id text; token text; result jsonb; message_id uuid:=gen_random_uuid(); begin
 perform set_config('request.headers','{}',true);
 perform set_config('request.jwt.claim.sub',(select user_id::text from public.portal_admins limit 1),true);
 perform set_config('qa.notification_admin',current_setting('request.jwt.claim.sub'),true);
 select payload into p from public.portal_state where public.portal_state.id=1;
 p:=jsonb_set(p,'{plannerState,assistants}','["QA Bildirim A","QA Bildirim B","QA Bildirim C","QA Bildirim D"]');
 p:=jsonb_set(p,'{plannerState,assistantRegistry}','{"qa-notify-a":{"name":"QA Bildirim A","dutyEnabled":true},"qa-notify-b":{"name":"QA Bildirim B","dutyEnabled":true},"qa-notify-c":{"name":"QA Bildirim C","dutyEnabled":true},"qa-notify-d":{"name":"QA Bildirim D","dutyEnabled":true},"qa-notify-archived":{"name":"QA Arşiv","dutyEnabled":false,"archived":true}}');
 p:=jsonb_set(p,'{plannerState,assistantRanks}','{"QA Bildirim A":1,"QA Bildirim B":1,"QA Bildirim C":2,"QA Bildirim D":3}');
 update public.portal_state set payload=p where public.portal_state.id=1;
 foreach id in array array['qa-notify-a','qa-notify-b','qa-notify-c','qa-notify-d'] loop
  insert into public.portal_accounts(id,name,pin_hash,must_change_password,permissions)
  values(id,p#>>array['plannerState','assistantRegistry',id,'name'],extensions.crypt('5566',extensions.gen_salt('bf',4)),id='qa-notify-c',
   jsonb_build_object('full',id in ('qa-notify-b','qa-notify-c'),'library',false,'daily',false,'duty',false));
  token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at) values(encode(extensions.digest(token,'sha256'),'hex'),id,1,now()+interval '1 hour');
  perform set_config('qa.notification_token_'||right(id,1),token,true);
 end loop;
 result:=public.portal_notification_targets();
 perform pg_temp.notification_assert(jsonb_array_length(result->'assistants')=4,'only four active personal accounts are selectable');
 perform pg_temp.notification_assert(result#>'{ranks,0}'='{"rank":1,"count":2}'::jsonb,'rank group counts match current names');
 result:=public.portal_send_notification('Önemli bilgi',E'İlk satır.\nİkinci satır.',array[1,3,1],array['qa-notify-a','qa-notify-d','qa-notify-d'],message_id);
 perform pg_temp.notification_assert((result->>'recipientCount')::integer=3,'rank and explicit recipients form a deduplicated union');
 perform set_config('qa.notification_message',message_id::text,true);
 result:=public.portal_send_notification('Önemli bilgi',E'İlk satır.\nİkinci satır.',array[3,1],array['qa-notify-d','qa-notify-a'],message_id);
 perform pg_temp.notification_assert((result->>'recipientCount')::integer=3 and (select count(*)=1 from public.portal_messages where public.portal_messages.id=message_id),'same request retry is idempotent');
 begin perform public.portal_send_notification('Başka başlık','İçerik',array[1],array['qa-notify-a'],message_id);raise exception 'request id reused for changed content';exception when invalid_parameter_value then perform pg_temp.notification_assert(true,'changed payload cannot reuse idempotency key');end;
 begin perform public.portal_send_notification('','İçerik',array[1],'{}',gen_random_uuid());raise exception 'empty title accepted';exception when invalid_parameter_value then perform pg_temp.notification_assert(true,'empty title rejected');end;
 begin perform public.portal_send_notification('Başlık',repeat('x',4001),array[1],'{}',gen_random_uuid());raise exception 'oversized body accepted';exception when invalid_parameter_value then perform pg_temp.notification_assert(true,'oversized body rejected');end;
 begin perform public.portal_send_notification('Başlık','İçerik','{}',array['qa-missing'],gen_random_uuid());raise exception 'invalid person accepted';exception when invalid_parameter_value then perform pg_temp.notification_assert(true,'inactive or unknown recipient rejected');end;
 begin perform public.portal_send_notification('Başlık','İçerik',array[99],'{}',gen_random_uuid());raise exception 'invalid rank accepted';exception when invalid_parameter_value then perform pg_temp.notification_assert(true,'empty obsolete rank rejected');end;
 result:=public.portal_notifications();
 perform pg_temp.notification_assert(not exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=message_id::text),'sender is not implicitly a recipient');
 result:=public.portal_sent_notifications();
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=message_id::text and (value->>'recipientCount')::integer=3),'native admin sees sent history');
 -- Changing group membership does not change old recipients.
 p:=jsonb_set(p,'{plannerState,assistantRanks,QA Bildirim A}','2');
 p:=jsonb_set(p,'{plannerState,assistantRanks,QA Bildirim C}','1');
 update public.portal_state set payload=p where public.portal_state.id=1;
 update public.portal_accounts set must_change_password=false where public.portal_accounts.id='qa-notify-c';
 result:=public.portal_notifications(current_setting('qa.notification_token_c'));
 perform pg_temp.notification_assert(not exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=message_id::text),'new rank member does not receive old message');
 begin perform public.portal_notification_action('message',message_id,'read',current_setting('qa.notification_token_c'));raise exception 'unaddressed recipient marked message read';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'even a full actor cannot mark another recipient message read');end;
 result:=public.portal_notifications(current_setting('qa.notification_token_a'));
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=message_id::text),'original recipient retains message after rank change');
 update public.portal_accounts set enabled=false where public.portal_accounts.id='qa-notify-d';
 perform set_config('qa.notification_before_rejected_send',(select count(*)::text from public.portal_messages),true);
 begin perform public.portal_send_notification('Pasif alıcı','İçerik','{}',array['qa-notify-d'],gen_random_uuid());raise exception 'disabled recipient selected';exception when invalid_parameter_value then perform pg_temp.notification_assert(true,'disabled recipient rejected');end;
 perform pg_temp.notification_assert((select count(*) from public.portal_messages)=current_setting('qa.notification_before_rejected_send')::integer,'rejected recipient selection leaves no partial message');
 update public.portal_accounts set enabled=true where public.portal_accounts.id='qa-notify-d';

 update public.portal_accounts set must_change_password=true where public.portal_accounts.id='qa-notify-c';
end;$$;

set local role anon;
do $$ declare result jsonb; message_id uuid:=current_setting('qa.notification_message')::uuid; begin
 perform set_config('request.jwt.claim.sub','',true);
 begin perform public.portal_notifications();raise exception 'anonymous inbox read';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'anonymous inbox denied');end;
 begin perform public.portal_notifications(current_setting('qa.notification_token_c'));raise exception 'temporary PIN inbox bypass';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'mandatory PIN change gates inbox');end;
 begin perform public.portal_notification_targets(current_setting('qa.notification_token_a'));raise exception 'ordinary target lookup';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'ordinary assistant cannot enumerate send targets');end;
 begin perform public.portal_send_notification('Başlık','İçerik',array[1],'{}',gen_random_uuid(),current_setting('qa.notification_token_a'));raise exception 'ordinary assistant sent notification';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'ordinary sender denied');end;
 begin perform public.portal_send_notification('Başlık','İçerik',array[1],'{}',gen_random_uuid(),current_setting('qa.notification_token_c'));raise exception 'temporary full assistant sent notification';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'mandatory PIN change gates full sender');end;
 begin perform public.portal_sent_notifications(current_setting('qa.notification_token_a'));raise exception 'ordinary sent history read';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'ordinary sent history denied');end;
 begin perform * from public.portal_messages;raise exception 'direct message table read';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'message table private');end;
 begin perform * from public.portal_message_recipients;raise exception 'direct recipients read';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'recipient table private');end;
 begin perform * from public.portal_notification_receipts;raise exception 'direct receipts read';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'receipt table private');end;
 begin perform public.portal_notification_audience();raise exception 'private audience helper exposed';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'private helper denied');end;
 result:=public.portal_notifications(current_setting('qa.notification_token_a'));
 perform pg_temp.notification_assert((result->>'unreadCount')::integer>=1 and exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=message_id::text and (value->>'showOnOpen')::boolean),'recipient initially gets unread popup');
 result:=public.portal_notification_action('message',message_id,'read',current_setting('qa.notification_token_a'));
 perform pg_temp.notification_assert(result->>'readAt' is not null and not (result->>'showOnOpen')::boolean,'read action immediately updates receipt');
 result:=public.portal_notifications(current_setting('qa.notification_token_a'));
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=message_id::text and value->>'readAt' is not null and not (value->>'showOnOpen')::boolean),'read persists across reload');
 result:=public.portal_notifications(current_setting('qa.notification_token_d'));
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=message_id::text and value->>'readAt' is null),'one recipient reading does not mark another read');
 result:=public.portal_notification_action('message',message_id,'later',current_setting('qa.notification_token_a'));
 perform pg_temp.notification_assert(result->>'readAt' is null and (result->>'showOnOpen')::boolean,'later leaves message unread for next app open');
 result:=public.portal_notification_targets(current_setting('qa.notification_token_b'));
 perform pg_temp.notification_assert(jsonb_array_length(result->'assistants')=4,'full personal actor can enumerate targets');
 result:=public.portal_send_notification('Tam yetkili gönderim','<img src=x onerror=alert(1)> yalnız metin','{}',array['qa-notify-d'],gen_random_uuid(),current_setting('qa.notification_token_b'));
 perform pg_temp.notification_assert((result->>'recipientCount')::integer=1,'full personal actor can send');
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(public.portal_notifications(current_setting('qa.notification_token_d'))->'items') where value->>'id'=result->>'id' and value->>'body'='<img src=x onerror=alert(1)> yalnız metin'),'message markup remains literal text for escaped client rendering');
 begin perform public.portal_send_notification('Önemli bilgi',E'İlk satır.\nİkinci satır.',array[1],array['qa-notify-d','qa-notify-a'],message_id,current_setting('qa.notification_token_b'));raise exception 'other sender reused message key';exception when invalid_parameter_value then perform pg_temp.notification_assert(true,'idempotency key is bound to sender');end;
end;$$;
reset role;

-- Workflow history uses the same inbox while read/defer never mutate its approval status.
do $$ declare duty_id uuid:=gen_random_uuid();guide_id uuid:=gen_random_uuid();hidden_guide uuid:=gen_random_uuid();result jsonb;before_status text; begin
 insert into public.portal_duty_swaps(id,requester_id,requester_name,partner_id,partner_name,requester_date,partner_date,requester_site,partner_site,requester_person_id,partner_person_id,requester_assignment_id,partner_assignment_id)
 values(duty_id,'qa-notify-d','QA Bildirim D','qa-notify-a','QA Bildirim A','2035-01-01','2035-01-03','Sancaktepe','Çekmeköy','qa-d','qa-a','qa-d-1','qa-a-3');
 insert into public.portal_library_revisions(id,entry_id,action,proposed_entry,author_id,author_name)
 values(guide_id,gen_random_uuid(),'create','{"title":"QA Bildirim Rehberi"}','qa-notify-a','QA Bildirim A'),
       (hidden_guide,gen_random_uuid(),'create','{"title":"QA Özel Rehber"}','qa-notify-d','QA Bildirim D');
 perform set_config('qa.notification_duty',duty_id::text,true);perform set_config('qa.notification_guide',guide_id::text,true);
 result:=public.portal_notifications(current_setting('qa.notification_token_a'));
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=duty_id::text and (value->>'actionRequired')::boolean),'counterparty receives actionable duty request');
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=guide_id::text and not (value->>'showOnOpen')::boolean),'own pending submission is history without popup');
 perform pg_temp.notification_assert(not exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=hidden_guide::text),'another author guide stays private');
 begin perform public.portal_notification_action('guide',hidden_guide,'read',current_setting('qa.notification_token_a'));raise exception 'unauthorized guide receipt write';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'unauthorized workflow receipt denied');end;
 result:=public.portal_notification_action('duty',duty_id,'read',current_setting('qa.notification_token_a'));
 perform pg_temp.notification_assert((select status='awaiting_partner' from public.portal_duty_swaps where id=duty_id) and exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=duty_id::text and (value->>'actionRequired')::boolean),'reading does not accept duty swap or clear its action requirement');
 result:=public.portal_notification_action('guide',guide_id,'read',current_setting('qa.notification_token_b'));
 perform pg_temp.notification_assert((select status='pending' from public.portal_library_revisions where id=guide_id) and exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=guide_id::text and (value->>'actionRequired')::boolean),'reading does not approve guide or clear action requirement');
 result:=public.portal_notification_action('guide',guide_id,'later',current_setting('qa.notification_token_b'));
 perform pg_temp.notification_assert((select status='pending' from public.portal_library_revisions where id=guide_id) and (result->>'showOnOpen')::boolean,'deferring guide preserves pending approval');
 -- Source status updates reset effective read state and remain visible as history.
 update public.portal_duty_swaps set status='awaiting_admin',updated_at=clock_timestamp() where id=duty_id;
 result:=public.portal_notifications(current_setting('qa.notification_token_b'));
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=duty_id::text and (value->>'actionRequired')::boolean),'admin receives partner-approved duty request');
 perform public.portal_notification_action('duty',duty_id,'read',current_setting('qa.notification_token_b'));
 update public.portal_duty_swaps set status='approved',updated_at=clock_timestamp(),reviewed_at=clock_timestamp() where id=duty_id;
 update public.portal_library_revisions set status='approved',reviewed_at=clock_timestamp() where id=guide_id;
 result:=public.portal_notifications(current_setting('qa.notification_token_b'));
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=duty_id::text and value->>'status'='approved' and value->>'readAt' is null and not (value->>'actionRequired')::boolean),'duty outcome is new unread history even after pending item was read');
 result:=public.portal_notifications(current_setting('qa.notification_token_a'));
 perform pg_temp.notification_assert(exists(select 1 from jsonb_array_elements(result->'items') where value->>'id'=guide_id::text and value->>'status'='approved' and (value->>'showOnOpen')::boolean),'guide author receives final outcome notification');
 -- Native admin identity has its own persistent receipts, independent of personal actors.
 perform set_config('request.jwt.claim.sub',current_setting('qa.notification_admin'),true);
 perform public.portal_notification_action('duty',duty_id,'read');
 perform pg_temp.notification_assert(exists(select 1 from public.portal_notification_receipts where actor_id='admin:'||current_setting('qa.notification_admin') and notification_id=duty_id and read_at is not null),'native admin receipt persists under admin identity');
 perform set_config('request.jwt.claim.sub','',true);
 update public.portal_accounts set permissions='{"full":false,"library":false,"daily":false,"duty":false}' where id='qa-notify-b';
 result:=public.portal_notifications(current_setting('qa.notification_token_b'));
 perform pg_temp.notification_assert(not exists(select 1 from jsonb_array_elements(result->'items') where value->>'id' in(duty_id::text,guide_id::text)),'revoked full permission hides unrelated workflow history immediately');
 begin perform public.portal_send_notification('Yetki kaldırıldı','İçerik','{}',array['qa-notify-d'],gen_random_uuid(),current_setting('qa.notification_token_b'));raise exception 'revoked full actor sent message';exception when insufficient_privilege then perform pg_temp.notification_assert(true,'revoked full actor cannot send');end;
end;$$;
do $$ declare already_sent integer; i integer; begin
 perform set_config('request.jwt.claim.sub',current_setting('qa.notification_admin'),true);
 select count(*) into already_sent from public.portal_messages where sender_id='admin:'||current_setting('qa.notification_admin') and created_at>now()-interval '1 hour';
 for i in already_sent+1..60 loop
  insert into public.portal_messages(id,sender_id,sender_name,title,body) values(gen_random_uuid(),'admin:'||current_setting('qa.notification_admin'),'Admin','QA Kota','QA');
 end loop;
 begin perform public.portal_send_notification('Kota','İçerik','{}',array['qa-notify-a'],gen_random_uuid());raise exception 'hourly send limit bypassed';exception when program_limit_exceeded then perform pg_temp.notification_assert(true,'hourly sender limit enforced');end;
end;$$;
select current_setting('qa.notification_assertions')::integer as notification_assertions;
rollback;
