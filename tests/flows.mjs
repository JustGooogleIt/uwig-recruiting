import { pageAs, close } from './login.mjs';
import { execSync } from 'node:child_process';
const sql = q => execSync(`psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -At -c "${q}"`).toString().trim();
const wait = ms => new Promise(r => setTimeout(r, ms));
const saved = async p => { await p.waitForFunction(() => document.querySelector('.save-state')?.textContent === 'All changes saved', null, { timeout: 10000 }); };
const p = await pageAs('analyst@example.com');
await p.waitForSelector('.sidebar');
// Add contact with outreach
await p.getByRole('button', { name: 'Add contact' }).first().click();
await p.fill('#ac-name', 'Jamie Lee');
await p.selectOption('#ac-firm', { label: 'Goldman Sachs' });
await p.fill('#ac-email', 'jamie.lee@gs.com');
await p.getByLabel('Log initial outreach now').check();
await p.locator('.modal').getByRole('button', { name: 'Add contact' }).click();
await wait(300); await saved(p);
console.log('contact', sql("select name, (select count(*) from activities a where a.contact_id=c.id), (select status||' '||due_on from follow_up_tasks t where t.contact_id=c.id) from contacts c where name='Jamie Lee'"));
// Log reply from the contact panel
const panelText = await p.locator('.drawer').innerText().catch(() => 'no drawer');
console.log('panel:', panelText.slice(0, 200).replace(/\n/g, ' | '));
await p.locator('.drawer').getByRole('button', { name: /reply/i }).first().click();
await wait(300);
const modal = p.locator('.modal');
console.log('log modal:', (await modal.innerText()).slice(0, 300).replace(/\n/g, ' | '));
await modal.getByRole('button', { name: /^Log/ }).last().click();
await wait(300); await saved(p);
console.log('after reply', sql("select string_agg(type, ',' order by occurred_at) from activities a join contacts c on c.id=a.contact_id where c.name='Jamie Lee'"), sql("select status from follow_up_tasks t join contacts c on c.id=t.contact_id where c.name='Jamie Lee'"));
// reload and check it shows
await p.reload(); await p.waitForSelector('.sidebar');
await p.goto('http://127.0.0.1:3000/#recruiting'); await p.reload(); await p.waitForSelector('.sidebar');
console.log('recruiting has Jamie:', (await p.innerText('main')).includes('Jamie Lee'));
// Settings rename
await p.goto('http://127.0.0.1:3000/#preferences'); await p.reload(); await p.waitForSelector('#st-name');
await p.fill('#st-name', 'Ana Renamed'); await p.fill('#st-year', '2028');
await p.getByRole('button', { name: 'Save profile' }).click(); await wait(300); await saved(p);
console.log('profile', sql("select name, class_year from profiles where email='analyst@example.com'"));
console.log('errors', p.errors);
// Mentor views workspace
const m = await pageAs('mentor@example.com');
await m.waitForSelector('.sidebar');
await m.goto('http://127.0.0.1:3000/#group'); await m.reload(); await m.waitForSelector('.sidebar');
console.log('mentor group page:', (await m.innerText('main')).slice(0, 400).replace(/\n/g, ' | '));
await m.screenshot({ path: '/tmp/e2e/mentor.png' });
console.log('mentor errors', m.errors);
await close();
