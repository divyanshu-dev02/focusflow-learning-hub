begin;
alter table public.hub_assignments
  add column started_at timestamptz,
  add column completed_at timestamptz,
  add column superseded_at timestamptz;

update public.hub_assignments a
set started_at = runs.first_attempt, completed_at = runs.first_completion
from (
  select assignment_id, min(created_at) as first_attempt, min(created_at) filter (where completed) as first_completion
  from public.hub_sessions group by assignment_id
) runs
where a.id = runs.assignment_id;

with duplicates as (
  select id, row_number() over (partition by learner_id, activity
    order by (started_at is null), created_at, id) as position
  from public.hub_assignments where completed_at is null
)
update public.hub_assignments a set superseded_at = now()
from duplicates d where a.id = d.id and d.position > 1;

create unique index hub_one_open_assignment_per_activity
on public.hub_assignments (learner_id, activity)
where completed_at is null and superseded_at is null;

create function public.hub_start_assignment(access_code uuid, assignment uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.hub_assignments a
  set started_at = coalesce(a.started_at, now())
  where a.id = assignment and a.completed_at is null and a.superseded_at is null
    and exists(select 1 from hub_private.learner_keys k where k.learner_id = a.learner_id and k.child_code = access_code);
  if not found then raise exception 'This assignment is no longer open'; end if;
end $$;

revoke all on function public.hub_start_assignment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.hub_start_assignment(uuid,uuid) to anon, authenticated;

create or replace function public.hub_child_workspace(access_code uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('alias', l.alias, 'assignments', coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'activity', a.activity,
      'started', a.started_at is not null, 'completed', a.completed_at is not null)
      order by a.created_at desc)
    from public.hub_assignments a where a.learner_id = l.id and a.superseded_at is null
  ), '[]'::jsonb))
  from hub_private.learner_keys k join public.hub_learners l on l.id = k.learner_id
  where k.child_code = access_code;
$$;

create or replace function public.hub_record_play(access_code uuid, assignment uuid, play_id uuid, seconds integer, finished boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare already_completed timestamptz; replaced timestamptz;
begin
  select a.completed_at, a.superseded_at into already_completed, replaced
  from public.hub_assignments a join hub_private.learner_keys k on k.learner_id = a.learner_id
  where a.id = assignment and k.child_code = access_code
  for no key update of a;
  if not found then raise exception 'Activity unavailable'; end if;

  if exists(select 1 from public.hub_sessions where id = play_id and assignment_id = assignment) then return; end if;
  if already_completed is not null or replaced is not null then
    raise exception 'This assignment is no longer open';
  end if;

  insert into public.hub_sessions(id,assignment_id,duration_seconds,completed)
  values (play_id,assignment,seconds,finished);

  update public.hub_assignments
  set started_at = coalesce(started_at, now()), completed_at = case when finished then now() end
  where id = assignment;
end $$;
commit;
