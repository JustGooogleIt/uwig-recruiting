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

create table public.atp_cycles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  opens_at timestamptz not null, closes_at timestamptz not null, check (closes_at > opens_at),
  published boolean not null default false,
  round text not null default 'application' check (round in ('application', 'technical', 'behavioral', 'done')),
  target_size int not null default 20 check (target_size between 1 and 500),
  reviewer_ids uuid[] not null default '{}',
  lead_ids uuid[] not null default array[public.me()] check (cardinality(lead_ids) >= 1 and array_position(lead_ids, null) is null),
  released boolean not null default false,   -- readers can see and score the current round's lists
  questions jsonb not null,             -- [{id, label, help, maxWords, required, criterion}]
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

-- ---------- Helpers ----------
-- Someone still owes a score for this applicant in this round (so nobody else's score may be shown yet).
create function public.atp_pending(applicant uuid, rnd text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from atp_assignments where applicant_id = applicant and round = rnd and not recused and submitted_at is null) $$;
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
      or (a.submitted_at is not null and not atp_pending(a.applicant_id, a.round) and (c.round <> a.round or atp_is_lead(c.id))))) $$;
create function public.atp_require_exec() returns void language plpgsql stable security definer set search_path = public as $$
begin if not is_exec() then raise exception 'Only exec can do that.'; end if; end $$;
create function public.atp_require_lead(cycle uuid) returns void language plpgsql stable security definer set search_path = public as $$
begin perform atp_require_exec(); if not coalesce(atp_is_lead(cycle), false) then raise exception 'Only a lead can do that.'; end if; end $$;
-- Is this signed-in account on the allowed domain? Returns its email, or null.
create function public.atp_applicant_email() returns text language sql stable security definer set search_path = public as $$
  select lower(auth.jwt() ->> 'email') from app_settings
  where auth.uid() is not null and allowed_email_domain is not null and allowed_email_domain <> ''
    and split_part(lower(auth.jwt() ->> 'email'), '@', 2) = lower(allowed_email_domain) $$;
-- Résumé objects are named <auth user id>/<cycle id>.pdf and can be written only while that cycle accepts applications.
create function public.atp_can_upload(object_name text) returns boolean language sql stable security definer set search_path = public as $$
  select atp_applicant_email() is not null and exists (select 1 from atp_cycles c
    where object_name = auth.uid()::text || '/' || c.id::text || '.pdf'
      and c.published and c.round = 'application' and now() between c.opens_at and c.closes_at) $$;

-- ---------- Row-level security ----------
alter table public.atp_cycles enable row level security;
alter table public.atp_applicants enable row level security;
alter table public.atp_assignments enable row level security;
alter table public.atp_scores enable row level security;
alter table public.atp_decisions enable row level security;
create policy exec_read on public.atp_cycles for select to authenticated using ((select is_exec()));
create policy exec_create on public.atp_cycles for insert to authenticated with check ((select is_exec()) and (select me()) = any (lead_ids));
create policy lead_update on public.atp_cycles for update to authenticated using (atp_is_lead(id)) with check ((select is_exec()));
create policy lead_delete on public.atp_cycles for delete to authenticated using (atp_is_lead(id));
create policy exec_read on public.atp_applicants for select to authenticated using ((select is_exec()));
create policy exec_update on public.atp_applicants for update to authenticated using ((select is_exec())) with check ((select is_exec()));
create policy lead_delete on public.atp_applicants for delete to authenticated using (atp_is_lead(cycle_id));
create policy released_read on public.atp_assignments for select to authenticated using (atp_can_read_assignment(applicant_id, round));
create policy blind_read on public.atp_scores for select to authenticated using (atp_can_read_score(assignment_id));
create policy exec_read on public.atp_decisions for select to authenticated using ((select is_exec()));

-- Column-level grants: rounds, outcomes, assignments, scores and decisions change only through the functions below.
revoke all on public.atp_cycles, public.atp_applicants, public.atp_assignments, public.atp_scores, public.atp_decisions from anon, authenticated;
grant select, delete on public.atp_cycles, public.atp_applicants to authenticated;
grant select on public.atp_assignments, public.atp_scores, public.atp_decisions to authenticated;
grant insert (id, name, opens_at, closes_at, target_size, reviewer_ids, lead_ids, questions, rubric, round_weights, adjust_readers, booking_url, emails) on public.atp_cycles to authenticated;
grant update (name, opens_at, closes_at, published, target_size, reviewer_ids, lead_ids, questions, rubric, round_weights, adjust_readers, booking_url, emails) on public.atp_cycles to authenticated;
grant update (technical_at, behavioral_at) on public.atp_applicants to authenticated;

-- The rules of a round can't change after someone has scored under them.
create function public.guard_atp_cycle() returns trigger language plpgsql security definer set search_path = public as $$
declare r text;
begin
  foreach r in array array['application', 'technical', 'behavioral'] loop
    if new.rubric -> r is distinct from old.rubric -> r and exists (select 1 from atp_assignments a join atp_applicants p on p.id = a.applicant_id
        where p.cycle_id = old.id and a.round = r and a.submitted_at is not null) then
      raise exception 'The % rubric is locked because scoring has started.', r;
    end if;
  end loop;
  if (new.round_weights is distinct from old.round_weights or new.adjust_readers <> old.adjust_readers) and old.round <> 'application' then
    raise exception 'Round weights and reader correction are locked after the first cut.';
  end if;
  if new.questions is distinct from old.questions and exists (select 1 from atp_applicants where cycle_id = old.id and source = 'form') then
    raise exception 'Questions are locked because people have already applied.';
  end if;
  if (new.opens_at, new.closes_at) is distinct from (old.opens_at, old.closes_at) and exists (select 1 from atp_assignments a join atp_applicants p on p.id = a.applicant_id where p.cycle_id = old.id) then
    raise exception 'Dates are locked because reading has started.';
  end if;
  return new;
end $$;
create trigger atp_cycle_guard before update on public.atp_cycles for each row execute function public.guard_atp_cycle();

-- ---------- Applicant functions ----------
create function public.atp_open_cycle() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', id, 'name', name, 'opensAt', opens_at, 'closesAt', closes_at, 'questions', questions,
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
    v := trim(coalesce(payload -> 'answers' ->> (q ->> 'id'), ''));
    if v = '' and coalesce((q ->> 'required')::boolean, true) then raise exception 'Answer every required question.'; end if;
    if length(v) > coalesce((q ->> 'maxWords')::int, 200) * 12 then raise exception 'One of your answers is too long.'; end if;
    clean := clean || jsonb_build_object(q ->> 'id', v);
  end loop;
  if not exists (select 1 from storage.objects where bucket_id = 'atp-resumes' and name = path) then raise exception 'Upload your résumé as a PDF.'; end if;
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
  if not found or c.round = 'done' then raise exception 'This cycle is finished.'; end if;
  if c.round = 'application' and c.published and now() <= c.closes_at then raise exception 'Wait until applications close, so nobody edits an answer after it''s been read.'; end if;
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
  if c.released then raise exception 'These lists are already released.'; end if;
  delete from atp_assignments a using atp_applicants p where p.id = a.applicant_id and p.cycle_id = cycle and a.round = c.round;
end $$;
create function public.atp_release(cycle uuid) returns void language plpgsql security definer set search_path = public as $$
declare c atp_cycles;
begin
  perform atp_require_lead(cycle); select * into c from atp_cycles where id = cycle for update;
  if c.round = 'done' then raise exception 'This cycle is finished.'; end if;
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
  if a.submitted_at is not null and not atp_pending(a.applicant_id, a.round) then
    raise exception 'Every reader has scored this applicant, so scores are locked.';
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
    and (atp_pending(p.id, rnd) or not exists (select 1 from atp_assignments a where a.applicant_id = p.id and a.round = rnd and a.submitted_at is not null));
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
  update atp_cycles set round = nxt, released = false where id = cycle;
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

-- ---------- Résumé files (private bucket, PDF only, 3 MB) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('atp-resumes', 'atp-resumes', false, 3145728, '{application/pdf}') on conflict (id) do nothing;
create policy atp_resume_insert on storage.objects for insert to authenticated with check (bucket_id = 'atp-resumes' and public.atp_can_upload(name));
create policy atp_resume_update on storage.objects for update to authenticated using (bucket_id = 'atp-resumes' and public.atp_can_upload(name)) with check (bucket_id = 'atp-resumes' and public.atp_can_upload(name));
create policy atp_resume_read on storage.objects for select to authenticated using (bucket_id = 'atp-resumes' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_exec())));
create policy atp_resume_delete on storage.objects for delete to authenticated using (bucket_id = 'atp-resumes' and (select public.is_exec()));
