// Scoring and assignment math. Pure functions, covered by tests/scoring.mjs.
import type { Applicant, Assignment, Criterion, Cycle, PlanPair, Round, ScoreRow, Scores, Snapshot } from './types';
import { ROUNDS } from './types';

export const round2 = (n: number) => Math.round(n * 100) / 100;
/** Weighted average of a reader's category scores, on the same 1–10 scale. Undefined until every category is scored. */
export function readTotal(criteria: Criterion[], s: Scores | undefined): number | undefined {
  let sum = 0, w = 0;
  for (const c of criteria) { const v = s?.[c.key]; if (v === undefined) return undefined; sum += v * c.weight; w += c.weight; }
  return w ? sum / w : undefined;
}

export interface Read { applicantId: string; reviewerId: string; total: number; scores: Scores; note: string; assignmentId: string }
/** Submitted reads for a round that this viewer may see. */
export function readsFor(s: Snapshot, round: Round): Read[] {
  const byId = new Map(s.scores.map(x => [x.assignmentId, x] as [string, ScoreRow]));
  const out: Read[] = [];
  for (const a of s.assignments) {
    if (a.round !== round || a.recused || !a.submittedAt) continue;
    const row = byId.get(a.id); const total = row && readTotal(s.cycle!.rubric[round], row.scores);
    if (row && total !== undefined) out.push({ applicantId: a.applicantId, reviewerId: a.reviewerId, total, scores: row.scores, note: row.note, assignmentId: a.id });
  }
  return out;
}

/** How far above (+) or below (−) their co-readers each reader scores, holding the applicant constant.
 *  Fits total = applicant + reader by alternating averages, then shrinks each reader toward 0 when they have few reads. */
export function readerEffects(reads: Read[]): Map<string, number> {
  const by = <K extends 'applicantId' | 'reviewerId'>(k: K) => { const m = new Map<string, Read[]>(); for (const r of reads) m.set(r[k], [...(m.get(r[k]) ?? []), r]); return m; };
  const count = new Map<string, number>(); for (const r of reads) count.set(r.applicantId, (count.get(r.applicantId) ?? 0) + 1);
  reads = reads.filter(r => count.get(r.applicantId)! > 1);        // a lone read says nothing about its reader
  const apps = by('applicantId'), revs = by('reviewerId');
  const eff = new Map<string, number>([...revs.keys()].map(k => [k, 0]));
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  for (let i = 0; i < 200; i++) {
    const quality = new Map([...apps].map(([k, rs]) => [k, mean(rs.map(r => r.total - eff.get(r.reviewerId)!))] as [string, number]));
    let moved = 0;
    for (const [k, rs] of revs) { const n = mean(rs.map(r => r.total - quality.get(r.applicantId)!)); moved = Math.max(moved, Math.abs(n - eff.get(k)!)); eff.set(k, n); }
    if (eff.size) { const m = mean([...eff.values()]); for (const [k, v] of eff) eff.set(k, v - m); }
    if (moved < 1e-6) break;
  }
  for (const [k, v] of eff) { const n = revs.get(k)!.length; eff.set(k, v * (n / (n + 4))); }
  return eff;
}

export const GAP_FLAG = 2.5;   // readers this far apart overall should get a third opinion
/** Interviews need two scores before anyone else can see them, unless a lead accepted one. */
export const scoresNeeded = (a: Applicant, round: Round) => round === 'application' || a.singleRounds?.includes(round) ? 1 : 2;
export interface Row {
  applicant: Applicant; reads: Read[]; needed: number; done: number;
  roundScore?: number;          // average of the readers this round
  gap: number;                  // biggest difference between readers
  overall?: number;             // average across rounds so far, using the round weights
  byRound: Partial<Record<Round, number>>;
  rank?: number;
}
/** Ranked applicants for a round: everyone who reached it, best first. */
export function rankRound(s: Snapshot, round: Round, adjust = s.cycle!.adjustReaders): Row[] {
  const upto = ROUNDS.slice(0, ROUNDS.indexOf(round) + 1);
  const avg = new Map<Round, Map<string, Read[]>>(), eff = new Map<Round, Map<string, number>>();
  for (const r of upto) {
    const reads = readsFor(s, r); const m = new Map<string, Read[]>();
    for (const x of reads) m.set(x.applicantId, [...(m.get(x.applicantId) ?? []), x]);
    avg.set(r, m); eff.set(r, adjust ? readerEffects(reads) : new Map());
  }
  const asg = new Map<string, Assignment[]>();
  for (const a of s.assignments) if (a.round === round && !a.recused) asg.set(a.applicantId, [...(asg.get(a.applicantId) ?? []), a]);
  const rows: Row[] = s.applicants.filter(a => a.outcome !== 'withdrawn' && ROUNDS.indexOf(a.round) >= ROUNDS.indexOf(round)).map(applicant => {
    const mine = asg.get(applicant.id) ?? []; const byRound: Row['byRound'] = {};
    for (const r of upto) {
      const rs = avg.get(r)!.get(applicant.id); if (!rs?.length) continue;
      const v = rs.reduce((t, x) => t + x.total - (eff.get(r)!.get(x.reviewerId) ?? 0), 0) / rs.length;
      byRound[r] = Math.max(1, Math.min(10, v));
    }
    const reads = avg.get(round)!.get(applicant.id) ?? [], done = mine.filter(a => a.submittedAt).length;
    const complete = done === mine.length && reads.length === mine.length && done >= scoresNeeded(applicant, round);
    let sum = 0, w = 0;
    for (const r of upto) { const rw = s.cycle!.roundWeights[r] ?? 1; if (byRound[r] !== undefined) { sum += byRound[r]! * rw; w += rw; } }
    const t = reads.map(r => r.total);
    return { applicant, reads, needed: mine.length, done, byRound, gap: t.length > 1 ? Math.max(...t) - Math.min(...t) : 0,
      roundScore: complete ? byRound[round] : undefined, overall: complete && w ? sum / w : undefined };
  });
  rows.sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1) || a.applicant.name.localeCompare(b.applicant.name));
  let rank = 0, prev: number | undefined;
  rows.forEach((r, i) => { if (r.overall === undefined) return; const v = round2(r.overall); if (v !== prev) { rank = i + 1; prev = v; } r.rank = rank; });
  return rows;
}

export interface ReaderStat { reviewerId: string; assigned: number; done: number; mean?: number; spread?: number; effect?: number }
export function readerStats(s: Snapshot, round: Round): ReaderStat[] {
  const reads = readsFor(s, round), eff = readerEffects(reads), m = new Map<string, ReaderStat>();
  for (const a of s.assignments) if (a.round === round && !a.recused) {
    const x = m.get(a.reviewerId) ?? { reviewerId: a.reviewerId, assigned: 0, done: 0 }; x.assigned++; if (a.submittedAt) x.done++; m.set(a.reviewerId, x);
  }
  for (const x of m.values()) {
    const t = reads.filter(r => r.reviewerId === x.reviewerId).map(r => r.total); if (!t.length) continue;
    x.mean = t.reduce((a, b) => a + b, 0) / t.length; x.spread = Math.sqrt(t.reduce((a, b) => a + (b - x.mean!) ** 2, 0) / t.length); x.effect = eff.get(x.reviewerId);
  }
  return [...m.values()];
}

/** Assign `per` readers to each applicant: equal loads, every pair of readers used about equally often (so harsh and
 *  lenient readers can be compared), and fresh faces for people a reader already scored in an earlier round.
 *  The first `practice` applicants (picked at random) go to every reader. */
export function planReads(applicantIds: string[], reviewerIds: string[], opts: { per?: number; practice?: number; prior?: Map<string, Set<string>>; random?: () => number } = {}): PlanPair[] {
  const { per = 2, practice = 0, prior = new Map(), random = Math.random } = opts;
  const shuffle = <T,>(xs: T[]) => { const a = xs.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const ids = shuffle(applicantIds), out: PlanPair[] = [], load = new Map(reviewerIds.map(r => [r, 0])), together = new Map<string, number>();
  const key = (a: string, b: string) => a < b ? a + b : b + a, k = Math.min(per, reviewerIds.length);
  for (const id of ids.splice(0, practice)) for (const r of reviewerIds) out.push({ applicantId: id, reviewerId: r, practice: true });
  // People with the most earlier readers have the fewest free choices, so place them first.
  ids.sort((a, b) => (prior.get(b)?.size ?? 0) - (prior.get(a)?.size ?? 0));
  for (const id of ids) {
    const chosen: string[] = [];
    while (chosen.length < k) {
      const cost = (r: string) => load.get(r)! * 10 + chosen.reduce((t, c) => t + (together.get(key(r, c)) ?? 0) * 3, 0) + (prior.get(id)?.has(r) ? 25 : 0);
      const best = shuffle(reviewerIds.filter(r => !chosen.includes(r))).sort((a, b) => cost(a) - cost(b))[0];
      for (const c of chosen) together.set(key(best, c), (together.get(key(best, c)) ?? 0) + 1);
      chosen.push(best); load.set(best, load.get(best)! + 1);
    }
    for (const r of chosen) out.push({ applicantId: id, reviewerId: r, practice: false });
  }
  return out;
}

/** Each reader works in their own fixed shuffled order, so nobody is always read first (or last, when readers are tired). */
export function readingOrder(reviewerId: string, list: Assignment[]): Assignment[] {
  const h = (s: string) => { let x = 2166136261; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619); return x >>> 0; };
  return list.slice().sort((a, b) => Number(b.practice) - Number(a.practice) || h(reviewerId + a.applicantId) - h(reviewerId + b.applicantId));
}
export const wordCount = (s: string) => (s.trim().match(/\S+/g) ?? []).length;
export const cycleOpen = (c: Cycle, now = Date.now()) => c.published && c.round === 'application' && now >= +new Date(c.opensAt) && now <= +new Date(c.closesAt);
