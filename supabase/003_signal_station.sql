begin;
alter table public.hub_assignments
  drop constraint hub_assignments_activity_check,
  add constraint hub_assignments_activity_check check (activity in ('shapes', 'patterns', 'signals'));
commit;
