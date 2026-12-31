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
| `src/atp`, `src/apply.tsx` | ATP admissions: the exec **ATP Applicants** page and the public form at `/apply` |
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

## ATP admissions

Applicants open `/apply`, sign in with a UW account and submit answers plus a PDF résumé (5 MB, private `atp-resumes`
bucket). They never get a member profile, so every other table stays closed to them. Exec run the cycle from
**ATP Applicants**. **Leads** (any number, all with the same access; chosen when creating the cycle or in Setup) run every step below. Other exec
are **readers**: they get their own list and, once a round closes, its results.

1. **Setup draft**: dates, class size, the form (written questions, PDF uploads such as a case study with instructions,
   résumé on or off), scoring categories and weights for every round, leads and readers. Until it's published every exec can
   read it, comment and sign off; saving a change resets sign-offs. Questions lock at the first application, a round's
   scoring at its first score, dates once reading lists are planned.
2. After the deadline, **Overview → Plan reading lists**: two readers each, equal loads, pairs rotated. Check or move
   people, then **Release**. Readers see nothing before that.
3. **My reads**: score each category 1–10 against written anchors.
4. **Interviews**: not assigned. Whoever ran an interview picks the applicant from the dropdown, scores them and attaches
   notes (private `atp-notes` bucket, 5 MB a file). Two scores finish an applicant; a lead can accept one.
5. **Ranking**: move the cut line, override individuals with a reason, close the round. Repeat for technical and behavioral.
6. **Emails**: copy the message and addresses, send from the club mailbox, mark as sent.

Rules enforced in Postgres (`supabase/migrations/*_atp_admissions.sql`): nobody sees a co-reader's score until everyone
assigned to that applicant has submitted, and only leads can before the round closes; only leads can plan, release, cut,
add or remove people, mark emails or change setup; submitted scores lock at that point; rubrics lock once scoring starts; a round
can't close with scores missing; applicants can't see rounds, scores or decisions.

A reader's score is the weighted average of the categories. An applicant's round score is the average of their readers.
Overall is the average of the rounds so far, using the round weights. "Correct for harsh and lenient readers" fits
score = applicant + reader across shared applicants and removes the reader part (`src/atp/scoring.ts`).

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

ATP checks without Docker: `node tests/scoring.mjs`, `PGURL=… bash tests/local/run.sh` (access rules) and
`tests/local/e2e.mjs` (whole season in a browser; see its header).

`npx tsc -p .` type-checks. Regenerate the firm seed with
`npx esbuild scripts/gen-firm-seed.ts --bundle --platform=node --format=esm --outfile=/tmp/gen.mjs && node /tmp/gen.mjs` (only for a fresh project; the live directory is managed in Administration).
