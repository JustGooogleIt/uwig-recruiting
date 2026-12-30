import { session, rest } from './login.mjs';
const S = {}; for (const r of ['exec', 'mentor', 'analyst', 'other']) S[r] = (await session(`${r}@example.com`)).access_token;
const intruder = (await session('stranger@example.com')).access_token;
const ids = {}; for (const r of ['exec', 'mentor', 'analyst', 'other']) ids[r] = (await rest(S[r], 'rpc/claim_profile', { method: 'POST', body: '{}' })).body;
console.log('claim', ids, 'stranger', (await rest(intruder, 'rpc/claim_profile', { method: 'POST', body: '{}' })).body);
const firm = (await rest(S.analyst, 'firms?select=id&limit=1')).body[0].id;
const ok = (label, cond) => console.log(cond ? 'PASS' : 'FAIL', label);
// analyst creates a contact
const c = await rest(S.analyst, 'contacts', { method: 'POST', body: JSON.stringify({ owner_id: ids.analyst, name: 'Pat Banker', firm_id: firm, source: 'Cold outreach' }) });
ok('analyst inserts own contact', c.status === 201);
const cid = c.body[0].id;
ok('analyst cannot insert contact for another owner', (await rest(S.analyst, 'contacts', { method: 'POST', body: JSON.stringify({ owner_id: ids.other, name: 'X', firm_id: firm, source: 'Other' }) })).status >= 400);
ok('mentor sees assigned analyst contact', (await rest(S.mentor, `contacts?id=eq.${cid}`)).body.length === 1);
ok('exec sees analyst contact', (await rest(S.exec, `contacts?id=eq.${cid}`)).body.length === 1);
ok('other analyst cannot see contact', (await rest(S.other, `contacts?id=eq.${cid}`)).body.length === 0);
ok('stranger sees no firms', (await rest(intruder, 'firms?select=id')).body.length === 0);
ok('stranger sees no profiles', (await rest(intruder, 'profiles?select=id')).body.length === 0);
const mu = await rest(S.mentor, `contacts?id=eq.${cid}`, { method: 'PATCH', body: JSON.stringify({ name: 'Hacked' }) });
ok('mentor cannot edit analyst contact', mu.body.length === 0);
const eu = await rest(S.exec, `contacts?id=eq.${cid}`, { method: 'PATCH', body: JSON.stringify({ name: 'Hacked' }) });
ok('exec cannot edit analyst contact', eu.body.length === 0);
// role escalation
const esc = await rest(S.analyst, `profiles?id=eq.${ids.analyst}`, { method: 'PATCH', body: JSON.stringify({ role: 'exec' }) });
ok('analyst cannot make self exec', esc.status >= 400);
ok('analyst can rename self', (await rest(S.analyst, `profiles?id=eq.${ids.analyst}`, { method: 'PATCH', body: JSON.stringify({ name: 'Ana A. Analyst' }) })).status === 200);
ok('analyst cannot edit another profile', (await rest(S.analyst, `profiles?id=eq.${ids.other}`, { method: 'PATCH', body: JSON.stringify({ name: 'X' }) })).body.length === 0);
const ex = await rest(S.exec, `profiles?id=eq.${ids.exec}`, { method: 'PATCH', body: JSON.stringify({ role: 'analyst' }) });
ok('exec cannot demote self', ex.status >= 400);
ok('exec can promote other to mentor', (await rest(S.exec, `profiles?id=eq.${ids.other}`, { method: 'PATCH', body: JSON.stringify({ role: 'mentor' }) })).status === 200);
await rest(S.exec, `profiles?id=eq.${ids.other}`, { method: 'PATCH', body: JSON.stringify({ role: 'analyst' }) });
ok('analyst cannot add members', (await rest(S.analyst, 'profiles', { method: 'POST', body: JSON.stringify({ name: 'Y', email: 'y@example.com' }) })).status >= 400);
ok('exec can add members', (await rest(S.exec, 'profiles', { method: 'POST', body: JSON.stringify({ name: 'New Person', email: 'new@example.com' }) })).status === 201);
// firms
ok('analyst cannot approve-insert firm', (await rest(S.analyst, 'firms', { method: 'POST', body: JSON.stringify({ name: 'Fake', type: 'Other', status: 'approved', submitted_by: ids.analyst }) })).status >= 400);
const pf = await rest(S.analyst, 'firms', { method: 'POST', body: JSON.stringify({ name: 'Tiny Cap', type: 'Hedge fund', status: 'pending', submitted_by: ids.analyst }) });
ok('analyst submits pending firm', pf.status === 201);
ok('other analyst cannot see pending firm', (await rest(S.other, `firms?id=eq.${pf.body[0].id}`)).body.length === 0);
ok('mentor sees analyst pending firm', (await rest(S.mentor, `firms?id=eq.${pf.body[0].id}`)).body.length === 1);
ok('analyst cannot edit approved firm', (await rest(S.analyst, `firms?id=eq.${firm}`, { method: 'PATCH', body: JSON.stringify({ name: 'X' }) })).body.length === 0);
await rest(S.analyst, 'contacts', { method: 'POST', body: JSON.stringify({ owner_id: ids.analyst, name: 'Q', firm_id: pf.body[0].id, source: 'Other' }) });
ok('analyst cannot merge', (await rest(S.analyst, 'rpc/merge_firm', { method: 'POST', body: JSON.stringify({ src: pf.body[0].id, dst: firm }) })).status >= 400);
ok('exec merges', (await rest(S.exec, 'rpc/merge_firm', { method: 'POST', body: JSON.stringify({ src: pf.body[0].id, dst: firm }) })).status === 204);
ok('merged contact moved', (await rest(S.analyst, `contacts?name=eq.Q&firm_id=eq.${firm}`)).body.length === 1);
// goals
const g = await rest(S.mentor, 'goals', { method: 'POST', body: JSON.stringify({ analyst_id: ids.analyst, set_by_id: ids.mentor, type: 'prep_task', target: 1, label: 'Read guide', start_on: '2026-12-30', due_on: '2027-01-06' }) });
ok('mentor sets goal for own analyst', g.status === 201);
ok('mentor cannot set goal for other analyst', (await rest(S.mentor, 'goals', { method: 'POST', body: JSON.stringify({ analyst_id: ids.other, set_by_id: ids.mentor, type: 'prep_task', target: 1, label: 'x', start_on: '2026-12-30', due_on: '2027-01-06' }) })).status >= 400);
ok('analyst completes prep goal', (await rest(S.analyst, `goals?id=eq.${g.body[0].id}`, { method: 'PATCH', body: JSON.stringify({ completed_at: new Date().toISOString() }) })).status === 200);
ok('analyst cannot change goal target', (await rest(S.analyst, `goals?id=eq.${g.body[0].id}`, { method: 'PATCH', body: JSON.stringify({ target: 5 }) })).status >= 400);
// mocks
const m = await rest(S.other, 'mock_requests', { method: 'POST', body: JSON.stringify({ mentor_id: ids.mentor, requester_id: ids.other, track: 'Investment banking', interview_type: 'Behavioral', scheduling_link: 'x' }) });
ok('analyst requests mock from mentor outside group', m.status === 201);
ok('requester cannot accept own request', (await rest(S.other, `mock_requests?id=eq.${m.body[0].id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Accepted' }) })).status >= 400);
ok('mentor accepts', (await rest(S.mentor, `mock_requests?id=eq.${m.body[0].id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Accepted' }) })).status === 200);
ok('mentor still cannot see requester contacts (none) / workspace', (await rest(S.mentor, `contacts?owner_id=eq.${ids.other}`)).body.length === 0);
ok('third party cannot see mock', (await rest(S.analyst, `mock_requests?id=eq.${m.body[0].id}`)).body.length === 0);
// imports private
const b = await rest(S.analyst, 'import_batches', { method: 'POST', body: JSON.stringify({ owner_id: ids.analyst, source: 'csv', status: 'confirmed' }) });
ok('mentor cannot see import batch', b.status === 201 && (await rest(S.mentor, `import_batches?id=eq.${b.body[0].id}`)).body.length === 0);
// announcements
ok('analyst cannot post announcement', (await rest(S.analyst, 'announcements', { method: 'POST', body: JSON.stringify({ author_id: ids.analyst, title: 't', body: 'b' }) })).status >= 400);
ok('exec posts announcement', (await rest(S.exec, 'announcements', { method: 'POST', body: JSON.stringify({ author_id: ids.exec, title: 't', body: 'b' }) })).status === 201);
// settings
ok('analyst cannot open signup', (await rest(S.analyst, 'app_settings?id=eq.true', { method: 'PATCH', body: JSON.stringify({ allowed_email_domain: 'example.com' }) })).body.length === 0);
