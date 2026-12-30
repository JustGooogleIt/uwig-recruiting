import React from 'react';
import { supabase } from '../app/sync';
import { Button, Field, Icon } from '../ui/kit';
import logo from '../assets/uwig-logo.png';

declare const __GOOGLE_SIGNIN__: boolean;

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-card">
        <div className="auth-brand"><img src={logo} alt="UWIG" /><span>Recruiting</span></div>
        {children}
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
          {__GOOGLE_SIGNIN__ && <><Button className="w-full" onClick={google}>Continue with Google</Button><div className="auth-or"><span>or</span></div></>}
          <Field label="Email" id="si-email" error={err}>
            <input id="si-email" className="input" type="email" autoComplete="email" value={email} onChange={e => { setEmail(e.target.value); setErr(''); }} placeholder="you@uw.edu" />
          </Field>
          <Button type="submit" variant="primary" className="w-full" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Email me a sign-in link'}</Button>
        </form>
      )}
    </Frame>
  );
}

type Boot = { kind: 'loading' } | { kind: 'noProfile'; email: string } | { kind: 'error'; message: string };
export function BootScreen({ boot, retry }: { boot: Boot | { kind: string }; retry: () => void }) {
  if (boot.kind === 'noProfile') {
    const b = boot as { email: string };
    return (
      <Frame>
        <h1>You're not on the member list yet</h1>
        <p><strong>{b.email}</strong> isn't a UWIG Recruiting member. Ask an exec member to add this email in Administration, then sign in again.</p>
        <Button onClick={() => supabase.auth.signOut()}>Sign in with another email</Button>
      </Frame>
    );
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
