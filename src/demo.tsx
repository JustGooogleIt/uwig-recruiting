// Clickable demo: the real admissions screens over fictional in-memory data. Never deployed with the app.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppCtx } from './app/store';
import type { Toast } from './app/store';
import { ApplicantsPage } from './atp/page';
import { ApplyPage } from './atp/apply';
import type { ApplyApi } from './atp/apply';
import type { MyApplication } from './atp/types';
import { DEFAULT_QUESTIONS } from './atp/defaults';
import { DEMO_EXEC, DEMO_STAGES, demoApi } from './atp/demoData';
import type { DemoStage } from './atp/demoData';
import { Icon } from './ui/kit';
import logo from './assets/uwig-logo.png';

const members = DEMO_EXEC.map(e => ({ ...e, email: e.name.toLowerCase().replace(' ', '.') + '@example.edu', role: 'exec', active: true, classYear: 2028, tracks: [], timezone: 'America/Los_Angeles', followUpDays: 7 }));
const me = members[0];
let sent: MyApplication | null = null;
const applyApi: ApplyApi = { demo: true, google: true, emailLink: false,
  async cycle() { return { id: 'c1', name: 'Winter 2027', opensAt: new Date(Date.now() - 8e8).toISOString(), closesAt: new Date(Date.now() + 1.8e8).toISOString(), questions: DEFAULT_QUESTIONS, accepting: true, domain: 'example.edu' }; },
  user(cb) { cb({ id: 'u', email: 'you@example.edu', name: '' }); return () => {}; }, async signIn() {}, async signInEmail() {}, async signOut() {}, async mine() { return sent; },
  async submit(_c, _u, p) { sent = { ...p, classYear: +p.classYear, hasResume: true, submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; } };

function Demo() {
  const [stage, setStage] = React.useState<DemoStage>('cut'), [view, setView] = React.useState<'crm' | 'form'>('crm'), [tab, setTab] = React.useState<string | undefined>('ranking'), [toasts, setToasts] = React.useState<Toast[]>([]);
  const api = React.useMemo(() => demoApi(stage, me.id), [stage]); const id = React.useRef(0);
  const toast = React.useCallback((t: Omit<Toast, 'id'>) => { const x = ++id.current; setToasts(ts => [...ts.slice(-2), { ...t, id: x }]); setTimeout(() => setToasts(ts => ts.filter(y => y.id !== x)), 4500); }, []);
  const ctx = { db: { members }, me, tz: me.timezone, toast, tab, setTab } as unknown as React.ContextType<typeof AppCtx>;
  const go = (s: DemoStage) => { setStage(s); setTab({ open: 'overview', reading: 'score', cut: 'ranking', interviews: 'overview', final: 'ranking' }[s]); setView('crm'); };
  return <AppCtx.Provider value={ctx}>
    <div className="demo-bar"><strong>Demo with fictional applicants</strong><div className="views" role="group" aria-label="Jump to a stage"><button className={`view ${view === 'form' ? 'on' : ''}`} onClick={() => setView('form')}>Applicant's form</button>{DEMO_STAGES.map(s => <button key={s.id} className={`view ${view === 'crm' && stage === s.id ? 'on' : ''}`} onClick={() => go(s.id)}>{s.label}</button>)}</div></div>
    {view === 'form' ? <ApplyPage api={applyApi} /> : <div className="app">
      <aside className="sidebar"><div className="brand"><img src={logo} alt="UWIG" /><span>Recruiting</span></div>
        <nav aria-label="Main"><ul className="nav"><li><a href="#applicants" className="nav-item on" onClick={e => e.preventDefault()}><Icon name="target" size={17} /><span>ATP Applicants</span></a></li>{[['home', 'Overview'], ['flag', 'Announcements'], ['building', 'Explore Firms'], ['shield', 'Administration']].map(([i, l]) => <li key={l}><span className="nav-item demo-off" title="Part of the existing site, not in this demo"><Icon name={i} size={17} /><span>{l}</span></span></li>)}</ul></nav>
        <div className="side-foot"><div className="me"><span className="avatar">JA</span><span><strong>{me.name}</strong><small>Exec</small></span></div></div></aside>
      <div className="main-col"><main id="main"><ApplicantsPage key={stage} api={api} /></main></div></div>}
    <div className="toasts" aria-live="polite" role="status">{toasts.map(t => <div key={t.id} className={`toast ${t.tone === 'error' ? 'error' : ''}`}><Icon name={t.tone === 'error' ? 'alert' : 'check'} /><span>{t.text}</span></div>)}</div>
  </AppCtx.Provider>;
}
createRoot(document.getElementById('root')!).render(<Demo />);
