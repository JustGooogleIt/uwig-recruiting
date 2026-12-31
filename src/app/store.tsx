// App state container. Holds the signed-in member's snapshot of the database (see sync.ts),
// runs every mutation locally for an instant UI, then writes the difference to Supabase in order.
import React from 'react';
import type { Session } from '@supabase/supabase-js';
import type { DB, Member } from '../domain/types';
import { PermissionError } from '../domain/permissions';
import { diff, loadDB, push, supabase } from './sync';
import { returnToApply } from '../atp/returnTo';

export type Page = 'overview' | 'board' | 'recruiting' | 'import' | 'firms' | 'mocks' | 'preferences' | 'group' | 'groups' | 'admin' | 'applicants' | 'workspace';
export type Panel = { kind: 'contact'; id: string } | { kind: 'application'; id: string } | { kind: 'firm'; id: string } | null;
export type Modal =
  | { kind: 'log'; contactId?: string; applicationId?: string; type?: string }
  | { kind: 'addContact'; firmId?: string; logOutreach?: boolean; name?: string; email?: string; source?: string }
  | { kind: 'addApplication'; firmId?: string }
  | { kind: 'announce'; id?: string }
  | { kind: 'addTarget'; firmId?: string }
  | { kind: 'submitFirm'; name?: string; onCreated?: (firmId: string) => void }
  | { kind: 'goal'; analystId: string; goalId?: string }
  | { kind: 'mock'; mentorId: string }
  | { kind: 'reset' }
  | null;
export interface Toast { id: number; text: string; tone?: 'ok' | 'error'; action?: { label: string; run: () => void } }

interface Ctx {
  db: DB; me: Member; personaId: string;
  page: Page; go: (p: Page, opts?: { analystId?: string; tab?: string }) => void;
  tab: string | undefined; setTab: (t: string) => void;
  viewingId?: string;
  panel: Panel; setPanel: (p: Panel) => void;
  modal: Modal; setModal: (m: Modal) => void;
  toasts: Toast[]; toast: (t: Omit<Toast, 'id'>) => void; dismiss: (id: number) => void;
  /** Run a mutation as the signed-in member. Errors become toasts; returns true on success.
   *  `server` replaces the generic write when a change spans other members' records (e.g. a firm merge). */
  act: (fn: (db: DB, actor: string) => DB, opts?: { server?: () => Promise<void> }) => boolean;
  run: <T,>(fn: (db: DB, actor: string) => [DB, T]) => T | undefined;
  reload: () => Promise<void>;
  saving: boolean;
  signOut: () => void;
  tz: string;
}
export const AppCtx = React.createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => React.useContext(AppCtx);

const PAGES: Page[] = ['overview', 'board', 'recruiting', 'import', 'firms', 'mocks', 'preferences', 'group', 'groups', 'admin', 'applicants'];

type Boot =
  | { kind: 'loading' }
  | { kind: 'signedOut' }
  | { kind: 'noProfile'; email: string; domain: string | null }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; db: DB; meId: string };

export function useBoot() {
  const [boot, setBoot] = React.useState<Boot>({ kind: 'loading' });
  const start = React.useCallback(async (session: Session | null) => {
    if (!session) { setBoot({ kind: 'signedOut' }); return; }
    // ATP applicants sign in through this address too; send them on to their application.
    if (returnToApply.take()) { location.replace('/apply'); return; }
    try {
      const { data: meId, error } = await supabase.rpc('claim_profile');
      if (error) throw error;
      if (!meId) {
        const { data: st } = await supabase.from('app_settings').select('allowed_email_domain').maybeSingle();
        setBoot({ kind: 'noProfile', email: session.user.email ?? '', domain: (st?.allowed_email_domain as string | null) ?? null });
        return;
      }
      const db = await loadDB();
      setBoot({ kind: 'ready', db, meId: meId as string });
    } catch (e) {
      setBoot({ kind: 'error', message: e instanceof Error ? e.message : 'Could not reach the database.' });
    }
  }, []);
  React.useEffect(() => {
    let current: string | undefined;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const uid = session?.user.id;
      if (event === 'TOKEN_REFRESHED' || (uid && uid === current)) return;
      current = uid;
      setBoot({ kind: 'loading' });
      // Defer: Supabase recommends not awaiting its own calls inside this callback.
      setTimeout(() => start(session), 0);
    });
    return () => data.subscription.unsubscribe();
  }, [start]);
  return { boot, retry: () => supabase.auth.getSession().then(r => start(r.data.session)) };
}

export function AppProvider({ initial, meId, children }: { initial: DB; meId: string; children: React.ReactNode }) {
  const [state, setState] = React.useState<{ db: DB; personaId: string }>({ db: initial, personaId: meId });
  const [page, setPage] = React.useState<Page>(() => {
    const h = (typeof location !== 'undefined' ? location.hash.slice(1) : '') as Page;
    return PAGES.includes(h) ? h : 'overview';
  });
  const [tab, setTab] = React.useState<string | undefined>();
  const [viewingId, setViewingId] = React.useState<string | undefined>();
  const [panel, setPanel] = React.useState<Panel>(null);
  const [modal, setModal] = React.useState<Modal>(null);
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  const [pending, setPending] = React.useState(0);
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const queue = React.useRef<Promise<void>>(Promise.resolve());
  const pendingRef = React.useRef(0);
  const lastLoad = React.useRef(Date.now());

  React.useEffect(() => {
    const on = () => { const h = location.hash.slice(1) as Page; if (PAGES.includes(h)) { setPage(h); setPanel(null); } };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const me = state.db.members.find(m => m.id === state.personaId) ?? state.db.members[0];
  const toastId = React.useRef(0);
  const toast = React.useCallback((t: Omit<Toast, 'id'>) => {
    const id = ++toastId.current;
    setToasts(ts => [...ts.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts(ts => ts.filter(x => x.id !== id)), t.action ? 9000 : t.tone === 'error' ? 8000 : 4500);
  }, []);
  const dismiss = React.useCallback((id: number) => setToasts(ts => ts.filter(x => x.id !== id)), []);

  const reload = React.useCallback(async () => {
    await queue.current;
    try {
      const db = await loadDB();
      lastLoad.current = Date.now();
      if (pendingRef.current === 0) setState(s => ({ ...s, db }));
    } catch { /* keep the current snapshot; the next save or focus retries */ }
  }, []);

  const enqueue = React.useCallback((work: () => Promise<void>) => {
    pendingRef.current++; setPending(p => p + 1);
    queue.current = queue.current.then(work).catch(async (e: unknown) => {
      toast({ text: `${e instanceof Error ? e.message : 'Could not save.'} Your last change was not saved; the page now shows what is stored.`, tone: 'error' });
      pendingRef.current = 0;
      try { const db = await loadDB(); setState(s => ({ ...s, db })); } catch { /* offline */ }
    }).finally(() => { pendingRef.current = Math.max(0, pendingRef.current - 1); setPending(p => Math.max(0, p - 1)); });
  }, [toast]);

  // Pick up other members' changes (new announcements, approvals, goals) when the tab regains focus.
  React.useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible' && Date.now() - lastLoad.current > 60_000 && pendingRef.current === 0) reload(); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [reload]);
  React.useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pendingRef.current > 0) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const apply = React.useCallback(<T,>(fn: (db: DB, actor: string) => [DB, T], server?: () => Promise<void>): T | undefined => {
    try {
      const cur = stateRef.current;
      const [db, out] = fn(cur.db, cur.personaId);
      if (db !== cur.db) {
        const next = { ...cur, db };
        stateRef.current = next;
        setState(next);
        if (server) enqueue(async () => { await server(); const fresh = await loadDB(); if (pendingRef.current <= 1) setState(s => ({ ...s, db: fresh })); });
        else { const changes = diff(cur.db, db); if (changes.length) enqueue(() => push(changes)); }
      }
      return out;
    } catch (e) {
      toast({ text: e instanceof PermissionError || e instanceof Error ? e.message : 'Something went wrong. Try again.', tone: 'error' });
      return undefined;
    }
  }, [toast, enqueue]);
  const run = React.useCallback(<T,>(fn: (db: DB, actor: string) => [DB, T]) => apply(fn), [apply]);
  const act = React.useCallback((fn: (db: DB, actor: string) => DB, opts?: { server?: () => Promise<void> }) =>
    apply((db, a) => [fn(db, a), true], opts?.server) === true, [apply]);

  const go = React.useCallback((p: Page, opts?: { analystId?: string; tab?: string }) => {
    setPage(p); setPanel(null); setTab(opts?.tab);
    if (p === 'workspace') setViewingId(opts?.analystId);
    if (p !== 'workspace') { try { history.replaceState(null, '', '#' + p); } catch { /* sandboxed */ } }
    window.scrollTo?.({ top: 0 });
  }, []);
  const signOut = React.useCallback(() => { queue.current.finally(() => supabase.auth.signOut()); }, []);

  const value: Ctx = {
    db: state.db, me, personaId: state.personaId, page, go, tab, setTab, viewingId,
    panel, setPanel, modal, setModal, toasts, toast, dismiss, act, run, reload, saving: pending > 0, signOut, tz: me.timezone,
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
