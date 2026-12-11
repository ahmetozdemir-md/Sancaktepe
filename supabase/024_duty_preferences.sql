-- Monthly personal duty preferences, manager review and atomic planner transfer.
-- Applied preferences remain server-owned even when an old planner backup is restored.
begin;
create table if not exists public.portal_duty_preferences (
 id uuid primary key default gen_random_uuid(), account_id text not null, account_name text not null,
 month text not null check(month ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
 wanted_dates date[] not null default '{}', avoided_dates date[] not null default '{}',
 note text not null default '' check(length(note)<=2000),
 status text not null default 'pending' check(status in ('pending','approved','rejected','changes_requested')),
 version integer not null default 1 check(version>0), review_note text not null default '' check(length(review_note)<=2000),
 reviewed_at timestamptz, reviewed_by text, submitted_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(), applied_version integer, applied_at timestamptz,
 unique(account_id,month), check(cardinality(wanted_dates)<=31 and cardinality(avoided_dates)<=31),
 check(not wanted_dates && avoided_dates)
);
create index if not exists portal_duty_preferences_month_idx on public.portal_duty_preferences(month,status,account_name);
create table if not exists public.portal_duty_preference_events (
 id bigint generated always as identity primary key, request_id uuid not null references public.portal_duty_preferences(id),
 actor_id text not null, action text not null, detail jsonb not null default '{}', created_at timestamptz not null default clock_timestamp()
);
create index if not exists portal_duty_preference_events_actor_idx on public.portal_duty_preference_events(actor_id,created_at desc);
create table if not exists public.portal_duty_preference_applied (
 request_id uuid primary key references public.portal_duty_preferences(id), month text not null,
 version integer not null, entries jsonb not null check(jsonb_typeof(entries)='array'), applied_at timestamptz not null
);
create table if not exists public.portal_duty_preference_months (
 month text primary key, finalized_at timestamptz not null, finalized_by text not null,
 approved_count integer not null, unresolved_count integer not null, planner_revision bigint not null,
 request_signature text not null
);
alter table public.portal_duty_preferences enable row level security;
alter table public.portal_duty_preference_events enable row level security;
alter table public.portal_duty_preference_applied enable row level security;
alter table public.portal_duty_preference_months enable row level security;
revoke all on public.portal_duty_preferences,public.portal_duty_preference_events,public.portal_duty_preference_applied,public.portal_duty_preference_months from public,anon,authenticated,service_role;

create or replace function public.portal_duty_preference_next_months()
returns text[] language sql stable set search_path=pg_catalog,public as $$
 select array_agg(to_char(date_trunc('month',now() at time zone 'Europe/Istanbul')+make_interval(months=>n),'YYYY-MM') order by n) from generate_series(1,3) n;
$$;
create or replace function public.portal_duty_preference_month_signature(p_month text)
returns text language sql stable security definer set search_path=pg_catalog,public as $$
 select md5(coalesce(jsonb_agg(jsonb_build_array(id,account_id,version,status,review_note) order by id)::text,'[]'))
 from public.portal_duty_preferences where month=p_month;
$$;
create or replace function public.portal_duty_preference_finalization(p_month text)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
 select (to_jsonb(m)-'request_signature')||jsonb_build_object('stale',m.request_signature is distinct from public.portal_duty_preference_month_signature(p_month))
 from public.portal_duty_preference_months m where month=p_month;
$$;
revoke all on function public.portal_duty_preference_next_months(),public.portal_duty_preference_month_signature(text),public.portal_duty_preference_finalization(text) from public,anon,authenticated,service_role;

-- Reserved IDs and source fields are stripped and rebuilt from private applied snapshots.
-- The trigger also covers direct old-save APIs and backup restoration.
create or replace function public.guard_duty_preference_sources()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare manual jsonb; managed jsonb; entry record; incoming jsonb; next_months jsonb; incoming_month jsonb; canonical_month jsonb; incoming_notes jsonb; managed_notes jsonb;
begin
 if jsonb_typeof(new.state->'requests') is distinct from 'array' then return new;end if;
 select coalesce(jsonb_agg(x order by ord),'[]'::jsonb) into manual
 from jsonb_array_elements(new.state->'requests') with ordinality e(x,ord)
 where coalesce(x->>'source','')<>'portal-duty-preference' and coalesce(x->>'id','') not like 'portal-pref:%' and not x ? 'sourceRequestId';
 select coalesce(jsonb_agg(x),'[]'::jsonb) into incoming
 from jsonb_array_elements(new.state->'requests') x
 where coalesce(x->>'source','')='portal-duty-preference' or coalesce(x->>'id','') like 'portal-pref:%' or x ? 'sourceRequestId';
 select coalesce(jsonb_agg(x order by a.month,a.request_id,ord),'[]'::jsonb) into managed
 from public.portal_duty_preference_applied a join public.portal_duty_preferences p on p.id=a.request_id
 cross join lateral jsonb_array_elements(a.entries) with ordinality e(x,ord)
 where p.status='approved' and p.version=a.version;
 incoming_notes:=case when jsonb_typeof(new.state#>'{portalDutyPreferences,notes}')='array' then new.state#>'{portalDutyPreferences,notes}' else '[]'::jsonb end;
 select coalesce(jsonb_agg(jsonb_build_object('requestId',p.id,'accountName',p.account_name,'month',p.month,'note',p.note,'sourceVersion',p.version) order by p.month,p.account_name,p.id),'[]'::jsonb) into managed_notes
 from public.portal_duty_preference_applied a join public.portal_duty_preferences p on p.id=a.request_id
 where p.status='approved' and p.version=a.version and cardinality(p.wanted_dates)=0 and cardinality(p.avoided_dates)=0 and btrim(p.note)<>'';
 if exists(select 1 from jsonb_array_elements(managed) x where not exists(select 1 from jsonb_array_elements(coalesce(new.state->'people','[]'::jsonb)) person where person->>'id'=x->>'personId')) then
   raise exception 'Onaylı nöbet isteği olan bir kişi taslaktan çıkarılamaz. Önce Nöbet İstekleri bölümünden bu isteği yeniden değerlendirin.' using errcode='22023';
 end if;
 new.state:=jsonb_set(new.state,'{requests}',manual||managed,true);
 new.state:=jsonb_set(new.state,'{portalDutyPreferences}',jsonb_build_object('version',1,'notes',managed_notes),true);
 next_months:=coalesce(new.state->'months','{}'::jsonb);
 -- Restoring an old completion flag must not mark a changed preference set complete.
 -- Compare sorted projections so a harmless request reorder does not invalidate it.
 for entry in
   select distinct coalesce(x->>'sourceMonth',left(x->>'start',7)) as month
   from jsonb_array_elements(incoming||managed) x
   where coalesce(x->>'sourceMonth',left(x->>'start',7)) ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'
   union select distinct x->>'month' from jsonb_array_elements(incoming_notes||managed_notes) x
   where x->>'month' ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'
 loop
   select coalesce(jsonb_agg(x order by x),'[]'::jsonb) into incoming_month from jsonb_array_elements(incoming||incoming_notes) x
   where coalesce(x->>'sourceMonth',x->>'month',left(x->>'start',7))=entry.month;
   select coalesce(jsonb_agg(x order by x),'[]'::jsonb) into canonical_month from jsonb_array_elements(managed||managed_notes) x
   where coalesce(x->>'sourceMonth',x->>'month',left(x->>'start',7))=entry.month;
   if incoming_month is distinct from canonical_month and next_months ? entry.month then
     next_months:=jsonb_set(next_months,array[entry.month,'completedAt'],'null'::jsonb,true);
   end if;
 end loop;
 for entry in select distinct a.month from public.portal_duty_preference_applied a join public.portal_duty_preferences p on p.id=a.request_id where p.status='approved' and p.version=a.version loop
   if not next_months ? entry.month then next_months:=jsonb_set(next_months,array[entry.month],'{"completedAt":null}'::jsonb,true);end if;
 end loop;
 new.state:=jsonb_set(new.state,'{months}',next_months,true);
 return new;
end;$$;
drop trigger if exists duty_preference_sources_guard on public.duty_planner_state;
create trigger duty_preference_sources_guard before insert or update of state on public.duty_planner_state for each row execute function public.guard_duty_preference_sources();
revoke all on function public.guard_duty_preference_sources() from public,anon,authenticated,service_role;

create or replace function public.portal_save_duty_planner(p_state jsonb,p_revision bigint,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare result jsonb; actual jsonb;
begin
 if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekir.' using errcode='42501';end if;
 perform public.portal_bind_request_token(p_token);
 result:=public.save_duty_planner(p_state,p_revision);
 select state into actual from public.duty_planner_state where id=1;
 return result||jsonb_build_object('state',actual);
end;$$;

-- Caller holds the draft row lock before changing applied snapshots.
create or replace function public.portal_duty_preference_touch_planner(p_month text)
returns bigint language plpgsql security definer set search_path=pg_catalog,public as $$
declare draft public.duty_planner_state%rowtype;stamp timestamptz:=clock_timestamp();next_state jsonb;
begin
 select * into draft from public.duty_planner_state where id=1 for update;
 if not found then return null;end if;
 next_state:=jsonb_set(draft.state,'{updatedAt}',to_jsonb(to_char(stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),true);
 if next_state#>array['months',p_month] is not null then next_state:=jsonb_set(next_state,array['months',p_month,'completedAt'],'null'::jsonb,true);end if;
 insert into public.duty_planner_history(kind,revision,state,saved_at) values('rolling',draft.revision,draft.state,stamp) on conflict do nothing;
 update public.duty_planner_state set state=next_state,revision=revision+1,updated_at=greatest(stamp,updated_at+interval '1 microsecond'),updated_by=auth.uid() where id=1 returning revision into draft.revision;
 return draft.revision;
end;$$;
revoke all on function public.portal_duty_preference_touch_planner(text) from public,anon,authenticated,service_role;

create or replace function public.portal_duty_preferences_list(p_month text default null,p_request_id uuid default null,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token);manager boolean:=public.portal_has_permission('duty',p_token);
 chosen text:=p_month;next_months text[]:=public.portal_duty_preference_next_months();months text[];rows jsonb;payload jsonb;target public.portal_duty_preferences%rowtype;can_submit boolean;
begin
 if actor is null or coalesce((actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501';end if;
 if p_request_id is not null then
   select * into target from public.portal_duty_preferences where id=p_request_id and (manager or account_id=actor->>'id');
   if not found then raise exception 'Nöbet isteği bulunamadı veya erişim yetkin yok.' using errcode='42501';end if;
   chosen:=target.month;
 end if;
 chosen:=coalesce(chosen,next_months[1]);
 if chosen !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then raise exception 'Geçerli bir ay seç.' using errcode='22023';end if;
 select s.payload into payload from public.portal_state s where s.id=1;
 can_submit:=chosen=any(next_months) and payload#>array['plannerState','assistantRegistry',actor->>'id'] is not null and not coalesce((payload#>>array['plannerState','assistantRegistry',actor->>'id','archived'])::boolean,false);
 if manager then
   select array_agg(distinct month order by month) into months from (
     select to_char(date_trunc('month',now() at time zone 'Europe/Istanbul')+make_interval(months=>n),'YYYY-MM') as month from generate_series(-12,12) n
     union select month from public.portal_duty_preferences
     union select jsonb_object_keys(state->'months') from public.duty_planner_state where id=1
     union select chosen
   ) all_months;
 else
   if not chosen=any(next_months) and not exists(select 1 from public.portal_duty_preferences where account_id=actor->>'id' and month=chosen) then raise exception 'Yalnız sonraki üç ay için istek oluşturabilirsin.' using errcode='22023';end if;
   select array_agg(distinct m order by m) into months from unnest(next_months||array[chosen]) m;
 end if;
 select coalesce(jsonb_agg(to_jsonb(p) order by p.account_name,p.id),'[]'::jsonb) into rows from public.portal_duty_preferences p where month=chosen and (manager or account_id=actor->>'id');
 return jsonb_build_object('actorId',actor->>'id','canManage',manager,'month',chosen,'months',months,'nextMonths',next_months,'canSubmit',can_submit,'requests',rows,'finalization',case when manager then public.portal_duty_preference_finalization(chosen) else null end);
end;$$;

create or replace function public.portal_duty_preferences_submit(p_month text,p_wanted_dates date[],p_avoided_dates date[],p_note text default '',p_expected_version integer default null,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token);row public.portal_duty_preferences%rowtype;registry jsonb;wanted date[];avoided date[];note_text text:=btrim(coalesce(p_note,''));stamp timestamptz:=clock_timestamp();had_applied boolean;
begin
 if actor is null or coalesce((actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501';end if;
 if p_month is null or not p_month=any(public.portal_duty_preference_next_months()) then raise exception 'Yalnız sonraki üç ay için istek oluşturabilirsin.' using errcode='22023';end if;
 if p_wanted_dates is null or p_avoided_dates is null or cardinality(p_wanted_dates)>31 or cardinality(p_avoided_dates)>31 or length(note_text)>2000 then raise exception 'Tarihler veya not geçersiz; not en fazla 2000 karakter olabilir.' using errcode='22023';end if;
 if cardinality(p_wanted_dates)=0 and cardinality(p_avoided_dates)=0 and note_text='' then raise exception 'En az bir gün seç veya ek isteğini not olarak yaz.' using errcode='22023';end if;
 if exists(select 1 from unnest(p_wanted_dates||p_avoided_dates) d where d is null or to_char(d,'YYYY-MM')<>p_month) then raise exception 'Tüm tarihler seçilen aya ait olmalı.' using errcode='22023';end if;
 select coalesce(array_agg(distinct d order by d),'{}'::date[]) into wanted from unnest(p_wanted_dates) d;
 select coalesce(array_agg(distinct d order by d),'{}'::date[]) into avoided from unnest(p_avoided_dates) d;
 if wanted && avoided then raise exception 'Aynı gün hem istenen hem istenmeyen gün olamaz.' using errcode='22023';end if;
 select payload#>array['plannerState','assistantRegistry',actor->>'id'] into registry from public.portal_state where id=1;
 if registry is null or coalesce((registry->>'archived')::boolean,false) then raise exception 'Aktif asistan hesabı gerekli.' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('portal-duty-preferences',0));
 perform pg_advisory_xact_lock(hashtextextended('public.duty_planner_state',0));
 perform 1 from public.duty_planner_state where id=1 for update;
 select * into row from public.portal_duty_preferences where account_id=actor->>'id' and month=p_month for update;
 if (row.id is null and p_expected_version is not null) or (row.id is not null and row.version is distinct from p_expected_version) then raise exception 'İstek başka bir pencerede değişti. Yeniden yükle.' using errcode='40001';end if;
 if (select count(*) from public.portal_duty_preference_events where actor_id=actor->>'id' and action='submit' and created_at>stamp-interval '1 hour')>=30 then raise exception 'Saatlik istek düzenleme sınırına ulaştın. Daha sonra tekrar dene.' using errcode='22023';end if;
 if row.id is null then
   insert into public.portal_duty_preferences(account_id,account_name,month,wanted_dates,avoided_dates,note,submitted_at,updated_at)
   values(actor->>'id',registry->>'name',p_month,wanted,avoided,note_text,stamp,stamp) returning * into row;
 else
   delete from public.portal_duty_preference_applied where request_id=row.id;had_applied:=found;
   update public.portal_duty_preferences set account_name=registry->>'name',wanted_dates=wanted,avoided_dates=avoided,note=note_text,status='pending',version=version+1,
     review_note='',reviewed_at=null,reviewed_by=null,submitted_at=stamp,updated_at=greatest(stamp,updated_at+interval '1 microsecond'),applied_version=null,applied_at=null where id=row.id returning * into row;
   if had_applied then perform public.portal_duty_preference_touch_planner(p_month);end if;
 end if;
 insert into public.portal_duty_preference_events(request_id,actor_id,action,detail) values(row.id,actor->>'id','submit',jsonb_build_object('version',row.version,'removedApplied',coalesce(had_applied,false)));
 return to_jsonb(row);
end;$$;

create or replace function public.portal_duty_preferences_review(p_id uuid,p_action text,p_note text default '',p_expected_version integer default null,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token);row public.portal_duty_preferences%rowtype;next_status text;note_text text:=btrim(coalesce(p_note,''));had_applied boolean;stamp timestamptz:=clock_timestamp();
begin
 if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekli.' using errcode='42501';end if;
 next_status:=case p_action when 'approve' then 'approved' when 'reject' then 'rejected' when 'request_changes' then 'changes_requested' else null end;
 if next_status is null or length(note_text)>2000 or (p_action<>'approve' and note_text='') then raise exception 'Ret ve düzenleme isteği için açıklama gerekir; en fazla 2000 karakter yazabilirsin.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('portal-duty-preferences',0));
 perform pg_advisory_xact_lock(hashtextextended('public.duty_planner_state',0));
 perform 1 from public.duty_planner_state where id=1 for update;
 select * into row from public.portal_duty_preferences where id=p_id for update;
 if not found then raise exception 'İstek bulunamadı.' using errcode='22023';end if;
 if row.version is distinct from p_expected_version then raise exception 'İstek değişti. Güncel halini yeniden incele.' using errcode='40001';end if;
 if row.status=next_status and row.review_note=note_text then return to_jsonb(row);end if;
 delete from public.portal_duty_preference_applied where request_id=row.id;had_applied:=found;
 update public.portal_duty_preferences set status=next_status,review_note=note_text,reviewed_at=stamp,reviewed_by=actor->>'id',version=version+1,
 updated_at=greatest(stamp,updated_at+interval '1 microsecond'),applied_version=null,applied_at=null where id=p_id returning * into row;
 if had_applied then perform public.portal_duty_preference_touch_planner(row.month);end if;
 insert into public.portal_duty_preference_events(request_id,actor_id,action,detail) values(row.id,actor->>'id',p_action,jsonb_build_object('version',row.version,'note',note_text));
 return to_jsonb(row);
end;$$;

-- Shared deterministic transfer projection. No mutations in preview.
create or replace function public.portal_duty_preference_transfer_plan(p_month text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare draft public.duty_planner_state%rowtype;payload jsonb;row public.portal_duty_preferences%rowtype;person jsonb;registry jsonb;person_id text;matches integer;
 approved jsonb:='[]';unresolved jsonb:='[]';blockers jsonb:='[]';transfers jsonb:='[]';entries jsonb;d date;wanted boolean;token text;
begin
 select * into draft from public.duty_planner_state where id=1;
 select p.payload into payload from public.portal_state p where id=1;
 if draft.id is null then blockers:=blockers||jsonb_build_array(jsonb_build_object('id',null,'account_name','','message','Nöbet programı henüz başlatılmamış. Önce nöbet programını açıp kişi listesini kaydedin.'));end if;
 for row in select * from public.portal_duty_preferences where month=p_month order by account_name,id loop
   if row.status<>'approved' then unresolved:=unresolved||jsonb_build_array(to_jsonb(row));continue;end if;
   approved:=approved||jsonb_build_array(to_jsonb(row));entries:='[]';person:=null;person_id:=null;
   registry:=payload#>array['plannerState','assistantRegistry',row.account_id];
   if registry is null or coalesce((registry->>'archived')::boolean,false) then
     blockers:=blockers||jsonb_build_array(jsonb_build_object('id',row.id,'account_name',row.account_name,'message','Asistan kaydı aktif değil. İsteği yeniden değerlendirin.'));continue;
   end if;
   if nullif(registry->>'plannerPersonId','') is not null then
     select count(*),min(x->>'id') into matches,person_id from jsonb_array_elements(coalesce(draft.state->'people','[]')) x where x->>'id'=registry->>'plannerPersonId';
   else
     select count(*),min(x->>'id') into matches,person_id from jsonb_array_elements(coalesce(draft.state->'people','[]')) x where public.duty_planner_name_key(x->>'name')=public.duty_planner_name_key(registry->>'name');
   end if;
   if matches<>1 or person_id is null then
     blockers:=blockers||jsonb_build_array(jsonb_build_object('id',row.id,'account_name',row.account_name,'message','Nöbet programında kişi tekil olarak eşleştirilemedi. Programı açıp kişi listesini eşitleyin.'));continue;
   end if;
   select x into person from jsonb_array_elements(draft.state->'people') x where x->>'id'=person_id;
   if public.duty_planner_name_key(person->>'name')<>public.duty_planner_name_key(registry->>'name') then
     blockers:=blockers||jsonb_build_array(jsonb_build_object('id',row.id,'account_name',row.account_name,'message','Kişi kimliği ile isim eşleşmiyor. Programdaki kişi kaydını kontrol edin.'));continue;
   end if;
   foreach d in array row.wanted_dates||row.avoided_dates loop
     wanted:=d=any(row.wanted_dates);
     entries:=entries||jsonb_build_array(jsonb_build_object('id','portal-pref:'||row.id::text||':'||case when wanted then 'prefer:' else 'avoid:' end||d::text,
       'personId',person_id,'kind',case when wanted then 'prefer' else 'avoid' end,'start',d,'end',d,'note',row.note,
       'source','portal-duty-preference','sourceRequestId',row.id,'sourceAccountId',row.account_id,'sourceVersion',row.version,'sourceMonth',row.month));
   end loop;
   transfers:=transfers||jsonb_build_array(jsonb_build_object('id',row.id,'version',row.version,'entries',entries));
 end loop;
 token:=md5(jsonb_build_array(p_month,public.portal_duty_preference_month_signature(p_month),draft.revision,payload#>'{plannerState,assistantRegistry}',draft.state->'people')::text);
 return jsonb_build_object('month',p_month,'previewToken',token,'approved',approved,'unresolved',unresolved,'blockers',blockers,'transfers',transfers,
  'approvedCount',jsonb_array_length(approved),'entryCount',(select coalesce(sum(jsonb_array_length(x->'entries')),0) from jsonb_array_elements(transfers) x),
  'unresolvedCount',jsonb_array_length(unresolved),'plannerRevision',draft.revision,'willCreateMonth',not coalesce(draft.state->'months' ? p_month,false),'finalization',public.portal_duty_preference_finalization(p_month));
end;$$;
revoke all on function public.portal_duty_preference_transfer_plan(text) from public,anon,authenticated,service_role;

create or replace function public.portal_duty_preferences_preview_month(p_month text,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekli.' using errcode='42501';end if;
 if p_month is null or p_month !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then raise exception 'Geçerli bir ay seç.' using errcode='22023';end if;
 return public.portal_duty_preference_transfer_plan(p_month)-'transfers';
end;$$;

create or replace function public.portal_duty_preferences_finalize(p_month text,p_preview_token text,p_allow_unresolved boolean default false,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor jsonb:=public.portal_actor(p_token);plan jsonb;draft public.duty_planner_state%rowtype;transfer jsonb;stamp timestamptz:=clock_timestamp();next_state jsonb;signature text;changed boolean;current_applied jsonb;next_applied jsonb;rev bigint;
begin
 if not public.portal_has_permission('duty',p_token) then raise exception 'Nöbet yönetimi yetkisi gerekli.' using errcode='42501';end if;
 if p_month is null or p_month !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then raise exception 'Geçerli bir ay seç.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('portal-duty-preferences',0));
 perform pg_advisory_xact_lock(hashtextextended('public.duty_planner_state',0));
 select * into draft from public.duty_planner_state where id=1 for update;
 perform 1 from public.portal_duty_preferences where month=p_month for update;
 plan:=public.portal_duty_preference_transfer_plan(p_month);
 if p_preview_token is null or p_preview_token is distinct from plan->>'previewToken' then raise exception 'İstekler veya nöbet programı değişti. Son hali yeniden incele.' using errcode='40001';end if;
 if jsonb_array_length(plan->'blockers')>0 then raise exception 'Aktarılamayan kişi kayıtları var. Önizlemedeki sorunları düzelt.' using errcode='22023';end if;
 if (plan->>'unresolvedCount')::integer>0 and p_allow_unresolved is distinct from true then raise exception 'Onaylanmamış istekler var. Yalnız onaylıları aktarmayı ayrıca onayla.' using errcode='22023';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',request_id,'version',version,'entries',entries) order by request_id),'[]') into current_applied from public.portal_duty_preference_applied where month=p_month;
 select coalesce(jsonb_agg(x order by x->>'id'),'[]') into next_applied from jsonb_array_elements(plan->'transfers') x;
 changed:=current_applied is distinct from next_applied or (plan->>'willCreateMonth')::boolean;
 delete from public.portal_duty_preference_applied where month=p_month;
 for transfer in select value from jsonb_array_elements(plan->'transfers') loop
   insert into public.portal_duty_preference_applied(request_id,month,version,entries,applied_at) values((transfer->>'id')::uuid,p_month,(transfer->>'version')::integer,transfer->'entries',stamp);
   update public.portal_duty_preferences set applied_version=version,applied_at=case when applied_version=version and applied_at is not null then applied_at else stamp end where id=(transfer->>'id')::uuid;
 end loop;
 update public.portal_duty_preferences set applied_version=null,applied_at=null where month=p_month and status<>'approved';
 if changed then
   next_state:=jsonb_set(draft.state,'{months}',coalesce(draft.state->'months','{}')||jsonb_build_object(p_month,coalesce(draft.state#>array['months',p_month],'{}')||'{"completedAt":null}'::jsonb),true);
   next_state:=jsonb_set(next_state,'{updatedAt}',to_jsonb(to_char(stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),true);
   insert into public.duty_planner_history(kind,revision,state,saved_at) values('rolling',draft.revision,draft.state,stamp) on conflict do nothing;
   update public.duty_planner_state set state=next_state,revision=revision+1,updated_at=greatest(stamp,updated_at+interval '1 microsecond'),updated_by=auth.uid() where id=1 returning revision into rev;
 else rev:=draft.revision;end if;
 signature:=public.portal_duty_preference_month_signature(p_month);
 insert into public.portal_duty_preference_months(month,finalized_at,finalized_by,approved_count,unresolved_count,planner_revision,request_signature)
 values(p_month,stamp,actor->>'id',(plan->>'approvedCount')::integer,(plan->>'unresolvedCount')::integer,rev,signature)
 on conflict(month) do update set finalized_at=excluded.finalized_at,finalized_by=excluded.finalized_by,approved_count=excluded.approved_count,unresolved_count=excluded.unresolved_count,planner_revision=excluded.planner_revision,request_signature=excluded.request_signature;
 return jsonb_build_object('month',p_month,'appliedCount',(plan->>'approvedCount')::integer,'entryCount',(plan->>'entryCount')::integer,'skippedCount',(plan->>'unresolvedCount')::integer,'plannerRevision',rev,'finalizedAt',stamp,'changed',changed);
end;$$;

revoke all on function public.portal_duty_preferences_list(text,uuid,text),public.portal_duty_preferences_submit(text,date[],date[],text,integer,text),public.portal_duty_preferences_review(uuid,text,text,integer,text),public.portal_duty_preferences_preview_month(text,text),public.portal_duty_preferences_finalize(text,text,boolean,text),public.portal_save_duty_planner(jsonb,bigint,text) from public,anon,authenticated;
grant execute on function public.portal_duty_preferences_list(text,uuid,text),public.portal_duty_preferences_submit(text,date[],date[],text,integer,text),public.portal_duty_preferences_review(uuid,text,text,integer,text),public.portal_duty_preferences_preview_month(text,text),public.portal_duty_preferences_finalize(text,text,boolean,text),public.portal_save_duty_planner(jsonb,bigint,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
