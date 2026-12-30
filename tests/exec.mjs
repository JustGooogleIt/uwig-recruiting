import { pageAs, close } from './login.mjs';
import { execSync } from 'node:child_process';
const sql = q => execSync(`psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -At -c "${q}"`).toString().trim();
const wait = ms => new Promise(r => setTimeout(r, ms));
const saved = async p => { await wait(300); await p.waitForFunction(() => document.querySelector('.save-state')?.textContent === 'All changes saved', null, { timeout: 10000 }); };
// analyst submits a firm via UI
const a = await pageAs('other@example.com'); await a.waitForSelector('.sidebar');
sql("insert into firms (name,type,status,submitted_by) select 'Goldman Sachs Group', 'Bank', 'pending', id from profiles where email='other@example.com'");
const p = await pageAs('exec@example.com');
await p.waitForSelector('.sidebar');
await p.goto('http://127.0.0.1:3000/#admin'); await p.reload(); await p.waitForSelector('.sidebar');
console.log((await p.innerText('main')).slice(0, 700).replace(/\n/g, ' | '));
// merge the pending Goldman dup
const li = p.locator('li', { hasText: 'Goldman Sachs Group' }).first();
await li.getByRole('button', { name: /merge/i }).first().click();
await li.locator('select').selectOption({ label: 'Goldman Sachs' });
await li.getByRole('button', { name: 'Merge', exact: true }).click();
await p.getByRole('button', { name: 'Merge firms' }).click();
await saved(p);
console.log('merged:', sql("select status, (select name from firms d where d.id=f.merged_into_id) from firms f where name='Goldman Sachs Group'"), sql("select aliases from firms where name='Goldman Sachs'"));
// add member
await p.getByRole('tab', { name: /members/i }).click().catch(e => console.log('no members tab', e.message));
await p.getByRole('button', { name: 'Add member' }).first().click();
await p.fill('#nm-name', 'Taylor Test'); await p.fill('#nm-email', 'taylor@example.com');
await p.locator('.boxed').getByRole('button', { name: 'Add member' }).click();
await saved(p);
console.log('member:', sql("select name, role, class_year, user_id is null from profiles where email='taylor@example.com'"));
console.log('errors', p.errors);
await p.screenshot({ path: '/tmp/e2e/exec.png' });
await close();
