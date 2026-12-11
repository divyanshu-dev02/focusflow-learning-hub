begin;
alter table public.hub_sessions
  add column correct_answers integer,
  add column answer_attempts integer,
  add constraint hub_session_answers_check check (
    (correct_answers is null and answer_attempts is null)
    or (correct_answers is not null and answer_attempts is not null
      and correct_answers between 0 and 3 and answer_attempts between correct_answers and 10000)
  );

create function public.hub_save_activity(
  access_code uuid, assignment uuid, play_id uuid, seconds integer, finished boolean,
  correct integer, attempts integer, metrics jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare camera_saved boolean := false;
begin
  if correct is null or attempts is null or (finished and correct <> 3)
     or (not finished and correct >= 3) then raise exception 'Invalid activity result'; end if;
  if metrics is null then
    perform public.hub_record_play(access_code,assignment,play_id,seconds,finished);
  else
    camera_saved := public.hub_record_measured_play(access_code,assignment,play_id,seconds,finished,metrics);
  end if;
  update public.hub_sessions set correct_answers = correct, answer_attempts = attempts
    where id = play_id and assignment_id = assignment and correct_answers is null;
  return camera_saved;
end $$;

revoke all on function public.hub_save_activity(uuid,uuid,uuid,integer,boolean,integer,integer,jsonb) from public, anon, authenticated;
grant execute on function public.hub_save_activity(uuid,uuid,uuid,integer,boolean,integer,integer,jsonb) to anon, authenticated;
commit;
