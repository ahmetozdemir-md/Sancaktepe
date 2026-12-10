-- Personal duty swaps: partner consent, manager review, atomic publication to both lists.
-- Requires 016; all exposed operations authorize on the server. No credentials in rows.
begin;

create table if not exists public.portal_duty_swaps (
  id uuid primary key default gen_random_uuid(),
  requester_id text not null,
  requester_name text not null,
  partner_id text not null check(partner_id <> requester_id),
  partner_name text not null,
  requester_date date not null,
  partner_date date not null,
  requester_site text not null check(requester_site in ('Sancaktepe','Feriha Öz','Çekmeköy')),
  partner_site text not null check(partner_site in ('Sancaktepe','Feriha Öz','Çekmeköy')),
  requester_person_id text not null,
  partner_person_id text not null,
  requester_assignment_id text not null,
  partner_assignment_id text not null,
  status text not null default 'awaiting_partner' check(status in ('awaiting_partner','awaiting_admin','approved','rejected','cancelled','conflict')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  partner_responded_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by text,
  review_note text not null default '' check(length(review_note)<=1000),
  applied_changes jsonb,
  check(requester_date <> partner_date or requester_site <> partner_site)
);
create index if not exists portal_duty_swaps_pending_idx on public.portal_duty_swaps(status,updated_at desc);
create index if not exists portal_duty_swaps_people_idx on public.portal_duty_swaps(requester_id,partner_id,created_at desc);
create table if not exists public.portal_duty_swap_events (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.portal_duty_swaps(id),
  actor_id text not null,
  action text not null,
  created_at timestamptz not null default now(),
  detail jsonb not null default '{}'::jsonb
);
alter table public.portal_duty_swaps enable row level security;
alter table public.portal_duty_swap_events enable row level security;
revoke all on public.portal_duty_swaps,public.portal_duty_swap_events from public,anon,authenticated;

-- Preserve the duty planner's effective monthly roster and cohort history checks.
create or replace function public.portal_duty_person_active(p_state jsonb,p_person jsonb,p_date date)
returns boolean language plpgsql stable set search_path=pg_catalog,public as $$
declare v_month text:=to_char(p_date,'YYYY-MM');v_enabled boolean;v_group_id text;v_group jsonb;
begin
  if p_person is null or p_person->>'from'>to_char(p_date,'YYYY-MM-DD') then return false; end if;
  select (value->>'enabled')::boolean into v_enabled from jsonb_array_elements(coalesce(p_person->'rosterHistory','[]'::jsonb))
    where value->>'from'<=v_month order by value->>'from' desc limit 1;
  if not coalesce(v_enabled,nullif(p_person->>'until','') is null or to_char(p_date,'YYYY-MM-DD')<p_person->>'until') then return false; end if;
  select value->>'groupId' into v_group_id from jsonb_array_elements(coalesce(p_person->'groupHistory','[]'::jsonb))
    where value->>'from'<=v_month order by value->>'from' desc limit 1;
  v_group_id:=coalesce(v_group_id,p_person->>'groupId');
  select value into v_group from jsonb_array_elements(p_state->'groups') where value->>'id'=v_group_id;
  if v_group is null or v_group->>'from'>v_month then return false; end if;
  if nullif(v_group->>'until','') is null or v_month<v_group->>'until' then return true; end if;
  return exists(select 1 from jsonb_array_elements(p_state->'people') person where person->>'groupId'=v_group_id
    and person->>'from'<=to_char((date_trunc('month',p_date)+interval '1 month - 1 day')::date,'YYYY-MM-DD')
    and (select (h->>'enabled')::boolean from jsonb_array_elements(coalesce(person->'rosterHistory','[]'::jsonb)) h
      where h->>'from'<=v_month order by h->>'from' desc limit 1) is true);
end;
$$;
revoke all on function public.portal_duty_person_active(jsonb,jsonb,date) from public,anon,authenticated;

-- Pure transformation and safety checks. Preview and commit execute this exact same plan.
create or replace function public.portal_duty_swap_plan(p_payload jsonb,p_draft jsonb,p_request jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,public as $$
declare
  v_state jsonb:=p_payload->'plannerState';v_registry jsonb:=p_payload#>'{plannerState,assistantRegistry}';
  v_roster jsonb:=p_payload#>'{plannerState,dutyRoster}';v_assignments jsonb;v_manual jsonb;
  v_a jsonb;v_b jsonb;v_person_a jsonb;v_person_b jsonb;v_assignment_a jsonb;v_assignment_b jsonb;
  v_a_name text;v_b_name text;v_a_key text;v_b_key text;v_a_date date:=(p_request->>'requester_date')::date;v_b_date date:=(p_request->>'partner_date')::date;
  v_a_site text:=p_request->>'requester_site';v_b_site text:=p_request->>'partner_site';
  v_next_payload jsonb;v_next_draft jsonb;v_changes jsonb:='[]'::jsonb;v_warnings jsonb:='[]'::jsonb;
  v_day record;v_room record;v_person text;v_names jsonb;v_next_names jsonb;v_location jsonb;v_date text;v_count integer;v_item jsonb;
begin
  if jsonb_typeof(v_state) is distinct from 'object' or jsonb_typeof(v_registry) is distinct from 'object'
    or jsonb_typeof(v_roster) is distinct from 'object' or jsonb_typeof(p_draft->'assignments') is distinct from 'array' then
    raise exception 'İki nöbet listesinin kayıtları okunamadı.' using errcode='22023';
  end if;
  if v_a_date<(clock_timestamp() at time zone 'Europe/Istanbul')::date or v_b_date<(clock_timestamp() at time zone 'Europe/Istanbul')::date then
    raise exception 'Geçmiş tarihli nöbetler değiştirilemez.' using errcode='22023';
  end if;
  v_a:=v_registry->(p_request->>'requester_id');v_b:=v_registry->(p_request->>'partner_id');
  if v_a is null or v_b is null or coalesce((v_a->>'archived')::boolean,false) or coalesce((v_b->>'archived')::boolean,false)
    or p_request->>'requester_id'=p_request->>'partner_id' then
    raise exception 'Nöbet değişikliği için iki aktif asistan gereklidir.' using errcode='22023';
  end if;
  v_a_name:=v_a->>'name';v_b_name:=v_b->>'name';v_a_key:=public.duty_planner_name_key(v_a_name);v_b_key:=public.duty_planner_name_key(v_b_name);
  if v_a_key=v_b_key then raise exception 'Kişiler tekil olarak eşleştirilemedi.' using errcode='22023'; end if;
  if (select count(*) from jsonb_array_elements(coalesce(v_roster->to_char(v_a_date,'YYYY-MM-DD'),'[]'::jsonb)) x where public.duty_planner_name_key(x->>'name')=v_a_key)<>1
    or (select count(*) from jsonb_array_elements(coalesce(v_roster->to_char(v_b_date,'YYYY-MM-DD'),'[]'::jsonb)) x where public.duty_planner_name_key(x->>'name')=v_b_key)<>1
    or not exists(select 1 from jsonb_array_elements(v_roster->to_char(v_a_date,'YYYY-MM-DD')) x where public.duty_planner_name_key(x->>'name')=v_a_key and x->>'site'=v_a_site)
    or not exists(select 1 from jsonb_array_elements(v_roster->to_char(v_b_date,'YYYY-MM-DD')) x where public.duty_planner_name_key(x->>'name')=v_b_key and x->>'site'=v_b_site) then
    raise exception 'Seçilen nöbetler değişmiş. Güncel listeden yeni talep oluşturun.' using errcode='40001';
  end if;
  select value into v_person_a from jsonb_array_elements(p_draft->'people') where value->>'id'=p_request->>'requester_person_id';
  select value into v_person_b from jsonb_array_elements(p_draft->'people') where value->>'id'=p_request->>'partner_person_id';
  if v_person_a is null or v_person_b is null or public.duty_planner_name_key(v_person_a->>'name')<>v_a_key or public.duty_planner_name_key(v_person_b->>'name')<>v_b_key
    or (nullif(v_a->>'plannerPersonId','') is not null and v_a->>'plannerPersonId'<>p_request->>'requester_person_id')
    or (nullif(v_b->>'plannerPersonId','') is not null and v_b->>'plannerPersonId'<>p_request->>'partner_person_id') then
    raise exception 'Asistan ile nöbet programı kimlikleri eşleşmiyor. Yönetici kişi eşleştirmesini kontrol etmeli.' using errcode='40001';
  end if;
  if not public.portal_duty_person_active(p_draft,v_person_a,v_b_date) or not public.portal_duty_person_active(p_draft,v_person_b,v_a_date) then
    raise exception 'Asistanlardan biri devralacağı nöbet tarihinde aktif değil.' using errcode='22023';
  end if;
  select value into v_assignment_a from jsonb_array_elements(p_draft->'assignments') where value->>'id'=p_request->>'requester_assignment_id';
  select value into v_assignment_b from jsonb_array_elements(p_draft->'assignments') where value->>'id'=p_request->>'partner_assignment_id';
  if (select count(*) from jsonb_array_elements(p_draft->'assignments') x where x->>'personId'=p_request->>'requester_person_id' and x->>'date'=to_char(v_a_date,'YYYY-MM-DD'))<>1
    or (select count(*) from jsonb_array_elements(p_draft->'assignments') x where x->>'personId'=p_request->>'partner_person_id' and x->>'date'=to_char(v_b_date,'YYYY-MM-DD'))<>1
    or v_assignment_a is null or v_assignment_b is null or v_assignment_a->>'personId'<>p_request->>'requester_person_id'
    or v_assignment_b->>'personId'<>p_request->>'partner_person_id' or v_assignment_a->>'date'<>to_char(v_a_date,'YYYY-MM-DD')
    or v_assignment_b->>'date'<>to_char(v_b_date,'YYYY-MM-DD') or v_assignment_a->>'site'<>v_a_site or v_assignment_b->>'site'<>v_b_site then
    raise exception 'Nöbet programındaki seçili görevler değişmiş. Güncel listeden yeni talep oluşturun.' using errcode='40001';
  end if;
  -- Change the assignee, retaining each date, hospital and stable assignment slot id.
  select jsonb_agg(case when x->>'id'=p_request->>'requester_assignment_id' then x||jsonb_build_object('personId',p_request->>'partner_person_id','overrides',jsonb_build_array('approved-duty-swap'))
    when x->>'id'=p_request->>'partner_assignment_id' then x||jsonb_build_object('personId',p_request->>'requester_person_id','overrides',jsonb_build_array('approved-duty-swap')) else x end order by ord)
    into v_assignments from jsonb_array_elements(p_draft->'assignments') with ordinality t(x,ord);
  if exists(select 1 from jsonb_array_elements(v_assignments) x join jsonb_array_elements(v_assignments) y
    on x->>'personId'=y->>'personId' and x->>'id'<>y->>'id'
    and abs((x->>'date')::date-(y->>'date')::date)<=1
    where x->>'id' in (p_request->>'requester_assignment_id',p_request->>'partner_assignment_id')) then
    raise exception 'Değişiklik aynı güne iki nöbet veya arka arkaya günlerde nöbet oluşturuyor.' using errcode='22023';
  end if;
  for v_day in select key,value from jsonb_each(v_roster) where key in (to_char(v_a_date,'YYYY-MM-DD'),to_char(v_b_date,'YYYY-MM-DD')) loop
    select jsonb_agg(case when v_day.key=to_char(v_a_date,'YYYY-MM-DD') and public.duty_planner_name_key(x->>'name')=v_a_key then x||jsonb_build_object('name',v_b_name)
      when v_day.key=to_char(v_b_date,'YYYY-MM-DD') and public.duty_planner_name_key(x->>'name')=v_b_key then x||jsonb_build_object('name',v_a_name) else x end order by ord)
      into v_names from jsonb_array_elements(v_day.value) with ordinality t(x,ord);
    v_roster:=jsonb_set(v_roster,array[v_day.key],v_names,false);
  end loop;
  -- The published list can contain unpublished draft differences. Check it independently.
  if exists(with duties as(select day.key::date date,public.duty_planner_name_key(x->>'name') name from jsonb_each(v_roster) day
      cross join lateral jsonb_array_elements(day.value) x where public.duty_planner_name_key(x->>'name') in (v_a_key,v_b_key))
    select 1 from duties a join duties b on a.name=b.name and b.date=a.date+1
    where a.date in(v_a_date,v_b_date) or b.date in(v_a_date,v_b_date))
    or exists(select 1 from jsonb_each(v_roster) day cross join lateral jsonb_array_elements(day.value) x
      where day.key in(to_char(v_a_date,'YYYY-MM-DD'),to_char(v_b_date,'YYYY-MM-DD')) group by day.key,public.duty_planner_name_key(x->>'name') having count(*)>1) then
    raise exception 'Yayımlanmış listede aynı gün veya ardışık gün nöbet çakışması oluşuyor.' using errcode='22023';
  end if;
  v_manual:=coalesce(v_state->'manualAssignments','{}'::jsonb);
  for v_item in select * from jsonb_array_elements(jsonb_build_array(jsonb_build_object('name',v_b_name,'date',to_char(v_a_date+1,'YYYY-MM-DD')),jsonb_build_object('name',v_a_name,'date',to_char(v_b_date+1,'YYYY-MM-DD')))) loop
    v_date:=v_item->>'date';v_person:=v_item->>'name';
    for v_room in select key,value from jsonb_each(coalesce(v_manual->v_date,'{}'::jsonb)) loop
      select value into v_location from jsonb_array_elements(v_state->'locations') where value->>'id'=v_room.key and value->>'kind'='normal';
      if not found then continue; end if;
      if jsonb_typeof(v_room.value) is distinct from 'array' then raise exception 'Günlük görev kaydı okunamadı.' using errcode='22023'; end if;
      select coalesce(jsonb_agg(x order by ord),'[]'::jsonb) into v_next_names from jsonb_array_elements(v_room.value) with ordinality t(x,ord)
        where public.duty_planner_name_key(x#>>'{}')<>public.duty_planner_name_key(v_person);
      if v_next_names is distinct from v_room.value then
        v_changes:=v_changes||jsonb_build_array(jsonb_build_object('date',v_date,'name',v_person,'locationId',v_room.key,'location',v_location->>'name','site',v_location->>'site','action','remove','reason','Nöbet ertesi dinlenme','before',v_room.value,'after',v_next_names));
        v_manual:=jsonb_set(v_manual,array[v_date,v_room.key],v_next_names,false);
      end if;
    end loop;
  end loop;
  for v_item in select * from jsonb_array_elements(jsonb_build_array(jsonb_build_object('name',v_b_name,'personId',p_request->>'partner_person_id','date',to_char(v_a_date,'YYYY-MM-DD')),jsonb_build_object('name',v_a_name,'personId',p_request->>'requester_person_id','date',to_char(v_b_date,'YYYY-MM-DD')))) loop
    if exists(select 1 from jsonb_array_elements(coalesce(p_draft->'absences','[]'::jsonb)) x where x->>'personId'=v_item->>'personId' and x->>'start'<=v_item->>'date' and x->>'end'>=v_item->>'date') then
      v_warnings:=v_warnings||jsonb_build_array((v_item->>'name')||' için '||(v_item->>'date')||' tarihinde izin veya nöbet muafiyeti kaydı var.');
    end if;
    if exists(select 1 from jsonb_array_elements(coalesce(p_draft->'requests','[]'::jsonb)) x where x->>'personId'=v_item->>'personId' and x->>'kind'='avoid' and x->>'start'<=v_item->>'date' and x->>'end'>=v_item->>'date') then
      v_warnings:=v_warnings||jsonb_build_array((v_item->>'name')||' bu tarihe nöbet yazılmamasını istemiş.');
    end if;
  end loop;
  if v_a_site<>v_b_site then v_warnings:=v_warnings||jsonb_build_array('Farklı hastaneler arasında değişiklik: tarih ve hastane görevle birlikte devredilir.'); end if;
  if v_state#>array['assistantRanks',v_a_name] is distinct from v_state#>array['assistantRanks',v_b_name] then v_warnings:=v_warnings||jsonb_build_array('Farklı kıdemler arasında değişiklik: günlük ekip dağılımını ve yetkinlikleri kontrol edin.'); end if;
  v_next_payload:=jsonb_set(jsonb_set(p_payload,'{plannerState,dutyRoster}',v_roster,true),'{plannerState,manualAssignments}',v_manual,true);
  v_next_draft:=jsonb_set(p_draft,'{assignments}',v_assignments,true);
  return jsonb_build_object('payload',v_next_payload,'draft',v_next_draft,'dailyChanges',v_changes,'warnings',v_warnings,
    'duties',jsonb_build_array(jsonb_build_object('date',v_a_date,'site',v_a_site,'before',v_a_name,'after',v_b_name),jsonb_build_object('date',v_b_date,'site',v_b_site,'before',v_b_name,'after',v_a_name)),
    'note','Nöbet ertesi görünümü yeni nöbetlere göre güncellenir. Eski nöbet ertesi nedeniyle boşalan güne otomatik oda ataması yapılmaz.');
end;
$$;
revoke all on function public.portal_duty_swap_plan(jsonb,jsonb,jsonb) from public,anon,authenticated;

create or replace function public.portal_duty_swaps_list(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor jsonb:=public.portal_actor(p_token);v_admin boolean:=public.portal_has_permission('full',p_token);v_payload jsonb;v_people jsonb;v_requests jsonb;
begin
  if v_actor is null or v_actor->>'id' is null or coalesce((v_actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501'; end if;
  select payload into v_payload from public.portal_state where id=1;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.key,'name',r.value->>'name','duties',(
    select coalesce(jsonb_agg(jsonb_build_object('date',d.key,'site',x->>'site') order by d.key),'[]'::jsonb)
    from jsonb_each(coalesce(v_payload#>'{plannerState,dutyRoster}','{}'::jsonb)) d cross join lateral jsonb_array_elements(d.value) x
    where d.key>=to_char((clock_timestamp() at time zone 'Europe/Istanbul')::date,'YYYY-MM-DD') and public.duty_planner_name_key(x->>'name')=public.duty_planner_name_key(r.value->>'name')))
    order by r.value->>'name'),'[]'::jsonb) into v_people
    from jsonb_each(coalesce(v_payload#>'{plannerState,assistantRegistry}','{}'::jsonb)) r
    where not coalesce((r.value->>'archived')::boolean,false);
  select coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('actionRequired',(s.status='awaiting_partner' and s.partner_id=v_actor->>'id') or (s.status='awaiting_admin' and v_admin)) order by s.created_at desc),'[]'::jsonb)
    into v_requests from (select * from public.portal_duty_swaps where v_admin or requester_id=v_actor->>'id' or partner_id=v_actor->>'id'
      order by (status in('awaiting_partner','awaiting_admin')) desc,created_at desc limit 500) s;
  return jsonb_build_object('actorId',v_actor->>'id','canApprove',v_admin,'people',v_people,'requests',v_requests);
end;
$$;

create or replace function public.portal_duty_swaps_create(p_partner_id text,p_own_date date,p_partner_date date,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor jsonb:=public.portal_actor(p_token);v_payload jsonb;v_draft jsonb;v_registry jsonb;v_a jsonb;v_b jsonb;v_ra jsonb;v_rb jsonb;v_ap text;v_bp text;v_aa jsonb;v_ba jsonb;v_request public.portal_duty_swaps%rowtype;v_input jsonb;
begin
  if v_actor is null or v_actor->>'id' is null or coalesce((v_actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('portal-duty-swaps',0));
  select state into v_draft from public.duty_planner_state where id=1 for update;
  select payload into v_payload from public.portal_state where id=1 for update;
  v_registry:=v_payload#>'{plannerState,assistantRegistry}';v_a:=v_registry->(v_actor->>'id');v_b:=v_registry->p_partner_id;
  if v_a is null or v_b is null or p_partner_id=v_actor->>'id' or coalesce((v_a->>'archived')::boolean,false) or coalesce((v_b->>'archived')::boolean,false) then raise exception 'İki aktif asistan seçilmelidir.' using errcode='22023'; end if;
  if (select count(*) from public.portal_duty_swaps where requester_id=v_actor->>'id' and created_at>now()-interval '1 hour')>=10 then raise exception 'Saatlik talep sınırına ulaştın. Daha sonra yeniden dene.' using errcode='22023'; end if;
  if (select count(*) from jsonb_array_elements(coalesce(v_payload#>array['plannerState','dutyRoster',to_char(p_own_date,'YYYY-MM-DD')],'[]'::jsonb)) x where public.duty_planner_name_key(x->>'name')=public.duty_planner_name_key(v_a->>'name'))<>1
    or (select count(*) from jsonb_array_elements(coalesce(v_payload#>array['plannerState','dutyRoster',to_char(p_partner_date,'YYYY-MM-DD')],'[]'::jsonb)) x where public.duty_planner_name_key(x->>'name')=public.duty_planner_name_key(v_b->>'name'))<>1 then raise exception 'Seçilen tarihlerde kişilerin kayıtlı tekil nöbeti bulunamadı.' using errcode='22023'; end if;
  select x into v_ra from jsonb_array_elements(v_payload#>array['plannerState','dutyRoster',to_char(p_own_date,'YYYY-MM-DD')]) x where public.duty_planner_name_key(x->>'name')=public.duty_planner_name_key(v_a->>'name');
  select x into v_rb from jsonb_array_elements(v_payload#>array['plannerState','dutyRoster',to_char(p_partner_date,'YYYY-MM-DD')]) x where public.duty_planner_name_key(x->>'name')=public.duty_planner_name_key(v_b->>'name');
  select min(x->>'id') into v_ap from jsonb_array_elements(v_draft->'people') x where public.duty_planner_name_key(x->>'name')=public.duty_planner_name_key(v_a->>'name') having count(*)=1;
  select min(x->>'id') into v_bp from jsonb_array_elements(v_draft->'people') x where public.duty_planner_name_key(x->>'name')=public.duty_planner_name_key(v_b->>'name') having count(*)=1;
  select x into v_aa from jsonb_array_elements(v_draft->'assignments') x where x->>'personId'=v_ap and x->>'date'=to_char(p_own_date,'YYYY-MM-DD') and x->>'site'=v_ra->>'site';
  select x into v_ba from jsonb_array_elements(v_draft->'assignments') x where x->>'personId'=v_bp and x->>'date'=to_char(p_partner_date,'YYYY-MM-DD') and x->>'site'=v_rb->>'site';
  if v_ap is null or v_bp is null or v_aa is null or v_ba is null then raise exception 'Nöbet programı ile yayımlanmış liste eşleşmiyor. Yönetici iki listeyi eşitlemeli.' using errcode='40001'; end if;
  if exists(select 1 from public.portal_duty_swaps where status in('awaiting_partner','awaiting_admin') and ((requester_assignment_id=v_aa->>'id' and partner_assignment_id=v_ba->>'id') or (requester_assignment_id=v_ba->>'id' and partner_assignment_id=v_aa->>'id'))) then raise exception 'Bu iki nöbet için zaten bekleyen bir talep var.' using errcode='22023'; end if;
  v_input:=jsonb_build_object('requester_id',v_actor->>'id','partner_id',p_partner_id,'requester_date',p_own_date,'partner_date',p_partner_date,'requester_site',v_ra->>'site','partner_site',v_rb->>'site','requester_person_id',v_ap,'partner_person_id',v_bp,'requester_assignment_id',v_aa->>'id','partner_assignment_id',v_ba->>'id');
  perform public.portal_duty_swap_plan(v_payload,v_draft,v_input);
  insert into public.portal_duty_swaps(requester_id,requester_name,partner_id,partner_name,requester_date,partner_date,requester_site,partner_site,requester_person_id,partner_person_id,requester_assignment_id,partner_assignment_id)
    values(v_actor->>'id',v_a->>'name',p_partner_id,v_b->>'name',p_own_date,p_partner_date,v_ra->>'site',v_rb->>'site',v_ap,v_bp,v_aa->>'id',v_ba->>'id') returning * into v_request;
  insert into public.portal_duty_swap_events(request_id,actor_id,action) values(v_request.id,v_actor->>'id','created');
  return to_jsonb(v_request);
end;
$$;

create or replace function public.portal_duty_swaps_respond(p_id uuid,p_action text,p_note text default '',p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor jsonb:=public.portal_actor(p_token);v_request public.portal_duty_swaps%rowtype;v_admin boolean:=public.portal_has_permission('full',p_token);v_status text;v_payload jsonb;v_draft jsonb;
begin
  if v_actor is null or v_actor->>'id' is null or coalesce((v_actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501'; end if;
  if length(coalesce(p_note,''))>1000 then raise exception 'Açıklama en fazla 1000 karakter olabilir.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('portal-duty-swaps',0));
  select * into v_request from public.portal_duty_swaps where id=p_id for update;
  if not found or not(v_admin or v_request.requester_id=v_actor->>'id' or v_request.partner_id=v_actor->>'id') then raise exception 'Bu talebe erişim yetkin yok.' using errcode='42501'; end if;
  if v_request.status not in('awaiting_partner','awaiting_admin') then raise exception 'Bu talep artık beklemiyor. Listeyi yenile.' using errcode='40001'; end if;
  if p_action='accept' and v_request.partner_id=v_actor->>'id' and v_request.status='awaiting_partner' then
    select state into v_draft from public.duty_planner_state where id=1;
    select payload into v_payload from public.portal_state where id=1;
    begin perform public.portal_duty_swap_plan(v_payload,v_draft,to_jsonb(v_request));
    exception when serialization_failure or invalid_parameter_value then
      update public.portal_duty_swaps set status='conflict',review_note=sqlerrm,updated_at=clock_timestamp() where id=p_id returning * into v_request;
      insert into public.portal_duty_swap_events(request_id,actor_id,action,detail) values(p_id,v_actor->>'id','conflict',jsonb_build_object('message',v_request.review_note));
      return to_jsonb(v_request);
    end;
    v_status:='awaiting_admin';
  elsif p_action='reject' and (v_request.partner_id=v_actor->>'id' or (v_admin and v_request.status='awaiting_admin')) then v_status:='rejected';
  elsif p_action='cancel' and v_request.requester_id=v_actor->>'id' then v_status:='cancelled';
  else raise exception 'Bu işlem için yetkin yok.' using errcode='42501'; end if;
  update public.portal_duty_swaps set status=v_status,updated_at=clock_timestamp(),review_note=coalesce(p_note,''),
    partner_responded_at=case when v_request.partner_id=v_actor->>'id' then clock_timestamp() else partner_responded_at end,
    reviewed_at=case when v_status='rejected' and v_admin then clock_timestamp() else reviewed_at end,
    reviewed_by=case when v_status='rejected' and v_admin then v_actor->>'id' else reviewed_by end where id=p_id returning * into v_request;
  insert into public.portal_duty_swap_events(request_id,actor_id,action,detail) values(p_id,v_actor->>'id',p_action,jsonb_build_object('note',coalesce(p_note,'')));
  return to_jsonb(v_request);
end;
$$;

create or replace function public.portal_duty_swaps_preview(p_id uuid,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_request public.portal_duty_swaps%rowtype;v_draft public.duty_planner_state%rowtype;v_payload jsonb;v_revision timestamptz;v_plan jsonb;
begin
  if not public.portal_has_permission('full',p_token) then raise exception 'Yönetici onayı yetkisi gerekli.' using errcode='42501'; end if;
  select * into v_request from public.portal_duty_swaps where id=p_id;
  if not found or v_request.status<>'awaiting_admin' then raise exception 'Talep yönetici onayı beklemiyor.' using errcode='40001'; end if;
  select * into v_draft from public.duty_planner_state where id=1;
  select payload,updated_at into v_payload,v_revision from public.portal_state where id=1;
  v_plan:=public.portal_duty_swap_plan(v_payload,v_draft.state,to_jsonb(v_request));
  return (v_plan-'payload')||jsonb_build_object('request',to_jsonb(v_request),'portalRevision',v_revision,'draftRevision',v_draft.revision);
end;
$$;

create or replace function public.portal_duty_swaps_approve(p_id uuid,p_portal_revision timestamptz,p_draft_revision bigint,p_confirm_changes boolean,p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor jsonb:=public.portal_actor(p_token);v_request public.portal_duty_swaps%rowtype;v_draft public.duty_planner_state%rowtype;v_payload jsonb;v_revision timestamptz;v_plan jsonb;v_next jsonb;v_now timestamptz;v_change jsonb;
begin
  if not public.portal_has_permission('full',p_token) then raise exception 'Yönetici onayı yetkisi gerekli.' using errcode='42501'; end if;
  if p_confirm_changes is distinct from true then raise exception 'Nöbet ve günlük plan değişikliklerini inceleyip onaylayın.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('portal-duty-swaps',0));
  -- Same lock order as publication: draft, then portal. Both writes commit or roll back together.
  select * into v_draft from public.duty_planner_state where id=1 for update;
  select payload,updated_at into v_payload,v_revision from public.portal_state where id=1 for update;
  select * into v_request from public.portal_duty_swaps where id=p_id for update;
  if not found or v_request.status<>'awaiting_admin' then raise exception 'Talep artık onay beklemiyor.' using errcode='40001'; end if;
  if p_portal_revision is distinct from v_revision or p_draft_revision is distinct from v_draft.revision then raise exception 'Listeler önizlemeden sonra değişti. Yeniden inceleyin.' using errcode='40001'; end if;
  begin v_plan:=public.portal_duty_swap_plan(v_payload,v_draft.state,to_jsonb(v_request));
  exception when serialization_failure or invalid_parameter_value then
    update public.portal_duty_swaps set status='conflict',review_note=sqlerrm,updated_at=clock_timestamp() where id=p_id returning * into v_request;
    insert into public.portal_duty_swap_events(request_id,actor_id,action,detail) values(p_id,v_actor->>'id','conflict',jsonb_build_object('message',v_request.review_note));
    return jsonb_build_object('request',to_jsonb(v_request),'applied',false);
  end;
  v_now:=greatest(clock_timestamp(),v_revision+interval '1 microsecond',v_draft.updated_at+interval '1 microsecond');
  v_next:=jsonb_set(v_plan->'draft','{updatedAt}',to_jsonb(to_char(v_now at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),true);
  insert into public.portal_state_history(state_id,payload,saved_at,source) values(1,v_payload,v_now,'duty-swap:'||p_id::text);
  insert into public.duty_planner_history(kind,revision,state,saved_at) values('rolling',v_draft.revision,v_draft.state,v_now) on conflict do nothing;
  insert into public.duty_planner_history(kind,revision,state,saved_at,month) values('completed',v_draft.revision,v_draft.state,v_now,to_char(v_request.requester_date,'YYYY-MM'));
  update public.duty_planner_state set state=v_next,revision=revision+1,updated_at=v_now,updated_by=auth.uid(),last_published_at=v_now,last_published_revision=revision+1 where id=1;
  update public.portal_state set payload=v_plan->'payload',updated_at=v_now where id=1;
  -- Record newly removed room placements for the existing conservative recovery workflow.
  for v_change in select value from jsonb_array_elements(v_plan->'dailyChanges') loop
    insert into public.duty_planner_room_changes(publication_month,duty_date,date,name,location_id,site,room_before,day_after,removed_at)
      values(to_char((v_change->>'date')::date-1,'YYYY-MM'),(v_change->>'date')::date-1,(v_change->>'date')::date,v_change->>'name',v_change->>'locationId',coalesce(v_change->>'site',''),v_change->'before',v_plan#>array['payload','plannerState','manualAssignments',v_change->>'date'],v_now);
  end loop;
  update public.portal_duty_swaps set status='approved',updated_at=v_now,reviewed_at=v_now,reviewed_by=v_actor->>'id',applied_changes=(v_plan-'payload'-'draft') where id=p_id returning * into v_request;
  insert into public.portal_duty_swap_events(request_id,actor_id,action,detail) values(p_id,v_actor->>'id','approved',jsonb_build_object('portalRevision',v_now,'draftRevision',v_draft.revision+1,'changes',v_request.applied_changes));
  with changed as(update public.portal_duty_swaps set status='conflict',updated_at=v_now,review_note='Bu talebin nöbetlerinden biri başka bir onayla değişti. Yeni talep oluşturun.'
    where id<>p_id and status in('awaiting_partner','awaiting_admin') and
      (requester_assignment_id in(v_request.requester_assignment_id,v_request.partner_assignment_id) or partner_assignment_id in(v_request.requester_assignment_id,v_request.partner_assignment_id)) returning id)
    insert into public.portal_duty_swap_events(request_id,actor_id,action,detail) select id,v_actor->>'id','conflict',jsonb_build_object('approvedRequest',p_id) from changed;
  return jsonb_build_object('request',to_jsonb(v_request),'applied',true,'portalRevision',v_now,'draftRevision',v_draft.revision+1,'payload',v_plan->'payload');
end;
$$;

revoke all on function public.portal_duty_swaps_list(text),public.portal_duty_swaps_create(text,date,date,text),public.portal_duty_swaps_respond(uuid,text,text,text),public.portal_duty_swaps_preview(uuid,text),public.portal_duty_swaps_approve(uuid,timestamptz,bigint,boolean,text) from public,anon,authenticated;
grant execute on function public.portal_duty_swaps_list(text),public.portal_duty_swaps_create(text,date,date,text),public.portal_duty_swaps_respond(uuid,text,text,text),public.portal_duty_swaps_preview(uuid,text),public.portal_duty_swaps_approve(uuid,timestamptz,bigint,boolean,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
