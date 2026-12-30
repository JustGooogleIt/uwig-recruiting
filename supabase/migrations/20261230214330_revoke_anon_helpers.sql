-- Policy helpers only make sense for signed-in members; signed-out visitors don't need to call them.
revoke execute on function public.me(), public.is_exec(), public.mentors_analyst(uuid), public.can_view_workspace(uuid) from anon, public;
grant execute on function public.me(), public.is_exec(), public.mentors_analyst(uuid), public.can_view_workspace(uuid) to authenticated;
