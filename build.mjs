// Builds the production site into public/index.html (React and supabase-js bundled, CSS inline).
// Config comes from environment variables set in Vercel (or .env.local for local runs):
//   SUPABASE_URL, SUPABASE_ANON_KEY (the publishable key; safe in the browser, RLS protects data)
//   GOOGLE_SIGNIN=1       show Google sign-in (enable the Google provider in Supabase first)
//   EMAIL_SIGNIN=1        show email-link sign-in (needs custom SMTP in Supabase)
//   SCREENSHOT_IMPORT=1   show screenshot import (needs ANTHROPIC_API_KEY on the server)
import * as esbuild from 'esbuild';
import fs from 'node:fs';

if (fs.existsSync('.env.local')) {
  for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_ANON_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) { console.error('Set SUPABASE_URL and SUPABASE_ANON_KEY (see build.mjs).'); process.exit(1); }
const flag = v => v === '1' || v === 'true';

const r = await esbuild.build({
  entryPoints: ['src/main.tsx'], bundle: true, minify: true, write: false, format: 'iife', target: 'es2020',
  jsx: 'transform', loader: { '.png': 'dataurl' }, logLevel: 'warning',
  define: {
    'process.env.NODE_ENV': '"production"',
    __SUPABASE_URL__: JSON.stringify(url),
    __SUPABASE_ANON_KEY__: JSON.stringify(key),
    __GOOGLE_SIGNIN__: String(flag(process.env.GOOGLE_SIGNIN)),
    __EMAIL_SIGNIN__: String(flag(process.env.EMAIL_SIGNIN) || !flag(process.env.GOOGLE_SIGNIN)),
    __SCREENSHOT_IMPORT__: String(flag(process.env.SCREENSHOT_IMPORT)),
  },
});
const js = r.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const css = fs.readFileSync('src/styles.css', 'utf8');
fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><meta name="theme-color" content="#3F4A52"><title>UWIG Recruiting</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<style>[hidden]{display:none!important}body{margin:0}${css}</style></head><body><div id="root"></div>
<script>${js}</script></body></html>`);
// Public legal pages (needed for Google sign-in branding); readable without signing in.
for (const [file, title] of [['privacy', 'Privacy policy'], ['terms', 'Terms of use']]) {
  const body = fs.readFileSync(`src/legal/${file}.html`, 'utf8');
  fs.writeFileSync(`public/${file}.html`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · UWIG Recruiting</title>
<style>body{font:16px/1.6 Inter,system-ui,-apple-system,Segoe UI,sans-serif;color:#202124;background:#F7F7F5;margin:0}main{max-width:720px;margin:0 auto;padding:32px 20px 64px}header{background:#3F4A52;color:#fff;padding:14px 20px;font-weight:600}header a{color:#fff;text-decoration:none}h1{font-size:28px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 6px}.meta{color:#667085;margin-top:0}a{color:#4B2E83}li{margin:4px 0}footer{margin-top:40px;color:#667085;font-size:14px}</style></head>
<body><header><a href="/">UWIG Recruiting</a></header><main>${body}<footer><a href="/">Open UWIG Recruiting</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></footer></main></body></html>`);
}
console.log('public/index.html', (fs.statSync('public/index.html').size / 1024) | 0, 'KB');
