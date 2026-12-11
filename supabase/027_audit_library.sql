-- Rehber denetimi: tüm dosya yazmaları denetimli Edge yolundan geçer.
begin;

-- The browser no longer writes objects directly. Keep the service-role Edge
-- uploader; disable legacy rules that bypass decoding and per-account quotas.
drop policy if exists library_assets_admin_insert on storage.objects;
drop policy if exists library_assets_admin_delete on storage.objects;

-- An explicit personal token wins over a remembered administrator JWT here too.
drop policy if exists library_admin_read on public.portal_library_items;
create policy library_admin_read on public.portal_library_items for select to authenticated
using (public.portal_has_permission('full'));
drop policy if exists library_assets_admin_read on storage.objects;
create policy library_assets_admin_read on storage.objects for select to authenticated
using (bucket_id='portal-library' and public.portal_has_permission('full'));

-- Enforce the same structural requirements as the reader/editor. Otherwise a
-- direct proposal can contain a block silently dropped by parseLibraryRow.
create or replace function public.portal_library_validate(p_entry jsonb)
returns void language plpgsql set search_path='' as $$
declare b jsonb; r jsonb; c jsonb; n integer; typ text; url text; awaiting_section boolean:=false;
begin
 if p_entry is null or jsonb_typeof(p_entry)<>'object' or octet_length(p_entry::text)>1153434
 or coalesce(p_entry->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 or jsonb_typeof(p_entry->'title') is distinct from 'string'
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
  if typ='section' then
   if awaiting_section then raise exception 'Alt konuya en az bir içerik ekle' using errcode='22023';end if;
   awaiting_section:=true;
  else awaiting_section:=false;end if;
  if typ='text' then
   if jsonb_typeof(b->'text') is distinct from 'string' or char_length(trim(coalesce(b->>'text',''))) not between 1 and 20000 then raise exception 'Geçersiz metin' using errcode='22023'; end if;
  elsif typ='section' then
   if jsonb_typeof(b->'title') is distinct from 'string' or char_length(trim(coalesce(b->>'title',''))) not between 1 and 100 then raise exception 'Geçersiz alt konu' using errcode='22023'; end if;
  elsif typ='table' then
   if jsonb_typeof(b->'caption') is distinct from 'string' or char_length(b->>'caption')>160 or jsonb_typeof(b->'headers') is distinct from 'array' or jsonb_typeof(b->'rows') is distinct from 'array' then raise exception 'Geçersiz tablo' using errcode='22023'; end if;
   n:=jsonb_array_length(b->'headers');
   if n not between 1 and 12 or jsonb_array_length(b->'rows') not between 1 and 100 then raise exception 'Tablo sınırı aşıldı' using errcode='22023'; end if;
   for c in select value from jsonb_array_elements(b->'headers') loop
    if jsonb_typeof(c)<>'string' or char_length(c#>>'{}')>2000 or char_length(trim(c#>>'{}'))=0 then raise exception 'Geçersiz tablo başlığı' using errcode='22023'; end if;
   end loop;
   for r in select value from jsonb_array_elements(b->'rows') loop
    if jsonb_typeof(r)<>'array' or jsonb_array_length(r)<>n then raise exception 'Geçersiz tablo satırı' using errcode='22023'; end if;
    for c in select value from jsonb_array_elements(r) loop
     if jsonb_typeof(c)<>'string' or char_length(c#>>'{}')>2000 then raise exception 'Geçersiz tablo hücresi' using errcode='22023'; end if;
    end loop;
   end loop;
   if not exists(select 1 from jsonb_array_elements(b->'rows') row_value cross join lateral jsonb_array_elements(row_value) cell where char_length(trim(cell#>>'{}'))>0) then
    raise exception 'Tabloya en az bir dolu hücre ekle' using errcode='22023';
   end if;
  elsif typ in ('image','pdf') then
   if coalesce(b->>'path','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(png|jpg|webp|pdf)$'
    or (typ='pdf') is distinct from (right(b->>'path',4)='.pdf')
    or jsonb_typeof(b->'caption') is distinct from 'string' or char_length(b->>'caption')>200
    or jsonb_typeof(b->'fileName') is distinct from 'string' or char_length(b->>'fileName')>300
   then raise exception 'Geçersiz dosya bilgisi' using errcode='22023'; end if;
  else raise exception 'Geçersiz içerik türü' using errcode='22023'; end if;
 end loop;
 if awaiting_section then raise exception 'Alt konuya en az bir içerik ekle' using errcode='22023';end if;
end; $$;
revoke all on function public.portal_library_validate(jsonb) from public,anon,authenticated;

notify pgrst,'reload schema';
commit;
