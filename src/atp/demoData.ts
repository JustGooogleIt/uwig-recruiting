// Fictional applicants and an in-memory stand-in for the database. Used only by the demo build.
import { rng } from '../domain/ids';
import type { AtpApi } from './api';
import { DEFAULT_QUESTIONS, DEFAULT_RUBRIC } from './defaults';
import { planReads, rankRound, round2, scoresNeeded } from './scoring';
import { ROUNDS } from './types';
import type { Applicant, ApplicantDetail, Assignment, Cycle, Round, Snapshot, SubmitPayload } from './types';

export type DemoStage = 'draft' | 'open' | 'plan' | 'reading' | 'cut' | 'interviews' | 'final';
export const DEMO_STAGES: { id: DemoStage; label: string }[] = [{ id: 'draft', label: 'Setting up (draft)' }, { id: 'open', label: 'Applications open' }, { id: 'plan', label: 'Assign readers' }, { id: 'reading', label: 'Reading' }, { id: 'cut', label: 'First cut' }, { id: 'interviews', label: 'Technical interviews' }, { id: 'final', label: 'Final 20' }];
const FIRST = 'Maya Ethan Priya Lucas Sofia Daniel Hana Omar Chloe Marcus Leila Kenji Nora Andre Mei Tomas Zara Eli Ines Ravi Tessa Jonah Amara Felix Yuna Caleb Rosa Dmitri Aisha Owen Linh Mateo Greta Samir Ivy Noah Farah Hugo Keiko Miles'.split(' ');
const LAST = 'Okafor Lindqvist Tran Moreno Haddad Kowalski Nakamura Bennett Castillo Iyer Fischer Osei Park Delgado Novak Ahmed Larsen Quinn Rossi Chandra Walsh Mbeki Sato Pereira Volkov Hughes Nguyen Farouk Jensen Reyes Banerjee Clarke Zhou Marino Abbott Khalil Sorensen Vega Choi Dunn'.split(' ');
const MAJORS = ['Finance', 'Economics', 'Computer Science', 'Accounting', 'Informatics', 'Mathematics', 'Pre-business', 'Statistics', 'Mechanical Engineering', 'Political Science', 'Undeclared'];
const T = {
  experience: [['I took part in a few group projects in high school and helped with the slides.', 'I was in DECA for one year.'],
    ['I built a spreadsheet for my family\'s restaurant that tracks food cost by dish. The hard part was getting consistent prices from three suppliers. We dropped two dishes that were losing money.', 'I was treasurer of my dorm council and rebuilt the budget after we overspent in the fall. I called every committee lead to find out what they had actually bought.'],
    ['I wrote a Python script that pulls ten years of filings and flags when receivables grow faster than sales. It was wrong a third of the time at first because companies label the line differently, so I hand-checked 80 filings and built a mapping. It now matches my manual check on 76 of them.', 'I ran the pricing study for a student-run coffee cart. I surveyed 214 people, tested three price points over six weeks, and we raised the latte by 50 cents. Volume fell 4% and weekly profit rose 19%.']],
  pitch: [['I would buy a big tech company because technology is the future and they always go up.', 'I like companies with strong brands that everyone knows.'],
    ['I would buy Costco. Membership fees make up most of its profit and renewal is above 90%, so earnings are steadier than other retailers. The risk is that the stock is already expensive.', 'I would avoid airlines. They compete on price, fuel is out of their control, and they need new planes constantly. A few good years don\'t change that.'],
    ['I would avoid a fast-growing meal-kit company. It spends about $90 to win a customer who leaves after four boxes at roughly $18 of margin each, so most customers never pay back. I would change my mind if six-month retention passed 40% or if it found a channel that cut acquisition cost in half.', 'I would buy a regional waste hauler. It owns the only permitted landfill within 60 miles, which lets it raise prices about 5% a year against 2% cost growth. The market treats it like a commodity business. The main risk is a rival permit, and I checked: none has been filed in the county.']],
  commitment: [['I\'m taking 18 credits, working 20 hours and I\'m in four clubs, but I\'ll figure it out.', 'Not sure yet.'], ['15 credits and a campus job at 8 hours a week. ATP would be my main club this quarter.', '16 credits and intramural soccer, about 3 hours a week. My evenings are mostly free.'], ['15 credits. I stepped down from one club so I have Tuesday and Thursday evenings and 8 hours a week for ATP. I\'ve stayed with my last job for three years.', '14 credits, no job this quarter. I\'ve blocked Wednesday nights and Sundays. I ran cross country for four years and never missed a season.']],
  growth: [['I want to learn finance and network.', 'It would look good for recruiting.'], ['I want to understand how to value a company and get more comfortable presenting.', 'I want to learn how to read financial statements properly.'], ['I want to build a three-statement model from a blank sheet and defend it out loud. I can follow someone else\'s model, but I freeze when I start one, and no class covers it before junior year.', 'I want to learn to take a view and be told where it\'s wrong. I read filings on my own, but nobody has ever pushed back on my work.']],
} as Record<string, string[][]>;

export const DEMO_EXEC = ['Jordan Avery', 'Sam Whitlock', 'Nina Petrov', 'Theo Marsh', 'Alina Duarte', 'Ben Hollis'].map((name, i) => ({ id: 'e' + (i + 1), name }));
const BIAS = [0, -1.5, 0.3, 0.1, 1.0, 0];

function make(stage: DemoStage): { s: Snapshot; details: Map<string, ApplicantDetail>; hidden: Snapshot['scores'] } {
  const R = rng(2027), day = 86400000, now = Date.now(), iso = (d: number) => new Date(now + d * day).toISOString(), g = () => (R.next() + R.next() + R.next() + R.next() - 2) * 1.7;
  const cycle: Cycle = { id: 'c1', name: 'Winter 2027', opensAt: iso(stage === 'draft' ? -0.1 : -9), closesAt: iso(stage === 'draft' ? 10 : stage === 'open' ? 2 : -0.2), published: stage !== 'draft', resume: 'required', rev: 3, round: 'application', targetSize: 20, leadIds: ['e1', 'e2', 'e3'], released: !['draft', 'open', 'plan'].includes(stage), reviewerIds: DEMO_EXEC.map(e => e.id), questions: DEFAULT_QUESTIONS, rubric: DEFAULT_RUBRIC, roundWeights: { application: 1, technical: 1, behavioral: 1 }, adjustReaders: false, bookingUrl: 'https://example.com/uwig-interviews', emails: {}, createdAt: iso(-10) };
  if (stage === 'draft') { const a = new Date(now - day), z = new Date(now + 11 * day); a.setHours(9, 0, 0, 0); z.setHours(23, 59, 0, 0); cycle.opensAt = a.toISOString(); cycle.closesAt = z.toISOString(); }
  const details = new Map<string, ApplicantDetail>(), q = new Map<string, Record<string, number>>(), used = new Set<string>();
  const count = stage === 'draft' ? 0 : stage === 'open' ? 83 : 120, applicants: Applicant[] = [];
  while (applicants.length < count) {
    const f = R.pick(FIRST), l = R.pick(LAST), name = `${f} ${l}`; if (used.has(name)) continue; used.add(name);
    const id = 'a' + applicants.length, base = 5.6 + g() * 1.5, k = { experience: base + g(), passion: base + g(), commitment: 6 + g() * 1.3, growth: 6.2 + g() * 1.3, interview: base + g() * 0.9 }; q.set(id, k);
    applicants.push({ id, cycleId: 'c1', name, email: `${f}${l}`.toLowerCase().slice(0, 9) + R.int(10, 99) + '@example.edu', classYear: R.pick([2028, 2029, 2029, 2030, 2030, 2030]), major: R.pick(MAJORS), source: 'form', round: 'application', outcome: 'active', singleRounds: [], submittedAt: iso(-1 - R.next() * 7) });
    const pick = (c: string, v: number) => R.pick(T[c][v < 4.6 ? 0 : v < 7 ? 1 : 2]);
    details.set(id, { answers: { experience: pick('experience', k.experience), pitch: pick('pitch', k.passion), commitment: pick('commitment', k.commitment), growth: pick('growth', k.growth) }, resumePath: 'demo' });
  }
  const s: Snapshot = { cycles: [cycle], cycle, applicants, assignments: [], scores: [], files: [], decisions: [], comments: [], approvals: [] }; let n = 0;
  if (stage === 'draft') {
    s.comments.push({ id: 'k1', section: 'scoring', body: '"Commitment to the club" sounds like a loyalty test. Could we call it "Follow-through"?', authorId: 'e4', resolved: false, createdAt: iso(-0.4) }, { id: 'k2', section: 'application', body: 'I\'d add a short case study. One page, two hours at most, so it stays fair to people with jobs.', authorId: 'e5', resolved: false, createdAt: iso(-0.3) }, { id: 'k3', section: 'dates', body: 'Can we close on a Sunday night? Friday clashes with midterms.', authorId: 'e2', resolved: false, createdAt: iso(-0.2) });
    s.approvals.push({ memberId: 'e3', rev: 3 }, { memberId: 'e6', rev: 2 });
  }
  const assign = (r: Round, practice: number) => { const prior = new Map<string, Set<string>>(); for (const a of s.assignments) prior.set(a.applicantId, (prior.get(a.applicantId) ?? new Set()).add(a.reviewerId));
    for (const p of planReads(applicants.filter(a => a.round === r && a.outcome === 'active').map(a => a.id), cycle.reviewerIds, { practice, prior, random: R.next })) s.assignments.push({ id: 's' + n++, ...p, round: r, recused: false }); };
  const NOTES = ['Strong on numbers. Ask how they picked the comparison.', 'Good answer on time. Would follow up on the job.', 'Pitch is thin, but clearly motivated.', 'Knows exactly what they want to learn.', 'Hard to tell what they did versus the team.', ''];
  const score = (a: Assignment) => { const k = q.get(a.applicantId)!, bias = BIAS[+a.reviewerId.slice(1) - 1]; s.scores.push({ assignmentId: a.id, note: R.pick(NOTES), scores: Object.fromEntries(cycle.rubric[a.round].map(c => [c.key, Math.max(1, Math.min(10, Math.round((k[c.key] ?? k.interview) + bias + g() * 0.9)))])) }); a.submittedAt = iso(-0.1); };
  const cut = (r: Round, keep: number) => { const rows = rankRound(s, r), next = ROUNDS[ROUNDS.indexOf(r) + 1];
    rows.forEach((x, i) => { const yes = i < keep; s.decisions.push({ id: 'd' + n++, applicantId: x.applicant.id, round: r, decision: yes ? 'advance' : 'reject', score: round2(x.overall!), rank: x.rank, decidedBy: 'e1', createdAt: iso(-0.05), notifiedAt: iso(-0.04) }); if (yes) x.applicant.round = next; else x.applicant.outcome = 'rejected'; }); cycle.round = next; };
  const all = (r: Round) => s.assignments.filter(a => a.round === r);
  if (!['draft', 'open', 'plan'].includes(stage)) { assign('application', stage === 'reading' ? 3 : 0); const list = all('application'); if (stage === 'reading') { const pace = [0.45, 0.8, 0.6, 1, 0.35, 0.7]; for (const e of DEMO_EXEC) { const m = list.filter(a => a.reviewerId === e.id); m.slice(0, Math.round(m.length * pace[+e.id.slice(1) - 1])).forEach(score); } } else list.forEach(score); }
  const slots = (key: 'technicalAt' | 'behavioralAt') => { let i = 0; const d0 = new Date(now + 2 * day); d0.setHours(16, 0, 0, 0); for (const a of applicants) if (a.outcome === 'active') { a[key] = new Date(+d0 + Math.floor(i / 24) * day + Math.floor((i % 24) / 3) * 1500000).toISOString(); i++; } };
  if (stage === 'interviews' || stage === 'final') { cut('application', 48); assign('technical', 0); slots('technicalAt');
    // Midway through: about half the applicants are finished, some have one interviewer, the rest have none.
    if (stage === 'interviews') { const order = applicants.filter(a => a.outcome === 'active').map(a => a.id), seen = new Map<string, number>(); s.assignments = s.assignments.filter(a => { if (a.round !== 'technical') return true; const i = order.indexOf(a.applicantId), k = seen.get(a.applicantId) ?? 0; seen.set(a.applicantId, k + 1); return i < 24 || (i < 31 && k === 0 && a.reviewerId !== 'e1'); }); }
    all('technical').forEach(score);
    for (const a of all('technical').slice(0, 9)) s.files.push({ id: 'f' + n++, assignmentId: a.id, path: 'demo/' + n, name: R.pick(['interview notes.pdf', 'IMG_2041.jpg', 'whiteboard.jpg']), size: R.int(200, 2400) * 1024 }); }
  if (stage === 'final') { cut('technical', 31); assign('behavioral', 0); slots('behavioralAt'); all('behavioral').forEach(score); }
  return { s, details, hidden: s.scores };
}

const wait = () => new Promise(r => setTimeout(r, 120));
/** One shared cycle, seen as different people: call the result with a member id. */
export function demoStore(stage: DemoStage): { as: (meId: string) => AtpApi; cycle: () => Cycle | undefined; apply: (p: SubmitPayload, files: string[]) => void } {
  const { s, details, hidden } = make(stage); let n = 0;
  const find = (id: string) => s.assignments.find(a => a.id === id)!, live = (app: string, r: Round) => s.assignments.filter(a => a.applicantId === app && a.round === r && !a.recused);
  const least = (app: string, r: Round) => { const used = new Set(s.assignments.filter(a => a.applicantId === app && a.round === r).map(a => a.reviewerId)); const load = (e: string) => s.assignments.filter(a => a.round === r && a.reviewerId === e && !a.recused).length; const p = s.cycle!.reviewerIds.filter(e => !used.has(e)).sort((a, b) => load(a) - load(b))[0]; if (!p) throw new Error('Every reader has already scored this applicant.'); return p; };
  const add = (app: string, r: Round) => s.assignments.push({ id: 'n' + n++, applicantId: app, round: r, reviewerId: least(app, r), practice: false, recused: false });
  const as = (meId: string): AtpApi => ({
    demo: true,
    async load() { await wait(); if (!s.cycle) return { cycles: [], applicants: [], assignments: [], scores: [], files: [], decisions: [], comments: [], approvals: [] };
      // Same rule as the database: other people's scores stay hidden until everyone on that applicant has finished.
      const c = s.cycle, lead = c.leadIds.includes(meId), open = (id: string) => { const a = find(id); return !!a && (a.reviewerId === meId || ((lead || a.round !== c.round) && live(a.applicantId, a.round).every(x => x.submittedAt) && live(a.applicantId, a.round).length >= scoresNeeded(s.applicants.find(p => p.id === a.applicantId)!, a.round))); };
      return JSON.parse(JSON.stringify({ ...s, cycles: [c], assignments: s.assignments.filter(a => lead || c.released || a.round !== c.round), scores: hidden.filter(x => open(x.assignmentId)), files: s.files.filter(x => open(x.assignmentId)) })); },
    async detail(id) { await wait(); return details.get(id)!; }, async resumeLink() { return 'demo'; },
    async applicantFile() { return undefined; },
    async comment(_c, section, body) { s.comments.push({ id: 'k' + n++, section, body, authorId: meId, resolved: false, createdAt: new Date().toISOString() }); }, async resolveComment(id, v) { s.comments.find(c => c.id === id)!.resolved = v; }, async approve(_c, m, rev) { s.approvals = s.approvals.filter(a => a.memberId !== m); if (rev !== null) s.approvals.push({ memberId: m, rev }); },
    async createCycle(c) { s.comments = []; s.approvals = []; s.cycle = { ...c, rev: 1, id: 'c2', round: 'application', published: false, released: false, createdAt: new Date().toISOString() } as Cycle; s.applicants.length = 0; s.assignments.length = 0; s.decisions.length = 0; return 'c2'; },
    async updateCycle(_i, c, rev) { Object.assign(s.cycle!, c); if (rev !== undefined) s.cycle!.rev++; }, async deleteCycle() { s.cycle = undefined; },
    async importRows() { throw new Error('Importing is turned off in the demo.'); },
    async assign(_c, pairs) { const r = s.cycle!.round as Round; for (const p of pairs) s.assignments.push({ id: 'n' + n++, ...p, round: r, recused: false }); },
    async swap(id, to) { find(id).reviewerId = to; }, async clearPlan() { s.assignments = s.assignments.filter(a => a.round !== s.cycle!.round); }, async release() { s.cycle!.released = true; },
    async saveScore(id, scores, note, submit) { const row = hidden.find(x => x.assignmentId === id); if (row) { row.scores = { ...scores }; row.note = note; } else hidden.push({ assignmentId: id, scores: { ...scores }, note }); if (submit) find(id).submittedAt = new Date().toISOString(); },
    async reassign(id) { const a = find(id); add(a.applicantId, a.round); a.recused = true; },
    async addReader(app) { add(app, s.cycle!.round as Round); },
    async startInterview(app) { const r = s.cycle!.round as Round, had = live(app, r).find(a => a.reviewerId === meId); if (had) return had.id; const id = 'n' + n++; s.assignments.push({ id, applicantId: app, round: r, reviewerId: meId, practice: false, recused: false }); return id; },
    async dropInterview(id) { s.assignments = s.assignments.filter(a => a.id !== id); s.files = s.files.filter(f => f.assignmentId !== id); },
    async acceptSingle(app) { const a = s.applicants.find(x => x.id === app)!; a.singleRounds.push(s.cycle!.round as Round); },
    async addFile(assignmentId, f) { s.files.push({ id: 'f' + n++, assignmentId, path: 'demo/' + n, name: f.name, size: f.size }); }, async removeFile(f) { s.files = s.files.filter(x => x.id !== f.id); }, async fileLinks() { return {}; },
    async finalize(_c, r, adv, snap) { const last = r === 'behavioral', next = ROUNDS[ROUNDS.indexOf(r) + 1]; for (const a of s.applicants) if (a.outcome === 'active' && a.round === r) { const yes = adv.includes(a.id); s.decisions.push({ id: 'd' + n++ + r, applicantId: a.id, round: r, decision: yes ? last ? 'accept' : 'advance' : 'reject', ...snap[a.id], decidedBy: meId, createdAt: new Date().toISOString() }); if (!yes) a.outcome = 'rejected'; else if (last) a.outcome = 'accepted'; else a.round = next; } s.cycle!.round = last ? 'done' : next; s.cycle!.released = !last; },
    async reopen() { const c = s.cycle!, prev: Round = c.round === 'done' ? 'behavioral' : ROUNDS[ROUNDS.indexOf(c.round) - 1]; if (s.decisions.some(d => d.round === prev && d.notifiedAt)) throw new Error('Applicants have been emailed about this cut, so it can\'t be undone.');
      s.assignments = s.assignments.filter(a => a.round !== c.round); for (const a of s.applicants) { if (a.round === c.round) a.round = prev; if (a.round === prev && (a.outcome === 'rejected' || a.outcome === 'accepted')) a.outcome = 'active'; } s.decisions = s.decisions.filter(d => d.round !== prev); c.round = prev; c.released = true; },
    async setOutcome(id, o, why) { const a = s.applicants.find(x => x.id === id)!; a.outcome = o; s.decisions.push({ id: 'd' + n++, applicantId: id, round: a.round, decision: o === 'withdrawn' ? 'withdraw' : o === 'active' ? 'reinstate' : 'accept', reason: why || undefined, decidedBy: meId, createdAt: new Date().toISOString() }); },
    async setInterview(id, r, at) { s.applicants.find(x => x.id === id)![`${r}At`] = at ?? undefined; },
    async markNotified(ids) { for (const d of s.decisions) if (ids.includes(d.id)) d.notifiedAt = new Date().toISOString(); },
  });
  // Someone applying in the demo shows up for the leads.
  const apply = (p: SubmitPayload, files: string[]) => {
    const c = s.cycle!, id = 'mine', at = new Date().toISOString(); s.applicants = s.applicants.filter(a => a.id !== id);
    s.applicants.push({ id, cycleId: c.id, name: p.name, email: 'you@example.edu', classYear: +p.classYear, major: p.major, source: 'form', round: 'application', outcome: 'active', singleRounds: [], submittedAt: at });
    details.set(id, { answers: { ...p.answers, ...Object.fromEntries(files.filter(k => k !== 'resume').map(k => [k, 'demo'])) }, linkedin: p.linkedin || undefined, resumePath: files.includes('resume') ? 'demo' : undefined });
  };
  return { as, cycle: () => s.cycle, apply };
}
