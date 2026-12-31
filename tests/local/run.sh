#!/usr/bin/env bash
# Runs the ATP access-rule tests on any plain Postgres (no Docker). Usage: PGURL=postgresql://postgres@127.0.0.1:5432 bash tests/local/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
U=${PGURL:-postgresql://postgres@127.0.0.1:5432}; DB=uwig_atp_test
psql "$U/postgres" -qc "drop database if exists $DB" -c "create database $DB"
for r in anon authenticated service_role; do psql "$U/postgres" -qc "drop role if exists $r"; done
psql "$U/$DB" -v ON_ERROR_STOP=1 -q -f tests/local/shim.sql
for m in supabase/migrations/*.sql; do psql "$U/$DB" -v ON_ERROR_STOP=1 -q -f "$m"; done
psql "$U/$DB" -q -t -f tests/local/atp.sql 2>&1 | grep -E 'PASS|FAIL|ERROR' | sed 's/.*NOTICE:  //'
