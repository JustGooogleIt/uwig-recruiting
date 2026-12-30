-- UWIG Recruiting: production schema.
-- Column names are the snake_case form of the fields in src/domain/types.ts so the app can map rows generically
-- (src/app/sync.ts). Every table has row-level security; the browser is never the only gate.
--
-- Identity: a profile row is a club member. Exec create profiles by email; when that person signs in with
-- Supabase Auth, claim_profile() links auth.users.id to the profile (profiles.user_id). Anyone whose email
-- matches app_settings.allowed_email_domain can also join as an analyst by entering the club phrase (join_club()).

create extension if not exists citext with schema extensions;

-- ---------- Membership ----------
create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users on delete set null,
  name text not null,
  email extensions.citext not null unique,
  role text not null default 'analyst' check (role in ('analyst', 'mentor', 'exec')),
  title text,
  class_year int,
  tracks text[] not null default '{}',
  timezone text not null default 'America/Los_Angeles',
  follow_up_days int not null default 7 check (follow_up_days between 1 and 30),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.app_settings (
  id boolean primary key default true check (id),
  allowed_email_domain text            -- e.g. 'uw.edu': those accounts can join with the club phrase; null = invite only
);
insert into public.app_settings (id) values (true);

-- ---------- Authorization helpers (security definer so policies don't recurse) ----------
create function public.me() returns uuid language sql stable security definer set search_path = public as $$
  select id from profiles where user_id = auth.uid() and active $$;
create function public.is_exec() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where user_id = auth.uid() and active and role = 'exec') $$;

create table public.mentor_groups (
  id uuid primary key default gen_random_uuid(), name text not null,
  mentor_id uuid not null references public.profiles, created_at timestamptz not null default now()
);
create table public.group_assignments (
  analyst_id uuid primary key references public.profiles on delete cascade,   -- one group per analyst
  group_id uuid not null references public.mentor_groups on delete cascade,
  assigned_by uuid references public.profiles on delete set null,
  assigned_at timestamptz not null default now()
);

create function public.mentors_analyst(analyst uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_assignments ga join mentor_groups g on g.id = ga.group_id
                 where ga.analyst_id = analyst and g.mentor_id = me()) $$;
create function public.can_view_workspace(owner uuid) returns boolean language sql stable security definer set search_path = public as $$
  select owner = me() or is_exec() or mentors_analyst(owner) $$;

-- ---------- Shared directory ----------
create table public.firms (
  id uuid primary key default gen_random_uuid(),
  name text not null, website text, type text not null, careers_url text,
  tracks text[] not null default '{}', offices text[] not null default '{}', aliases text[] not null default '{}',
  status text not null default 'pending' check (status in ('approved', 'pending', 'merged', 'rejected')),
  merged_into_id uuid references public.firms,
  submitted_by uuid references public.profiles on delete set null,
  source text,
  last_verified date,
  created_at timestamptz not null default now()
);
create unique index firms_name_approved on public.firms (lower(name)) where status = 'approved';

create table public.announcements (
  id uuid primary key default gen_random_uuid(), author_id uuid not null references public.profiles default public.me(),
  title text not null, body text not null, firm_id uuid references public.firms,
  contact_name text, contact_email text, link text, tracks text[] not null default '{}', deadline date,
  pinned boolean not null default false, archived boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- ---------- Personal recruiting (owner-scoped) ----------
create table public.targets (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.profiles on delete cascade default public.me(),
  firm_id uuid not null references public.firms, track text not null, cycle text not null, offices text[] not null default '{}',
  priority text not null check (priority in ('high', 'medium', 'low')),
  state text not null default 'active' check (state in ('active', 'archived')),
  created_at timestamptz not null default now()
);
create table public.contacts (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.profiles on delete cascade default public.me(),
  name text not null, firm_id uuid not null references public.firms, title text not null default '', seniority text,
  email text, linkedin text, office text, source text not null, closed boolean not null default false,
  import_batch_id uuid, created_at timestamptz not null default now()
);
create table public.applications (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.profiles on delete cascade default public.me(),
  firm_id uuid not null references public.firms,
  role_title text not null, track text not null, cycle text not null, office text, opp_type text not null, url text,
  deadline date, applied_on date, stage text not null, next_action text, next_action_due date,
  contact_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create table public.interview_events (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.profiles on delete cascade default public.me(),
  application_id uuid not null references public.applications on delete cascade, round text not null, type text not null,
  scheduled_at timestamptz not null, status text not null default 'scheduled' check (status in ('scheduled', 'completed', 'cancelled')),
  created_at timestamptz not null default now()
);
create table public.import_batches (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.profiles on delete cascade default public.me(),
  source text not null check (source in ('screenshot', 'csv')),
  status text not null check (status in ('confirmed', 'undone')),
  row_keys text[] not null default '{}', created_contact_ids uuid[] not null default '{}', created_activity_ids uuid[] not null default '{}',
  patched_emails jsonb not null default '[]', undo_kept_contact_ids uuid[],
  created_at timestamptz not null default now(), confirmed_at timestamptz not null default now(), undone_at timestamptz
);
create table public.activities (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.profiles on delete cascade default public.me(),
  type text not null check (type in ('outreach','follow_up','reply','chat_scheduled','chat_completed','app_submitted',
    'assessment_completed','interview_scheduled','interview_completed','offer','app_closed')),
  occurred_at timestamptz not null, date_only boolean not null default false, event_at timestamptz,
  contact_id uuid references public.contacts on delete cascade, application_id uuid references public.applications on delete cascade,
  source text not null default 'manual' check (source in ('manual', 'screenshot', 'csv')),
  import_batch_id uuid references public.import_batches on delete set null,
  created_at timestamptz not null default now(),
  check (contact_id is not null or application_id is not null)
);
create table public.follow_up_tasks (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.profiles on delete cascade default public.me(),
  kind text not null default 'follow_up',
  contact_id uuid not null references public.contacts on delete cascade, due_on date not null,
  status text not null check (status in ('open', 'done', 'cancelled', 'resolved')),
  source_activity_id uuid not null references public.activities on delete cascade,
  resolved_by_activity_id uuid,          -- informational; the reply may later be deleted
  snooze_count int not null default 0, created_at timestamptz not null default now(), closed_at timestamptz
);

-- ---------- Coaching ----------
create table public.goals (
  id uuid primary key default gen_random_uuid(), analyst_id uuid not null references public.profiles on delete cascade,
  set_by_id uuid references public.profiles on delete set null default public.me(),
  type text not null, target int not null check (target >= 1), label text,
  start_on date not null, due_on date not null check (due_on >= start_on),
  completed_at timestamptz, cancelled boolean not null default false, created_at timestamptz not null default now()
);
create table public.mentor_profiles (
  member_id uuid primary key references public.profiles on delete cascade,
  tracks text[] not null default '{}', firms_interviewed text[] not null default '{}', interview_types text[] not null default '{}',
  recruiting_year int, firms_worked text[] not null default '{}',
  availability text not null default 'Available' check (availability in ('Available', 'Limited', 'Not available')),
  scheduling_url text
);
create table public.mock_requests (
  id uuid primary key default gen_random_uuid(), mentor_id uuid not null references public.profiles on delete cascade,
  requester_id uuid not null references public.profiles on delete cascade default public.me(),
  track text not null, interview_type text not null, target_firm_id uuid references public.firms,
  proposed_time timestamptz, scheduling_link text, scheduled_at timestamptz, completed_at timestamptz,
  status text not null default 'Requested' check (status in ('Requested','Accepted','Scheduled','Completed','Declined','Cancelled')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (mentor_id <> requester_id)
);

-- Indexes for the foreign keys used by policies and lookups.
create index on public.targets (owner_id);
create index on public.contacts (owner_id);
create index on public.contacts (firm_id);
create index on public.applications (owner_id);
create index on public.applications (firm_id);
create index on public.interview_events (owner_id);
create index on public.interview_events (application_id);
create index on public.activities (owner_id);
create index on public.activities (contact_id);
create index on public.activities (application_id);
create index on public.activities (import_batch_id);
create index on public.follow_up_tasks (owner_id);
create index on public.follow_up_tasks (contact_id);
create index on public.follow_up_tasks (source_activity_id);
create unique index one_open_follow_up on public.follow_up_tasks (contact_id) where status = 'open';
create index on public.goals (analyst_id);
create index on public.goals (set_by_id);
create index on public.import_batches (owner_id);
create index on public.mentor_groups (mentor_id);
create index on public.group_assignments (group_id);
create index on public.group_assignments (assigned_by);
create index on public.mock_requests (mentor_id);
create index on public.mock_requests (requester_id);
create index on public.mock_requests (target_firm_id);
create index on public.firms (merged_into_id);
create index on public.firms (submitted_by);
create index on public.announcements (author_id);
create index on public.announcements (firm_id);
create index on public.targets (firm_id);

-- ---------- Row-level security ----------
alter table public.profiles enable row level security;
alter table public.app_settings enable row level security;
alter table public.mentor_groups enable row level security;
alter table public.group_assignments enable row level security;
alter table public.firms enable row level security;
alter table public.announcements enable row level security;
alter table public.targets enable row level security;
alter table public.contacts enable row level security;
alter table public.applications enable row level security;
alter table public.interview_events enable row level security;
alter table public.import_batches enable row level security;
alter table public.activities enable row level security;
alter table public.follow_up_tasks enable row level security;
alter table public.goals enable row level security;
alter table public.mentor_profiles enable row level security;
alter table public.mock_requests enable row level security;

-- Membership: members read the roster; members edit their own preferences; exec manage everyone (guarded below).
create policy read_profiles on public.profiles for select to authenticated using ((select me()) is not null);
create policy self_update on public.profiles for update to authenticated using (id = (select me())) with check (id = (select me()));
create policy exec_insert on public.profiles for insert to authenticated with check ((select is_exec()));
create policy exec_update on public.profiles for update to authenticated using ((select is_exec())) with check ((select is_exec()));
create policy read_settings on public.app_settings for select to authenticated using (true);
create policy exec_settings on public.app_settings for update to authenticated using ((select is_exec())) with check ((select is_exec()));

create policy read_groups on public.mentor_groups for select to authenticated using ((select me()) is not null);
create policy exec_groups on public.mentor_groups for all to authenticated using ((select is_exec())) with check ((select is_exec()));
create policy read_assign on public.group_assignments for select to authenticated using ((select me()) is not null);
create policy exec_assign on public.group_assignments for all to authenticated using ((select is_exec())) with check ((select is_exec()));

-- Personal records: readable by the owner, their assigned mentor and exec; written only by the owner.
do $$
declare t text;
begin
  foreach t in array array['targets','contacts','applications','interview_events','activities','follow_up_tasks'] loop
    execute format('create policy read_ws on public.%I for select to authenticated using (can_view_workspace(owner_id))', t);
    execute format('create policy owner_insert on public.%I for insert to authenticated with check (owner_id = (select me()))', t);
    execute format('create policy owner_update on public.%I for update to authenticated using (owner_id = (select me())) with check (owner_id = (select me()))', t);
    execute format('create policy owner_delete on public.%I for delete to authenticated using (owner_id = (select me()))', t);
  end loop;
end $$;
-- Import history is private to its owner; mentors and exec see the confirmed activities, not the batch.
create policy own_only on public.import_batches for all to authenticated using (owner_id = (select me())) with check (owner_id = (select me()));

-- Goals: the analyst, their mentor and exec read; mentor and exec manage; the analyst may only tick off prep tasks.
create policy read_goals on public.goals for select to authenticated using (can_view_workspace(analyst_id));
create policy manage_goals on public.goals for all to authenticated
  using ((select is_exec()) or mentors_analyst(analyst_id)) with check ((select is_exec()) or mentors_analyst(analyst_id));
create policy analyst_complete on public.goals for update to authenticated using (analyst_id = (select me())) with check (analyst_id = (select me()));

-- Directory: approved and merged firms are visible to members; pending ones to their submitter, anyone who can see
-- the submitter's workspace, and exec. Members may submit pending firms; only exec approve, edit or merge.
create policy read_firms on public.firms for select to authenticated using (
  (select me()) is not null and (status in ('approved', 'merged') or submitted_by = (select me()) or (select is_exec()) or can_view_workspace(submitted_by)));
create policy submit_firm on public.firms for insert to authenticated with check (status = 'pending' and submitted_by = (select me()));
create policy exec_firms on public.firms for all to authenticated using ((select is_exec())) with check ((select is_exec()));

create policy read_announcements on public.announcements for select to authenticated using ((select me()) is not null and (not archived or (select is_exec())));
create policy exec_announcements on public.announcements for all to authenticated using ((select is_exec())) with check ((select is_exec()));

create policy read_mentor_profiles on public.mentor_profiles for select to authenticated using ((select me()) is not null);
create policy own_mentor_profile on public.mentor_profiles for all to authenticated
  using (member_id = (select me()) or (select is_exec())) with check (member_id = (select me()) or (select is_exec()));

-- Mock requests: the two parties, plus whoever can see the requester's workspace (for goal progress). No workspace access is implied.
create policy read_mocks on public.mock_requests for select to authenticated
  using ((select me()) in (mentor_id, requester_id) or can_view_workspace(requester_id));
create policy create_mock on public.mock_requests for insert to authenticated with check (requester_id = (select me()));
create policy update_mock on public.mock_requests for update to authenticated
  using ((select me()) in (mentor_id, requester_id)) with check ((select me()) in (mentor_id, requester_id));

-- ---------- Guards ----------
-- Only exec change roles, membership status or emails, and never their own role or status.
-- Calls from trusted server code (security definer functions, the dashboard) are not limited.
create function public.guard_profile_update() returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if new.user_id is distinct from old.user_id then raise exception 'Sign-in links cannot be changed here.'; end if;
  if (new.role <> old.role or new.active <> old.active) and (not is_exec() or old.user_id = auth.uid()) then
    raise exception 'Only exec can change roles or membership status, and not their own.';
  end if;
  if (new.email <> old.email or new.title is distinct from old.title) and not is_exec() then
    raise exception 'Only exec can change member emails and titles.';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles for each row execute function public.guard_profile_update();

-- Analysts can only toggle completion on their own goals.
create function public.guard_goal_update() returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if is_exec() or mentors_analyst(old.analyst_id) then return new; end if;
  if (to_jsonb(new) - 'completed_at') <> (to_jsonb(old) - 'completed_at') then
    raise exception 'Only this analyst''s mentor or exec can edit goals.';
  end if;
  return new;
end $$;
create trigger goals_guard before update on public.goals for each row execute function public.guard_goal_update();

-- Mock requests: the requester can't accept, decline or complete their own request; neither party can change who it is between.
create function public.guard_mock_update() returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if new.mentor_id <> old.mentor_id or new.requester_id <> old.requester_id then raise exception 'The parties of a request cannot change.'; end if;
  if new.status <> old.status and new.status in ('Accepted', 'Declined', 'Completed') and old.mentor_id <> me() then
    raise exception 'Only the mentor can do that.';
  end if;
  return new;
end $$;
create trigger mocks_guard before update on public.mock_requests for each row execute function public.guard_mock_update();

-- ---------- RPCs ----------
-- Link the signed-in user to the member profile exec created for their (verified) email.
-- Returns the profile id, or null when the email isn't on the member list yet.
create function public.claim_profile() returns uuid language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  em text := lower(coalesce(auth.jwt() ->> 'email', ''));
  pid uuid;
begin
  if uid is null or em = '' then return null; end if;
  select id into pid from profiles where user_id = uid;
  if pid is not null then return pid; end if;
  update profiles set user_id = uid where lower(email::text) = em and user_id is null returning id into pid;
  return pid;
end $$;

-- Self-service joining: someone whose email domain is allowed (e.g. uw.edu) joins as an analyst by entering the
-- club phrase that exec share at meetings. The phrase lives only here; members can't read it. Ten wrong tries lock
-- that login out until exec reset it (delete its join_attempts row).
create table public.join_secret (id boolean primary key default true check (id), phrase text);
insert into public.join_secret (id) values (true);
create table public.join_attempts (user_id uuid primary key references auth.users on delete cascade, failures int not null default 0, last_at timestamptz not null default now());
alter table public.join_secret enable row level security;
alter table public.join_attempts enable row level security;
create policy exec_read_secret on public.join_secret for select to authenticated using ((select is_exec()));
create policy exec_read_attempts on public.join_attempts for select to authenticated using ((select is_exec()));
create policy exec_reset_attempts on public.join_attempts for delete to authenticated using ((select is_exec()));

create function public.join_club(phrase text) returns uuid language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  em text := lower(coalesce(auth.jwt() ->> 'email', ''));
  nm text := nullif(trim(coalesce(auth.jwt() -> 'user_metadata' ->> 'full_name', auth.jwt() -> 'user_metadata' ->> 'name', '')), '');
  dom text; secret text; fails int; pid uuid;
begin
  if uid is null or em = '' then raise exception 'Sign in first.'; end if;
  pid := claim_profile();
  if pid is not null then return pid; end if;
  select lower(allowed_email_domain) into dom from app_settings;
  if dom is null or dom = '' or split_part(em, '@', 2) <> dom then
    raise exception 'Only @% accounts can join. Ask exec to add you.', coalesce(dom, '(invite only)');
  end if;
  select failures into fails from join_attempts where user_id = uid;
  if coalesce(fails, 0) >= 10 then raise exception 'Too many wrong attempts. Ask exec to let you try again.'; end if;
  select join_secret.phrase into secret from join_secret;
  if secret is null or lower(trim(phrase)) <> lower(trim(secret)) then
    insert into join_attempts (user_id, failures) values (uid, 1)
      on conflict (user_id) do update set failures = join_attempts.failures + 1, last_at = now();
    return null;   -- wrong phrase (returning, not raising, so the failed attempt is recorded)
  end if;
  insert into profiles (user_id, name, email, role)
  values (uid, coalesce(nm, initcap(replace(split_part(em, '@', 1), '.', ' '))), em, 'analyst')
  returning id into pid;
  delete from join_attempts where user_id = uid;
  return pid;
end $$;

-- Exec change the club phrase.
create function public.set_join_phrase(new_phrase text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_exec() then raise exception 'Only exec can change the club phrase.'; end if;
  if length(trim(coalesce(new_phrase, ''))) < 4 then raise exception 'Use at least 4 characters.'; end if;
  update join_secret set phrase = trim(new_phrase);
end $$;

-- Merge a duplicate firm into another. Moves every member's linked records, which exec can't write directly.
create function public.merge_firm(src uuid, dst uuid) returns void language plpgsql security definer set search_path = public as $$
declare s firms;
begin
  if not is_exec() then raise exception 'Only exec can merge directory submissions.'; end if;
  if src = dst then raise exception 'Choose a different firm to merge into.'; end if;
  select * into s from firms where id = src;
  if not found then raise exception 'Firm not found.'; end if;
  update targets set firm_id = dst where firm_id = src;
  update contacts set firm_id = dst where firm_id = src;
  update applications set firm_id = dst where firm_id = src;
  update announcements set firm_id = dst where firm_id = src;
  update mock_requests set target_firm_id = dst where target_firm_id = src;
  update firms set aliases = (select array(select distinct unnest(aliases || s.name))),
                   offices = (select array(select distinct unnest(offices || s.offices))) where id = dst;
  update firms set status = 'merged', merged_into_id = dst where id = src;
end $$;

-- Lightweight keep-alive used by a scheduled ping so the free project isn't paused for inactivity.
create function public.ping() returns int language sql stable set search_path = '' as $$ select 1 $$;

revoke execute on function public.claim_profile() from anon, public;
revoke execute on function public.join_club(text) from anon, public;
revoke execute on function public.set_join_phrase(text) from anon, public;
grant execute on function public.join_club(text) to authenticated;
grant execute on function public.set_join_phrase(text) to authenticated;
revoke execute on function public.merge_firm(uuid, uuid) from anon, public;
grant execute on function public.claim_profile() to authenticated;
grant execute on function public.merge_firm(uuid, uuid) to authenticated;
grant execute on function public.ping() to anon, authenticated;
