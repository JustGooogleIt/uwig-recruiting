#!/usr/bin/env bash
# Local end-to-end checks: access rules (REST) and the main UI flows (Playwright).
# Needs: `npx supabase start`, .env.local pointing at it, `node build.mjs`, and public/ served on 127.0.0.1:3000.
set -euo pipefail
cd "$(dirname "$0")/.."
npx supabase db reset
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -q -f tests/test-users.sql -c "update app_settings set allowed_email_domain='uw.edu'; update join_secret set phrase='stonks';"
node tests/rls.mjs
node tests/flows.mjs
node tests/exec.mjs
node tests/join.mjs
