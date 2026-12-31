import React from 'react';
import { createRoot } from 'react-dom/client';
import { supabase } from './app/sync';
import { ApplyPage } from './atp/apply';
import type { ApplyApi } from './atp/apply';
import type { MyApplication, OpenCycle } from './atp/types';
import { returnToApply } from './atp/returnTo';

declare const __GOOGLE_SIGNIN__: boolean; declare const __EMAIL_SIGNIN__: boolean;
const check = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
const api: ApplyApi = {
  google: __GOOGLE_SIGNIN__, emailLink: __EMAIL_SIGNIN__,
  async cycle() { const { data, error } = await supabase.rpc('atp_open_cycle'); if (error) throw new Error('We couldn\'t reach the server. Check your connection and try again.'); return data as OpenCycle | null; },
  user(cb) {
    const { data } = supabase.auth.onAuthStateChange((_e, s) => cb(s ? { id: s.user.id, email: s.user.email ?? '', name: String(s.user.user_metadata?.full_name ?? s.user.user_metadata?.name ?? '') } : null));
    return () => data.subscription.unsubscribe();
  },
  // Sign-in returns to "/", which is already an allowed address in Supabase; the member app then sends people back here.
  async signIn(domain) { returnToApply.set(); check((await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/', queryParams: { hd: domain, prompt: 'select_account' } } })).error); },
  async signInEmail(email) { returnToApply.set(); check((await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + '/' } })).error); },
  async signOut() { await supabase.auth.signOut({ scope: 'local' }); },
  async mine(cycle) { const { data, error } = await supabase.rpc('atp_my_application', { cycle }); check(error); return data as MyApplication | null; },
  async submit(cycle, userId, payload, files) {
    for (const [k, f] of Object.entries(files)) {
      const { error } = await supabase.storage.from('atp-resumes').upload(`${userId}/${cycle}${k === 'resume' ? '' : '-' + k}.pdf`, f, { upsert: true, contentType: 'application/pdf' });
      if (error) throw new Error(/row-level|policy/i.test(error.message) ? 'Applications have closed.' : `${f.name} didn't upload: ${error.message}.`);
    }
    check((await supabase.rpc('atp_submit', { cycle, payload })).error);
  },
};
createRoot(document.getElementById('root')!).render(<ApplyPage api={api} />);
