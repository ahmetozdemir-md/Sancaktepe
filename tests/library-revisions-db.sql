-- Apply after 016 + 017. All fixtures and changes roll back; no real guide is edited.
begin;
create function pg_temp.guide_assert(ok boolean,message text) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'Guide revision assertion failed: %',message;end if;end;$$;
create function pg_temp.guide_fixture(title text) returns jsonb language sql as $$
 select jsonb_build_object('id','c9130917-a111-4111-8111-000000000001','title',title,'summary','','kind','reference','category','Genel','is_published',true,'pinned',false,'entry_type','content','external_url','','source_url','','source_label','','blocks',jsonb_build_array(jsonb_build_object('id','c9130917-a111-4111-8111-000000000010','type','text','text','Deneme bilgisi')));
$$;
do $$ declare item record;idx integer:=0;token text;perms jsonb; begin
 perform set_config('request.headers','{}',true);perform set_config('request.jwt.claim.sub','',true);
 perform set_config('qa.portal_hash',(select md5(payload::text) from public.portal_state where id=1),true);
 for item in select key,value from jsonb_each((select payload#>'{plannerState,assistantRegistry}' from public.portal_state where id=1)) where not coalesce((value->>'archived')::boolean,false) order by key limit 3 loop
  idx:=idx+1;token:=encode(extensions.gen_random_bytes(32),'hex');
  perms:=jsonb_build_object('full',idx=2,'library',idx=1,'daily',false,'duty',false);
  insert into public.portal_accounts(id,name,pin_hash,permissions,enabled,must_change_password) values(item.key,item.value->>'name',extensions.crypt('7392',extensions.gen_salt('bf',4)),perms,true,false)
  on conflict(id) do update set permissions=excluded.permissions,enabled=true,must_change_password=false;
  insert into public.portal_personal_sessions(token_hash,account_id,version,expires_at)
  select encode(extensions.digest(token,'sha256'),'hex'),item.key,session_version,now()+interval '1 hour' from public.portal_accounts where id=item.key;
  perform set_config('qa.token'||idx,token,true);perform set_config('qa.actor'||idx,item.key,true);
 end loop;
 perform pg_temp.guide_assert(idx=3,'three active assistant identities required');
end $$;
set local role anon;
do $$ declare saved jsonb;proposal jsonb; result jsonb;begin
 saved:=public.portal_library_save(pg_temp.guide_fixture('İlk yayın'),null,current_setting('qa.token2'));
 perform set_config('qa.version',saved->>'updated_at',true);
 proposal:=public.portal_library_propose(pg_temp.guide_fixture('Önerilen değişiklik')||jsonb_build_object('submitted_by','FORGED'),(saved->>'updated_at')::timestamptz,'update',current_setting('qa.token1'));
 perform set_config('qa.revision',proposal->>'id',true);
 perform pg_temp.guide_assert(public.portal_library_revision_notifications(current_setting('qa.token2')) @> jsonb_build_array(jsonb_build_object('id',proposal->>'id','proposed',jsonb_build_object('title','Önerilen değişiklik'))),'pending notification summary contains title');
 begin perform public.portal_library_revision_notifications(current_setting('qa.token1'));raise exception 'editor viewed admin notifications';exception when insufficient_privilege then null;end;
 perform pg_temp.guide_assert(proposal->>'author_id'=current_setting('qa.actor1'),'author comes from identity');
 perform pg_temp.guide_assert(public.portal_library_list() @> '[{"title":"İlk yayın"}]','published version remains unchanged while pending');
 perform pg_temp.guide_assert(not (public.portal_library_list() @> '[{"title":"Önerilen değişiklik"}]'),'proposal never leaks to readers');
 begin perform public.portal_library_save(pg_temp.guide_fixture('Illegal'),(saved->>'updated_at')::timestamptz,current_setting('qa.token1'));raise exception 'editor published';exception when insufficient_privilege then null;end;
 begin perform public.portal_library_review((proposal->>'id')::uuid,'approve',null,'',current_setting('qa.token1'));raise exception 'editor approved';exception when insufficient_privilege then null;end;
 begin perform public.portal_library_revisions_list(current_setting('qa.token3'));raise exception 'reader viewed pending queue';exception when insufficient_privilege then null;end;
 begin perform * from public.portal_library_revisions;raise exception 'raw revision table exposed';exception when insufficient_privilege then null;end;
 begin update public.portal_library_items set title='Illegal' where id='c9130917-a111-4111-8111-000000000001';raise exception 'direct write succeeded';exception when insufficient_privilege then null;end;
 result:=public.portal_library_review((proposal->>'id')::uuid,'approve',null,'Kontrol edildi',current_setting('qa.token2'));
 perform pg_temp.guide_assert(result#>>'{revision,status}'='approved','full user approves');
 perform pg_temp.guide_assert(public.portal_library_list() @> '[{"title":"Önerilen değişiklik"}]','approved change visible');
 perform set_config('qa.version',result#>>'{entry,updated_at}',true);
 begin perform public.portal_library_review((proposal->>'id')::uuid,'approve',null,'',current_setting('qa.token2'));raise exception 'replay approved twice';exception when serialization_failure then null;end;
 proposal:=public.portal_library_propose(pg_temp.guide_fixture('Önerilen değişiklik'),current_setting('qa.version')::timestamptz,'archive',current_setting('qa.token1'));
 perform pg_temp.guide_assert(public.portal_library_list() @> '[{"title":"Önerilen değişiklik"}]','archive request preserves publication');
 result:=public.portal_library_review((proposal->>'id')::uuid,'reject',null,'Gerekli değil',current_setting('qa.token2'));
 perform pg_temp.guide_assert(public.portal_library_list() @> '[{"title":"Önerilen değişiklik"}]','reject leaves publication intact');
 proposal:=public.portal_library_propose(pg_temp.guide_fixture('Eski sürüm önerisi'),current_setting('qa.version')::timestamptz,'update',current_setting('qa.token1'));
 saved:=public.portal_library_save(pg_temp.guide_fixture('Yeni yönetici yayını'),current_setting('qa.version')::timestamptz,current_setting('qa.token2'));
 begin perform public.portal_library_review((proposal->>'id')::uuid,'approve',null,'',current_setting('qa.token2'));raise exception 'stale revision overwrote publication';exception when serialization_failure then null;end;
 perform pg_temp.guide_assert(public.portal_library_list() @> '[{"title":"Yeni yönetici yayını"}]','stale review preserves newer publication');
 begin perform public.portal_library_cancel((proposal->>'id')::uuid,current_setting('qa.token3'));raise exception 'other reader cancelled request';exception when serialization_failure then null;end;
 result:=public.portal_library_cancel((proposal->>'id')::uuid,current_setting('qa.token1'));
 perform pg_temp.guide_assert(result->>'status'='cancelled','author can cancel pending request');
 begin perform public.portal_library_save(pg_temp.guide_fixture('Bad link')||'{"source_url":"javascript:alert(1)"}',(saved->>'updated_at')::timestamptz,current_setting('qa.token2'));raise exception 'unsafe link saved';exception when invalid_parameter_value then null;end;
end $$;
reset role;
do $$ declare path text:='c9130917-a111-4111-8111-000000000002/c9130917-a111-4111-8111-000000000020.png';begin
 insert into storage.objects(bucket_id,name) values('portal-library',path);
 insert into public.portal_library_uploads(path,entry_id,actor_id,bytes) values(path,'c9130917-a111-4111-8111-000000000002',current_setting('qa.actor1'),100);
 perform set_config('qa.path',path,true);
 perform pg_temp.guide_assert(exists(select 1 from public.portal_library_audit where revision_id::text=current_setting('qa.revision') and actor_id=current_setting('qa.actor2')),'approval audit identifies full user');
end $$;
set local role anon;
do $$ declare entry jsonb;proposal jsonb;removed integer;begin
 perform pg_temp.guide_assert(public.portal_library_asset_access(current_setting('qa.path'),current_setting('qa.token1')),'owner reads pending upload');
 perform pg_temp.guide_assert(public.portal_library_asset_access(current_setting('qa.path'),current_setting('qa.token2')),'full reviewer reads pending upload');
 perform pg_temp.guide_assert(not public.portal_library_asset_access(current_setting('qa.path'),current_setting('qa.token3')),'other user cannot read pending upload');
 perform pg_temp.guide_assert(not public.portal_library_asset_access(current_setting('qa.path')),'anonymous cannot read pending upload');
 begin perform public.portal_library_reserve_upload(gen_random_uuid(),1048577,current_setting('qa.token1'));raise exception 'oversized asset accepted';exception when invalid_parameter_value then null;end;
 perform pg_temp.guide_assert(public.portal_library_upload_gate(current_setting('qa.token1')),'editor may attempt a bounded decode');
 begin perform public.portal_library_upload_gate(current_setting('qa.token3'));raise exception 'reader requested decode';exception when insufficient_privilege then null;end;
 begin perform public.portal_library_reserve_upload(gen_random_uuid(),100,current_setting('qa.token3'));raise exception 'reader uploaded';exception when insufficient_privilege then null;end;
 entry:=pg_temp.guide_fixture('Yeni rehber')||jsonb_build_object('id','c9130917-a111-4111-8111-000000000002','blocks',jsonb_build_array(jsonb_build_object('id','c9130917-a111-4111-8111-000000000010','type','image','path',current_setting('qa.path'),'fileName','qa.png','caption','')));
 proposal:=public.portal_library_propose(entry,null,'create',current_setting('qa.token1'));
 perform pg_temp.guide_assert(not (public.portal_library_list() @> '[{"title":"Yeni rehber"}]'),'new guide hidden before approval');
 perform public.portal_library_review((proposal->>'id')::uuid,'approve',null,'',current_setting('qa.token2'));
 perform pg_temp.guide_assert(public.portal_library_asset_access(current_setting('qa.path')),'approved file becomes public-readable');
 perform set_config('request.headers',jsonb_build_object('x-portal-token',current_setting('qa.token1'))::text,true);
 begin
  delete from storage.objects where bucket_id='portal-library' and name=current_setting('qa.path');
  get diagnostics removed=row_count;
  perform pg_temp.guide_assert(removed=0,'limited editor cannot delete original asset');
 exception when insufficient_privilege then null;end;
 perform set_config('request.headers','{}',true);
end $$;
reset role;
select pg_temp.guide_assert(public.library_contributor_context(repeat('a',64)) is null,'legacy shared sessions disabled');
select pg_temp.guide_assert(public.library_contributor_login(repeat('a',64),'anything','Spoofed',repeat('b',64))->>'error'='assistant-login-required','legacy shared login disabled');
select pg_temp.guide_assert((select md5(payload::text) from public.portal_state where id=1)=current_setting('qa.portal_hash'),'no scheduling data changed');
rollback;
select 'Guide permissions, moderation, optimistic concurrency, private files and legacy retirement passed; fixtures rolled back.' as result;
