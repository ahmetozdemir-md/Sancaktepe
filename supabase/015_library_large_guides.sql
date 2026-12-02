-- Long, administrator-authored references may contain many drug subtopics.
-- Contributor submission functions retain their separate 20-block / 256 KiB limits.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.portal_library_items
  drop constraint if exists portal_library_items_blocks_check;
alter table public.portal_library_items
  add constraint portal_library_items_blocks_check check (
    jsonb_typeof(blocks) = 'array'
    and jsonb_array_length(blocks) <= 256
    and octet_length(blocks::text) <= 1048576
  );

commit;
