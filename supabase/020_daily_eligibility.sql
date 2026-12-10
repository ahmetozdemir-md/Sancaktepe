-- Daily-list eligibility is independent of duty participation. Existing assignments remain.
begin;

create or replace function public.portal_daily_assignment_cells(p_state jsonb)
returns table(cell_path text[], person_key text)
language sql immutable set search_path=pg_catalog,public as $$
  select array['manualAssignments',day.key,room.key],public.duty_planner_name_key(person.value#>>'{}')
    from jsonb_each(case when jsonb_typeof(p_state->'manualAssignments')='object' then p_state->'manualAssignments' else '{}'::jsonb end) day
    cross join lateral jsonb_each(case when jsonb_typeof(day.value)='object' then day.value else '{}'::jsonb end) room
    cross join lateral jsonb_array_elements(case when jsonb_typeof(room.value)='array' then room.value else '[]'::jsonb end) person
    where jsonb_typeof(person.value)='string'
  union all
  select array['locationOwners',room.key],public.duty_planner_name_key(person.value#>>'{}')
    from jsonb_each(case when jsonb_typeof(p_state->'locationOwners')='object' then p_state->'locationOwners' else '{}'::jsonb end) room
    cross join lateral jsonb_array_elements(case when jsonb_typeof(room.value)='array' then room.value else '[]'::jsonb end) person
    where jsonb_typeof(person.value)='string'
  union all
  select array['locationOwnersByMonth',month.key,room.key],public.duty_planner_name_key(person.value#>>'{}')
    from jsonb_each(case when jsonb_typeof(p_state->'locationOwnersByMonth')='object' then p_state->'locationOwnersByMonth' else '{}'::jsonb end) month
    cross join lateral jsonb_each(case when jsonb_typeof(month.value)='object' then month.value else '{}'::jsonb end) room
    cross join lateral jsonb_array_elements(case when jsonb_typeof(room.value)='array' then room.value else '[]'::jsonb end) person
    where jsonb_typeof(person.value)='string'
  union all
  select array['postDutyPoolByMonth',month.key],public.duty_planner_name_key(person.value#>>'{}')
    from jsonb_each(case when jsonb_typeof(p_state->'postDutyPoolByMonth')='object' then p_state->'postDutyPoolByMonth' else '{}'::jsonb end) month
    cross join lateral jsonb_array_elements(case when jsonb_typeof(month.value)='array' then month.value else '[]'::jsonb end) person
    where jsonb_typeof(person.value)='string';
$$;
revoke all on function public.portal_daily_assignment_cells(jsonb) from public,anon,authenticated,service_role;

create or replace function public.guard_daily_eligibility_payload()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare old_state jsonb:='{}'; next_state jsonb; registry jsonb; entry record;
  old_entry jsonb; invalid_name text;
begin
  if tg_op='UPDATE' then old_state:=coalesce(old.payload->'plannerState','{}'::jsonb); end if;
  next_state:=coalesce(new.payload->'plannerState','{}'::jsonb);
  registry:=coalesce(next_state->'assistantRegistry','{}'::jsonb);
  if jsonb_typeof(registry) is distinct from 'object' then return new; end if;
  for entry in select key,value from jsonb_each(registry) loop
    old_entry:=old_state#>array['assistantRegistry',entry.key];
    -- Older open windows must not silently remove a newly configured exclusion.
    if not (entry.value ? 'dailyExcluded') and old_entry ? 'dailyExcluded' then
      entry.value:=jsonb_set(entry.value,'{dailyExcluded}',old_entry->'dailyExcluded',true);
      registry:=jsonb_set(registry,array[entry.key],entry.value,false);
    end if;
    if entry.value ? 'dailyExcluded' and jsonb_typeof(entry.value->'dailyExcluded') is distinct from 'boolean' then
      raise exception 'Günlük listeye katılım seçeneği geçersiz: %.',entry.value->>'name' using errcode='22023';
    end if;
  end loop;
  -- Most saves only change preferences, ranks, duties or the participation flag. No daily
  -- additions are possible then, so avoid expanding an entire historical schedule.
  if jsonb_build_array(next_state->'manualAssignments',next_state->'locationOwners',next_state->'locationOwnersByMonth',next_state->'postDutyPoolByMonth')
    is distinct from jsonb_build_array(old_state->'manualAssignments',old_state->'locationOwners',old_state->'locationOwnersByMonth',old_state->'postDutyPoolByMonth')
    and exists(select 1 from jsonb_each(registry) r where r.value->'dailyExcluded'='true'::jsonb) then
    -- Flatten each schedule once and compare (stable identity, slot) sets. Correlated
    -- per-person scans become quadratic on the real multi-year schedule.
    with excluded_names as materialized (
      select distinct r.key as identity_id,r.value->>'name' as display_name,public.duty_planner_name_key(names.name) as person_key
      from jsonb_each(registry) r
      cross join lateral (
        select r.value->>'name' as name union all select old_state#>>array['assistantRegistry',r.key,'name']
        union all select value#>>'{}' from jsonb_array_elements(case when jsonb_typeof(r.value->'aliases')='array' then r.value->'aliases' else '[]'::jsonb end) where jsonb_typeof(value)='string'
        union all select value#>>'{}' from jsonb_array_elements(case when jsonb_typeof(old_state#>array['assistantRegistry',r.key,'aliases'])='array' then old_state#>array['assistantRegistry',r.key,'aliases'] else '[]'::jsonb end) where jsonb_typeof(value)='string'
      ) names
      where r.value->'dailyExcluded'='true'::jsonb and names.name is not null
    ), old_cells as materialized (
      select * from public.portal_daily_assignment_cells(old_state)
    ), new_cells as materialized (
      select * from public.portal_daily_assignment_cells(next_state)
    ), existing_slots as materialized (
      select names.identity_id,cells.cell_path from old_cells cells join excluded_names names using(person_key)
      union
      -- locationOwners is a legacy projection of an existing monthly map.
      select names.identity_id,array['locationOwners',cells.cell_path[3]]
        from old_cells cells join excluded_names names using(person_key)
        where cells.cell_path[1]='locationOwnersByMonth'
          and next_state#>array['locationOwnersByMonth',cells.cell_path[2]]=next_state->'locationOwners'
    ), additions as (
      select names.identity_id,cells.cell_path from new_cells cells join excluded_names names using(person_key)
      except
      select identity_id,cell_path from existing_slots
    )
    select names.display_name into invalid_name from additions join excluded_names names using(identity_id) limit 1;
    if found then
      raise exception '% günlük listeye dahil değil; yeni günlük görev veya dağılım kaydı eklenemez.',invalid_name using errcode='22023';
    end if;
  end if;
  if registry is distinct from next_state->'assistantRegistry' then
    new.payload:=jsonb_set(new.payload,'{plannerState,assistantRegistry}',registry,true);
  end if;
  return new;
end;
$$;
revoke all on function public.guard_daily_eligibility_payload() from public,anon,authenticated,service_role;
drop trigger if exists guard_daily_eligibility_payload on public.portal_state;
-- Runs after guard_assistant_registry_payload, including its legacy-registry preservation.
create trigger guard_daily_eligibility_payload before insert or update of payload on public.portal_state
  for each row execute function public.guard_daily_eligibility_payload();

-- Repair the already saved leading empty ranks once. Internal gaps stay intact; missing or
-- invalid active ranks count as 1, matching the client helper and preventing accidental shifts.
do $$
declare current_payload jsonb; current_revision timestamptz; next_revision timestamptz;
  ranks jsonb; person text; rank_text text; rank_value numeric; first_rank numeric:=null;
begin
  perform pg_advisory_xact_lock(hashtextextended('public.portal_state',0));
  select payload,updated_at into current_payload,current_revision from public.portal_state where id=1 for update;
  if not found or jsonb_typeof(current_payload#>'{plannerState,assistants}') is distinct from 'array'
    or jsonb_typeof(current_payload#>'{plannerState,assistantRanks}') is distinct from 'object' then return; end if;
  ranks:=current_payload#>'{plannerState,assistantRanks}';
  for person in select jsonb_array_elements_text(current_payload#>'{plannerState,assistants}') loop
    rank_text:=ranks->>person;
    rank_value:=case when rank_text ~ '^[0-9]+$' and length(rank_text)<=16 then rank_text::numeric else 1 end;
    if rank_value<1 or rank_value>9007199254740991 then rank_value:=1; end if;
    first_rank:=least(first_rank,rank_value);
  end loop;
  if first_rank is null or first_rank<=1 then return; end if;
  for person in select jsonb_array_elements_text(current_payload#>'{plannerState,assistants}') loop
    ranks:=jsonb_set(ranks,array[person],to_jsonb((ranks->>person)::numeric-first_rank+1),false);
  end loop;
  next_revision:=greatest(clock_timestamp(),current_revision+interval '1 microsecond');
  insert into public.portal_state_history(state_id,payload,saved_at,source)
    values(1,current_payload,next_revision,'migration:020-leading-ranks');
  update public.portal_state set payload=jsonb_set(current_payload,'{plannerState,assistantRanks}',ranks,false),updated_at=next_revision where id=1;
end;
$$;
commit;
