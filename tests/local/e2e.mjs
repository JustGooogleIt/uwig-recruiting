// Full admissions run in a real browser against plain Postgres + PostgREST (no Docker, never the hosted project).
// Needs: PGURL, POSTGREST (binary path), NODE_PATH with pg + jsonwebtoken + playwright, and `node build.mjs` with
// SUPABASE_URL=http://127.0.0.1:54321. Sign-in and file storage are stubbed; everything else is the real path.
import { createRequire } from 'node:module'; import http from 'node:http'; import fs from 'node:fs'; import { spawn, execSync } from 'node:child_process';
const require = createRequire(process.env.NODE_PATH + '/'); const { Pool } = require('pg'), jwt = require('jsonwebtoken');
const PW = process.env.PLAYWRIGHT_MODULE ?? 'playwright'; const { chromium } = require(PW);
const URL0 = process.env.PGURL, DB = 'uwig_atp_e2e', SECRET = 'local-test-secret-local-test-secret-123', sh = c => execSync(c, { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
let bad = 0; const ok = (l, c, x = '') => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', l, x); };
sh(`psql ${URL0}/postgres -qc "drop database if exists uwig_atp_test" -c "drop database if exists ${DB}" -c "create database ${DB}"`);
for (const r of ['authenticator', 'anon', 'authenticated', 'service_role']) sh(`psql ${URL0}/postgres -qc "drop role if exists ${r}"`);
sh(`psql ${URL0}/${DB} -v ON_ERROR_STOP=1 -q -f tests/local/shim.sql`); for (const m of fs.readdirSync('supabase/migrations').sort()) sh(`psql ${URL0}/${DB} -v ON_ERROR_STOP=1 -q -f supabase/migrations/${m}`);
const db = new Pool({ connectionString: `${URL0}/${DB}`, max: 5 }), q = async (s, a) => (await db.query(s, a)).rows;
await q("create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator; update app_settings set allowed_email_domain='uw.edu';");
await q("insert into profiles(name,email,role) select 'Exec '||x, lower('exec'||x||'@uw.edu'),'exec' from unnest(array['One','Two','Three','Four','Five','Six']) x; insert into profiles(name,email) values ('Ana Analyst','ana@uw.edu')");
fs.writeFileSync('/tmp/pgrst.conf', `db-uri = "${URL0.replace('postgres@', 'authenticator@')}/${DB}"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${SECRET}"\nserver-port = 54398\ndb-pool = 10\ndb-max-rows = 1000\nserver-host = "127.0.0.1"\n`);
const pr = spawn(process.env.POSTGREST, ['/tmp/pgrst.conf'], { stdio: 'ignore' });
const user = async email => { const [u] = await q("insert into auth.users(email) values($1) on conflict(email) do update set email=excluded.email returning id", [email]); return { id: u.id, email, token: jwt.sign({ sub: u.id, email, role: 'authenticated', user_metadata: { full_name: 'Casey Applicant' } }, SECRET, { expiresIn: '8h' }) }; };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>endobj\ntrailer<</Root 1 0 R>>');
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const srv = http.createServer((req, res) => { const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', async () => {
  const body = Buffer.concat(chunks), p = req.url; if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  const json = (s, o) => { res.writeHead(s, { ...CORS, 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (p.startsWith('/rest/v1')) { const h = { ...req.headers }; delete h.host; delete h.apikey; delete h['content-length']; if (!(h.authorization ?? '').split('.')[1]) delete h.authorization;
    const r = await fetch('http://127.0.0.1:54398' + p.slice(8), { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }); const t = Buffer.from(await r.arrayBuffer()); res.writeHead(r.status, { ...CORS, 'content-type': r.headers.get('content-type') ?? 'application/json', ...(r.headers.get('content-range') && { 'content-range': r.headers.get('content-range') }) }); return res.end(t); }
  const obj = p.match(/^\/storage\/v1\/object\/(sign\/)?atp-resumes\/([^?]+)/);
  if (obj?.[1] && req.method === 'POST') return json(200, { signedURL: '/object/sign/atp-resumes/' + obj[2] + '?token=x' });
  if (obj?.[1]) { res.writeHead(200, { ...CORS, 'content-type': 'application/pdf' }); return res.end(PDF); }
  if (obj) { const c = jwt.verify(req.headers.authorization.slice(7), SECRET), cl = await db.connect(); try { await cl.query('begin'); await cl.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(c)]); await cl.query('set local role authenticated'); await cl.query("insert into storage.objects(bucket_id,name) values('atp-resumes',$1) on conflict(bucket_id,name) do update set name=excluded.name", [obj[2]]); await cl.query('commit'); json(200, { Key: obj[2], Id: '1' }); } catch (e) { await cl.query('rollback'); json(400, { message: e.message, error: 'x', statusCode: '403' }); } finally { cl.release(); } return; }
  if (p.startsWith('/auth/v1/logout')) { res.writeHead(204, CORS); return res.end(); }
  json(404, { p }); }); }).listen(54321);
const site = http.createServer((req, res) => { const n = req.url.split('?')[0], f = 'public' + (n === '/' ? '/index.html' : n + '.html'); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': 'text/html' }); res.end(fs.readFileSync(f)); }).listen(3000);
for (let i = 0; i < 40; i++) { try { if ((await fetch('http://127.0.0.1:54398/')).ok) break; } catch { /* starting */ } await new Promise(r => setTimeout(r, 200)); }
const call = async (u, path, body, method = 'POST') => { const r = await fetch('http://127.0.0.1:54321/rest/v1/' + path, { method, headers: { authorization: 'Bearer ' + u.token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null }; };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const open = async (u, path, extra = {}) => { const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Los_Angeles' });
  await ctx.addInitScript(([s, x]) => { if (s && !localStorage.getItem('sb-127-auth-token')) localStorage.setItem('sb-127-auth-token', s); for (const k in x) localStorage.setItem(k, x[k]); }, [u && JSON.stringify({ access_token: u.token, refresh_token: 'r', token_type: 'bearer', expires_in: 28000, expires_at: Math.floor(Date.now() / 1000) + 28000, user: { id: u.id, email: u.email, user_metadata: { full_name: 'Casey Applicant' } } }), extra]);
  const pg = await ctx.newPage(); pg.errs = []; pg.on('pageerror', e => pg.errs.push(String(e))); await pg.goto('http://127.0.0.1:3000' + path); return pg; };
const SHOT = process.env.SHOTS ?? '/tmp';
try {
  const execs = await Promise.all(['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map(x => user(`exec${x}@uw.edu`.toLowerCase()))); for (const e of execs) await call(e, 'rpc/claim_profile', {});
  const ana = await user('ana@uw.edu'); await call(ana, 'rpc/claim_profile', {});
  // Analysts don't get the page, even by typing the address.
  const an = await open(ana, '/#applicants'); await an.waitForSelector('.sidebar'); ok('analyst has no ATP Applicants page', !(await an.innerText('body')).includes('ATP Applicants') && !(await an.innerText('main')).includes('ATP applicants'));
  // Exec creates and publishes a cycle.
  const x = await open(execs[0], '/#applicants'); await x.waitForSelector('#nc-n'); await x.fill('#nc-n', 'Winter 2027'); await x.click('text=Create cycle');
  await x.waitForSelector('#su-b'); await x.fill('#su-b', 'https://example.com/book'); await x.click('text=Save setup'); await x.waitForSelector('text=Setup saved.');
  const early = await open(null, '/apply'); await early.waitForSelector("text=Applications aren't open"); ok('form is hidden until published', true);
  await q("update atp_cycles set opens_at = now() - interval '1 hour'");
  await x.reload(); await x.waitForSelector('[role=tab]:has-text("Setup")'); await x.click('[role=tab]:has-text("Setup")'); await x.click('.atp-link >> text=Publish'); await x.click('.modal >> text=Publish >> nth=-1'); await x.waitForSelector('text=Published.');
  const [c] = await q('select id from atp_cycles');
  // Signed-out visitor, wrong account, then a real applicant through the browser, arriving via the member sign-in address.
  await early.reload(); await early.waitForSelector('text=Sign in with your UW Google account'); ok('visitor is asked to sign in', true);
  const g = await open(await user('someone@gmail.com'), '/apply'); await g.waitForSelector('text=Use your @uw.edu account'); ok('personal Gmail is turned away', true);
  const casey = await user('casey@uw.edu'), a = await open(casey, '/', { 'uwig-return-to-apply': String(Date.now()) }); await a.waitForURL('**/apply'); await a.waitForSelector('.ap-form'); ok('applicant returning from sign-in lands on the form', true);
  await a.click('text=Submit application'); await a.waitForSelector('text=Upload your résumé.'); ok('missing answers are flagged', (await a.locator('.field-error[role=alert]').count()) === 7, await a.locator('.field-error[role=alert]').count());
  await a.fill('#ap-major', 'Finance'); await a.selectOption('#ap-classYear', '2029'); for (const id of ['experience', 'pitch', 'commitment', 'growth']) await a.fill('#ap-q-' + id, 'A clear, specific answer <b>with markup</b>.');
  await a.setInputFiles('#ap-resume', { name: 'notes.docx', mimeType: 'application/msword', buffer: Buffer.from('x') }); await a.waitForSelector('text=Upload a PDF.');
  await a.waitForTimeout(600); await a.reload(); await a.waitForSelector('.ap-form'); ok('draft survives a refresh', (await a.inputValue('#ap-q-pitch')).startsWith('A clear'));
  await a.setInputFiles('#ap-resume', { name: 'resume.pdf', mimeType: 'application/pdf', buffer: PDF }); await a.click('text=Submit application'); await a.waitForSelector('text=Application received'); ok('application submitted with résumé', true);
  await a.click('text=Edit application'); await a.fill('#ap-major', 'Economics'); await a.click('text=Save changes'); await a.waitForSelector('text=Application received'); ok('edit saved without re-uploading', (await q("select major from atp_applicants"))[0].major === 'Economics');
  ok('no page errors (applicant)', !a.errs.length, a.errs);
  // Deadline rush: 500 people press submit at the same moment.
  const crowd = await Promise.all(Array.from({ length: 500 }, (_, i) => user(`s${i}@uw.edu`))); await q(`insert into storage.objects(bucket_id,name) select 'atp-resumes', id||'/${c.id}.pdf' from auth.users where email like 's%@uw.edu' and email ~ '^s[0-9]'`);
  const long = 'word '.repeat(145).trim(), t0 = Date.now(), times = [];
  const rs = await Promise.all(crowd.map(async (u, i) => { const t = Date.now(), r = await call(u, 'rpc/atp_submit', { cycle: c.id, payload: { name: 'Student ' + i, major: 'Finance', classYear: '2030', answers: { experience: long, pitch: long, commitment: long.slice(0, 400), growth: long } } }); times.push(Date.now() - t); return r.status; }));
  times.sort((m, n) => m - n); ok('500 simultaneous submissions all saved', rs.every(s => s === 200), `in ${Date.now() - t0} ms, slowest ${times.at(-1)} ms`);
  console.log('     database size for 501 applications:', (await q("select pg_size_pretty(pg_total_relation_size('atp_applicants')) s"))[0].s);
  await q("delete from atp_applicants where email in (select email from atp_applicants where email ~ '^s[0-9]' order by email offset 119)");
  // Close, assign, score.
  await q("update atp_cycles set closes_at = now() - interval '1 second'"); await x.reload(); await x.waitForSelector('text=Assign 120 applications to readers'); await x.fill('.atp-practice input', '0'); await x.waitForSelector('text=40 per person'); await x.click('.atp-next .btn-primary'); await x.waitForSelector('text=Ready to release: about 40 each'); await x.screenshot({ path: SHOT + '/e1.png' });
  const rd = await open(execs[1], '/#applicants'); await rd.waitForSelector("text=Your reading list isn't out yet"); ok('reader sees nothing before release', !(await rd.innerText('.tabs')).includes('Setup') && !(await rd.innerText('.tabs')).includes('Emails'));
  await x.click('.atp-next .btn-primary'); await x.waitForSelector('text=You have 40 reads left');
  const land = await open(execs[2], '/'); await land.waitForSelector('text=0 of 40 scored'); ok('exec with a released list lands on it after sign-in', true);
  await rd.reload(); await rd.waitForSelector('text=0 of 40 scored'); await rd.click('[role=tab]:has-text("Results")'); await rd.waitForSelector('text=Results open when this round closes'); ok('reader gets their 40, and no ranking', true); ok('240 reads assigned, 40 each', (await q('select count(*)::int n, reviewer_id from atp_assignments group by 2')).every(r => r.n === 40));
  await x.click('text=Start reading'); await x.waitForSelector('.atp-answer'); for (const f of await x.locator('.atp-score').all()) await f.locator('label').nth(6).click();
  await x.waitForSelector('text=Draft saved'); ok('draft score saves itself', (await q('select scores from atp_scores')).some(r => Object.keys(r.scores).length === 4)); await x.locator('.atp-queue li button').nth(5).click(); await x.waitForTimeout(300); await x.locator('.atp-queue li button').nth(0).click(); await x.waitForSelector('.atp-scale .on'); ok('coming back shows the draft', (await x.locator('.atp-scale .on').count()) === 4); await x.waitForSelector('iframe.atp-pdf'); await x.screenshot({ path: SHOT + '/e2.png' });
  const who = await x.innerText('.atp-sheet h2'); await x.click('text=Submit and next'); await x.waitForFunction(w => document.querySelector('.atp-sheet h2')?.textContent !== w, who); ok('submit moves to the next applicant', (await q('select count(*)::int n from atp_assignments where submitted_at is not null'))[0].n === 1);
  await x.click('text=I know this person'); await x.click('.modal >> text=Step aside >> nth=-1'); await x.waitForSelector('text=Moved to another reader.'); ok('stepping aside reassigns the read', (await q("select count(*)::int n from atp_assignments where not recused"))[0].n === 240);
  let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, scoreAll = async round => { for (const e of execs) { const [me] = await q('select id from profiles where lower(email::text)=$1', [e.email]); const list = await q('select a.id, ap.email from atp_assignments a join atp_applicants ap on ap.id=a.applicant_id where reviewer_id=$1 and a.round=$2 and not recused and a.submitted_at is null', [me.id, round]); const rub = (await q('select rubric from atp_cycles'))[0].rubric[round];
    for (const r of list) { const base = 3 + (r.email.charCodeAt(1) + r.email.length * 7) % 5, st = await call(e, 'rpc/atp_save_score', { assignment: r.id, new_scores: Object.fromEntries(rub.map(k => [k.key, Math.min(10, Math.max(1, base + Math.floor(rnd() * 4)))])), new_note: '', submit: true }); if (st.status >= 300) throw new Error(JSON.stringify(st)); } } };
  await scoreAll('application');
  await x.reload(); await x.waitForSelector('text=All scores are in'); await x.click('text=Review ranking'); await x.waitForSelector('.atp-row'); ok('all 120 ranked', (await x.locator('.atp-row').count()) === 120); ok('default cut keeps 48', (await x.innerText('.atp-slider strong')) === '48');
  // Override one person with a reason, then close.
  await x.locator('.atp-row.out').first().getByText('Move up').click(); await x.fill('.modal textarea', 'Best pitch notes of the round'); await x.click('.modal >> text=Move up >> nth=-1'); await x.waitForSelector('text=Moved up'); ok('override adds one', (await x.innerText('.atp-slider strong')) === '49'); await x.screenshot({ path: SHOT + '/e3.png' });
  await x.locator('.d-grab').hover(); { const b = await x.locator('.d-grab').boundingBox(); await x.mouse.down(); await x.mouse.move(b.x + 120, b.y + 40, { steps: 4 }); await x.mouse.up(); ok('dragging the line changes the cut', (await x.inputValue('.atp-slider input')) !== '48'); await x.locator('.atp-slider input').fill('48'); }
  await x.click('text=Advance 49, decline 71'); await x.click('.modal >> text=Close round'); await x.waitForSelector('text=49 to send'); const d = (await q("select count(*) filter (where decision='advance')::int a, count(*) filter (where decision='reject')::int r, count(reason)::int w, count(score)::int s from atp_decisions"))[0]; ok('cut recorded with scores and the reason', d.a === 49 && d.r === 71 && d.w === 1 && d.s === 120, JSON.stringify(d));
  await x.click('text=Mark as sent'); await x.click("text=Yes, it's sent"); await x.waitForSelector('text=Marked as sent.'); await x.screenshot({ path: SHOT + '/e4.png' });
  for (const [r, n] of [['technical', 32], ['behavioral', 20]]) {
    await x.click('[role=tab]:has-text("Overview")'); await x.click('.atp-next .btn-primary'); await x.waitForSelector('text=Ready to release'); await x.click('.atp-next .btn-primary'); await x.waitForSelector('text=interview scores left'); await scoreAll(r); await x.reload(); await x.waitForSelector('text=All scores are in'); await x.click('text=Review ranking'); await x.waitForSelector('.atp-row');
    if (r === 'technical') await x.locator('.atp-slider input').fill('32'); ok(`${r}: keeps ${n}`, (await x.innerText('.atp-slider strong')) === String(n)); await x.locator('.atp-cut-controls .btn-primary').click(); await x.click(`.modal >> text=${r === 'technical' ? 'Close round' : 'Choose class'} >> nth=-1`); await x.waitForSelector('.atp-mail'); }
  await rd.reload(); await rd.waitForSelector('[role=tab]:has-text("Results")'); await rd.click('[role=tab]:has-text("Results")'); await rd.waitForSelector('.atp-row'); ok('reader sees results after rounds close, with no controls', !(await rd.locator('.atp-cut-controls').count()) && !(await rd.getByText('Undo this cut').count()));
  ok('no page errors (reader)', !rd.errs.filter(e => !e.includes("'localStorage'")).length, rd.errs);
  ok('final class has 20 people', (await q("select count(*)::int n from atp_applicants where outcome='accepted'"))[0].n === 20);
  await x.click('[role=tab]:has-text("Overview")'); await x.waitForSelector('text=The class (20)'); await x.click('.atp-class button >> nth=0'); await x.waitForSelector('.drawer .atp-crit'); await x.waitForTimeout(500); await x.screenshot({ path: SHOT + '/e5.png' });
  { const real = x.errs.filter(e => !e.includes("'localStorage'")); ok('no page errors (exec)', !real.length, real); }   // the PDF viewer frame rejects this script's localStorage setup
  const back = await open(casey, '/apply'); await back.waitForSelector('text=Application received'); ok('applicant still sees only "received"', !/declin|reject|advance|score of/i.test(await back.innerText('main')));
} catch (e) { bad++; console.log('FAIL', e.message.slice(0, 900)); for (const [i, p] of browser.contexts().flatMap(z => z.pages()).entries()) await p.screenshot({ path: `${SHOT}/fail${i}.png` }).catch(() => {}); }
await browser.close(); pr.kill(); srv.close(); site.close(); await db.end(); process.exit(bad ? 1 : 0);
