-- Published roster context for manager review of duty swaps.
-- This migration changes read-only responses; approval still validates both revisions.
begin;

create or replace function public.portal_duty_swap_roster_days(p_payload jsonb,p_dates text[])
returns jsonb language sql stable set search_path=pg_catalog,public as $$
  with dates as (select distinct d from unnest(p_dates) d where d is not null),
  registry as (select key,value from jsonb_each(coalesce(p_payload#>'{plannerState,assistantRegistry}','{}'::jsonb)))
  select coalesce(jsonb_agg(jsonb_build_object('date',d,
    'assistants',(select coalesce(jsonb_agg(jsonb_build_object(
      'name',a->>'name','site',a->>'site',
      'accountId',(select min(key) from registry where public.duty_planner_name_key(value->>'name')=public.duty_planner_name_key(a->>'name') having count(*)=1),
      'rank',case when jsonb_typeof(p_payload#>array['plannerState','assistantRanks',a->>'name'])='number'
        and (p_payload#>>array['plannerState','assistantRanks',a->>'name']) ~ '^[1-9][0-9]{0,8}$'
        then (p_payload#>>array['plannerState','assistantRanks',a->>'name'])::integer else null end
    ) order by ord),'[]'::jsonb)
      from jsonb_array_elements(case when jsonb_typeof(p_payload#>array['plannerState','dutyRoster',d])='array'
        then p_payload#>array['plannerState','dutyRoster',d] else '[]'::jsonb end) with ordinality entries(a,ord)),
    'specialists',(select coalesce(jsonb_agg(jsonb_build_object('name',s->>'name','site',s->>'site') order by ord),'[]'::jsonb)
      from jsonb_array_elements(case when jsonb_typeof(p_payload#>array['plannerState','specialistDutyRoster',d])='array'
        then p_payload#>array['plannerState','specialistDutyRoster',d] else '[]'::jsonb end) with ordinality entries(s,ord))
  ) order by d),'[]'::jsonb) from dates;
$$;
revoke all on function public.portal_duty_swap_roster_days(jsonb,text[]) from public,anon,authenticated,service_role;

create or replace function public.portal_duty_swaps_list(p_token text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor jsonb:=public.portal_actor(p_token);v_admin boolean:=public.portal_has_permission('full',p_token);v_payload jsonb;v_people jsonb;v_requests jsonb;v_revision timestamptz;v_dates text[];
begin
  if v_actor is null or v_actor->>'id' is null or coalesce((v_actor->>'must_change_password')::boolean,true) then raise exception 'Kişisel giriş gerekli.' using errcode='42501'; end if;
  select payload,updated_at into v_payload,v_revision from public.portal_state where id=1;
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
  if v_admin then
    select array_agg(distinct d) into v_dates from jsonb_array_elements(v_requests) r
      cross join lateral (values(r->>'requester_date'),(r->>'partner_date')) dates(d);
  end if;
  return jsonb_build_object('actorId',v_actor->>'id','canApprove',v_admin,'people',v_people,'requests',v_requests,
    'rosterDays',case when v_admin then public.portal_duty_swap_roster_days(v_payload,v_dates) else '[]'::jsonb end,
    'rosterRevision',case when v_admin then v_revision else null end);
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
  return (v_plan-'payload')||jsonb_build_object('request',to_jsonb(v_request),'portalRevision',v_revision,'draftRevision',v_draft.revision,
    'rosterDays',public.portal_duty_swap_roster_days(v_payload,array[v_request.requester_date::text,v_request.partner_date::text]));
end;
$$;

revoke all on function public.portal_duty_swaps_list(text),public.portal_duty_swaps_preview(uuid,text) from public,anon,authenticated;
grant execute on function public.portal_duty_swaps_list(text),public.portal_duty_swaps_preview(uuid,text) to anon,authenticated;
notify pgrst, 'reload schema';
commit;
