// Supabase persistence. The domain layer works on one in-memory `DB` snapshot of every row the
// signed-in member may read (row-level security decides which). Each mutation runs locally, then the
// difference between the old and new snapshot is written back table by table. Postgres re-checks every
// write against the same rules, so a tampered browser can't write what the member isn't allowed to.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { DB } from '../domain/types';
import { DB_VERSION } from '../domain/seed';

declare const __SUPABASE_URL__: string;
declare const __SUPABASE_ANON_KEY__: string;

export const supabase: SupabaseClient = createClient(__SUPABASE_URL__, __SUPABASE_ANON_KEY__, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
});

type Key = Exclude<keyof DB, 'version' | 'seededAt'>;
interface Spec { key: Key; table: string; id: string }
// Parents before children: inserts run in this order, deletes in reverse.
export const TABLES: Spec[] = [
  { key: 'members', table: 'profiles', id: 'id' },
  { key: 'groups', table: 'mentor_groups', id: 'id' },
  { key: 'assignments', table: 'group_assignments', id: 'analystId' },
  { key: 'firms', table: 'firms', id: 'id' },
  { key: 'announcements', table: 'announcements', id: 'id' },
  { key: 'mentorProfiles', table: 'mentor_profiles', id: 'memberId' },
  { key: 'targets', table: 'targets', id: 'id' },
  { key: 'contacts', table: 'contacts', id: 'id' },
  { key: 'applications', table: 'applications', id: 'id' },
  { key: 'interviews', table: 'interview_events', id: 'id' },
  { key: 'importBatches', table: 'import_batches', id: 'id' },
  { key: 'activities', table: 'activities', id: 'id' },
  { key: 'tasks', table: 'follow_up_tasks', id: 'id' },
  { key: 'goals', table: 'goals', id: 'id' },
  { key: 'mockRequests', table: 'mock_requests', id: 'id' },
];
// Columns the app never writes (set by the server).
const SERVER_ONLY = new Set(['user_id']);

const snake = (s: string) => s.replace(/[A-Z]/g, c => '_' + c.toLowerCase());
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const TS = /^\d{4}-\d\d-\d\dT\d\d:\d\d/;

type Row = Record<string, unknown>;
export function toRow(o: Row, only?: string[]): Row {
  const out: Row = {};
  for (const k of only ?? Object.keys(o)) {
    const col = snake(k);
    if (SERVER_ONLY.has(col)) continue;
    const v = o[k];
    out[col] = v === undefined ? null : v;
  }
  return out;
}
export function fromRow(r: Row): Row {
  const out: Row = {};
  for (const [col, v] of Object.entries(r)) {
    if (v === null || SERVER_ONLY.has(col)) continue;
    // Postgres returns '+00:00' offsets; the domain compares ISO strings, so normalise to the 'Z' form.
    out[camel(col)] = typeof v === 'string' && TS.test(v) ? new Date(v).toISOString() : v;
  }
  return out;
}

async function fetchAll(spec: Spec): Promise<Row[]> {
  const PAGE = 1000;
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from(spec.table).select('*').order(snake(spec.id)).range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not load ${spec.table}: ${error.message}`);
    rows.push(...(data as Row[]).map(fromRow));
    if (!data || data.length < PAGE) return rows;
  }
}

export async function loadDB(): Promise<DB> {
  const parts = await Promise.all(TABLES.map(fetchAll));
  const db = { version: DB_VERSION, seededAt: new Date().toISOString() } as DB;
  TABLES.forEach((s, i) => { (db as unknown as Record<string, unknown>)[s.key] = parts[i]; });
  return db;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export interface Change { spec: Spec; inserts: Row[]; updates: { id: unknown; patch: Row }[]; deletes: unknown[] }
export function diff(prev: DB, next: DB): Change[] {
  const out: Change[] = [];
  for (const spec of TABLES) {
    const a = prev[spec.key] as unknown as Row[], b = next[spec.key] as unknown as Row[];
    if (a === b) continue;
    const before = new Map(a.map(r => [r[spec.id], r]));
    const after = new Map(b.map(r => [r[spec.id], r]));
    const c: Change = { spec, inserts: [], updates: [], deletes: [] };
    for (const [id, r] of after) {
      const old = before.get(id);
      if (!old) { c.inserts.push(toRow(r)); continue; }
      if (old === r) continue;
      const keys = Array.from(new Set([...Object.keys(old), ...Object.keys(r)])).filter(k => !same(old[k], r[k]));
      if (keys.length) c.updates.push({ id, patch: toRow(r, keys) });
    }
    for (const id of before.keys()) if (!after.has(id)) c.deletes.push(id);
    if (c.inserts.length || c.updates.length || c.deletes.length) out.push(c);
  }
  return out;
}

export async function push(changes: Change[]): Promise<void> {
  const fail = (table: string, e: { message: string } | null) => {
    if (e) throw new Error(e.message.includes('row-level security') ? 'You do not have permission to do that.' : `Could not save (${table}): ${e.message}`);
  };
  for (const c of changes) {
    if (c.inserts.length) { const { error } = await supabase.from(c.spec.table).insert(c.inserts); fail(c.spec.table, error); }
    for (const u of c.updates) {
      const { error } = await supabase.from(c.spec.table).update(u.patch).eq(snake(c.spec.id), u.id as string);
      fail(c.spec.table, error);
    }
  }
  for (const c of [...changes].reverse()) {
    if (c.deletes.length) { const { error } = await supabase.from(c.spec.table).delete().in(snake(c.spec.id), c.deletes as string[]); fail(c.spec.table, error); }
  }
}
