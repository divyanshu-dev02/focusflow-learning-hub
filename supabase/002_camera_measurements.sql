begin;
alter table public.hub_learners add column camera_allowed boolean not null default false;

create table public.hub_camera_summaries (
  play_id uuid primary key references public.hub_sessions on delete cascade,
  method text not null check (method = 'calibrated-landmarks-v1'),
  sampled_ms integer not null check (sampled_ms between 2500 and 7200000),
  face_ms integer not null check (face_ms between 2500 and sampled_ms),
  gaze_ms integer not null check (gaze_ms between 1200 and face_ms),
  target_ms integer not null check (target_ms between 0 and gaze_ms),
  fixation_ms integer not null check (fixation_ms between 0 and target_ms),
  fixation_count integer not null check (fixation_count >= 0 and fixation_count <= fixation_ms / 200),
  mean_yaw numeric(6,2) not null check (mean_yaw between -90 and 90),
  mean_pitch numeric(6,2) not null check (mean_pitch between -180 and 180),
  mean_roll numeric(6,2) not null check (mean_roll between -180 and 180),
  mean_ear numeric(5,3) not null check (mean_ear between 0 and 1),
  blink_count integer not null check (blink_count >= 0 and blink_count <= face_ms / 50),
  mean_blink_ms integer,
  check ((blink_count = 0 and mean_blink_ms is null)
    or (blink_count > 0 and mean_blink_ms is not null and mean_blink_ms between 65 and 450))
);

alter table public.hub_camera_summaries enable row level security;
revoke all on public.hub_camera_summaries from public, anon, authenticated;
grant select on public.hub_camera_summaries to authenticated;
create policy hub_camera_summary_scope on public.hub_camera_summaries for select to authenticated using (
  exists (select 1 from public.hub_sessions s where s.id = play_id)
);

create function public.hub_set_camera_consent(learner uuid, allowed boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.hub_learners set camera_allowed = allowed where id = learner and parent_id = auth.uid();
  if not found then raise exception 'Learner not found'; end if;
end $$;

create function public.hub_camera_consent(access_code uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select l.camera_allowed from public.hub_learners l
    join hub_private.learner_keys k on k.learner_id = l.id where k.child_code = access_code), false);
$$;

create function public.hub_record_measured_play(
  access_code uuid, assignment uuid, play_id uuid, seconds integer, finished boolean, metrics jsonb
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare allowed boolean;
begin
  select l.camera_allowed into allowed from public.hub_learners l
    join hub_private.learner_keys k on k.learner_id = l.id
    join public.hub_assignments a on a.learner_id = l.id
    where k.child_code = access_code and a.id = assignment
    for share of l, k;
  if not found then raise exception 'Activity unavailable'; end if;

  perform public.hub_record_play(access_code, assignment, play_id, seconds, finished);
  if not allowed or not exists (select 1 from public.hub_sessions s where s.id = play_id and s.assignment_id = assignment) then
    return false;
  end if;

  insert into public.hub_camera_summaries (
    play_id, method, sampled_ms, face_ms, gaze_ms, target_ms, fixation_ms, fixation_count, mean_yaw,
    mean_pitch, mean_roll, mean_ear, blink_count, mean_blink_ms
  )
  select play_id, m.method, m.sampled_ms, m.face_ms, m.gaze_ms, m.target_ms, m.fixation_ms, m.fixation_count,
    m.mean_yaw, m.mean_pitch, m.mean_roll, m.mean_ear, m.blink_count, m.mean_blink_ms
  from jsonb_to_record(metrics) as m(method text, sampled_ms integer, face_ms integer, gaze_ms integer,
    target_ms integer, fixation_ms integer, fixation_count integer, mean_yaw numeric, mean_pitch numeric,
    mean_roll numeric, mean_ear numeric, blink_count integer, mean_blink_ms integer)
  on conflict on constraint hub_camera_summaries_pkey do nothing;
  return true;
end $$;

revoke all on function public.hub_set_camera_consent(uuid,boolean), public.hub_camera_consent(uuid),
  public.hub_record_measured_play(uuid,uuid,uuid,integer,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.hub_set_camera_consent(uuid,boolean) to authenticated;
grant execute on function public.hub_camera_consent(uuid), public.hub_record_measured_play(uuid,uuid,uuid,integer,boolean,jsonb)
  to anon, authenticated;
commit;
