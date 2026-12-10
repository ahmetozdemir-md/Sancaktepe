-- Personal guide editors propose revisions; only admin/full actors publish them.
begin;

-- Retire the former shared-password contribution entrance and all its sessions.
delete from public.library_contributor_sessions;
create or replace function public.library_contributor_context(p_token text)
returns jsonb language sql security definer set search_path='' as $$ select null::jsonb $$;
create or replace function public.library_contributor_login(p_parent_token text,p_password text,p_author text,p_ip_hash text)
returns jsonb language sql security definer set search_path='' as $$ select '{"error":"assistant-login-required"}'::jsonb $$;
revoke execute on function public.change_library_contributor_password(text) from public,anon,authenticated;

create table public.portal_library_revisions (
 id uuid primary key default gen_random_uuid(), entry_id uuid not null,
 action text not null check(action in ('create','update','archive')),
 status text not null default 'pending' check(status in ('pending','approved','rejected','cancelled')),
 base_updated_at timestamptz, before_entry jsonb, proposed_entry jsonb not null,
 author_id text not null, author_name text not null, created_at timestamptz not null default now(),
 reviewed_at timestamptz, reviewed_by text, reviewer_name text, review_note text not null default '' check(char_length(review_note)<=1000)
);
create index portal_library_revision_pending on public.portal_library_revisions(created_at desc) where status='pending';
create index portal_library_revision_owner on public.portal_library_revisions(author_id,created_at desc);
create unique index portal_library_revision_one_pending on public.portal_library_revisions(entry_id,author_id) where status='pending';
create table public.portal_library_audit (
 id bigint generated always as identity primary key, entry_id uuid not null, revision_id uuid,
 actor_id text not null, actor_name text not null, action text not null,
 before_entry jsonb, after_entry jsonb, created_at timestamptz not null default now()
);
create table public.portal_library_uploads (
 path text primary key, entry_id uuid not null, actor_id text not null,
 bytes integer not null check(bytes between 1 and 1048576), created_at timestamptz not null default now()
);
alter table public.portal_library_revisions enable row level security;
alter table public.portal_library_audit enable row level security;
alter table public.portal_library_uploads enable row level security;
revoke all on public.portal_library_revisions,public.portal_library_audit,public.portal_library_uploads from public,anon,authenticated;
grant all on public.portal_library_revisions,public.portal_library_audit,public.portal_library_uploads to service_role;
grant usage on sequence public.portal_library_audit_id_seq to service_role;

-- Preserve old pending submissions as new review records, rather than publishing them.
insert into public.portal_library_revisions(entry_id,action,proposed_entry,author_id,author_name,created_at)
select id,'create',to_jsonb(i)||jsonb_build_object('review_status','approved','is_published',true,'archived_at',null),
 'legacy:'||id::text,coalesce(nullif(submitted_by,''),'Önceki gönderi'),coalesce(submitted_at,created_at)
from public.portal_library_items i where review_status='pending' and not is_published and archived_at is null;
delete from public.portal_library_items where review_status='pending' and not is_published and archived_at is null;

create function public.portal_library_validate(p_entry jsonb)
returns void language plpgsql set search_path='' as $$
declare b jsonb; r jsonb; c jsonb; n integer; typ text; url text;
begin
 if p_entry is null or jsonb_typeof(p_entry)<>'object' or octet_length(p_entry::text)>1153434
 or coalesce(p_entry->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 or char_length(trim(coalesce(p_entry->>'title',''))) not between 1 and 120
 or char_length(coalesce(p_entry->>'summary',''))>240 or char_length(coalesce(p_entry->>'source_label',''))>300
 or jsonb_typeof(p_entry->'blocks') is distinct from 'array' then raise exception 'Geçersiz rehber içeriği' using errcode='22023'; end if;
 url:=coalesce(p_entry->>'source_url','');
 if char_length(url)>2000 or (url<>'' and (url !~ '^https?://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$' or url~'[[:cntrl:]]')) then raise exception 'Geçersiz kaynak bağlantısı' using errcode='22023'; end if;
 typ:=coalesce(p_entry->>'entry_type','content');url:=coalesce(p_entry->>'external_url','');
 if typ='link' then
  if jsonb_array_length(p_entry->'blocks')<>0 or char_length(url) not between 8 and 2000 or url !~ '^https?://[^/?#@[:space:]]+([/?#][^[:space:]]*)?$' or url~'[[:cntrl:]]' then raise exception 'Geçersiz rehber bağlantısı' using errcode='22023'; end if;
 elsif typ<>'content' or url<>'' or jsonb_array_length(p_entry->'blocks') not between 1 and 256 or octet_length((p_entry->'blocks')::text)>1048576 then raise exception 'Geçersiz rehber boyutu' using errcode='22023'; end if;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_entry->'blocks'))<>jsonb_array_length(p_entry->'blocks') then raise exception 'Bölüm kimlikleri benzersiz olmalı' using errcode='22023'; end if;
 for b in select value from jsonb_array_elements(p_entry->'blocks') loop
  if coalesce(b->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Geçersiz bölüm kimliği' using errcode='22023'; end if;
  typ:=b->>'type';
  if typ='text' then
   if char_length(trim(coalesce(b->>'text',''))) not between 1 and 20000 then raise exception 'Geçersiz metin' using errcode='22023'; end if;
  elsif typ='section' then
   if char_length(trim(coalesce(b->>'title',''))) not between 1 and 100 then raise exception 'Geçersiz alt konu' using errcode='22023'; end if;
  elsif typ='table' then
   if jsonb_typeof(b->'headers') is distinct from 'array' or jsonb_typeof(b->'rows') is distinct from 'array' then raise exception 'Geçersiz tablo' using errcode='22023'; end if;
   n:=jsonb_array_length(b->'headers');
   if n not between 1 and 12 or jsonb_array_length(b->'rows') not between 1 and 100 then raise exception 'Tablo sınırı aşıldı' using errcode='22023'; end if;
   for c in select value from jsonb_array_elements(b->'headers') loop
    if jsonb_typeof(c)<>'string' or char_length(c#>>'{}') not between 1 and 2000 then raise exception 'Geçersiz tablo başlığı' using errcode='22023'; end if;
   end loop;
   for r in select value from jsonb_array_elements(b->'rows') loop
    if jsonb_typeof(r)<>'array' or jsonb_array_length(r)<>n then raise exception 'Geçersiz tablo satırı' using errcode='22023'; end if;
    for c in select value from jsonb_array_elements(r) loop
     if jsonb_typeof(c)<>'string' or char_length(c#>>'{}')>2000 then raise exception 'Geçersiz tablo hücresi' using errcode='22023'; end if;
    end loop;
   end loop;
  elsif typ in ('image','pdf') then
   if coalesce(b->>'path','') !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|pdf)$' then raise exception 'Geçersiz dosya yolu' using errcode='22023'; end if;
  else raise exception 'Geçersiz içerik türü' using errcode='22023'; end if;
 end loop;
end; $$;
revoke all on function public.portal_library_validate(jsonb) from public,anon,authenticated;

create function public.portal_library_check_assets(p_entry jsonb,p_actor_id text,p_full boolean)
returns void language plpgsql security definer set search_path='' as $$
declare b jsonb; v_path text;
begin
 for b in select value from jsonb_array_elements(p_entry->'blocks') where value->>'type' in ('image','pdf') loop
  v_path:=b->>'path';
  if not exists(select 1 from storage.objects o where o.bucket_id='portal-library' and o.name=v_path) then raise exception 'Dosya bulunamadı' using errcode='22023'; end if;
  if not p_full and not exists(select 1 from public.portal_library_uploads u where u.path=v_path and u.actor_id=p_actor_id)
   and not exists(select 1 from public.portal_library_items i where i.id::text=p_entry->>'id' and i.is_published and i.archived_at is null and i.blocks @> jsonb_build_array(jsonb_build_object('path',v_path)))
   then raise exception 'Dosya bu rehbere ait değil' using errcode='42501'; end if;
 end loop;
end; $$;
revoke all on function public.portal_library_check_assets(jsonb,text,boolean) from public,anon,authenticated;

create function public.portal_library_write(p_entry jsonb,p_expected timestamptz,p_actor jsonb,p_revision uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare old public.portal_library_items%rowtype; saved public.portal_library_items%rowtype; entry_id uuid; prev jsonb;
begin
 perform public.portal_library_validate(p_entry);entry_id:=(p_entry->>'id')::uuid;
 select * into old from public.portal_library_items where id=entry_id for update;
 if found then
  if p_expected is null or old.updated_at<>p_expected then raise exception 'Rehber başka bir oturumda değişti. Güncel içerikle karşılaştır.' using errcode='40001'; end if;
  prev:=to_jsonb(old);
 elsif p_expected is not null then raise exception 'Rehber artık mevcut değil' using errcode='40001'; end if;
 insert into public.portal_library_items(id,title,summary,category,kind,pinned,is_published,blocks,source_label,source_url,archived_at,review_status,entry_type,external_url)
 values(entry_id,trim(p_entry->>'title'),coalesce(p_entry->>'summary',''),'Genel','reference',coalesce((p_entry->>'pinned')::boolean,false),
 coalesce((p_entry->>'is_published')::boolean,false),p_entry->'blocks',coalesce(p_entry->>'source_label',''),coalesce(p_entry->>'source_url',''),
 (p_entry->>'archived_at')::timestamptz,'approved',coalesce(p_entry->>'entry_type','content'),coalesce(p_entry->>'external_url',''))
 on conflict(id) do update set title=excluded.title,summary=excluded.summary,category=excluded.category,kind='reference',pinned=excluded.pinned,
 is_published=excluded.is_published,blocks=excluded.blocks,source_label=excluded.source_label,source_url=excluded.source_url,archived_at=excluded.archived_at,
 review_status='approved',entry_type=excluded.entry_type,external_url=excluded.external_url returning * into saved;
 insert into public.portal_library_audit(entry_id,revision_id,actor_id,actor_name,action,before_entry,after_entry)
 values(entry_id,p_revision,p_actor->>'id',p_actor->>'name',case when saved.archived_at is not null then 'archive' when prev is null then 'create' else 'update' end,prev,to_jsonb(saved));
 return to_jsonb(saved);
end; $$;
revoke all on function public.portal_library_write(jsonb,timestamptz,jsonb,uuid) from public,anon,authenticated;

create function public.portal_library_list(p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare full_access boolean:=public.portal_has_permission('full',p_token);
begin
 return coalesce((select jsonb_agg(to_jsonb(i) order by i.updated_at desc) from public.portal_library_items i
 where full_access or (i.is_published and i.archived_at is null and i.review_status='approved')),'[]'::jsonb);
end; $$;

create function public.portal_library_save(p_entry jsonb,p_expected timestamptz default null,p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor jsonb:=public.portal_actor(p_token);
begin
 if not public.portal_has_permission('full',p_token) then raise exception 'Yayınlama yetkisi gerekli' using errcode='42501'; end if;
 perform public.portal_library_validate(p_entry);perform public.portal_library_check_assets(p_entry,actor->>'id',true);
 perform pg_advisory_xact_lock(59181701);
 return public.portal_library_write(p_entry,p_expected,actor);
end; $$;

create function public.portal_library_propose(p_entry jsonb,p_expected timestamptz default null,p_action text default 'update',p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor jsonb:=public.portal_actor(p_token);old public.portal_library_items%rowtype;r public.portal_library_revisions%rowtype;eid uuid;payload jsonb;
begin
 if not public.portal_has_permission('library',p_token) then raise exception 'Rehber düzenleme yetkisi gerekli' using errcode='42501'; end if;
 perform public.portal_library_validate(p_entry);eid:=(p_entry->>'id')::uuid;
 if p_action not in ('create','update','archive') then raise exception 'Geçersiz işlem' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(59181701);
 select * into old from public.portal_library_items where id=eid for update;
 if found then
  if p_action='create' or p_expected is null or old.updated_at<>p_expected then raise exception 'Rehber değişti. Güncel içerikle karşılaştır.' using errcode='40001'; end if;
  if not old.is_published or old.archived_at is not null or old.review_status<>'approved' then raise exception 'Yalnız yayımlanmış rehber düzenlenebilir' using errcode='42501'; end if;
 elsif p_action<>'create' or p_expected is not null then raise exception 'Rehber artık mevcut değil' using errcode='40001'; end if;
 perform public.portal_library_check_assets(p_entry,actor->>'id',public.portal_has_permission('full',p_token));
 if (select count(*) from public.portal_library_revisions where status='pending')>=200 then raise exception 'Bekleyen gönderi sınırına ulaşıldı' using errcode='54000'; end if;
 if not public.library_take_limit('personal-guide-hour:'||(actor->>'id'),10,3600) then raise exception 'Saatlik gönderim sınırına ulaşıldı' using errcode='54000'; end if;
 payload:=p_entry||jsonb_build_object('is_published',true,'review_status','approved','archived_at',null);
 if p_action='archive' then payload:=to_jsonb(old)||jsonb_build_object('is_published',false,'archived_at',now());end if;
 insert into public.portal_library_revisions(entry_id,action,base_updated_at,before_entry,proposed_entry,author_id,author_name)
 values(eid,p_action,old.updated_at,case when old.id is null then null else to_jsonb(old) end,payload,actor->>'id',actor->>'name') returning * into r;
 return to_jsonb(r);
exception when unique_violation then raise exception 'Bu rehber için bekleyen bir isteğin var. Önce onu iptal et veya sonucu bekle.' using errcode='23505';
end; $$;

create function public.portal_library_revisions_list(p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor jsonb:=public.portal_actor(p_token);full_access boolean:=public.portal_has_permission('full',p_token);
begin
 if not public.portal_has_permission('library',p_token) then raise exception 'Rehber yetkisi gerekli' using errcode='42501';end if;
 return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from
 (select * from public.portal_library_revisions where full_access or author_id=actor->>'id' order by (status='pending') desc,created_at desc limit 500) r),'[]'::jsonb);
end; $$;

-- Notification polling returns only small pending summaries, never full guide bodies.
create function public.portal_library_revision_notifications(p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not public.portal_has_permission('full',p_token) then raise exception 'Onaylama yetkisi gerekli' using errcode='42501';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'action',r.action,'status',r.status,
  'authorName',r.author_name,'proposed',jsonb_build_object('title',r.proposed_entry->>'title')) order by r.created_at desc)
  from public.portal_library_revisions r where r.status='pending'),'[]'::jsonb);
end; $$;

create function public.portal_library_review(p_id uuid,p_decision text,p_entry jsonb default null,p_note text default '',p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor jsonb:=public.portal_actor(p_token);r public.portal_library_revisions%rowtype;payload jsonb;saved jsonb;
begin
 if not public.portal_has_permission('full',p_token) then raise exception 'Onaylama yetkisi gerekli' using errcode='42501';end if;
 if p_decision not in ('approve','reject') or char_length(coalesce(p_note,''))>1000 then raise exception 'Geçersiz karar' using errcode='22023';end if;
 perform pg_advisory_xact_lock(59181701);
 select * into r from public.portal_library_revisions where id=p_id for update;
 if not found or r.status<>'pending' then raise exception 'İstek artık beklemede değil' using errcode='40001';end if;
 if p_decision='approve' then
  payload:=coalesce(p_entry,r.proposed_entry);
  if payload->>'id' is distinct from r.entry_id::text then raise exception 'Rehber kimliği değiştirilemez' using errcode='22023';end if;
  payload:=payload||jsonb_build_object('is_published',r.action<>'archive','review_status','approved','archived_at',case when r.action='archive' then now() else null end);
  perform public.portal_library_validate(payload);perform public.portal_library_check_assets(payload,actor->>'id',true);
  saved:=public.portal_library_write(payload,r.base_updated_at,actor,r.id);
  update public.portal_library_revisions set status='approved',proposed_entry=payload,reviewed_at=now(),reviewed_by=actor->>'id',reviewer_name=actor->>'name',review_note=coalesce(p_note,'') where id=p_id returning * into r;
 else
  update public.portal_library_revisions set status='rejected',reviewed_at=now(),reviewed_by=actor->>'id',reviewer_name=actor->>'name',review_note=coalesce(p_note,'') where id=p_id returning * into r;
  insert into public.portal_library_audit(entry_id,revision_id,actor_id,actor_name,action,before_entry,after_entry) values(r.entry_id,r.id,actor->>'id',actor->>'name','reject',r.before_entry,r.proposed_entry);
 end if;
 return jsonb_build_object('revision',to_jsonb(r),'entry',saved);
end; $$;

create function public.portal_library_cancel(p_id uuid,p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor jsonb:=public.portal_actor(p_token);r public.portal_library_revisions%rowtype;
begin
 if actor is null or coalesce((actor->>'must_change_password')::boolean,true) then raise exception 'Giriş gerekli' using errcode='42501';end if;
 update public.portal_library_revisions set status='cancelled',reviewed_at=now(),reviewed_by=actor->>'id',reviewer_name=actor->>'name'
 where id=p_id and author_id=actor->>'id' and status='pending' returning * into r;
 if not found then raise exception 'Bekleyen kendi isteğin bulunamadı' using errcode='40001';end if;
 return to_jsonb(r);
end; $$;

-- Asset access is checked using the same personal identity before an Edge function signs a URL.
create function public.portal_library_asset_access(p_path text,p_token text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor jsonb:=public.portal_actor(p_token);
begin
 if p_path is null or p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|pdf)$' then return false;end if;
 if exists(select 1 from public.portal_library_items i where i.is_published and i.archived_at is null and i.review_status='approved' and i.blocks @> jsonb_build_array(jsonb_build_object('path',p_path))) then return true;end if;
 if public.portal_has_permission('full',p_token) then return true;end if;
 if not public.portal_has_permission('library',p_token) then return false;end if;
 return exists(select 1 from public.portal_library_uploads where path=p_path and actor_id=actor->>'id')
 or exists(select 1 from public.portal_library_revisions where author_id=actor->>'id' and proposed_entry->'blocks' @> jsonb_build_array(jsonb_build_object('path',p_path)));
end; $$;

-- Charge an attempt before the Edge function decodes image pixels. Failed or
-- malformed images consume this budget too; byte reservations remain separate.
create function public.portal_library_upload_gate(p_token text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor jsonb:=public.portal_actor(p_token);
begin
 if not public.portal_has_permission('library',p_token) then raise exception 'Rehber yetkisi gerekli' using errcode='42501';end if;
 return public.library_take_limit('personal-image-attempt-hour:'||(actor->>'id'),60,3600);
end; $$;

create function public.portal_library_reserve_upload(p_entry_id uuid,p_bytes integer,p_token text default null)
returns text language plpgsql security definer set search_path='' as $$
declare actor jsonb:=public.portal_actor(p_token);v_path text;
begin
 if not public.portal_has_permission('library',p_token) then raise exception 'Rehber yetkisi gerekli' using errcode='42501';end if;
 if p_bytes not between 1 and 1048576 then raise exception 'Dosya en fazla 1 MB olabilir' using errcode='22023';end if;
 if not public.library_take_limit('personal-asset-hour:'||(actor->>'id'),33554432,3600,p_bytes) then raise exception 'Dosya yükleme sınırına ulaşıldı' using errcode='54000';end if;
 v_path:=p_entry_id::text||'/'||gen_random_uuid()::text||'.png';
 insert into public.portal_library_uploads(path,entry_id,actor_id,bytes) values(v_path,p_entry_id,actor->>'id',p_bytes);
 return v_path;
end; $$;

-- All new guide writes use the audited RPCs. No personal editor receives table-wide writes.
revoke insert,update,delete on public.portal_library_items from anon,authenticated;
revoke all on function public.portal_library_list(text),public.portal_library_save(jsonb,timestamptz,text),public.portal_library_propose(jsonb,timestamptz,text,text),public.portal_library_revisions_list(text),public.portal_library_review(uuid,text,jsonb,text,text),public.portal_library_cancel(uuid,text),public.portal_library_asset_access(text,text),public.portal_library_reserve_upload(uuid,integer,text),public.portal_library_upload_gate(text),public.portal_library_revision_notifications(text) from public;
grant execute on function public.portal_library_list(text),public.portal_library_save(jsonb,timestamptz,text),public.portal_library_propose(jsonb,timestamptz,text,text),public.portal_library_revisions_list(text),public.portal_library_review(uuid,text,jsonb,text,text),public.portal_library_cancel(uuid,text),public.portal_library_asset_access(text,text),public.portal_library_reserve_upload(uuid,integer,text),public.portal_library_upload_gate(text),public.portal_library_revision_notifications(text) to anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
