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

Exec add members (one at a time or pasted from a spreadsheet) in **Administration → Members and roles**. A member signs
in with that email (email link, or Google if enabled) and `claim_profile()` links the login to their profile. Emails not
on the list see "not on the member list". Optional open sign-up: set `app_settings.allowed_email_domain` (e.g. `uw.edu`)
and anyone with that domain joins as an analyst.

## Configuration

Vercel environment variables:

- `SUPABASE_URL`, `SUPABASE_ANON_KEY` (the publishable key; it is meant to be public, RLS protects the data)
- `GOOGLE_SIGNIN=1` to show "Continue with Google" (enable the Google provider in Supabase first)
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
`npx esbuild scripts/gen-firm-seed.ts --bundle --platform=node --format=esm --outfile=/tmp/gen.mjs && node /tmp/gen.mjs`.
