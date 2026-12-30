import React from 'react';
import { useApp } from '../app/store';
import { Button, Chips, Field, PageHead, Section } from '../ui/kit';
import type { Track } from '../domain/types';
import { TRACKS } from '../domain/types';
import { tzLabel } from '../domain/time';
import * as M from '../domain/mutations';

const ZONES = ['America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York', 'America/Anchorage', 'Pacific/Honolulu', 'Europe/London', 'Asia/Hong_Kong', 'Asia/Singapore', 'UTC'];

export function SettingsPage() {
  const { me, act, toast, signOut } = useApp();
  const [days, setDays] = React.useState(String(me.followUpDays));
  const [name, setName] = React.useState(me.name);
  const [year, setYear] = React.useState(me.classYear ? String(me.classYear) : '');
  const [err, setErr] = React.useState('');
  return (
    <div className="page narrow">
      <PageHead title="Settings" sub={`${me.name} · ${me.email}`} />
      <Section title="Profile" id="st-profile">
        <div className="form-grid">
          <Field label="Name" required id="st-name"><input id="st-name" className="input" value={name} onChange={e => setName(e.target.value)} /></Field>
          <Field label="Class year" id="st-year" hint="Your expected graduation year."><input id="st-year" className="input" type="number" min={2020} max={2040} value={year} onChange={e => setYear(e.target.value)} /></Field>
          <div className="span-2 row-end"><Button size="sm" variant="primary" disabled={name === me.name && year === (me.classYear ? String(me.classYear) : '')}
            onClick={() => { if (act((d, a) => M.updateSettings(d, a, { name: name.trim(), classYear: year ? +year : undefined }))) toast({ text: 'Profile saved.' }); }}>Save profile</Button></div>
        </div>
        <p className="muted small">Your email and role are managed by exec.</p>
      </Section>
      <Section title="Preferences" id="st-pref">
        <div className="form-grid">
          <Field label="Display time zone" required id="st-tz" hint="Times are stored exactly and shown in this zone. Date-only deadlines never shift.">
            <select id="st-tz" className="input" value={me.timezone} onChange={e => { act((d, a) => M.updateSettings(d, a, { timezone: e.target.value })); toast({ text: `Times now shown in ${tzLabel(e.target.value)}.` }); }}>
              {ZONES.map(z => <option key={z} value={z}>{z.replace('_', ' ')} ({tzLabel(z)})</option>)}
            </select>
          </Field>
          <Field label="Suggest a follow-up after" required id="st-days" error={err} hint="Days after outreach with no logged reply. Applies to new outreach.">
            <div className="row-gap">
              <input id="st-days" type="number" min={1} max={30} className="input input-sm w-80" value={days} onChange={e => { setDays(e.target.value); setErr(''); }} />
              <span>days</span>
              <Button size="sm" onClick={() => { const n = +days; if (!Number.isInteger(n) || n < 1 || n > 30) { setErr('Enter a whole number from 1 to 30.'); return; } act((d, a) => M.updateSettings(d, a, { followUpDays: n })); toast({ text: `Follow-ups will be suggested ${n} days after outreach.` }); }}>Save</Button>
            </div>
          </Field>
          <Field label="My recruiting tracks" id="st-tracks" className="span-2" hint="Used as defaults when you add targets and applications. Shown to your mentor.">
            <Chips ariaLabel="My recruiting tracks" options={TRACKS} value={me.tracks} onChange={v => act((d, a) => M.updateSettings(d, a, { tracks: v as Track[] }))} />
          </Field>
        </div>
        <p className="muted small">Reminders are in-app only in this release. Mentors and exec aren’t notified about individual actions.</p>
      </Section>

      <Section title="Privacy" id="st-about">
        <p>Your contacts, applications and activity are visible to you, your assigned mentor and UWIG exec. Other analysts can't see them. Shared firm profiles never show members' personal contacts.</p>
        <p className="muted small">The app doesn't connect to your email or send anything on your behalf. Out of scope: inbox connections, sending email, automatic applications, SWE recruiting, notes, public rankings and calendar sync.</p>
        <Button onClick={signOut}>Sign out</Button>
      </Section>
    </div>
  );
}
