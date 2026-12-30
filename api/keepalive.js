// Daily Vercel cron (vercel.json). Supabase pauses free projects after a week without activity;
// one tiny read a day keeps the club's database awake, including over breaks.
export default async function handler(req, res) {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).end();
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return res.status(500).json({ ok: false, error: 'SUPABASE_URL / SUPABASE_ANON_KEY not set' });
  const r = await fetch(`${url}/rest/v1/rpc/ping`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: '{}' });
  res.status(r.ok ? 200 : 502).json({ ok: r.ok, status: r.status });
}
