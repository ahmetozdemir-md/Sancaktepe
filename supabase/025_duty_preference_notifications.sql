-- Monthly duty preferences share the persistent inbox without widening other workflows.
begin;

alter table public.portal_notification_receipts
  drop constraint if exists portal_notification_receipts_kind_check;
alter table public.portal_notification_receipts
  add constraint portal_notification_receipts_kind_check
  check(kind in ('message','duty','guide','duty_preference'));

-- Keep the original projection unchanged: duty-only reviewers must not receive full
-- guide/swap visibility. Only this additional branch uses the duty-management flag.
create or replace function public.portal_notification_items_with_preferences(p_actor_id text,p_full boolean,p_duty_manager boolean)
returns table(id uuid,kind text,title text,detail text,body text,created_at timestamptz,sender_name text,status text,action_required boolean,show_when_unread boolean,source_version text)
language sql stable security definer set search_path=pg_catalog,public as $$
  select * from public.portal_notification_items(p_actor_id,p_full)
  union all
  select d.id,'duty_preference',
    case d.status
      when 'pending' then 'Nöbet isteği onay bekliyor'
      when 'approved' then case when d.applied_version=d.version then 'Nöbet isteği programa aktarıldı' else 'Nöbet isteği onaylandı' end
      when 'rejected' then 'Nöbet isteği reddedildi'
      else 'Nöbet isteği için düzenleme istendi'
    end,
    d.account_name||' · '||split_part(d.month,'-',2)||'.'||split_part(d.month,'-',1),
    case d.status
      when 'pending' then 'Aylık nöbet isteği yönetici onayı bekliyor.'
      when 'approved' then case when d.applied_version=d.version
        then 'Onaylanan tercihler bu ayın nöbet programına aktarıldı.'
        else 'Nöbet isteği onaylandı. Ay kesinleştirildiğinde nöbet programına aktarılacak.' end
      when 'rejected' then 'Nöbet isteği reddedildi. Açıklamayı inceleyip isteğini yeniden düzenleyebilirsin.'
      else 'Yönetici isteğini düzenlemeni istiyor. Açıklamayı inceleyip güncel isteğini yeniden gönder.'
    end
    ||case when coalesce(d.review_note,'')<>'' then E'\n\nYönetici notu: '||d.review_note else '' end,
    greatest(d.submitted_at,d.updated_at,coalesce(d.applied_at,d.updated_at)),
    d.account_name,d.status,
    (d.status='pending' and (p_full or p_duty_manager))
      or (d.status='changes_requested' and d.account_id=p_actor_id),
    (d.status='pending' and (p_full or p_duty_manager))
      or (d.status in ('approved','rejected','changes_requested') and d.account_id=p_actor_id),
    d.status||':'||d.version::text||':'||extract(epoch from d.updated_at)::text
      ||':'||coalesce(d.applied_version::text,'')||':'||coalesce(extract(epoch from d.applied_at)::text,'')
  from public.portal_duty_preferences d
  where p_full or p_duty_manager or d.account_id=p_actor_id;
$$;
revoke all on function public.portal_notification_items_with_preferences(text,boolean,boolean) from public,anon,authenticated,service_role;

create or replace function public.portal_notifications(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token); result jsonb; unread_count integer;
begin
  if actor is null or coalesce((actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501';end if;
  with items as (
    select n.*,case when r.source_version=n.source_version then r.read_at else null end as effective_read_at
    from public.portal_notification_items_with_preferences(actor->>'id',public.portal_has_permission('full',p_token),public.portal_has_permission('duty',p_token)) n
    left join public.portal_notification_receipts r on r.actor_id=actor->>'id' and r.kind=n.kind and r.notification_id=n.id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'title',title,'detail',detail,'body',body,'createdAt',created_at,'senderName',sender_name,'status',status,
    'actionRequired',action_required,'readAt',effective_read_at,'showOnOpen',show_when_unread and effective_read_at is null) order by created_at desc,kind,id),'[]'::jsonb),count(*) filter(where effective_read_at is null)
  into result,unread_count from items;
  return jsonb_build_object('items',result,'unreadCount',unread_count);
end;$$;

create or replace function public.portal_notification_action(p_kind text,p_id uuid,p_action text,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token); item record; inbox jsonb; updated_item jsonb;
begin
  if actor is null or coalesce((actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501';end if;
  if p_kind not in ('message','duty','guide','duty_preference') or p_kind is null or p_action not in ('read','later') or p_action is null then raise exception 'Bildirim işlemi geçersiz.' using errcode='22023';end if;
  select * into item from public.portal_notification_items_with_preferences(actor->>'id',public.portal_has_permission('full',p_token),public.portal_has_permission('duty',p_token)) where id=p_id and kind=p_kind;
  if not found then raise exception 'Bildirim bulunamadı veya erişim yetkin yok.' using errcode='42501';end if;
  insert into public.portal_notification_receipts(actor_id,kind,notification_id,source_version,read_at,deferred_at,updated_at)
  values(actor->>'id',p_kind,p_id,item.source_version,case when p_action='read' then clock_timestamp() else null end,case when p_action='later' then clock_timestamp() else null end,clock_timestamp())
  on conflict(actor_id,kind,notification_id) do update set source_version=excluded.source_version,read_at=excluded.read_at,deferred_at=excluded.deferred_at,updated_at=excluded.updated_at;
  inbox:=public.portal_notifications(p_token);
  select value into updated_item from jsonb_array_elements(inbox->'items') where value->>'id'=p_id::text and value->>'kind'=p_kind;
  return inbox||jsonb_build_object('id',p_id,'kind',p_kind,'readAt',updated_item->'readAt','showOnOpen',updated_item->'showOnOpen');
end;$$;

revoke all on function public.portal_notifications(text),public.portal_notification_action(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.portal_notifications(text),public.portal_notification_action(text,uuid,text,text) to anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
