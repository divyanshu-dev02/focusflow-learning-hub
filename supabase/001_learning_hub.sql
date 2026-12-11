begin;
create schema if not exists hub_private;
revoke all on schema hub_private from public;
create table public.hub_profiles (
  id uuid primary key references auth.users on delete cascade,
  role text not null check (role in ('parent','educator')),
  display_name text not null check (length(display_name) between 1 and 60)
);
create table public.hub_learners (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.hub_profiles on delete cascade,
  alias text not null check (length(trim(alias)) between 1 and 40),
  created_at timestamptz not null default now()
);
create table hub_private.learner_keys (
  learner_id uuid primary key references public.hub_learners on delete cascade,
  child_code uuid not null unique default gen_random_uuid(),
  educator_code uuid not null unique default gen_random_uuid()
);
create table public.hub_shares (
  learner_id uuid not null references public.hub_learners on delete cascade,
  educator_id uuid not null references public.hub_profiles on delete cascade,
  primary key (learner_id, educator_id)
);
create table public.hub_assignments (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.hub_learners on delete cascade,
  assigned_by uuid not null references public.hub_profiles on delete cascade,
  activity text not null check (activity in ('shapes','patterns')),
  created_at timestamptz not null default now()
);
create index on public.hub_assignments (learner_id, created_at desc);
create table public.hub_sessions (
  id uuid primary key,
  assignment_id uuid not null references public.hub_assignments on delete cascade,
  duration_seconds integer not null check (duration_seconds between 0 and 7200),
  completed boolean not null,
  created_at timestamptz not null default now()
);
create index on public.hub_sessions (assignment_id, created_at desc);

create function public.hub_enroll(account_role text, name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign-in required'; end if;
  insert into public.hub_profiles(id,role,display_name)
  values(auth.uid(),account_role,coalesce(nullif(left(trim(name),60),''),'Member'))
  on conflict (id) do nothing;
end $$;
revoke all on function public.hub_enroll(text,text) from public, anon, authenticated;
grant execute on function public.hub_enroll(text,text) to authenticated;

create function hub_private.can_read(learner uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.hub_learners where id = learner and parent_id = auth.uid())
    or exists(select 1 from public.hub_shares where learner_id = learner and educator_id = auth.uid());
$$;
revoke all on function hub_private.can_read(uuid) from public, anon;
grant execute on function hub_private.can_read(uuid) to authenticated;

alter table public.hub_profiles enable row level security;
alter table public.hub_learners enable row level security;
alter table public.hub_shares enable row level security;
alter table public.hub_assignments enable row level security;
alter table public.hub_sessions enable row level security;
revoke all on public.hub_profiles, public.hub_learners, public.hub_shares, public.hub_assignments, public.hub_sessions from public, anon, authenticated;
grant select on public.hub_profiles, public.hub_learners, public.hub_shares, public.hub_assignments, public.hub_sessions to authenticated;
grant insert(learner_id, assigned_by, activity) on public.hub_assignments to authenticated;
create policy hub_profile_owner on public.hub_profiles for select to authenticated using (id = auth.uid());
create policy hub_learner_scope on public.hub_learners for select to authenticated using (hub_private.can_read(id));
create policy hub_share_scope on public.hub_shares for select to authenticated using
  (educator_id = auth.uid() or exists(select 1 from public.hub_learners l where l.id = learner_id and l.parent_id = auth.uid()));
create policy hub_assignment_scope on public.hub_assignments for select to authenticated using (hub_private.can_read(learner_id));
create policy hub_assignment_write on public.hub_assignments for insert to authenticated
  with check (assigned_by = auth.uid() and hub_private.can_read(learner_id));
create policy hub_session_scope on public.hub_sessions for select to authenticated
  using (exists(select 1 from public.hub_assignments a where a.id = assignment_id and hub_private.can_read(a.learner_id)));

create function public.hub_create_learner(learner_alias text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare learner uuid;
begin
  if not exists(select 1 from public.hub_profiles where id = auth.uid() and role = 'parent') then raise exception 'Parent account required'; end if;
  insert into public.hub_learners(parent_id,alias) values(auth.uid(),trim(learner_alias)) returning id into learner;
  insert into hub_private.learner_keys(learner_id) values(learner);
  return learner;
end $$;

create function public.hub_get_keys(learner uuid) returns table(child_code uuid, educator_code uuid)
language sql stable security definer set search_path = '' as $$
  select k.child_code,k.educator_code from hub_private.learner_keys k join public.hub_learners l on l.id = k.learner_id
  where l.id = learner and l.parent_id = auth.uid();
$$;

create function public.hub_claim(share_code uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare learner uuid;
begin
  if not exists(select 1 from public.hub_profiles where id = auth.uid() and role = 'educator') then raise exception 'Educator account required'; end if;
  select learner_id into learner from hub_private.learner_keys where educator_code = share_code for update;
  if learner is null then raise exception 'The sharing code is unavailable'; end if;
  insert into public.hub_shares values(learner,auth.uid()) on conflict do nothing;
  return learner;
end $$;

create function public.hub_revoke(learner uuid, educator uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.hub_learners where id = learner and parent_id = auth.uid()) then raise exception 'Learner not found'; end if;
  update hub_private.learner_keys set educator_code = gen_random_uuid() where learner_id = learner;
  delete from public.hub_shares where learner_id = learner and educator_id = educator;
end $$;

create function public.hub_rotate_child_code(learner uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.hub_learners where id = learner and parent_id = auth.uid()) then raise exception 'Learner not found'; end if;
  update hub_private.learner_keys set child_code = gen_random_uuid() where learner_id = learner;
end $$;

create function public.hub_child_workspace(access_code uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('alias',l.alias,'assignments',coalesce((
    select jsonb_agg(jsonb_build_object('id',a.id,'activity',a.activity,'completed',exists(
      select 1 from public.hub_sessions s where s.assignment_id = a.id and s.completed
    )) order by a.created_at desc) from public.hub_assignments a where a.learner_id = l.id
  ),'[]'::jsonb))
  from hub_private.learner_keys k join public.hub_learners l on l.id = k.learner_id
  where k.child_code = access_code;
$$;

create function public.hub_record_play(access_code uuid, assignment uuid, play_id uuid, seconds integer, finished boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from hub_private.learner_keys k join public.hub_assignments a on a.learner_id = k.learner_id where k.child_code = access_code and a.id = assignment) then
    raise exception 'Activity unavailable';
  end if;
  insert into public.hub_sessions(id,assignment_id,duration_seconds,completed)
    values (play_id,assignment,seconds,finished) on conflict (id) do nothing;
end $$;

revoke all on function public.hub_create_learner(text), public.hub_get_keys(uuid), public.hub_claim(uuid),
  public.hub_revoke(uuid,uuid), public.hub_rotate_child_code(uuid), public.hub_child_workspace(uuid),
  public.hub_record_play(uuid,uuid,uuid,integer,boolean) from public, anon, authenticated;
grant execute on function public.hub_create_learner(text), public.hub_get_keys(uuid), public.hub_claim(uuid),
  public.hub_revoke(uuid,uuid), public.hub_rotate_child_code(uuid) to authenticated;
grant execute on function public.hub_child_workspace(uuid), public.hub_record_play(uuid,uuid,uuid,integer,boolean) to anon, authenticated;
commit;
