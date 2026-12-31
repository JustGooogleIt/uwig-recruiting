// The public application. Applicants sign in with their UW account; nothing here can read scores or decisions.
import React from 'react';
import { Button, Field, Icon } from '../ui/kit';
import type { MyApplication, OpenCycle, SubmitPayload } from './types';
import { wordCount } from './scoring';
import logo from '../assets/uwig-logo.png';

export interface ApplyApi {
  demo?: boolean; google: boolean; emailLink: boolean;
  cycle(): Promise<OpenCycle | null>;
  user(cb: (u: { id: string; email: string; name: string } | null) => void): () => void;
  signIn(domain: string): Promise<void>; signInEmail(email: string): Promise<void>; signOut(): Promise<void>;
  mine(cycleId: string): Promise<MyApplication | null>;
  submit(cycleId: string, userId: string, p: SubmitPayload, resume: File | null): Promise<void>;
}
type User = { id: string; email: string; name: string };
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }) + ' PT';
const msg = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Try again.';
const MAX = 3 * 1024 * 1024;

export function ApplyPage({ api }: { api: ApplyApi }) {
  const [cycle, setCycle] = React.useState<OpenCycle | null | undefined>(), [user, setUser] = React.useState<User | null | undefined>(), [mine, setMine] = React.useState<MyApplication | null | undefined>();
  const [err, setErr] = React.useState(''), [editing, setEditing] = React.useState(false);
  const loadCycle = React.useCallback(() => { setErr(''); api.cycle().then(setCycle, e => setErr(msg(e))); }, [api]);
  React.useEffect(loadCycle, [loadCycle]);
  React.useEffect(() => api.user(setUser), [api]);
  const ours = !!user && !!cycle && user.email.toLowerCase().endsWith('@' + (cycle.domain ?? '').toLowerCase());
  React.useEffect(() => { if (cycle && user && ours) { setMine(undefined); api.mine(cycle.id).then(setMine, e => setErr(msg(e))); } }, [api, cycle?.id, user?.id, ours]);
  const early = cycle && !cycle.accepting && Date.now() < +new Date(cycle.opensAt);
  let main: React.ReactNode;
  if (err) main = <Card title="Couldn't load the application"><p>{err}</p><Button variant="primary" onClick={() => location.reload()}>Try again</Button></Card>;
  else if (cycle === undefined || user === undefined) main = <Card title="Loading…" />;
  else if (!cycle) main = <Card title="Applications aren't open"><p>We post opening dates at general meetings. Check back at the start of the quarter.</p></Card>;
  else if (early) main = <Card title={`Applications open ${when(cycle.opensAt)}`}><p>Here's what we'll ask, so you can start thinking.</p><ol className="ap-preview">{cycle.questions.map(q => <li key={q.id}>{q.label}</li>)}</ol></Card>;
  else if (!user) main = cycle.accepting ? <SignInCard api={api} domain={cycle.domain} /> : <Card title="Applications have closed"><p>This cycle closed {when(cycle.closesAt)}. If you applied, we'll email you about next steps.</p><Button onClick={() => api.signIn(cycle.domain)}>Sign in to see your application</Button></Card>;
  else if (!ours) main = <Card title={`Use your @${cycle.domain} account`}><p>You're signed in as <strong>{user.email}</strong>.</p><Button variant="primary" onClick={() => api.signOut()}>Switch account</Button></Card>;
  else if (mine === undefined) main = <Card title="Loading your application…" />;
  else if (mine && !editing) main = <Card title="Application received" ok><p>We have your application, <strong>{mine.name}</strong>. {cycle.accepting ? <>You can change it until {when(cycle.closesAt)}.</> : 'Applications are closed, so it can\'t be changed now.'}</p><p>Last saved {when(mine.updatedAt)}. We'll email <strong>{user.email}</strong> about next steps either way.</p>{cycle.accepting && <Button onClick={() => setEditing(true)}>Edit application</Button>}</Card>;
  else if (!cycle.accepting) main = <Card title="Applications have closed"><p>This cycle closed {when(cycle.closesAt)}, and we don't have an application from {user.email}.</p></Card>;
  else main = <Form key={user.id} api={api} cycle={cycle} user={user} mine={mine} onDone={async () => { setMine(await api.mine(cycle.id)); setEditing(false); window.scrollTo({ top: 0 }); }} onCancel={mine ? () => setEditing(false) : undefined} />;
  return <div className="ap">
    <header className="ap-hero"><div className="ap-in"><img src={logo} alt="University of Washington Investment Group" /><h1>Analyst Training Program</h1><p>Learn to value companies, defend a pitch and help run a real student-managed portfolio.</p>
      {cycle && <p className="ap-due">{cycle.name}{cycle.accepting && <> <span>Apply by {when(cycle.closesAt)}</span></>}</p>}</div></header>
    <div className="ap-in ap-body"><main id="main">{main}</main>
      <aside><h2>How we choose</h2><p>At least two exec members score every application separately. They can't see each other's scores until both are finished.</p>
        <ul><li>What you've done, for your year</li><li>How you think about investing</li><li>Whether you have time to commit</li><li>How much ATP can teach you</li></ul>
        <p>You don't need finance experience. A beginner who knows what they want to learn can beat a polished résumé.</p>
        <h2>What happens next</h2><ol><li>Application</li><li>20-minute technical interview</li><li>20-minute behavioral interview</li><li>Decision by email</li></ol></aside></div>
    <footer className="ap-in">{user && <><span>Signed in as {user.email}</span> <button className="linkish" onClick={() => api.signOut()}>Sign out</button> · </>}<a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/">Member sign-in</a></footer>
  </div>;
}
function Card({ title, children, ok }: { title: string; children?: React.ReactNode; ok?: boolean }) { return <section className="ap-card" role="status">{ok && <span className="ap-ok"><Icon name="check" size={20} /></span>}<h2>{title}</h2>{children}</section>; }

function SignInCard({ api, domain }: { api: ApplyApi; domain: string }) {
  const [email, setEmail] = React.useState(''), [err, setErr] = React.useState(''), [sent, setSent] = React.useState(false);
  return <Card title="Start your application"><p>Sign in with your UW account so we know it's you. It takes about 30 minutes, and your draft saves in this browser as you type.</p>
    {api.google && <Button variant="primary" onClick={() => api.signIn(domain).catch(e => setErr(msg(e)))}>Sign in with your UW Google account</Button>}
    {api.emailLink && (sent ? <p>Check {email} for a sign-in link.</p> : <form className="ap-mail" onSubmit={e => { e.preventDefault(); setErr(''); api.signInEmail(email.trim()).then(() => setSent(true), x => setErr(msg(x))); }}><input className="input" type="email" required aria-label="UW email" placeholder={`you@${domain}`} value={email} onChange={e => setEmail(e.target.value)} /><Button type="submit">Email me a link</Button></form>)}
    {err && <p className="field-error" role="alert">{err}</p>}</Card>;
}

function Form({ api, cycle, user, mine, onDone, onCancel }: { api: ApplyApi; cycle: OpenCycle; user: User; mine: MyApplication | null; onDone: () => Promise<void>; onCancel?: () => void }) {
  const key = `uwig-atp-${cycle.id}-${user.id}`;
  const [v, setV] = React.useState<SubmitPayload>(() => {
    const base: SubmitPayload = { name: mine?.name ?? user.name, classYear: mine ? String(mine.classYear) : '', major: mine?.major ?? '', linkedin: mine?.linkedin ?? '', answers: mine?.answers ?? {} };
    try { const d = JSON.parse(localStorage.getItem(key) ?? 'null'); return d && typeof d === 'object' ? { ...base, ...d, answers: { ...base.answers, ...d.answers } } : base; } catch { return base; }
  });
  const [file, setFile] = React.useState<File | null>(null), [errs, setErrs] = React.useState<Record<string, string>>({}), [busy, setBusy] = React.useState(false), [fail, setFail] = React.useState('');
  const touched = React.useRef(false);
  React.useEffect(() => { if (!touched.current) return; const t = setTimeout(() => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private browsing */ } }, 400); return () => clearTimeout(t); }, [v, key]);
  const set = (p: Partial<SubmitPayload>) => { touched.current = true; setV(x => ({ ...x, ...p })); };
  const clear = (k: string) => setErrs(({ [k]: _, ...r }) => r);
  const y0 = new Date().getFullYear(), years = Array.from({ length: 6 }, (_, i) => String(y0 + i));
  const pick = (f?: File) => { if (!f) return; if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) { setErrs(e => ({ ...e, resume: 'Upload a PDF.' })); return; } if (f.size > MAX) { setErrs(e => ({ ...e, resume: 'That file is over 3 MB. Export a smaller PDF.' })); return; } clear('resume'); setFile(f); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); const x: Record<string, string> = {};
    if (!v.name.trim()) x.name = 'Enter your full name.'; if (!v.classYear) x.classYear = 'Choose a year.'; if (!v.major.trim()) x.major = 'Enter your major or intended major.';
    if (v.linkedin.trim() && !/^https:\/\/([a-z]+\.)?linkedin\.com\//i.test(v.linkedin.trim())) x.linkedin = 'Paste the full link, starting with https://www.linkedin.com/';
    for (const q of cycle.questions) { const a = (v.answers[q.id] ?? '').trim(), n = wordCount(a); if (q.required && !a) x['q-' + q.id] = 'Answer this question.'; else if (n > q.maxWords) x['q-' + q.id] = `Cut ${n - q.maxWords} ${n - q.maxWords === 1 ? 'word' : 'words'}.`; }
    if (!file && !mine?.hasResume) x.resume = 'Upload your résumé.';
    setErrs(x); const first = Object.keys(x)[0]; if (first) { document.getElementById('ap-' + first)?.focus(); return; }
    setBusy(true); setFail('');
    try { await api.submit(cycle.id, user.id, { ...v, linkedin: v.linkedin.trim() }, file); try { localStorage.removeItem(key); } catch { /* nothing saved */ } await onDone(); } catch (e2) { setFail(msg(e2)); setBusy(false); }
  };
  return <form className="ap-form" onSubmit={submit} noValidate>
    <section className="ap-card"><h2>About you</h2><div className="form-grid">
      <Field label="Full name" id="ap-name" required error={errs.name}><input id="ap-name" className="input" autoComplete="name" value={v.name} maxLength={120} onChange={e => { set({ name: e.target.value }); clear('name'); }} /></Field>
      <Field label="Email" id="ap-email" required><input id="ap-email" className="input" value={user.email} readOnly /></Field>
      <Field label="Major or intended major" id="ap-major" required error={errs.major}><input id="ap-major" className="input" value={v.major} maxLength={160} onChange={e => { set({ major: e.target.value }); clear('major'); }} /></Field>
      <Field label="Graduation year" id="ap-classYear" required error={errs.classYear}><select id="ap-classYear" className="input" value={v.classYear} onChange={e => { set({ classYear: e.target.value }); clear('classYear'); }}><option value="">Choose a year</option>{years.map(y => <option key={y}>{y}</option>)}</select></Field></div></section>
    <section className="ap-card"><h2>Your answers</h2>{cycle.questions.map(q => { const n = wordCount(v.answers[q.id] ?? ''), over = n > q.maxWords, e = errs['q-' + q.id], id = 'ap-q-' + q.id; return <div key={q.id} className={`ap-q ${e ? 'has-error' : ''}`}>
      <label htmlFor={id}>{q.label}{!q.required && <span className="opt"> optional</span>}</label>{q.help && <p id={id + '-h'} className="muted">{q.help}</p>}
      <textarea id={id} className="input" rows={Math.max(5, Math.round(q.maxWords / 22))} value={v.answers[q.id] ?? ''} aria-describedby={`${id}-h ${id}-n`} aria-invalid={!!e || over} onChange={x => { set({ answers: { ...v.answers, [q.id]: x.target.value } }); clear('q-' + q.id); }} />
      <div className="row-between"><span className="field-error" role={e ? 'alert' : undefined}>{e}</span><span id={id + '-n'} className={`small ${over ? 'text-danger' : 'muted'}`}>{n} of {q.maxWords} words</span></div></div>; })}</section>
    <section className="ap-card"><h2>Résumé and links</h2><div className={`ap-drop ${file || mine?.hasResume ? 'has' : ''} ${errs.resume ? 'bad' : ''}`} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
      <Icon name="file" size={22} /><div><strong>{file ? file.name : mine?.hasResume ? 'Your résumé is on file' : 'Résumé (PDF, up to 3 MB)'}</strong><span className="muted small">{file ? `${Math.max(1, Math.round(file.size / 1024))} KB. Uploads when you submit.` : mine?.hasResume ? 'Choose a new file to replace it.' : 'Drop it here or choose a file. Only UWIG exec can open it.'}</span></div>
      <label className="btn btn-secondary btn-md">{file || mine?.hasResume ? 'Replace' : 'Choose file'}<input id="ap-resume" type="file" accept="application/pdf,.pdf" onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} /></label></div>{errs.resume && <p className="field-error" role="alert">{errs.resume}</p>}
      <Field label="LinkedIn" id="ap-linkedin" error={errs.linkedin}><input id="ap-linkedin" className="input" type="url" value={v.linkedin} placeholder="https://www.linkedin.com/in/" onChange={e => { set({ linkedin: e.target.value }); clear('linkedin'); }} /></Field></section>
    {fail && <div className="callout warn strong" role="alert"><Icon name="alert" /><div>{fail} Your answers are still here.</div></div>}
    <div className="ap-submit"><p className="muted small">You can edit your application until {when(cycle.closesAt)}. Declined applications are deleted within a year.</p>{onCancel && <Button onClick={onCancel}>Cancel</Button>}<Button type="submit" variant="primary" disabled={busy}>{busy ? 'Submitting…' : mine ? 'Save changes' : 'Submit application'}</Button></div>
  </form>;
}
