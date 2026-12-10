-- Private in-app messages, snapshot recipients and per-actor read/defer state.
begin;
create table public.portal_messages (
 id uuid primary key,
 sender_id text not null, sender_name text not null,
 title text not null check(char_length(title) between 1 and 120),
 body text not null check(char_length(body) between 1 and 4000),
 selected_ranks integer[] not null default '{}', selected_account_ids text[] not null default '{}',
 created_at timestamptz not null default now()
);
create index portal_messages_sender_time on public.portal_messages(sender_id,created_at desc);
create table public.portal_message_recipients (
 message_id uuid not null references public.portal_messages(id) on delete cascade,
 recipient_id text not null, recipient_name text not null, recipient_rank integer not null,
 primary key(message_id,recipient_id)
);
create index portal_message_recipient_inbox on public.portal_message_recipients(recipient_id,message_id);
create table public.portal_notification_receipts (
 actor_id text not null, kind text not null check(kind in ('message','duty','guide')),
 notification_id uuid not null, source_version text not null,
 read_at timestamptz, deferred_at timestamptz, updated_at timestamptz not null default now(),
 primary key(actor_id,kind,notification_id)
);
alter table public.portal_messages enable row level security;
alter table public.portal_message_recipients enable row level security;
alter table public.portal_notification_receipts enable row level security;
revoke all on public.portal_messages,public.portal_message_recipients,public.portal_notification_receipts from public,anon,authenticated,service_role;

create function public.portal_notification_audience()
returns table(id text,name text,rank integer)
language sql stable security definer set search_path=pg_catalog,public as $$
 select r.key,r.value->>'name',case when s.payload#>>array['plannerState','assistantRanks',r.value->>'name'] ~ '^[1-9][0-9]{0,3}$'
   then (s.payload#>>array['plannerState','assistantRanks',r.value->>'name'])::integer else 1 end
 from public.portal_state s cross join lateral jsonb_each(coalesce(s.payload#>'{plannerState,assistantRegistry}','{}'::jsonb)) r
 join public.portal_accounts a on a.id=r.key and a.enabled
 where s.id=1 and not coalesce((r.value->>'archived')::boolean,false)
   and coalesce(s.payload#>'{plannerState,assistants}','[]'::jsonb) @> jsonb_build_array(r.value->>'name');
$$;
revoke all on function public.portal_notification_audience() from public,anon,authenticated,service_role;

create function public.portal_notification_targets(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare people jsonb; ranks jsonb;
begin
 if not public.portal_has_permission('full',p_token) then raise exception 'Bildirim göndermek için tam yetki gerekir.' using errcode='42501';end if;
 select coalesce(jsonb_agg(to_jsonb(a) order by rank,name),'[]'::jsonb) into people from public.portal_notification_audience() a;
 select coalesce(jsonb_agg(jsonb_build_object('rank',rank,'count',people_count) order by rank),'[]'::jsonb) into ranks
 from (select (value->>'rank')::integer as rank,count(*) as people_count from jsonb_array_elements(people) group by (value->>'rank')::integer) groups;
 return jsonb_build_object('assistants',people,'ranks',ranks);
end;$$;

create function public.portal_send_notification(p_title text,p_message text,p_ranks integer[] default '{}',p_account_ids text[] default '{}',p_request_id uuid default null,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token); title text:=btrim(coalesce(p_title,'')); body text:=btrim(coalesce(p_message,''));
 ranks integer[]; account_ids text[]; audience jsonb; selected jsonb; existing public.portal_messages%rowtype; recipient_count integer;
begin
 if not public.portal_has_permission('full',p_token) then raise exception 'Bildirim göndermek için tam yetki gerekir.' using errcode='42501';end if;
 if char_length(title) not between 1 and 120 or char_length(body) not between 1 and 4000 then raise exception 'Başlık 1–120, mesaj 1–4000 karakter olmalı.' using errcode='22023';end if;
 if p_request_id is null or cardinality(coalesce(p_ranks,'{}'))>1000 or cardinality(coalesce(p_account_ids,'{}'))>1000
   or exists(select 1 from unnest(p_ranks) r where r is null or r<1 or r>9999)
   or exists(select 1 from unnest(p_account_ids) a where a is null or char_length(a) not between 1 and 200) then raise exception 'Alıcı seçimi veya gönderim kimliği geçersiz.' using errcode='22023';end if;
 select coalesce(array_agg(distinct r order by r),'{}') into ranks from unnest(p_ranks) r;
 select coalesce(array_agg(distinct a order by a),'{}') into account_ids from unnest(p_account_ids) a;
 if cardinality(ranks)+cardinality(account_ids)=0 then raise exception 'En az bir kıdem veya asistan seç.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('portal-message-sender:'||(actor->>'id'),0));
 perform pg_advisory_xact_lock(hashtextextended('portal-message-request:'||p_request_id::text,0));
 if not public.portal_has_permission('full',p_token) then raise exception 'Bildirim gönderme yetkin değişti. Yeniden giriş yap.' using errcode='42501';end if;
 select * into existing from public.portal_messages where id=p_request_id;
 if found then
   if existing.sender_id<>actor->>'id' or existing.title<>title or existing.body<>body or existing.selected_ranks<>ranks or existing.selected_account_ids<>account_ids then
     raise exception 'Bu gönderim kimliği farklı bir bildirim için kullanılmış. Yeni gönderim oluştur.' using errcode='22023';end if;
   return jsonb_build_object('id',existing.id,'recipientCount',(select count(*) from public.portal_message_recipients where message_id=existing.id));
 end if;
 if (select count(*) from public.portal_messages where sender_id=actor->>'id' and created_at>now()-interval '1 hour')>=60 then raise exception 'Saatlik bildirim gönderme sınırına ulaştın. Daha sonra yeniden dene.' using errcode='54000';end if;
 select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) into audience from public.portal_notification_audience() a;
 if exists(select 1 from unnest(account_ids) id where not exists(select 1 from jsonb_array_elements(audience) a where a->>'id'=id))
   or exists(select 1 from unnest(ranks) rank where not exists(select 1 from jsonb_array_elements(audience) a where (a->>'rank')::integer=rank)) then
   raise exception 'Seçilen alıcılardan biri artık aktif değil. Listeyi yenileyip yeniden seç.' using errcode='22023';end if;
 select coalesce(jsonb_agg(a),'[]'::jsonb) into selected from jsonb_array_elements(audience) a where a->>'id'=any(account_ids) or (a->>'rank')::integer=any(ranks);
 recipient_count:=jsonb_array_length(selected);
 if recipient_count=0 or recipient_count>1000 then raise exception 'Bildirim 1–1000 aktif asistana gönderilebilir.' using errcode='22023';end if;
 insert into public.portal_messages(id,sender_id,sender_name,title,body,selected_ranks,selected_account_ids)
   values(p_request_id,actor->>'id',actor->>'name',title,body,ranks,account_ids);
 insert into public.portal_message_recipients(message_id,recipient_id,recipient_name,recipient_rank)
   select p_request_id,a->>'id',a->>'name',(a->>'rank')::integer from jsonb_array_elements(selected) a;
 insert into public.portal_access_audit(actor_id,actor_name,action,target_id,details)
   values(actor->>'id',actor->>'name','notification-send',p_request_id::text,jsonb_build_object('recipientCount',recipient_count));
 return jsonb_build_object('id',p_request_id,'recipientCount',recipient_count);
end;$$;

-- This private projection centralizes visibility checks for both listing and receipt writes.
create function public.portal_notification_items(p_actor_id text,p_full boolean)
returns table(id uuid,kind text,title text,detail text,body text,created_at timestamptz,sender_name text,status text,action_required boolean,show_when_unread boolean,source_version text)
language sql stable security definer set search_path=pg_catalog,public as $$
 select m.id,'message',m.title,m.sender_name||' tarafından gönderildi.',m.body,m.created_at,m.sender_name,'sent',false,true,extract(epoch from m.created_at)::text
 from public.portal_message_recipients r join public.portal_messages m on m.id=r.message_id where r.recipient_id=p_actor_id
 union all
 select d.id,'duty',case when d.status in ('awaiting_partner','awaiting_admin') then 'Nöbet değişikliği isteği'
   when d.status='approved' then 'Nöbet değişikliği onaylandı' when d.status='rejected' then 'Nöbet değişikliği reddedildi'
   when d.status='cancelled' then 'Nöbet değişikliği iptal edildi' else 'Nöbet değişikliği yeniden incelenmeli' end,
   d.requester_name||' ('||to_char(d.requester_date,'DD.MM.YYYY')||') ⇄ '||d.partner_name||' ('||to_char(d.partner_date,'DD.MM.YYYY')||')',
   case d.status when 'awaiting_partner' then 'Karşı tarafın kabulü bekleniyor.' when 'awaiting_admin' then 'Yönetici onayı bekleniyor.' when 'approved' then 'Nöbet değişikliği onaylandı ve iki listeye uygulandı.'
     when 'rejected' then 'Nöbet değişikliği isteği reddedildi.' when 'cancelled' then 'Nöbet değişikliği isteği iptal edildi.' else 'Nöbet kayıtları değişti. Güncel listeden yeni istek oluşturulmalı.' end
     ||case when d.review_note<>'' then E'\n\n'||d.review_note else '' end,
   greatest(d.created_at,d.updated_at),d.requester_name,d.status,
   (d.status='awaiting_partner' and d.partner_id=p_actor_id) or (d.status='awaiting_admin' and p_full),
   (d.status='awaiting_partner' and d.partner_id=p_actor_id) or (d.status='awaiting_admin' and p_full) or d.status not in ('awaiting_partner','awaiting_admin'),
   d.status||':'||extract(epoch from d.updated_at)::text
 from public.portal_duty_swaps d where p_full or d.requester_id=p_actor_id or d.partner_id=p_actor_id
 union all
 select r.id,'guide',coalesce(nullif(r.proposed_entry->>'title',''),'Rehber değişikliği'),
   r.author_name||' · '||case r.action when 'create' then 'Yeni rehber' when 'archive' then 'Rehber kaldırma' else 'Rehber değişikliği' end,
   case r.status when 'pending' then 'Yönetici onayı bekleniyor.' when 'approved' then 'Rehber değişikliği onaylandı.' when 'rejected' then 'Rehber değişikliği reddedildi.' else 'Rehber değişikliği isteği iptal edildi.' end
     ||case when r.review_note<>'' then E'\n\n'||r.review_note else '' end,
   coalesce(r.reviewed_at,r.created_at),r.author_name,r.status,r.status='pending' and p_full,
   (r.status='pending' and p_full) or r.status<>'pending',r.status||':'||extract(epoch from coalesce(r.reviewed_at,r.created_at))::text
 from public.portal_library_revisions r where p_full or r.author_id=p_actor_id;
$$;
revoke all on function public.portal_notification_items(text,boolean) from public,anon,authenticated,service_role;

create function public.portal_notifications(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token); result jsonb; unread_count integer;
begin
 if actor is null or coalesce((actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501';end if;
 with items as (
   select n.*,case when r.source_version=n.source_version then r.read_at else null end as effective_read_at
   from public.portal_notification_items(actor->>'id',public.portal_has_permission('full',p_token)) n
   left join public.portal_notification_receipts r on r.actor_id=actor->>'id' and r.kind=n.kind and r.notification_id=n.id
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'title',title,'detail',detail,'body',body,'createdAt',created_at,'senderName',sender_name,'status',status,
   'actionRequired',action_required,'readAt',effective_read_at,'showOnOpen',show_when_unread and effective_read_at is null) order by created_at desc,kind,id),'[]'::jsonb),count(*) filter(where effective_read_at is null)
 into result,unread_count from items;
 return jsonb_build_object('items',result,'unreadCount',unread_count);
end;$$;

create function public.portal_notification_action(p_kind text,p_id uuid,p_action text,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token); item record; inbox jsonb; updated_item jsonb;
begin
 if actor is null or coalesce((actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501';end if;
 if p_kind not in ('message','duty','guide') or p_kind is null or p_action not in ('read','later') or p_action is null then raise exception 'Bildirim işlemi geçersiz.' using errcode='22023';end if;
 select * into item from public.portal_notification_items(actor->>'id',public.portal_has_permission('full',p_token)) where id=p_id and kind=p_kind;
 if not found then raise exception 'Bildirim bulunamadı veya erişim yetkin yok.' using errcode='42501';end if;
 insert into public.portal_notification_receipts(actor_id,kind,notification_id,source_version,read_at,deferred_at,updated_at)
 values(actor->>'id',p_kind,p_id,item.source_version,case when p_action='read' then clock_timestamp() else null end,case when p_action='later' then clock_timestamp() else null end,clock_timestamp())
 on conflict(actor_id,kind,notification_id) do update set source_version=excluded.source_version,read_at=excluded.read_at,deferred_at=excluded.deferred_at,updated_at=excluded.updated_at;
 inbox:=public.portal_notifications(p_token);
 select value into updated_item from jsonb_array_elements(inbox->'items') where value->>'id'=p_id::text and value->>'kind'=p_kind;
 return inbox||jsonb_build_object('id',p_id,'kind',p_kind,'readAt',updated_item->'readAt','showOnOpen',updated_item->'showOnOpen');
end;$$;

create function public.portal_sent_notifications(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
 if not public.portal_has_permission('full',p_token) then raise exception 'Gönderilen bildirimleri görmek için tam yetki gerekir.' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'title',m.title,'body',m.body,'createdAt',m.created_at,'senderName',m.sender_name,
   'recipientCount',(select count(*) from public.portal_message_recipients where message_id=m.id),
   'readCount',(select count(*) from public.portal_message_recipients p join public.portal_notification_receipts r on r.actor_id=p.recipient_id and r.kind='message' and r.notification_id=p.message_id
     where p.message_id=m.id and r.source_version=extract(epoch from m.created_at)::text and r.read_at is not null)) order by m.created_at desc,m.id),'[]'::jsonb)
 into result from public.portal_messages m;
 return jsonb_build_object('items',result);
end;$$;

revoke all on function public.portal_notification_targets(text),public.portal_send_notification(text,text,integer[],text[],uuid,text),public.portal_notifications(text),public.portal_notification_action(text,uuid,text,text),public.portal_sent_notifications(text) from public,anon,authenticated,service_role;
grant execute on function public.portal_notification_targets(text),public.portal_send_notification(text,text,integer[],text[],uuid,text),public.portal_notifications(text),public.portal_notification_action(text,uuid,text,text),public.portal_sent_notifications(text) to anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
