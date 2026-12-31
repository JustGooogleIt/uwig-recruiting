-- Analyst Training Program (ATP) admissions: applications, blind two-reader scoring, round cuts, decisions.
--
-- Applicants sign in with an allowed-domain account but are NOT club members: they have no profiles row, so me() is
-- null and every member table stays closed to them. They touch admissions only through the atp_* functions below,
-- which never return a score, a round or an outcome.
--
-- Scoring is blind in the database, not just on screen: an exec can read another reader's score for an applicant only
-- once every reader assigned to that applicant in that round has submitted, and only leads can before the round closes.
--
-- Leads run a cycle: publish, assign, release, cut, decide, email. Other exec are readers: they see their own list once
-- a lead releases it, and results once a round closes.
--
-- Applications are assigned to readers. Interviews are not: whoever ran the interview picks the applicant and scores
-- them. An interview score stays private to its author until the applicant has two (or a lead accepts one).

create table public.atp_cycles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  opens_at timestamptz not null, closes_at timestamptz not null, check (closes_at > opens_at),
  published boolean not null default false,
  round text not null default 'application' check (round in ('application', 'technical', 'behavioral', 'done')),
  target_size int not null default 20 check (target_size between 1 and 500),
  reviewer_ids uuid[] not null default '{}',
  lead_ids uuid[] not null default array[public.me()] check (cardinality(lead_ids) >= 1 and array_position(lead_ids, null) is null),
  deleting boolean not null default false,
  released boolean not null default false,   -- readers can see and score the current round's lists
  -- [{id, type: 'text'|'file', label, help, link, maxWords, required, criterion}]; 'file' asks for a PDF, e.g. a case study
  questions jsonb not null,
  resume text not null default 'required' check (resume in ('required', 'optional', 'off')),
  rev int not null default 1,           -- goes up with every setup change: catches two leads saving at once, and resets sign-offs
  rubric jsonb not null,                -- {application|technical|behavioral: [{key, label, hint, weight, anchors[5]}]}
  round_weights jsonb not null default '{"application":1,"technical":1,"behavioral":1}',
  adjust_readers boolean not null default false,
  booking_url text check (booking_url is null or booking_url ~ '^https://'),
  emails jsonb not null default '{}',   -- edited email templates, by batch key
  created_by uuid references public.profiles on delete set null default public.me(),
  created_at timestamptz not null default now()
);
create table public.atp_applicants (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references public.atp_cycles on delete cascade,
  user_id uuid references auth.users on delete set null,
  name text not null, email extensions.citext not null,
  class_year int, major text, linkedin text, resume_path text, resume_url text check (resume_url is null or resume_url ~ '^https://'),
  answers jsonb not null default '{}',
  source text not null default 'form' check (source in ('form', 'import')),
  round text not null default 'application' check (round in ('application', 'technical', 'behavioral')),
  outcome text not null default 'active' check (outcome in ('active', 'rejected', 'withdrawn', 'accepted')),
  technical_at timestamptz, behavioral_at timestamptz,
  single_rounds text[] not null default '{}',   -- interview rounds where a lead accepted one interviewer's score
  submitted_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (cycle_id, email), unique (cycle_id, user_id)
);
create table public.atp_assignments (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.atp_applicants on delete cascade,
  round text not null check (round in ('application', 'technical', 'behavioral')),
  reviewer_id uuid not null references public.profiles,
  practice boolean not null default false,      -- part of the shared set every reader scores first
  recused boolean not null default false,       -- reader stepped aside; kept so they aren't picked again
  submitted_at timestamptz, created_at timestamptz not null default now(),
  unique (applicant_id, round, reviewer_id)
);
create table public.atp_scores (
  assignment_id uuid primary key references public.atp_assignments on delete cascade,
  scores jsonb not null default '{}', note text not null default '', updated_at timestamptz not null default now()
);
-- Interview notes attached to a score (photos, PDFs, documents); the files live in the private atp-notes bucket.
create table public.atp_files (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.atp_assignments on delete cascade,
  path text not null unique, name text not null check (length(name) between 1 and 200), size int not null default 0,
  created_at timestamptz not null default now()
);
create index on public.atp_files (assignment_id);
create table public.atp_decisions (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references public.atp_cycles on delete cascade,
  applicant_id uuid not null references public.atp_applicants on delete cascade,
  round text not null, decision text not null check (decision in ('advance', 'reject', 'accept', 'withdraw', 'reinstate')),
  score numeric(6,3), rank int, reason text,
  decided_by uuid references public.profiles on delete set null, created_at timestamptz not null default now(), notified_at timestamptz
);
create index on public.atp_cycles (created_by);
create index on public.atp_applicants (user_id);
create index on public.atp_assignments (reviewer_id);
create index on public.atp_decisions (cycle_id);
create index on public.atp_decisions (applicant_id);
create index on public.atp_decisions (decided_by);

-- While a cycle is a draft, every exec can comment on the setup and sign off on it. A sign-off counts only for the
-- version (rev) the person looked at.
create table public.atp_comments (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references public.atp_cycles on delete cascade,
  section text not null check (section in ('dates', 'application', 'scoring', 'people')),
  body text not null check (length(trim(body)) between 1 and 2000),
  author_id uuid references public.profiles on delete set null default public.me(),
  resolved boolean not null default false, created_at timestamptz not null default now()
);
create table public.atp_approvals (
  cycle_id uuid not null references public.atp_cycles on delete cascade,
  member_id uuid not null references public.profiles on delete cascade default public.me(),
  rev int not null, created_at timestamptz not null default now(), primary key (cycle_id, member_id)
);
create index on public.atp_comments (cycle_id);
create index on public.atp_comments (author_id);
create index on public.atp_approvals (member_id);

-- ---------- Helpers ----------
-- Someone still owes a score for this applicant in this round (so nobody else's score may be shown yet).
create function public.atp_pending(applicant uuid, rnd text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from atp_assignments where applicant_id = applicant and round = rnd and not recused and submitted_at is null) $$;
-- Everyone's scores are in: nobody is still working on this applicant and, for interviews, there are two scores.
create function public.atp_complete(applicant uuid, rnd text) returns boolean language sql stable security definer set search_path = public as $$
  select not atp_pending(applicant, rnd) and (select count(*) from atp_assignments a where a.applicant_id = applicant and a.round = rnd and not a.recused and a.submitted_at is not null)
    >= case when rnd = 'application' or exists (select 1 from atp_applicants p where p.id = applicant and rnd = any (p.single_rounds)) then 1 else 2 end $$;
-- Leads run the cycle. If every lead has left exec, any exec counts as one so a cycle can't get stuck.
create function public.atp_is_lead(cycle uuid) returns boolean language sql stable security definer set search_path = public as $$
  select is_exec() and exists (select 1 from atp_cycles c where c.id = cycle and (me() = any (c.lead_ids)
    or not exists (select 1 from profiles p where p.id = any (c.lead_ids) and p.role = 'exec' and p.active))) $$;
create function public.atp_can_read_assignment(applicant uuid, rnd text) returns boolean language sql stable security definer set search_path = public as $$
  select is_exec() and exists (select 1 from atp_applicants p join atp_cycles c on c.id = p.cycle_id
    where p.id = applicant and (c.released or c.round <> rnd or atp_is_lead(c.id))) $$;
create function public.atp_can_read_score(assignment uuid) returns boolean language sql stable security definer set search_path = public as $$
  select is_exec() and exists (select 1 from atp_assignments a join atp_applicants p on p.id = a.applicant_id join atp_cycles c on c.id = p.cycle_id
    where a.id = assignment and (a.reviewer_id = me()
      or (a.submitted_at is not null and (c.round <> a.round or (atp_is_lead(c.id) and atp_complete(a.applicant_id, a.round)))))) $$;
create function public.atp_require_exec() returns void language plpgsql stable security definer set search_path = public as $$
begin if not is_exec() then raise exception 'Only exec can do that.'; end if; end $$;
create function public.atp_require_lead(cycle uuid) returns void language plpgsql stable security definer set search_path = public as $$
begin perform atp_require_exec(); if not coalesce(atp_is_lead(cycle), false) then raise exception 'Only a lead can do that.'; end if; end $$;
-- Is this signed-in account on the allowed domain? Returns its email, or null.
create function public.atp_applicant_email() returns text language sql stable security definer set search_path = public as $$
  select lower(auth.jwt() ->> 'email') from app_settings
  where auth.uid() is not null and allowed_email_domain is not null and allowed_email_domain <> ''
    and split_part(lower(auth.jwt() ->> 'email'), '@', 2) = lower(allowed_email_domain) $$;
-- Applicant files are named <auth user id>/<cycle id>.pdf (résumé) or <auth user id>/<cycle id>-<question id>.pdf, and
-- can be written only while that cycle accepts applications.
create function public.atp_can_upload(object_name text) returns boolean language sql stable security definer set search_path = public as $$
  select atp_applicant_email() is not null and exists (select 1 from atp_cycles c
    where (object_name = auth.uid()::text || '/' || c.id::text || '.pdf' and c.resume <> 'off'
        or exists (select 1 from jsonb_array_elements(c.questions) q where q ->> 'type' = 'file' and object_name = auth.uid()::text || '/' || c.id::text || '-' || (q ->> 'id') || '.pdf'))
      and c.published and c.round = 'application' and now() between c.opens_at and c.closes_at) $$;

-- Note files are named <assignment id>/<file id>.<ext>. The author can add and remove them while the round is open.
create function public.atp_can_edit_notes(assignment uuid) returns boolean language sql stable security definer set search_path = public as $$
  select is_exec() and exists (select 1 from atp_assignments a join atp_applicants p on p.id = a.applicant_id join atp_cycles c on c.id = p.cycle_id
    where a.id = assignment and a.reviewer_id = me() and not a.recused and c.round = a.round and c.released) $$;
create function public.atp_note_assignment(object_name text) returns uuid language sql immutable set search_path = public as $$
  select case when object_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.[a-z0-9]{2,5}$' then split_part(object_name, '/', 1)::uuid end $$;
create function public.atp_can_read_note(object_name text) returns boolean language sql stable security definer set search_path = public as $$
  select atp_can_read_score(atp_note_assignment(object_name)) or exists (select 1 from atp_assignments a join atp_applicants p on p.id = a.applicant_id join atp_cycles c on c.id = p.cycle_id
    where a.id = atp_note_assignment(object_name) and c.deleting and atp_is_lead(c.id)) $$;

-- ---------- Row-level security ----------
alter table public.atp_cycles enable row level security;
alter table public.atp_applicants enable row level security;
alter table public.atp_assignments enable row level security;
alter table public.atp_scores enable row level security;
alter table public.atp_decisions enable row level security;
alter table public.atp_files enable row level security;
alter table public.atp_comments enable row level security;
alter table public.atp_approvals enable row level security;
create policy exec_read on public.atp_comments for select to authenticated using ((select is_exec()));
create policy exec_add on public.atp_comments for insert to authenticated with check ((select is_exec()) and author_id = (select me()));
create policy resolve on public.atp_comments for update to authenticated using ((select is_exec()) and (author_id = (select me()) or atp_is_lead(cycle_id))) with check ((select is_exec()));
create policy author_remove on public.atp_comments for delete to authenticated using ((select is_exec()) and author_id = (select me()));
create policy exec_read on public.atp_approvals for select to authenticated using ((select is_exec()));
create policy own_add on public.atp_approvals for insert to authenticated with check ((select is_exec()) and member_id = (select me()));
create policy own_update on public.atp_approvals for update to authenticated using ((select is_exec()) and member_id = (select me())) with check (member_id = (select me()));
create policy own_remove on public.atp_approvals for delete to authenticated using ((select is_exec()) and member_id = (select me()));
create policy exec_read on public.atp_cycles for select to authenticated using ((select is_exec()));
create policy exec_create on public.atp_cycles for insert to authenticated with check ((select is_exec()) and (select me()) = any (lead_ids));
create policy lead_update on public.atp_cycles for update to authenticated using (atp_is_lead(id)) with check ((select is_exec()));
create policy lead_delete on public.atp_cycles for delete to authenticated using (atp_is_lead(id));
create policy exec_read on public.atp_applicants for select to authenticated using ((select is_exec()));
create policy exec_update on public.atp_applicants for update to authenticated using ((select is_exec())) with check ((select is_exec()));
create policy lead_delete on public.atp_applicants for delete to authenticated using (atp_is_lead(cycle_id));
create policy released_read on public.atp_assignments for select to authenticated using (atp_can_read_assignment(applicant_id, round));
create policy blind_read on public.atp_scores for select to authenticated using (atp_can_read_score(assignment_id));
create policy blind_read on public.atp_files for select to authenticated using (atp_can_read_score(assignment_id));
create policy author_add on public.atp_files for insert to authenticated with check (atp_can_edit_notes(assignment_id) and atp_note_assignment(path) = assignment_id);
create policy author_remove on public.atp_files for delete to authenticated using (atp_can_edit_notes(assignment_id));
create policy exec_read on public.atp_decisions for select to authenticated using ((select is_exec()));

-- Column-level grants: rounds, outcomes, assignments, scores and decisions change only through the functions below.
revoke all on public.atp_cycles, public.atp_applicants, public.atp_assignments, public.atp_scores, public.atp_decisions, public.atp_files, public.atp_comments, public.atp_approvals from anon, authenticated;
grant select, delete on public.atp_cycles, public.atp_applicants to authenticated;
grant select, delete, insert (id, cycle_id, section, body), update (resolved) on public.atp_comments to authenticated;
grant select, delete, insert (cycle_id, member_id, rev), update (cycle_id, member_id, rev) on public.atp_approvals to authenticated;
grant select, delete, insert (id, assignment_id, path, name, size) on public.atp_files to authenticated;
grant select on public.atp_assignments, public.atp_scores, public.atp_decisions to authenticated;
grant insert (id, name, opens_at, closes_at, target_size, reviewer_ids, lead_ids, questions, resume, rubric, round_weights, adjust_readers, booking_url, emails) on public.atp_cycles to authenticated;
grant update (name, opens_at, closes_at, published, target_size, reviewer_ids, lead_ids, questions, resume, rubric, round_weights, adjust_readers, booking_url, emails) on public.atp_cycles to authenticated;
grant update (technical_at, behavioral_at) on public.atp_applicants to authenticated;

-- The rules of a round can't change after someone has scored under them.
create function public.guard_atp_cycle() returns trigger language plpgsql security definer set search_path = public as $$
declare r text;
begin
  -- Question ids become part of file names, so keep them plain.
  if exists (select 1 from jsonb_array_elements(new.questions) q where coalesce(q ->> 'id', '') !~ '^[a-z0-9]{1,40}$')
     or (select count(*) <> count(distinct q ->> 'id') from jsonb_array_elements(new.questions) q) then raise exception 'A question is missing its id. Remove it and add it again.'; end if;
  foreach r in array array['application', 'technical', 'behavioral'] loop
    if coalesce(jsonb_array_length(new.rubric -> r), 0) = 0 or exists (select 1 from jsonb_array_elements(new.rubric -> r) k
        where trim(coalesce(k ->> 'label', '')) = '' or coalesce(k ->> 'key', '') = '' or coalesce((k ->> 'weight')::numeric, 0) <= 0)
      or (select count(*) <> count(distinct k ->> 'key') from jsonb_array_elements(new.rubric -> r) k) then
      raise exception 'Every round needs at least one scoring category, and each needs a name and a weight.';
    end if;
  end loop;
  if new.published and (jsonb_array_length(new.questions) = 0 and new.resume = 'off' or exists (select 1 from jsonb_array_elements(new.questions) q where trim(coalesce(q ->> 'label', '')) = '')) then
    raise exception 'Ask for at least one thing, and give every question a title, before publishing.';
  end if;
  if tg_op = 'INSERT' then return new; end if;
  foreach r in array array['application', 'technical', 'behavioral'] loop
    if new.rubric -> r is distinct from old.rubric -> r and exists (select 1 from atp_assignments a join atp_applicants p on p.id = a.applicant_id
        where p.cycle_id = old.id and a.round = r and a.submitted_at is not null) then
      raise exception 'The % rubric is locked because scoring has started.', r;
    end if;
  end loop;
  if (new.round_weights is distinct from old.round_weights or new.adjust_readers <> old.adjust_readers) and old.round <> 'application' then
    raise exception 'Round weights and reader correction are locked after the first cut.';
  end if;
  if (new.questions, new.resume) is distinct from (old.questions, old.resume) and exists (select 1 from atp_applicants where cycle_id = old.id and source = 'form') then
    raise exception 'Questions are locked because people have already applied.';
  end if;
  if (new.opens_at, new.closes_at) is distinct from (old.opens_at, old.closes_at) and exists (select 1 from atp_assignments a join atp_applicants p on p.id = a.applicant_id where p.cycle_id = old.id) then
    raise exception 'Dates are locked because reading has started.';
  end if;
  if (new.name, new.opens_at, new.closes_at, new.target_size, new.questions, new.resume, new.rubric, new.round_weights, new.reviewer_ids, new.lead_ids)
    is distinct from (old.name, old.opens_at, old.closes_at, old.target_size, old.questions, old.resume, old.rubric, old.round_weights, old.reviewer_ids, old.lead_ids) then new.rev := old.rev + 1; end if;
  return new;
end $$;
create trigger atp_cycle_guard before insert or update on public.atp_cycles for each row execute function public.guard_atp_cycle();

-- ---------- Applicant functions ----------
create function public.atp_open_cycle() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', id, 'name', name, 'opensAt', opens_at, 'closesAt', closes_at, 'questions', questions, 'resume', resume,
    -- Category names only. Descriptions, weights and interview questions stay with exec.
    'criteria', (select coalesce(jsonb_agg(k ->> 'label'), '[]') from jsonb_array_elements(rubric -> 'application') k),
    'accepting', round = 'application' and now() between opens_at and closes_at, 'domain', (select allowed_email_domain from app_settings))
  from atp_cycles where published order by opens_at desc limit 1 $$;

create function public.atp_my_application(cycle uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', name, 'classYear', class_year, 'major', major, 'linkedin', linkedin, 'answers', answers,
    'hasResume', resume_path is not null, 'submittedAt', submitted_at, 'updatedAt', updated_at)
  from atp_applicants where cycle_id = cycle and user_id = auth.uid() and auth.uid() is not null $$;

create function public.atp_submit(cycle uuid, payload jsonb) returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  c atp_cycles; em text := atp_applicant_email(); uid uuid := auth.uid(); q jsonb; clean jsonb := '{}'; v text; nm text; yr int; mj text; li text;
  path text := auth.uid()::text || '/' || cycle::text || '.pdf';
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  if em is null then raise exception 'Apply with your UW account.'; end if;
  select * into c from atp_cycles where id = cycle and published;
  if not found then raise exception 'This application isn''t open.'; end if;
  if c.round <> 'application' or now() > c.closes_at then raise exception 'Applications have closed.'; end if;
  if now() < c.opens_at then raise exception 'Applications haven''t opened yet.'; end if;
  nm := trim(coalesce(payload ->> 'name', '')); mj := trim(coalesce(payload ->> 'major', '')); li := nullif(trim(coalesce(payload ->> 'linkedin', '')), '');
  if length(nm) not between 1 and 120 then raise exception 'Enter your full name.'; end if;
  if length(mj) not between 1 and 160 then raise exception 'Enter your major or intended major.'; end if;
  if coalesce(payload ->> 'classYear', '') !~ '^20[2-4]\d$' then raise exception 'Choose your graduation year.'; end if;
  yr := (payload ->> 'classYear')::int;
  if li is not null and (length(li) > 300 or li !~* '^https://([a-z]+\.)?linkedin\.com/') then raise exception 'LinkedIn should be a full https://www.linkedin.com/ link.'; end if;
  for q in select * from jsonb_array_elements(c.questions) loop
    if q ->> 'type' = 'file' then
      -- The answer to a file question is the file itself; the browser can't name some other one.
      v := auth.uid()::text || '/' || cycle::text || '-' || (q ->> 'id') || '.pdf';
      if exists (select 1 from storage.objects where bucket_id = 'atp-resumes' and name = v) then clean := clean || jsonb_build_object(q ->> 'id', v);
      elsif coalesce((q ->> 'required')::boolean, true) then raise exception 'Upload a PDF for "%".', q ->> 'label'; end if;
      continue;
    end if;
    v := trim(coalesce(payload -> 'answers' ->> (q ->> 'id'), ''));
    if v = '' and coalesce((q ->> 'required')::boolean, true) then raise exception 'Answer every required question.'; end if;
    if length(v) > coalesce((q ->> 'maxWords')::int, 200) * 12 then raise exception 'One of your answers is too long.'; end if;
    clean := clean || jsonb_build_object(q ->> 'id', v);
  end loop;
  if c.resume = 'off' or not exists (select 1 from storage.objects where bucket_id = 'atp-resumes' and name = path) then
    if c.resume = 'required' then raise exception 'Upload your résumé as a PDF.'; end if;
    path := null;
  end if;
  insert into atp_applicants as t (cycle_id, user_id, name, email, class_year, major, linkedin, resume_path, answers, source)
  values (cycle, uid, nm, em, yr, mj, li, path, clean, 'form')
  on conflict (cycle_id, email) do update set user_id = uid, name = nm, class_year = yr, major = mj, linkedin = li, resume_path = path,
    answers = clean, source = 'form', updated_at = now();
  return now();
end $$;

-- ---------- Exec functions ----------
-- Bring in responses collected elsewhere (e.g. a Microsoft Forms export). Existing emails are left alone.
create function public.atp_import(cycle uuid, rows jsonb) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform atp_require_lead(cycle);
  if not exists (select 1 from atp_cycles where id = cycle and round = 'application') then raise exception 'You can import only before the first cut.'; end if;
  if jsonb_array_length(rows) > 1000 then raise exception 'Import at most 1,000 rows at a time.'; end if;
  insert into atp_applicants (cycle_id, name, email, class_year, major, linkedin, resume_url, answers, source)
  select cycle, trim(r ->> 'name'), lower(trim(r ->> 'email')), nullif(r ->> 'classYear', '')::int, nullif(r ->> 'major', ''),
    case when r ->> 'linkedin' ~* '^https://' then r ->> 'linkedin' end, case when r ->> 'resumeUrl' ~* '^https://' then r ->> 'resumeUrl' end,
    coalesce(r -> 'answers', '{}'), 'import'
  from jsonb_array_elements(rows) r where trim(coalesce(r ->> 'name', '')) <> '' and r ->> 'email' ~ '^\s*[^@\s]+@[^@\s]+\.[^@\s]+\s*$'
  on conflict (cycle_id, email) do nothing;
  get diagnostics n = row_count; return n;
end $$;

-- Assign readers or interviewers for the current round. pairs: [{applicantId, reviewerId, practice}]
create function public.atp_assign(cycle uuid, pairs jsonb) returns int language plpgsql security definer set search_path = public as $$
declare c atp_cycles; n int;
begin
  perform atp_require_lead(cycle);
  select * into c from atp_cycles where id = cycle for update;
  if not found or c.round <> 'application' then raise exception 'Only applications are assigned. Interviewers pick who they interviewed.'; end if;
  if c.published and now() <= c.closes_at then raise exception 'Wait until applications close, so nobody edits an answer after it''s been read.'; end if;
  if exists (select 1 from jsonb_array_elements(pairs) p
    where not exists (select 1 from atp_applicants a where a.id = (p ->> 'applicantId')::uuid and a.cycle_id = cycle and a.round = c.round and a.outcome = 'active')
       or not exists (select 1 from profiles m where m.id = (p ->> 'reviewerId')::uuid and m.role = 'exec' and m.active)) then
    raise exception 'Something changed since this plan was made. Refresh and assign again.';
  end if;
  insert into atp_assignments (applicant_id, round, reviewer_id, practice)
  select (p ->> 'applicantId')::uuid, c.round, (p ->> 'reviewerId')::uuid, coalesce((p ->> 'practice')::boolean, false) from jsonb_array_elements(pairs) p
  on conflict do nothing;
  get diagnostics n = row_count; return n;
end $$;

-- Interviews: "I'm interviewing this person." Adds them to the caller's list, or returns the score already started.
create function public.atp_start_interview(applicant uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare p atp_applicants; c atp_cycles; aid uuid;
begin
  perform atp_require_exec();
  select * into p from atp_applicants where id = applicant for update;
  select * into c from atp_cycles where id = p.cycle_id;
  if not found or p.outcome <> 'active' or p.round <> c.round or c.round not in ('technical', 'behavioral') then raise exception 'This applicant isn''t being interviewed right now.'; end if;
  select id into aid from atp_assignments where applicant_id = applicant and round = c.round and reviewer_id = me();
  if aid is not null then return aid; end if;
  -- A lead can already see finished scores, so they can't add a blind one of their own.
  if atp_is_lead(c.id) and atp_complete(applicant, c.round) then raise exception 'Leads can already see this applicant''s scores, so you can''t add one now.'; end if;
  insert into atp_assignments (applicant_id, round, reviewer_id) values (applicant, c.round, me()) returning id into aid;
  return aid;
end $$;
-- Picked the wrong person, or someone never finished: remove an unsubmitted interview score.
create function public.atp_drop_interview(assignment uuid) returns void language plpgsql security definer set search_path = public as $$
declare a atp_assignments;
begin
  perform atp_require_exec();
  select * into a from atp_assignments where id = assignment for update;
  if not found or a.round = 'application' or a.submitted_at is not null then raise exception 'Only unfinished interview scores can be removed.'; end if;
  if a.reviewer_id <> me() then perform atp_require_lead((select cycle_id from atp_applicants where id = a.applicant_id)); end if;
  delete from atp_assignments where id = assignment;
end $$;
-- Only one exec could make it: a lead accepts a single score for this round.
create function public.atp_accept_single(applicant uuid) returns void language plpgsql security definer set search_path = public as $$
declare p atp_applicants;
begin
  select * into p from atp_applicants where id = applicant for update;
  perform atp_require_lead(p.cycle_id);
  if p.round = 'application' or p.outcome <> 'active' then raise exception 'Every application needs two readers.'; end if;
  if atp_pending(p.id, p.round) or not exists (select 1 from atp_assignments where applicant_id = p.id and round = p.round and submitted_at is not null) then raise exception 'Wait for one finished score first.'; end if;
  update atp_applicants set single_rounds = array_append(array_remove(single_rounds, round), round) where id = applicant;
end $$;
-- First step of deleting a cycle: hides the form and lets the lead remove every file. Returns the file names.
create function public.atp_begin_delete(cycle uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform atp_require_lead(cycle);
  update atp_cycles set deleting = true, published = false where id = cycle;
  return jsonb_build_object(
    'resumes', (select coalesce(jsonb_agg(o.name), '[]') from storage.objects o where o.bucket_id = 'atp-resumes' and split_part(o.name, '/', 2) like cycle::text || '%'),
    'notes', (select coalesce(jsonb_agg(f.path), '[]') from atp_files f join atp_assignments a on a.id = f.assignment_id join atp_applicants p on p.id = a.applicant_id where p.cycle_id = cycle));
end $$;

-- Before release: hand one planned read to someone else, or throw the plan away and start again.
create function public.atp_swap(assignment uuid, new_reviewer uuid) returns void language plpgsql security definer set search_path = public as $$
declare a atp_assignments; c atp_cycles;
begin
  select * into a from atp_assignments where id = assignment for update;
  select cy.* into c from atp_cycles cy join atp_applicants p on p.cycle_id = cy.id where p.id = a.applicant_id;
  perform atp_require_lead(c.id);
  if a.submitted_at is not null or a.recused or a.round <> c.round then raise exception 'That read can''t be moved any more.'; end if;
  if not exists (select 1 from profiles where id = new_reviewer and role = 'exec' and active) then raise exception 'Choose an active exec member.'; end if;
  if exists (select 1 from atp_assignments where applicant_id = a.applicant_id and round = a.round and reviewer_id = new_reviewer) then raise exception 'They already have this applicant.'; end if;
  delete from atp_scores where assignment_id = assignment;
  update atp_assignments set reviewer_id = new_reviewer where id = assignment;
end $$;
create function public.atp_clear_plan(cycle uuid) returns void language plpgsql security definer set search_path = public as $$
declare c atp_cycles;
begin
  perform atp_require_lead(cycle); select * into c from atp_cycles where id = cycle for update;
  if c.round <> 'application' or c.released then raise exception 'These lists are already released.'; end if;
  delete from atp_assignments a using atp_applicants p where p.id = a.applicant_id and p.cycle_id = cycle and a.round = c.round;
end $$;
create function public.atp_release(cycle uuid) returns void language plpgsql security definer set search_path = public as $$
declare c atp_cycles;
begin
  perform atp_require_lead(cycle); select * into c from atp_cycles where id = cycle for update;
  if c.round <> 'application' then raise exception 'Only reading lists are released.'; end if;
  if exists (select 1 from atp_applicants p where p.cycle_id = cycle and p.outcome = 'active' and p.round = c.round
      and not exists (select 1 from atp_assignments a where a.applicant_id = p.id and a.round = c.round and not a.recused)) then raise exception 'Assign everyone before you release.'; end if;
  update atp_cycles set released = true where id = cycle;
end $$;

create function public.atp_save_score(assignment uuid, new_scores jsonb, new_note text, submit boolean) returns void language plpgsql security definer set search_path = public as $$
declare a atp_assignments; c atp_cycles; k jsonb; v jsonb; clean jsonb := '{}';
begin
  perform atp_require_exec();
  select * into a from atp_assignments where id = assignment;
  if not found or a.reviewer_id <> me() or a.recused then raise exception 'This applicant isn''t assigned to you.'; end if;
  -- Serialise on the applicant so two readers can't both slip past the lock below.
  perform 1 from atp_applicants where id = a.applicant_id for update;
  select * into a from atp_assignments where id = assignment;
  select cy.* into c from atp_cycles cy join atp_applicants p on p.cycle_id = cy.id where p.id = a.applicant_id;
  if c.round <> a.round then raise exception 'This round is closed.'; end if;
  if not c.released then raise exception 'The lead hasn''t released this list yet.'; end if;
  if a.submitted_at is not null and atp_complete(a.applicant_id, a.round) then
    raise exception 'Everyone has scored this applicant, so scores are locked.';
  end if;
  for k in select * from jsonb_array_elements(c.rubric -> a.round) loop
    v := new_scores -> (k ->> 'key');
    if v is null or v = 'null'::jsonb then
      if submit then raise exception 'Score every category before submitting.'; end if;
      continue;
    end if;
    if v::text !~ '^([1-9]|10)$' then raise exception 'Scores are whole numbers from 1 to 10.'; end if;
    clean := clean || jsonb_build_object(k ->> 'key', v);
  end loop;
  insert into atp_scores (assignment_id, scores, note) values (assignment, clean, left(coalesce(new_note, ''), 4000))
    on conflict (assignment_id) do update set scores = excluded.scores, note = excluded.note, updated_at = now();
  if submit then update atp_assignments set submitted_at = now() where id = assignment; end if;
end $$;

-- Least-loaded reader in this cycle who hasn't been assigned to this applicant in this round.
create function public.atp_pick_reader(applicant uuid, rnd text) returns uuid language sql stable security definer set search_path = public as $$
  select m.id from profiles m join atp_applicants p on p.id = applicant join atp_cycles c on c.id = p.cycle_id
  where m.role = 'exec' and m.active and m.id = any (c.reviewer_ids)
    and not exists (select 1 from atp_assignments a where a.applicant_id = applicant and a.round = rnd and a.reviewer_id = m.id)
  order by (select count(*) from atp_assignments a join atp_applicants q on q.id = a.applicant_id
            where q.cycle_id = c.id and a.round = rnd and a.reviewer_id = m.id and not a.recused), random() limit 1 $$;

-- A reader steps aside (they know the applicant), or exec moves an unfinished read to someone else.
create function public.atp_reassign(assignment uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare a atp_assignments; pick uuid;
begin
  perform atp_require_exec();
  select * into a from atp_assignments where id = assignment for update;
  if not found or a.recused or a.submitted_at is not null then raise exception 'That read is already finished or reassigned.'; end if;
  if a.round <> 'application' then raise exception 'Interviews aren''t assigned, so there''s nothing to reassign.'; end if;
  if a.reviewer_id <> me() then perform atp_require_lead((select cycle_id from atp_applicants where id = a.applicant_id)); end if;
  pick := atp_pick_reader(a.applicant_id, a.round);
  if pick is null then raise exception 'Every reader is already assigned to this applicant. Add another reader in Setup first.'; end if;
  update atp_assignments set recused = true where id = assignment;
  delete from atp_scores where assignment_id = assignment;
  insert into atp_assignments (applicant_id, round, reviewer_id) values (a.applicant_id, a.round, pick);
  return pick;
end $$;

-- Ask one more person to read an applicant (used when the first two disagree). Their read is blind too.
create function public.atp_add_reader(applicant uuid) returns uuid language plpgsql security definer set search_path = public as $$
declare p atp_applicants; c atp_cycles; pick uuid;
begin
  select * into p from atp_applicants where id = applicant for update;
  select * into c from atp_cycles where id = p.cycle_id;
  perform atp_require_lead(p.cycle_id);
  if p.outcome <> 'active' or p.round <> c.round then raise exception 'This applicant isn''t in the current round.'; end if;
  if p.round <> 'application' then raise exception 'For interviews, the extra interviewer picks the applicant themselves.'; end if;
  if atp_pending(p.id, p.round) then raise exception 'Wait for the current readers to finish first.'; end if;
  pick := atp_pick_reader(p.id, p.round);
  if pick is null then raise exception 'Every reader has already scored this applicant.'; end if;
  insert into atp_assignments (applicant_id, round, reviewer_id) values (p.id, p.round, pick);
  return pick;
end $$;

-- Close a round: the listed applicants advance (or join the class), everyone else still active is declined.
-- snapshot: {applicantId: {score, rank, reason}} is kept as the record of why.
create function public.atp_finalize(cycle uuid, rnd text, advance uuid[], snapshot jsonb) returns void language plpgsql security definer set search_path = public as $$
declare c atp_cycles; nxt text; missing int;
begin
  perform atp_require_lead(cycle);
  select * into c from atp_cycles where id = cycle for update;
  if not found or c.round <> rnd or rnd = 'done' then raise exception 'This round was already closed. Refresh to see the result.'; end if;
  perform 1 from atp_applicants where cycle_id = cycle for update;
  select count(*) into missing from atp_applicants p where p.cycle_id = cycle and p.outcome = 'active' and p.round = rnd
    and not atp_complete(p.id, rnd);
  if missing > 0 then raise exception '% applicant(s) still need a score before you can close this round.', missing; end if;
  if coalesce(array_length(advance, 1), 0) = 0 then raise exception 'Choose at least one applicant to move forward.'; end if;
  if exists (select 1 from unnest(advance) i where not exists (select 1 from atp_applicants p where p.id = i and p.cycle_id = cycle and p.outcome = 'active' and p.round = rnd)) then
    raise exception 'Someone on the list is no longer active. Refresh and try again.';
  end if;
  nxt := case rnd when 'application' then 'technical' when 'technical' then 'behavioral' else 'done' end;
  insert into atp_decisions (cycle_id, applicant_id, round, decision, score, rank, reason, decided_by)
  select cycle, p.id, rnd, case when p.id = any (advance) then (case when nxt = 'done' then 'accept' else 'advance' end) else 'reject' end,
    (snapshot -> p.id::text ->> 'score')::numeric, (snapshot -> p.id::text ->> 'rank')::int, nullif(snapshot -> p.id::text ->> 'reason', ''), me()
  from atp_applicants p where p.cycle_id = cycle and p.outcome = 'active' and p.round = rnd;
  update atp_applicants p set
    outcome = case when p.id = any (advance) then (case when nxt = 'done' then 'accepted' else 'active' end) else 'rejected' end,
    round = case when p.id = any (advance) and nxt <> 'done' then nxt else p.round end
  where p.cycle_id = cycle and p.outcome = 'active' and p.round = rnd;
  update atp_cycles set round = nxt, released = (nxt <> 'done') where id = cycle;
end $$;

-- Undo the last cut, as long as nobody has been told and nobody has scored in the next round.
create function public.atp_reopen(cycle uuid) returns void language plpgsql security definer set search_path = public as $$
declare c atp_cycles; prev text;
begin
  perform atp_require_lead(cycle);
  select * into c from atp_cycles where id = cycle for update;
  prev := case c.round when 'technical' then 'application' when 'behavioral' then 'technical' when 'done' then 'behavioral' end;
  if prev is null then raise exception 'There is no cut to undo.'; end if;
  if exists (select 1 from atp_decisions where cycle_id = cycle and round = prev and notified_at is not null) then raise exception 'Applicants have been emailed about this cut, so it can''t be undone.'; end if;
  if exists (select 1 from atp_assignments a join atp_applicants p on p.id = a.applicant_id where p.cycle_id = cycle and a.round = c.round and a.submitted_at is not null) then
    raise exception 'The next round already has scores, so this cut can''t be undone.';
  end if;
  delete from atp_assignments a using atp_applicants p where p.id = a.applicant_id and p.cycle_id = cycle and a.round = c.round;
  update atp_applicants set round = prev where cycle_id = cycle and round = c.round;
  update atp_applicants set outcome = 'active' where cycle_id = cycle and round = prev and outcome in ('rejected', 'accepted');
  delete from atp_decisions where cycle_id = cycle and round = prev and decision in ('advance', 'reject', 'accept');
  update atp_cycles set round = prev, released = true where id = cycle;
end $$;

-- One-off changes: someone withdraws, comes back, or takes a spot that opened up in the final class.
create function public.atp_set_outcome(applicant uuid, new_outcome text, why text) returns void language plpgsql security definer set search_path = public as $$
declare p atp_applicants; c atp_cycles;
begin
  select * into p from atp_applicants where id = applicant for update;
  select * into c from atp_cycles where id = p.cycle_id;
  perform atp_require_lead(p.cycle_id);
  if new_outcome = 'withdrawn' and p.outcome in ('active', 'accepted') then null;
  elsif new_outcome = 'active' and p.outcome = 'withdrawn' and p.round = c.round then null;
  elsif new_outcome = 'accepted' and c.round = 'done' and p.outcome in ('rejected', 'withdrawn') and p.round = 'behavioral' then
    if length(trim(coalesce(why, ''))) < 3 then raise exception 'Say why this person is being added.'; end if;
  else raise exception 'That change isn''t possible at this stage.'; end if;
  update atp_applicants set outcome = new_outcome where id = applicant;
  insert into atp_decisions (cycle_id, applicant_id, round, decision, reason, decided_by)
  values (p.cycle_id, p.id, p.round, case new_outcome when 'withdrawn' then 'withdraw' when 'active' then 'reinstate' else 'accept' end, nullif(trim(coalesce(why, '')), ''), me());
end $$;

create function public.atp_mark_notified(decision_ids uuid[]) returns void language plpgsql security definer set search_path = public as $$
begin
  perform atp_require_exec();
  if exists (select 1 from atp_decisions d where d.id = any (decision_ids) and not atp_is_lead(d.cycle_id)) then raise exception 'Only a lead can do that.'; end if;
  update atp_decisions set notified_at = now() where id = any (decision_ids) and notified_at is null; end $$;

-- Functions are callable by everyone by default; open each only to who needs it.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'atp\_%' or p.proname = 'guard_atp_cycle') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    if f::text !~ '^(atp_pick_reader|guard_atp_cycle)\(' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
grant execute on function public.atp_open_cycle() to anon;

-- ---------- Résumés and other applicant PDFs (private bucket, 5 MB each) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('atp-resumes', 'atp-resumes', false, 5242880, '{application/pdf}') on conflict (id) do nothing;
create policy atp_resume_insert on storage.objects for insert to authenticated with check (bucket_id = 'atp-resumes' and public.atp_can_upload(name));
create policy atp_resume_update on storage.objects for update to authenticated using (bucket_id = 'atp-resumes' and public.atp_can_upload(name)) with check (bucket_id = 'atp-resumes' and public.atp_can_upload(name));
create policy atp_resume_read on storage.objects for select to authenticated using (bucket_id = 'atp-resumes' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_exec())));
create policy atp_resume_delete on storage.objects for delete to authenticated using (bucket_id = 'atp-resumes' and (select public.is_exec()));

-- ---------- Interview note files (private bucket, 5 MB each) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('atp-notes', 'atp-notes', false, 5242880, '{application/pdf,image/png,image/jpeg,image/webp,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document}') on conflict (id) do nothing;
create policy atp_note_insert on storage.objects for insert to authenticated with check (bucket_id = 'atp-notes' and public.atp_can_edit_notes(public.atp_note_assignment(name)));
create policy atp_note_read on storage.objects for select to authenticated using (bucket_id = 'atp-notes' and public.atp_can_read_note(name));
create policy atp_note_delete on storage.objects for delete to authenticated using (bucket_id = 'atp-notes' and (public.atp_can_edit_notes(public.atp_note_assignment(name)) or public.atp_can_read_note(name) and exists (
  select 1 from public.atp_assignments a join public.atp_applicants p on p.id = a.applicant_id join public.atp_cycles c on c.id = p.cycle_id where a.id = public.atp_note_assignment(objects.name) and c.deleting)));
