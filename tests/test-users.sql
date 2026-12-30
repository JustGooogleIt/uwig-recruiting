-- Local test members (never run against the hosted project).
insert into profiles (name,email,role,title) values ('Erin Exec','exec@example.com','exec','President'),('Mo Mentor','mentor@example.com','mentor',null),('Ana Analyst','analyst@example.com','analyst',null),('Ollie Other','other@example.com','analyst',null);
insert into mentor_groups (name, mentor_id) select 'Mentor group', id from profiles where email='mentor@example.com';
insert into group_assignments (analyst_id, group_id) select p.id, g.id from profiles p, mentor_groups g where p.email='analyst@example.com';
insert into mentor_profiles (member_id, tracks) select id, '{Investment banking}' from profiles where email='mentor@example.com';
