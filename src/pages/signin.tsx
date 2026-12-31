import React from 'react';
import { supabase } from '../app/sync';
import { Button, Field, Icon } from '../ui/kit';
import logo from '../assets/uwig-logo.png';

declare const __GOOGLE_SIGNIN__: boolean;
declare const __EMAIL_SIGNIN__: boolean;

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-card">
        <div className="auth-brand"><img src={logo} alt="UWIG" /><span>Recruiting</span></div>
        {children}
        <p className="auth-legal"><a href="/apply">Applying to the Analyst Training Program?</a></p>
        <p className="auth-legal"><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>
      </div>
    </div>
  );
}

export function SignIn() {
  const [email, setEmail] = React.useState('');
  const [state, setState] = React.useState<'idle' | 'sending' | 'sent'>('idle');
  const [err, setErr] = React.useState('');
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const em = email.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { setErr('Enter your email address.'); return; }
    setState('sending'); setErr('');
    const { error } = await supabase.auth.signInWithOtp({ email: em, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) { setState('idle'); setErr(error.status === 429 ? 'Too many sign-in emails. Wait a minute and try again.' : error.message); return; }
    setState('sent');
  };
  const google = async () => {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
    if (error) setErr(error.message);
  };
  return (
    <Frame>
      <h1>Sign in</h1>
      <p className="muted">For University of Washington Investment Group members.</p>
      {state === 'sent' ? (
        <div className="auth-sent" role="status">
          <Icon name="check" size={18} />
          <p>We sent a sign-in link to <strong>{email.trim()}</strong>. Open it in this browser to continue. It can take a minute to arrive; check spam if you don't see it.</p>
          <Button variant="link" onClick={() => setState('idle')}>Use a different email</Button>
        </div>
      ) : (
        <form onSubmit={send} className="auth-form">
          {__GOOGLE_SIGNIN__ && <Button variant="primary" className="w-full" onClick={google}>Sign in with your UW Google account</Button>}
          {__GOOGLE_SIGNIN__ && __EMAIL_SIGNIN__ && <div className="auth-or"><span>or</span></div>}
          {__EMAIL_SIGNIN__ && <><Field label="Email" required id="si-email" error={err}>
            <input id="si-email" className="input" type="email" autoComplete="email" value={email} onChange={e => { setEmail(e.target.value); setErr(''); }} placeholder="you@uw.edu" />
          </Field>
          <Button type="submit" variant="primary" className="w-full" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Email me a sign-in link'}</Button></>}
          {!__EMAIL_SIGNIN__ && err && <p className="field-error" role="alert">{err}</p>}
        </form>
      )}
    </Frame>
  );
}

type Boot = { kind: 'loading' } | { kind: 'noProfile'; email: string; domain: string | null } | { kind: 'error'; message: string };
function Join({ email, domain, retry }: { email: string; domain: string | null; retry: () => void }) {
  const [phrase, setPhrase] = React.useState('');
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const canJoin = !!domain && email.toLowerCase().endsWith('@' + domain.toLowerCase());
  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phrase.trim()) { setErr('Enter the club phrase.'); return; }
    setBusy(true); setErr('');
    const { data, error } = await supabase.rpc('join_club', { phrase });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    if (!data) { setErr("That isn't the club phrase. Check the Teams chat or ask exec."); return; }
    retry();
  };
  if (!canJoin) return (
    <Frame>
      <h1>You're not on the member list yet</h1>
      <p><strong>{email}</strong> isn't a UWIG Recruiting member.{domain ? ` Sign in with your @${domain} account, or ask exec to add this email.` : ' Ask an exec member to add this email in Administration, then sign in again.'}</p>
      <Button onClick={() => supabase.auth.signOut()}>Use a different account</Button>
    </Frame>
  );
  return (
    <Frame>
      <h1>Join UWIG Recruiting</h1>
      <p>Signed in as <strong>{email}</strong>. Enter the club phrase from our first meeting or the Teams chat.</p>
      <form onSubmit={join} className="auth-form">
        <Field label="Club phrase" id="jn-phrase" error={err}>
          <input id="jn-phrase" className="input" autoComplete="off" value={phrase} onChange={e => { setPhrase(e.target.value); setErr(''); }} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>{busy ? 'Checking…' : 'Join'}</Button>
        <Button variant="ghost" className="w-full" onClick={() => supabase.auth.signOut()}>Use a different account</Button>
      </form>
    </Frame>
  );
}
export function BootScreen({ boot, retry }: { boot: Boot | { kind: string }; retry: () => void }) {
  if (boot.kind === 'noProfile') {
    const b = boot as { email: string; domain: string | null };
    return <Join email={b.email} domain={b.domain} retry={retry} />;
  }
  if (boot.kind === 'error') {
    return (
      <Frame>
        <h1>Couldn't load your workspace</h1>
        <p className="muted">{(boot as { message: string }).message}</p>
        <div className="row-gap"><Button variant="primary" onClick={retry}>Try again</Button><Button variant="ghost" onClick={() => supabase.auth.signOut()}>Sign out</Button></div>
      </Frame>
    );
  }
  return <Frame><p className="muted" role="status">Loading your workspace…</p></Frame>;
}
