// Helpers: create a confirmed auth user with a password and return a browser page signed in as them.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
export const API = 'http://127.0.0.1:54321';
import { execSync } from 'node:child_process';
// Keys of the local stack only (from `supabase status`); never the hosted project's.
const st = JSON.parse(execSync('npx supabase status -o json', { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const SERVICE = st.SECRET_KEY, ANON = st.PUBLISHABLE_KEY;
export async function session(email) {
  await fetch(`${API}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'test-pass-123', email_confirm: true }) });
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'test-pass-123' }) });
  const s = await r.json(); if (!s.access_token) throw new Error(JSON.stringify(s)); return s;
}
let browser;
export async function pageAs(email) {
  browser ??= await chromium.launch();
  const s = await session(email);
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, ['sb-127-auth-token', JSON.stringify(s)]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto('http://127.0.0.1:3000/');
  return page;
}
export async function rest(token, path, init = {}) {
  const r = await fetch(`${API}/rest/v1/${path}`, { ...init, headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'content-type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  const text = await r.text(); return { status: r.status, body: text ? JSON.parse(text) : null };
}
export const close = () => browser?.close();
