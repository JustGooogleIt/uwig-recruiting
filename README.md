# UWIG Recruiting

Recruiting tracker for the University of Washington Investment Group: personal targets, contacts, applications and
activity for every member; mentor groups and goals; exec administration. Static React app on Vercel, data in Supabase
(Postgres, Auth, row-level security).

## How it fits together

| Path | Role |
|---|---|
| `supabase/migrations/` | Schema, row-level security policies, guards and RPCs (`claim_profile`, `merge_firm`), starting firm directory |
| `src/app/sync.ts` | Loads every row the signed-in member may read; writes each change back as a table-by-table diff |
| `src/app/store.tsx` | App state, sign-in boot, save queue |
| `src/domain/` | Domain logic (types, derived views, mutations, permission checks mirrored in the database) |
| `src/pages`, `src/ui` | React UI |
| `api/keepalive.js` | Daily Vercel cron so the free Supabase project isn't paused for inactivity |
| `tests/` | Local end-to-end checks of access rules and main flows |

Access is enforced by Postgres, not the browser: analysts only see their own records, mentors see their assigned
analysts, exec see everyone; only owners write their records; only exec change roles, groups and the directory.

## Members and sign-in

Members sign in with their UW Google account. Two ways in:

- **Added by exec** in **Administration → Members and roles** (one at a time or pasted from a spreadsheet). Their
  first sign-in links the login to that profile (`claim_profile()`), with whatever role exec gave them.
- **Joining on their own**: any account on the allowed domain (`uw.edu`) can join as an analyst by entering the club
  phrase. The phrase is checked in the database (`join_club()`), is readable only by exec, and is changed in
  Administration. Ten wrong tries lock that login until exec delete its `join_attempts` row.

## Configuration

Vercel environment variables:

- `SUPABASE_URL`, `SUPABASE_ANON_KEY` (the publishable key; it is meant to be public, RLS protects the data)
- `GOOGLE_SIGNIN=1` to show Google sign-in (enable the Google provider in Supabase first); `EMAIL_SIGNIN=1` to also offer email links
- `SCREENSHOT_IMPORT=1` once screenshot extraction is configured

Supabase dashboard: Authentication → URL Configuration → Site URL = the Vercel URL. For email sign-in, add custom SMTP
(Authentication → Emails); the built-in sender only reaches the Supabase team's own addresses.

## Local development

```bash
npm ci
npx supabase start            # needs Docker
printf 'SUPABASE_URL=http://127.0.0.1:54321\nSUPABASE_ANON_KEY=<publishable key from supabase status>\n' > .env.local
node build.mjs && (cd public && python3 -m http.server 3000)
bash tests/run.sh             # resets the local DB, adds test members, runs access-rule and UI checks
```

`npx tsc -p .` type-checks. Regenerate the firm seed with
`npx esbuild scripts/gen-firm-seed.ts --bundle --platform=node --format=esm --outfile=/tmp/gen.mjs && node /tmp/gen.mjs` (only for a fresh project; the live directory is managed in Administration).
