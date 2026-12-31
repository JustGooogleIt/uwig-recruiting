// Clickable demo: the real admissions screens over fictional in-memory data. Never deployed with the app.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppCtx } from './app/store';
import type { Toast } from './app/store';
import { ApplicantsPage } from './atp/page';
import { ApplyPage } from './atp/apply';
import type { ApplyApi } from './atp/apply';
import type { MyApplication } from './atp/types';
import { DEMO_EXEC, DEMO_STAGES, demoStore } from './atp/demoData';
import type { DemoStage } from './atp/demoData';
import { Icon } from './ui/kit';
import logo from './assets/uwig-logo.png';

const members = DEMO_EXEC.map(e => ({ ...e, email: e.name.toLowerCase().replace(' ', '.') + '@example.edu', role: 'exec', active: true, classYear: 2028, tracks: [], timezone: 'America/Los_Angeles', followUpDays: 7 }));
type Store = ReturnType<typeof demoStore>;
/** The applicant's side of the same demo cycle, so form edits and publishing show up here. */
function applicantApi(store: Store): ApplyApi {
  let sent: MyApplication | null = null;
  return { demo: true, google: true, emailLink: false,
    async cycle() { const c = store.cycle(); if (!c?.published) return null; const now = Date.now(); return { id: 'demo' + c.id, name: c.name, opensAt: c.opensAt, closesAt: c.closesAt, questions: c.questions, resume: c.resume, criteria: c.rubric.application.map(k => k.label), accepting: c.round === 'application' && now >= +new Date(c.opensAt) && now <= +new Date(c.closesAt), domain: 'example.edu' }; },
    user(cb) { cb({ id: 'u', email: 'you@example.edu', name: '' }); return () => {}; }, async signIn() {}, async signInEmail() {}, async signOut() {}, async mine() { return sent; },
    async submit(_c, _u, p, files) { const had = sent, keys = Object.keys(files); store.apply(p, [...new Set([...keys, ...(had?.hasResume ? ['resume'] : [])])]); const now = new Date().toISOString(); sent = { ...p, answers: { ...p.answers, ...Object.fromEntries(keys.filter(k => k !== 'resume').map(k => [k, 'demo'])) }, classYear: +p.classYear, hasResume: !!had?.hasResume || !!files.resume, submittedAt: now, updatedAt: now }; } };
}

const START: Record<DemoStage, [string, string]> = { draft: ['setup', 'setup'], open: ['overview', 'score'], plan: ['overview', 'score'], reading: ['overview', 'score'], cut: ['ranking', 'ranking'], interviews: ['overview', 'score'], final: ['ranking', 'ranking'] };
function Demo() {
  const [stage, setStage] = React.useState<DemoStage>('draft'), [view, setView] = React.useState<'crm' | 'form'>('crm'), [who, setWho] = React.useState('e1'), [tab, setTab] = React.useState<string | undefined>('setup'), [toasts, setToasts] = React.useState<Toast[]>([]);
  const me = members.find(m => m.id === who)!, store = React.useMemo(() => demoStore(stage), [stage]), api = React.useMemo(() => store.as(who), [store, who]), applyApi = React.useMemo(() => applicantApi(store), [store]); const id = React.useRef(0);
  const toast = React.useCallback((t: Omit<Toast, 'id'>) => { const x = ++id.current; setToasts(ts => [...ts.slice(-2), { ...t, id: x }]); setTimeout(() => setToasts(ts => ts.filter(y => y.id !== x)), 4500); }, []);
  const ctx = { db: { members }, me, tz: me.timezone, toast, tab, setTab } as unknown as React.ContextType<typeof AppCtx>;
  const start = (s: DemoStage, w: string) => setTab(s === 'draft' && s === stage && store.cycle()?.published ? (+w.slice(1) <= 3 ? 'overview' : 'score') : START[s][+w.slice(1) <= 3 ? 0 : 1]);
  return <AppCtx.Provider value={ctx}>
    <div className="demo-bar"><span>Demo, fictional applicants</span>
      <label>Signed in as <select className="input input-sm" value={view === 'form' ? 'form' : who} onChange={e => { if (e.target.value === 'form') { setView('form'); return; } setView('crm'); setWho(e.target.value); start(stage, e.target.value); }}>{members.map((m, i) => <option key={m.id} value={m.id}>{m.name} ({i < 3 ? 'lead' : 'reader'})</option>)}<option value="form">An applicant</option></select></label>
      {<label>Jump to <select className="input input-sm" value={stage} onChange={e => { const s = e.target.value as DemoStage; setStage(s); start(s, who); }}>{DEMO_STAGES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>}</div>
    {view === 'form' ? <ApplyPage key={stage} api={applyApi} /> : <div className="app">
      <aside className="sidebar"><div className="brand"><img src={logo} alt="UWIG" /><span>Recruiting</span></div>
        <nav aria-label="Main"><ul className="nav"><li><a href="#applicants" className="nav-item on" onClick={e => e.preventDefault()}><Icon name="target" size={17} /><span>ATP Applicants</span></a></li>{[['home', 'Overview'], ['flag', 'Announcements'], ['building', 'Explore Firms'], ['shield', 'Administration']].map(([i, l]) => <li key={l}><span className="nav-item demo-off" title="Part of the existing site, not in this demo"><Icon name={i} size={17} /><span>{l}</span></span></li>)}</ul></nav>
        <div className="side-foot"><div className="me"><span className="avatar">{me.name.split(' ').map(x => x[0]).join('')}</span><span><strong>{me.name}</strong><small>{+who.slice(1) <= 3 ? 'Exec, ATP lead' : 'Exec'}</small></span></div></div></aside>
      <div className="main-col"><main id="main"><ApplicantsPage key={stage + who} api={api} /></main></div></div>}
    <div className="toasts" aria-live="polite" role="status">{toasts.map(t => <div key={t.id} className={`toast ${t.tone === 'error' ? 'error' : ''}`}><Icon name={t.tone === 'error' ? 'alert' : 'check'} /><span>{t.text}</span></div>)}</div>
  </AppCtx.Provider>;
}
createRoot(document.getElementById('root')!).render(<Demo />);
