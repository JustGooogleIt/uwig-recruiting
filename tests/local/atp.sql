-- Access rules and round logic for ATP admissions. Every check raises on failure.
\set ON_ERROR_STOP on
\set QUIET on
create schema t;
create function t.login(em text) returns void language plpgsql as $$ declare u uuid; begin
  insert into auth.users(email) values (em) on conflict (email) do nothing; select id into u from auth.users where email = em;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'email', em)::text, false); end $$;
create function t.ok(label text, cond boolean) returns void language plpgsql as $$ begin if cond is not true then raise exception 'FAIL %', label; end if; raise notice 'PASS %', label; end $$;
create function t.denied(label text, q text, want text default null) returns void language plpgsql as $$ declare n int; begin
  begin execute q; get diagnostics n = row_count; exception when others then
    if want is not null and sqlerrm not like '%' || want || '%' then raise exception 'FAIL % (wrong error: %)', label, sqlerrm; end if;
    raise notice 'PASS % [%]', label, sqlerrm; return; end;
  if n = 0 and want is null then raise notice 'PASS % [0 rows]', label; return; end if;
  raise exception 'FAIL % (allowed)', label; end $$;
grant usage on schema t to anon, authenticated; grant execute on all functions in schema t to anon, authenticated;
grant insert, select on auth.users to authenticated, anon;

update app_settings set allowed_email_domain = 'uw.edu';
insert into profiles (name, email, role) select 'Exec ' || i, 'exec' || i || '@uw.edu', 'exec' from generate_series(1, 4) i;
insert into profiles (name, email, role) values ('Mo Mentor', 'mentor@uw.edu', 'mentor'), ('Ana', 'analyst@uw.edu', 'analyst');
create table t.ids as select email::text, id from profiles; grant select on t.ids to authenticated, anon;

set role authenticated;
select t.login(e), claim_profile() from unnest(array['exec1@uw.edu','exec2@uw.edu','exec3@uw.edu','exec4@uw.edu','mentor@uw.edu','analyst@uw.edu']) e;

-- Setup
select t.login('exec1@uw.edu');
insert into atp_cycles (id, name, opens_at, closes_at, target_size, reviewer_ids, questions, rubric) values
 ('00000000-0000-0000-0000-0000000000c1', 'Winter 2027', now() - interval '1 day', now() + interval '1 day', 1, (select array_agg(id) from t.ids where email like 'exec%' and email <> 'exec4@uw.edu'),
  '[{"id":"q1","label":"Why?","maxWords":10,"required":true},{"id":"case","type":"file","label":"Case study","required":true}]', '{"application":[{"key":"a","label":"Skill","weight":1},{"key":"b","label":"Fit","weight":1}],"technical":[{"key":"t","label":"T","weight":1}],"behavioral":[{"key":"h","label":"H","weight":1}]}');
-- Draft: everyone on exec weighs in, leads edit.
select t.login('exec2@uw.edu');
insert into atp_comments (cycle_id, section, body) values ('00000000-0000-0000-0000-0000000000c1', 'scoring', 'Rename this?'); insert into atp_approvals (cycle_id, member_id, rev) select id, me(), rev from atp_cycles; insert into atp_approvals (cycle_id, member_id, rev) select id, me(), rev from atp_cycles on conflict (cycle_id, member_id) do update set cycle_id = excluded.cycle_id, member_id = excluded.member_id, rev = excluded.rev;
select t.ok('any exec can comment and sign off on a draft', (select count(*) from atp_comments) = 1 and (select count(*) from atp_approvals a join atp_cycles c on c.id = a.cycle_id and c.rev = a.rev) = 1);
select t.denied('nobody signs off for someone else', $$insert into atp_approvals (cycle_id, member_id, rev) select '00000000-0000-0000-0000-0000000000c1', id, 1 from t.ids where email = 'exec3@uw.edu'$$, 'row-level security');
select t.login('exec3@uw.edu'); select t.denied('cannot take over someone else''s sign-off', $$update atp_approvals set member_id = me()$$);
select t.login('exec1@uw.edu'); update atp_cycles set rubric = jsonb_set(rubric, '{application,1,label}', '"Staying power"');
select t.ok('a change to the setup resets sign-offs', (select count(*) from atp_approvals a join atp_cycles c on c.id = a.cycle_id and c.rev = a.rev) = 0);
update atp_comments set resolved = true; select t.ok('lead can resolve a comment', (select resolved from atp_comments));
select t.denied('a round needs a category', $$update atp_cycles set rubric = jsonb_set(rubric, '{technical}', '[]')$$, 'at least one');
select t.denied('a category needs a weight', $$update atp_cycles set rubric = jsonb_set(rubric, '{technical,0,weight}', '0')$$, 'weight');
select t.denied('odd question ids refused', $$update atp_cycles set questions = '[{"id":"../x","label":"x"}]'$$, 'missing its id');
select t.login('mentor@uw.edu'); select t.ok('non-exec see no comments', (select count(*) from atp_comments) = 0); select t.login('exec1@uw.edu');
select t.denied('exec cannot set the round directly', $$update atp_cycles set round='done'$$, 'permission denied');
reset role; set role anon; select set_config('request.jwt.claims', '', false);
select t.ok('unpublished form is invisible', atp_open_cycle() is null);
reset role; set role authenticated; select t.login('exec1@uw.edu'); update atp_cycles set published = true;
reset role; set role anon; select set_config('request.jwt.claims', '', false);
select t.ok('signed-out visitor sees the open form', (atp_open_cycle() ->> 'accepting')::boolean);
select t.ok('...but not the rubric', not atp_open_cycle() ? 'rubric');
select t.ok('...only category names', atp_open_cycle() -> 'criteria' = '["Skill","Staying power"]');
select t.denied('signed-out cannot submit', $$select atp_submit('00000000-0000-0000-0000-0000000000c1','{}')$$, 'permission denied');
select t.denied('signed-out cannot read applicants', $$select * from atp_applicants$$, 'permission denied');
reset role; set role authenticated;

-- Applicants
create function pg_temp.apply(em text) returns void language plpgsql as $$ begin perform t.login(em);
  insert into storage.objects (bucket_id, name) values ('atp-resumes', auth.uid() || '/00000000-0000-0000-0000-0000000000c1.pdf'), ('atp-resumes', auth.uid() || '/00000000-0000-0000-0000-0000000000c1-case.pdf');
  perform atp_submit('00000000-0000-0000-0000-0000000000c1', '{"name":"App","major":"Finance","classYear":"2029","answers":{"q1":"hi","evil":"x"}}'); end $$;
select t.login('nofile@uw.edu');
insert into storage.objects (bucket_id, name) values ('atp-resumes', auth.uid() || '/00000000-0000-0000-0000-0000000000c1.pdf');
select t.denied('case study required', $$select atp_submit('00000000-0000-0000-0000-0000000000c1','{"name":"A","major":"F","classYear":"2029","answers":{"q1":"x","case":"someone-else.pdf"}}')$$, 'Case study');
select t.denied('cannot upload for a question that isn''t asked', $$insert into storage.objects(bucket_id,name) values ('atp-resumes', auth.uid()||'/00000000-0000-0000-0000-0000000000c1-other.pdf')$$, 'row-level security');
select t.login('nofile2@uw.edu'); insert into storage.objects (bucket_id, name) values ('atp-resumes', auth.uid() || '/00000000-0000-0000-0000-0000000000c1-case.pdf');
select t.denied('resume required', $$select atp_submit('00000000-0000-0000-0000-0000000000c1','{"name":"A","major":"F","classYear":"2029","answers":{"q1":"x"}}')$$, 'PDF');
select t.denied('answers required', $$select atp_submit('00000000-0000-0000-0000-0000000000c1','{"name":"A","major":"F","classYear":"2029","answers":{}}')$$, 'required');
select t.denied('answer length capped', $$select atp_submit('00000000-0000-0000-0000-0000000000c1', jsonb_build_object('name','A','major','F','classYear','2029','answers',jsonb_build_object('q1',repeat('x',500))))$$, 'too long');
select t.denied('javascript: link refused', $$select atp_submit('00000000-0000-0000-0000-0000000000c1','{"name":"A","major":"F","classYear":"2029","linkedin":"javascript:alert(1)","answers":{"q1":"x"}}')$$, 'LinkedIn');
select t.denied('cannot write into another person''s resume folder', $$insert into storage.objects(bucket_id,name) values ('atp-resumes', gen_random_uuid()||'/00000000-0000-0000-0000-0000000000c1.pdf')$$, 'row-level security');
select t.login('outsider@gmail.com');
select t.denied('non-UW account cannot apply', $$select atp_submit('00000000-0000-0000-0000-0000000000c1','{}')$$, 'UW account');
select t.denied('non-UW account cannot upload', $$insert into storage.objects(bucket_id,name) values ('atp-resumes', auth.uid()||'/00000000-0000-0000-0000-0000000000c1.pdf')$$, 'row-level security');
select pg_temp.apply(x) from unnest(array['p1@uw.edu','p2@uw.edu','p3@uw.edu','p4@uw.edu']) x;
select t.login('p1@uw.edu');
select atp_submit('00000000-0000-0000-0000-0000000000c1', '{"name":"App One","major":"Finance","classYear":"2029","answers":{"q1":"edited"}}');
select t.ok('applicant can edit before the deadline', atp_my_application('00000000-0000-0000-0000-0000000000c1') -> 'answers' ->> 'q1' = 'edited');
select t.ok('applicant view leaks no round or outcome', not (atp_my_application('00000000-0000-0000-0000-0000000000c1') ?| array['round','outcome','score']));
select t.ok('unknown answer keys dropped', not atp_my_application('00000000-0000-0000-0000-0000000000c1') -> 'answers' ? 'evil');
select t.ok('applicant sees no applicant rows', (select count(*) from atp_applicants) = 0);
select t.ok('applicant sees no cycles, firms or members', (select count(*) from atp_cycles) + (select count(*) from firms) + (select count(*) from profiles) = 0);
select t.ok('applicant sees only own files', (select count(*) from storage.objects) = 2);
select t.ok('case study is linked to the application', atp_my_application('00000000-0000-0000-0000-0000000000c1') -> 'answers' ->> 'case' = auth.uid() || '/00000000-0000-0000-0000-0000000000c1-case.pdf');
select t.denied('applicant cannot assign', $$select atp_assign('00000000-0000-0000-0000-0000000000c1','[]')$$, 'Only exec');
select t.denied('applicant cannot import', $$select atp_import('00000000-0000-0000-0000-0000000000c1','[]')$$, 'Only exec');
select t.login('mentor@uw.edu'); select t.ok('mentor sees no applicants', (select count(*) from atp_applicants) = 0);
select t.login('analyst@uw.edu'); select t.ok('analyst sees no applicants', (select count(*) from atp_applicants) = 0);

-- Assign
select t.login('exec1@uw.edu');
select t.ok('exec sees all four', (select count(*) from atp_applicants) = 4);
select t.ok('import skips existing emails', atp_import('00000000-0000-0000-0000-0000000000c1', '[{"name":"X","email":"P1@uw.edu"},{"name":"Bad","email":"nope"}]') = 0);
create function pg_temp.plan() returns jsonb language sql as $$ select jsonb_agg(jsonb_build_object('applicantId', a.id, 'reviewerId', i.id)) from atp_applicants a, t.ids i where i.email in ('exec1@uw.edu','exec2@uw.edu') and a.outcome='active' $$;
select t.denied('cannot start reading while applications are open', $$select atp_assign('00000000-0000-0000-0000-0000000000c1', '[]')$$, 'close');
update atp_cycles set closes_at = now() - interval '1 second';
select t.login('p1@uw.edu');
select t.denied('late edit refused', $$select atp_submit('00000000-0000-0000-0000-0000000000c1','{}')$$, 'closed');
select t.denied('late resume swap refused', $$update storage.objects set name = name$$);
select t.login('exec1@uw.edu');
select t.denied('cannot assign a mentor', $$select atp_assign('00000000-0000-0000-0000-0000000000c1', (select jsonb_agg(jsonb_build_object('applicantId', a.id, 'reviewerId', i.id)) from atp_applicants a, t.ids i where i.email='mentor@uw.edu'))$$, 'changed');
select t.ok('assigns 8 reads', atp_assign('00000000-0000-0000-0000-0000000000c1', pg_temp.plan()) = 8);

-- Blind scoring
create function pg_temp.mine(em text, s jsonb, submit boolean, r text) returns void language plpgsql as $$ declare x record; begin perform t.login(em);
  for x in select a.id from atp_assignments a join atp_applicants p on p.id = a.applicant_id where a.reviewer_id = me() and a.round = r and not a.recused and a.submitted_at is null loop perform atp_save_score(x.id, s, 'note', submit); end loop; end $$;
select t.login('exec2@uw.edu');
select t.ok('PLAN: reader sees no assignments before release', (select count(*) from atp_assignments) = 0);
select t.denied('reader cannot release', $$select atp_release('00000000-0000-0000-0000-0000000000c1')$$, 'Only a lead');
select t.denied('reader cannot assign', $$select atp_assign('00000000-0000-0000-0000-0000000000c1','[]')$$, 'Only a lead');
select t.denied('reader cannot make themselves lead', $$update atp_cycles set lead_ids = array[me()]$$);
select t.denied('reader cannot change setup', $$update atp_cycles set target_size = 99$$);
select t.denied('reader cannot delete the cycle', $$delete from atp_cycles$$);
select t.login('exec1@uw.edu');
select t.denied('cannot score before release', $$select atp_save_score(id, '{"a":7,"b":7}', '', true) from atp_assignments where reviewer_id = me()$$, 'released');
select t.denied('cannot remove every lead', $$update atp_cycles set lead_ids = '{}'$$, 'violates check');
select atp_swap((select id from atp_assignments where reviewer_id = me() limit 1), (select id from t.ids where email = 'exec3@uw.edu'));
select t.ok('lead can swap a planned read', (select count(*) from atp_assignments where reviewer_id = me()) = 3);
select atp_clear_plan('00000000-0000-0000-0000-0000000000c1');
select t.denied('cannot release with nobody assigned', $$select atp_release('00000000-0000-0000-0000-0000000000c1')$$, 'Assign everyone');
select atp_assign('00000000-0000-0000-0000-0000000000c1', pg_temp.plan()); select atp_release('00000000-0000-0000-0000-0000000000c1');
select t.denied('cannot throw away a released plan', $$select atp_clear_plan('00000000-0000-0000-0000-0000000000c1')$$, 'already released');
select t.denied('score 11 refused', $$select atp_save_score(id, '{"a":11,"b":1}', '', false) from atp_assignments where reviewer_id = me()$$, '1 to 10');
select t.denied('score 7.5 refused', $$select atp_save_score(id, '{"a":7.5,"b":1}', '', false) from atp_assignments where reviewer_id = me()$$, '1 to 10');
select t.denied('incomplete submit refused', $$select atp_save_score(id, '{"a":7}', '', true) from atp_assignments where reviewer_id = me()$$, 'every category');
select t.denied('cannot score someone else''s read', $$select atp_save_score(id, '{"a":7,"b":7}', '', true) from atp_assignments where reviewer_id <> me()$$, 'assigned');
select pg_temp.mine('exec1@uw.edu', '{"a":8,"b":6}', true, 'application');
select t.ok('reader sees own scores', (select count(*) from atp_scores) = 4);
select t.login('exec2@uw.edu'); select t.ok('BLIND: co-reader sees nothing before scoring', (select count(*) from atp_scores) = 0);
select t.login('exec3@uw.edu'); select t.ok('BLIND: other exec sees nothing either', (select count(*) from atp_scores) = 0);
select t.login('exec1@uw.edu');
select t.denied('round can''t close with scores missing', $$select atp_finalize('00000000-0000-0000-0000-0000000000c1','application', (select array_agg(id) from atp_applicants), '{}')$$, 'still need');
select t.login('exec1@uw.edu');
select t.denied('rubric locked once scoring starts', $$update atp_cycles set rubric = jsonb_set(rubric, '{application}', '[{"key":"a","label":"A","weight":1}]')$$, 'locked');
update atp_cycles set rubric = jsonb_set(rubric, '{technical}', '[{"key":"t","label":"T","weight":2}]');
select pg_temp.mine('exec2@uw.edu', '{"a":2,"b":2}', true, 'application');
select t.ok('reader still sees only own scores while the round is open', (select count(*) from atp_scores) = 4);
select t.denied('reader cannot close the round', $$select atp_finalize('00000000-0000-0000-0000-0000000000c1','application',(select array_agg(id) from atp_applicants),'{}')$$, 'Only a lead');
select t.login('exec1@uw.edu'); select t.ok('lead sees scores once both are in', (select count(*) from atp_scores) = 8); select t.login('exec2@uw.edu');
select t.denied('scores lock once both are in', $$select atp_save_score(id, '{"a":9,"b":9}', '', true) from atp_assignments where reviewer_id = me()$$, 'locked');
select t.login('exec1@uw.edu');
select t.ok('third reader is the unused one', atp_add_reader((select id from atp_applicants order by email limit 1)) = (select id from t.ids where email = 'exec3@uw.edu'));
select t.login('exec3@uw.edu'); select t.ok('BLIND: third reader can''t see the first two', (select count(*) from atp_scores s join atp_assignments a on a.id = s.assignment_id where a.applicant_id = (select id from atp_applicants order by email limit 1)) = 0);
select t.denied('no replacement left for the third reader', $$select atp_reassign(id) from atp_assignments where reviewer_id = me() and submitted_at is null$$, 'Every reader');
select pg_temp.mine('exec3@uw.edu', '{"a":5,"b":5}', true, 'application');

-- Cuts
select t.login('exec1@uw.edu');
create temp table keep as select id from atp_applicants order by email limit 2;
select atp_finalize('00000000-0000-0000-0000-0000000000c1', 'application', (select array_agg(id) from keep), (select jsonb_object_agg(id, '{"score":5.5,"rank":1,"reason":"x"}'::jsonb) from atp_applicants));
select t.ok('two advance, two declined', (select count(*) filter (where round = 'technical' and outcome = 'active') = 2 and count(*) filter (where outcome = 'rejected') = 2 from atp_applicants));
select t.login('exec2@uw.edu'); select t.ok('results open to readers once the round closes', (select count(*) from atp_scores) = 9); select t.login('exec1@uw.edu');
select t.denied('double close refused', $$select atp_finalize('00000000-0000-0000-0000-0000000000c1','application',(select array_agg(id) from keep),'{}')$$, 'already closed');
select t.denied('round weights locked after first cut', $$update atp_cycles set round_weights = '{"application":9}'$$, 'locked');
select atp_reopen('00000000-0000-0000-0000-0000000000c1');
select t.ok('undo restores everyone', (select count(*) from atp_applicants where round = 'application' and outcome = 'active') = 4 and (select count(*) from atp_decisions) = 0);
select atp_finalize('00000000-0000-0000-0000-0000000000c1', 'application', (select array_agg(id) from keep), '{}');
select atp_mark_notified((select array_agg(id) from atp_decisions));
select t.denied('no undo after emails', $$select atp_reopen('00000000-0000-0000-0000-0000000000c1')$$, 'emailed');
select t.login('p4@uw.edu'); select t.ok('declined applicant''s own view is unchanged', not atp_my_application('00000000-0000-0000-0000-0000000000c1') ? 'outcome');
select t.login('exec1@uw.edu');
select t.denied('interviews are never assigned', $$select atp_assign('00000000-0000-0000-0000-0000000000c1', '[]')$$, 'pick who they interviewed');
create function pg_temp.k(i int) returns uuid language sql as $$ select id from keep order by id offset i limit 1 $$;
create function pg_temp.interview(em text, who uuid, s jsonb) returns uuid language plpgsql as $$ declare a uuid; begin perform t.login(em); a := atp_start_interview(who); perform atp_save_score(a, s, '', true); return a; end $$;
select t.login('mentor@uw.edu'); select t.denied('mentor cannot start an interview', $$select atp_start_interview(pg_temp.k(0))$$, 'Only exec');
select t.login('p1@uw.edu'); select t.denied('applicant cannot start an interview', $$select atp_start_interview(pg_temp.k(0))$$, 'Only exec');
select t.login('exec4@uw.edu'); select t.ok('any exec can pick someone, even without a reading list', atp_start_interview(pg_temp.k(0)) is not null);
select t.ok('picking twice returns the same score', atp_start_interview(pg_temp.k(0)) = atp_start_interview(pg_temp.k(0)));
create temp table n as select id aid from atp_assignments where reviewer_id = me() and round = 'technical';
insert into storage.objects (bucket_id, name) select 'atp-notes', aid || '/00000000-0000-0000-0000-00000000000f.jpg' from n;
insert into atp_files (assignment_id, path, name) select aid, aid || '/00000000-0000-0000-0000-00000000000f.jpg', 'IMG_1.jpg' from n;
select t.ok('interviewer can attach notes', (select count(*) from atp_files) = 1);
select t.login('exec2@uw.edu');
select t.ok('BLIND: others cannot see the notes or the file', (select count(*) from atp_files) + (select count(*) from storage.objects where bucket_id = 'atp-notes') = 0);
select t.denied('cannot attach to someone else''s score', $$insert into atp_files (assignment_id, path, name) select aid, aid || '/00000000-0000-0000-0000-00000000000e.jpg', 'x' from n$$, 'row-level security');
select t.denied('cannot upload into someone else''s folder', $$insert into storage.objects (bucket_id, name) select 'atp-notes', aid || '/00000000-0000-0000-0000-00000000000e.jpg' from n$$, 'row-level security');
select t.denied('cannot remove someone else''s interview', $$select atp_drop_interview(aid) from n$$, 'Only a lead');
select pg_temp.interview('exec4@uw.edu', pg_temp.k(0), '{"t":7}') is not null;
select t.login('exec1@uw.edu');
select t.ok('BLIND: lead can''t see a lone interview score', (select count(*) from atp_scores s join n on n.aid = s.assignment_id) = 0);
select t.denied('round can''t close with one interviewer', $$select atp_finalize('00000000-0000-0000-0000-0000000000c1','technical',(select array_agg(id) from keep),'{}')$$, 'still need');
select atp_drop_interview(atp_start_interview(pg_temp.k(1))); select t.ok('a wrong pick can be removed', (select count(*) from atp_assignments where reviewer_id = me() and round = 'technical') = 0);
select pg_temp.interview('exec2@uw.edu', pg_temp.k(0), '{"t":5}') is not null; select t.login('exec1@uw.edu');
select t.ok('lead sees both once there are two, with the notes', (select count(*) from atp_scores s join atp_assignments a on a.id = s.assignment_id where a.round = 'technical') = 2 and (select count(*) from atp_files) = 1);
select t.denied('a lead who can see scores can''t add one', $$select atp_start_interview(pg_temp.k(0))$$, 'already see');
select t.login('exec3@uw.edu'); select t.ok('a third interviewer from the panel can', atp_start_interview(pg_temp.k(0)) is not null);
select pg_temp.interview('exec3@uw.edu', pg_temp.k(0), '{"t":6}') is not null;
select pg_temp.interview('exec3@uw.edu', pg_temp.k(1), '{"t":7}') is not null;
select t.denied('only a lead accepts a single score', $$select atp_accept_single(pg_temp.k(1))$$, 'Only a lead');
select t.login('exec1@uw.edu'); select atp_accept_single(pg_temp.k(1)); select atp_finalize('00000000-0000-0000-0000-0000000000c1', 'technical', (select array_agg(id) from keep), '{}');
select t.login('exec4@uw.edu'); select t.denied('notes are fixed once the round closes', $$delete from atp_files$$); select t.ok('everyone on exec can read them now', (select count(*) from atp_files) = 1);
select pg_temp.interview(e, w, '{"h":7}') is not null from unnest(array['exec1@uw.edu','exec2@uw.edu']) e, (select id w from keep) k;
select t.login('exec1@uw.edu'); select atp_finalize('00000000-0000-0000-0000-0000000000c1', 'behavioral', (select array_agg(id) from (select id from keep limit 1) k), '{}');
select t.ok('class of one', (select count(*) from atp_applicants where outcome = 'accepted') = 1 and (select round from atp_cycles) = 'done');
select t.denied('adding someone late needs a reason', $$select atp_set_outcome(id, 'accepted', '') from atp_applicants where outcome = 'rejected' and round = 'behavioral'$$, 'why');
select atp_set_outcome(id, 'accepted', 'Spot opened up') from atp_applicants where outcome = 'rejected' and round = 'behavioral';
select t.ok('runner-up added', (select count(*) from atp_applicants where outcome = 'accepted') = 2);
update atp_cycles set lead_ids = (select array_agg(id) from t.ids where email in ('exec1@uw.edu','exec2@uw.edu','exec3@uw.edu'));
select t.login('exec3@uw.edu'); select t.ok('...and each has full access', atp_is_lead('00000000-0000-0000-0000-0000000000c1')); update atp_cycles set target_size = 21; select t.ok('...including setup', (select target_size from atp_cycles) = 21);
select t.login('exec4@uw.edu'); select t.denied('reader cannot start deleting', $$select atp_begin_delete('00000000-0000-0000-0000-0000000000c1')$$, 'Only a lead'); select t.login('exec1@uw.edu');
update atp_cycles set lead_ids = array[me()];
reset role; update profiles set active = false where email::text = 'exec1@uw.edu'; set role authenticated; select t.login('exec2@uw.edu');
select t.ok('if the only lead leaves, another exec can take over', atp_is_lead('00000000-0000-0000-0000-0000000000c1'));
select t.denied('internal helper not callable', $$select atp_pick_reader(gen_random_uuid(),'x')$$, 'permission denied');
reset role;
