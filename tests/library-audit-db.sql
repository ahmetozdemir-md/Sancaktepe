-- After 027. Synthetic accounts and guide metadata are rolled back, never published persistently.
begin;
create temp table guide_audit_checks(label text);
create function pg_temp.guide_audit_assert(ok boolean,label text) returns void language plpgsql security definer as $$
begin if ok is distinct from true then raise exception 'Guide audit assertion: %',label;end if;insert into pg_temp.guide_audit_checks values(label);end;$$;
create function pg_temp.audit_guide(p_title text) returns jsonb language sql as $$
 select jsonb_build_object('id',gen_random_uuid(),'title',p_title,'summary','','category','Genel','kind','reference','entry_type','content','external_url','','source_label','','source_url','','pinned',false,'is_published',false,'blocks',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'type','text','text','Synthetic text')));
$$;
do $fixtures$
declare p jsonb; person text; token text; draft jsonb; published jsonb; path text;
begin
 perform set_config('request.headers','{}',true);perform set_config('request.jwt.claim.sub','',true);perform set_config('request.jwt.claims','{}',true);
 perform set_config('qa.guide_audit_admin',(select user_id::text from public.portal_admins limit 1),true);
 select payload into p from public.portal_state where id=1;
 foreach person in array array['editor','full','reader'] loop
  p:=jsonb_set(p,'{plannerState,assistants}',coalesce(p#>'{plannerState,assistants}','[]')||jsonb_build_array('QA Guide Audit '||person));
  p:=jsonb_set(p,array['plannerState','assistantRegistry','qa-guide-audit-'||person],jsonb_build_object('name','QA Guide Audit '||person,'dutyEnabled',true));
  insert into public.portal_accounts(id,name,pin_hash,must_change_password,permissions)
   values('qa-guide-audit-'||person,'QA Guide Audit '||person,'fixture-only',false,jsonb_build_object('full',person='full','library',person='editor','daily',false,'duty',false));
  token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at) values(encode(extensions.digest(token,'sha256'),'hex'),'qa-guide-audit-'||person,1,now()+interval '1 hour');
  perform set_config('qa.guide_audit_'||person,token,true);
 end loop;
 update public.portal_state set payload=p where id=1;
 draft:=public.portal_library_save(pg_temp.audit_guide('QA audit private'),null,current_setting('qa.guide_audit_full'));
 path:=(draft->>'id')||'/'||gen_random_uuid()::text||'.png';
 insert into storage.objects(bucket_id,name) values('portal-library',path);
 perform set_config('qa.guide_audit_private_id',draft->>'id',true);perform set_config('qa.guide_audit_path',path,true);
 published:=public.portal_library_save(pg_temp.audit_guide('QA audit public')||'{"is_published":true}',null,current_setting('qa.guide_audit_full'));
 perform set_config('qa.guide_audit_public_id',published->>'id',true);
 perform pg_temp.guide_audit_assert((select file_size_limit=1048576 from storage.buckets where id='portal-library'),'bucket retains one MiB hard limit');
end;$fixtures$;

set local role authenticated;
do $rls$
declare n integer; removed integer;
begin
 perform set_config('request.jwt.claim.sub',current_setting('qa.guide_audit_admin'),true);
 perform set_config('request.headers','{}',true);
 select count(*) into n from public.portal_library_items where id=current_setting('qa.guide_audit_private_id')::uuid;
 perform pg_temp.guide_audit_assert(n=1,'native admin retains private guide read access');
 select count(*) into n from storage.objects where bucket_id='portal-library' and name=current_setting('qa.guide_audit_path');
 perform pg_temp.guide_audit_assert(n=1,'native admin retains private asset read access');
 begin insert into storage.objects(bucket_id,name) values('portal-library',gen_random_uuid()::text||'/'||gen_random_uuid()::text||'.png');raise exception 'legacy raw upload succeeded';exception when insufficient_privilege then perform pg_temp.guide_audit_assert(true,'native admin cannot bypass Edge upload validation');end;
 begin
  delete from storage.objects where bucket_id='portal-library' and name=current_setting('qa.guide_audit_path');get diagnostics removed=row_count;
  perform pg_temp.guide_audit_assert(removed=0,'native admin cannot delete assets through obsolete browser policy');
 exception when insufficient_privilege then perform pg_temp.guide_audit_assert(true,'native admin cannot delete assets through obsolete browser policy');end;
 perform set_config('request.headers',jsonb_build_object('x-portal-token',current_setting('qa.guide_audit_editor'))::text,true);
 select count(*) into n from public.portal_library_items where id=current_setting('qa.guide_audit_private_id')::uuid;
 perform pg_temp.guide_audit_assert(n=0,'limited personal token hides drafts despite remembered admin JWT');
 select count(*) into n from storage.objects where bucket_id='portal-library' and name=current_setting('qa.guide_audit_path');
 perform pg_temp.guide_audit_assert(n=0,'limited personal token hides private assets despite remembered admin JWT');
 select count(*) into n from public.portal_library_items where id=current_setting('qa.guide_audit_public_id')::uuid;
 perform pg_temp.guide_audit_assert(n=1,'published guides remain readable');
 perform set_config('request.headers','{"x-portal-token":"invalid"}',true);
 select count(*) into n from public.portal_library_items where id=current_setting('qa.guide_audit_private_id')::uuid;
 perform pg_temp.guide_audit_assert(n=0,'invalid personal token cannot fall back to native admin draft access');
 perform set_config('request.headers',jsonb_build_object('x-portal-token',current_setting('qa.guide_audit_full'))::text,true);
 select count(*) into n from public.portal_library_items where id=current_setting('qa.guide_audit_private_id')::uuid;
 perform pg_temp.guide_audit_assert(n=1,'full personal actor retains intended draft access');
end;$rls$;
reset role;

do $validation$
declare entry jsonb; block jsonb; invalid jsonb; revision jsonb;
begin
 perform set_config('request.headers','{}',true);perform set_config('request.jwt.claim.sub','',true);
 entry:=pg_temp.audit_guide('QA structure');
 for invalid in select value from jsonb_array_elements(jsonb_build_array(
  jsonb_build_object('id',gen_random_uuid(),'type','text','text',123),
  jsonb_build_object('id',gen_random_uuid(),'type','table','headers',jsonb_build_array('A'),'rows',jsonb_build_array(jsonb_build_array('B'))),
  jsonb_build_object('id',gen_random_uuid(),'type','table','caption','','headers',jsonb_build_array(' '),'rows',jsonb_build_array(jsonb_build_array('B'))),
  jsonb_build_object('id',gen_random_uuid(),'type','table','caption','','headers',jsonb_build_array('A'),'rows',jsonb_build_array(jsonb_build_array(' '))),
  jsonb_build_object('id',gen_random_uuid(),'type','section','title','Empty topic'),
  jsonb_build_object('id',gen_random_uuid(),'type','image','path',current_setting('qa.guide_audit_path'),'caption',''),
  jsonb_build_object('id',gen_random_uuid(),'type','pdf','path',current_setting('qa.guide_audit_path'),'caption','','fileName','wrong.pdf')
 )) loop
  begin
   perform public.portal_library_propose(entry||jsonb_build_object('blocks',jsonb_build_array(invalid)),null,'create',current_setting('qa.guide_audit_editor'));
   raise exception 'Malformed proposal accepted';
  exception when invalid_parameter_value then perform pg_temp.guide_audit_assert(true,'malformed direct proposal rejected: '||(invalid->>'type'));end;
 end loop;
 block:=jsonb_build_object('id',gen_random_uuid(),'type','section','title','First topic');
 begin
  perform public.portal_library_validate(entry||jsonb_build_object('blocks',jsonb_build_array(block,block||jsonb_build_object('id',gen_random_uuid(),'title','Next topic'),entry#>'{blocks,0}')));
  raise exception 'Empty intermediate topic accepted';
 exception when invalid_parameter_value then perform pg_temp.guide_audit_assert(true,'empty intermediate subtopic is rejected');end;
 perform public.portal_library_validate(entry||jsonb_build_object('blocks',jsonb_build_array(block,entry#>'{blocks,0}')));
 perform pg_temp.guide_audit_assert(true,'valid subtopic and text remain accepted');
 perform public.portal_library_validate(entry||jsonb_build_object('entry_type','link','external_url','https://drive.google.com/file/d/example/view','blocks','[]'::jsonb));
 perform pg_temp.guide_audit_assert(true,'ordinary Drive links remain accepted');
 begin perform public.portal_library_reserve_upload(gen_random_uuid(),1048577,current_setting('qa.guide_audit_editor'));raise exception 'oversized reserve accepted';exception when invalid_parameter_value then perform pg_temp.guide_audit_assert(true,'upload reservations reject one byte above one MiB');end;
 revision:=public.portal_library_propose(entry,null,'create',current_setting('qa.guide_audit_editor'));
 perform pg_temp.guide_audit_assert(revision->>'status'='pending' and not exists(select 1 from public.portal_library_items where id=(entry->>'id')::uuid),'valid proposal remains private until approved');
 begin perform public.portal_library_review((revision->>'id')::uuid,'approve',null,'',current_setting('qa.guide_audit_editor'));raise exception 'editor approved';exception when insufficient_privilege then perform pg_temp.guide_audit_assert(true,'limited editor still cannot approve');end;
 revision:=public.portal_library_review((revision->>'id')::uuid,'approve',entry||'{"title":"QA reviewed structure"}','Review note preserved',current_setting('qa.guide_audit_full'));
 perform pg_temp.guide_audit_assert(revision#>>'{revision,review_note}'='Review note preserved' and revision#>>'{entry,title}'='QA reviewed structure','edited approval retains its review note');
end;$validation$;
select count(*) assertions_passed,jsonb_agg(label) passed_cases from pg_temp.guide_audit_checks;
rollback;
