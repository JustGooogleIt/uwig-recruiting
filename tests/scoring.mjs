// Scoring math checks: node tests/scoring.mjs
import * as esbuild from 'esbuild';
const r = await esbuild.build({ entryPoints: ['src/atp/scoring.ts'], bundle: true, format: 'esm', write: false });
const S = await import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64'));
let bad = 0; const ok = (l, c, x = '') => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', l, x); };
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(6.2832 * rnd());
const apps = n => Array.from({ length: n }, (_, i) => 'a' + i), revs = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'];
const tally = (xs, f) => xs.reduce((m, x) => (m[f(x)] = (m[f(x)] ?? 0) + 1, m), {});
const pairsOf = p => { const by = {}; for (const x of p) (by[x.applicantId] ??= []).push(x.reviewerId); return Object.values(by).map(v => v.sort().join('+')); };
{ const p = S.planReads(apps(120), revs, { random: rnd }), l = Object.values(tally(p, x => x.reviewerId)), pr = Object.values(tally(pairsOf(p), x => x));
  ok('120 applications, 6 readers: exactly 40 each', l.length === 6 && l.every(x => x === 40), l);
  ok('every applicant gets two different readers', pairsOf(p).length === 120 && pairsOf(p).every(x => new Set(x.split('+')).size === 2));
  ok('all 15 pairs used 5 to 11 times (ideal 8)', pr.length === 15 && pr.every(x => x >= 5 && x <= 11), pr); 
  const prior = new Map(); for (const x of p) prior.set(x.applicantId, (prior.get(x.applicantId) ?? new Set()).add(x.reviewerId));
  const q = S.planReads(apps(48), revs, { prior, random: rnd }), ql = Object.values(tally(q, x => x.reviewerId));
  ok('48 interviews: loads within 1 of 16', ql.every(x => Math.abs(x - 16) <= 1), ql);
  ok('interviewers are almost always new to the applicant', q.filter(x => prior.get(x.applicantId).has(x.reviewerId)).length <= 4, q.filter(x => prior.get(x.applicantId).has(x.reviewerId)).length); }
{ const p = S.planReads(apps(121), revs, { practice: 3, random: rnd }), l = Object.values(tally(p, x => x.reviewerId));
  ok('uneven count with 3 shared: loads within 1', Math.max(...l) - Math.min(...l) <= 1, l); }
const rubric = { application: [{ key: 'a', weight: 2 }, { key: 'b', weight: 1 }], technical: [{ key: 't', weight: 1 }], behavioral: [{ key: 'h', weight: 1 }] };
ok('weighted total', S.readTotal(rubric.application, { a: 9, b: 6 }) === 8); ok('no total until complete', S.readTotal(rubric.application, { a: 9 }) === undefined);
{ const mk = (id, round, outcome = 'active') => ({ id, name: id, round, outcome, singleRounds: ['technical', 'behavioral'] });
  const as = (id, app, round, rev, sub = true) => ({ id, applicantId: app, round, reviewerId: rev, recused: false, submittedAt: sub ? 'x' : undefined });
  const s = { cycle: { rubric, roundWeights: { application: 1, technical: 1, behavioral: 2 }, adjustReaders: false }, applicants: [mk('x', 'behavioral'), mk('y', 'technical'), mk('w', 'technical', 'withdrawn')],
    assignments: [as('1', 'x', 'application', 'r1'), as('2', 'x', 'application', 'r2'), as('3', 'x', 'technical', 'r1'), as('4', 'x', 'behavioral', 'r1'), as('5', 'y', 'application', 'r1'), as('6', 'y', 'technical', 'r1', false)],
    scores: [['1', { a: 8, b: 8 }], ['2', { a: 6, b: 6 }], ['3', { t: 9 }], ['4', { h: 10 }], ['5', { a: 5, b: 5 }]].map(([assignmentId, scores]) => ({ assignmentId, scores, note: '' })) };
  const a = S.rankRound(s, 'application'), b = S.rankRound(s, 'behavioral'), t = S.rankRound(s, 'technical');
  ok('two readers are averaged', a[0].overall === 7 && a[0].gap === 2); ok('rounds combine by weight: (7+9+2×10)/4 = 9', b.length === 1 && b[0].overall === 9);
  s.applicants[0].singleRounds = []; ok('one interview score isn\'t enough unless a lead accepts it', S.rankRound(s, 'behavioral')[0].overall === undefined);
  ok('unfinished applicant has no rank; withdrawn one is left out', t.length === 2 && t[1].overall === undefined && t[1].rank === undefined); }
{ // Simulated season: known quality, one harsh and one lenient reader. Correction should recover both.
  const truth = {}, bias = { r1: -1.4, r2: 1.2, r3: 0, r4: .2, r5: 0, r6: 0 }; apps(120).forEach(a => truth[a] = 5.5 + 1.5 * gauss());
  const N = 200; let plain = 0, adj = 0, err = 0;
  for (let i = 0; i < N; i++) { apps(120).forEach(a => truth[a] = 5.5 + 1.5 * gauss()); const plan = S.planReads(apps(120), revs, { random: rnd });
    const reads = plan.map(x => ({ ...x, total: truth[x.applicantId] + bias[x.reviewerId] + .9 * gauss() })), e = S.readerEffects(reads);
    err = Math.max(err, 0); err += Math.abs(e.get('r1') - (-1.4)) / N;
    const top = f => new Set(apps(120).map(a => { const rs = reads.filter(r => r.applicantId === a); return [a, rs.reduce((t, r) => t + r.total - f(r), 0) / rs.length]; }).sort((x, y) => y[1] - x[1]).slice(0, 48).map(x => x[0]));
    const best = new Set(apps(120).sort((x, y) => truth[y] - truth[x]).slice(0, 48)), hit = s => [...s].filter(x => best.has(x)).length;
    plain += hit(top(() => 0)) / N; adj += hit(top(r => e.get(r.reviewerId))) / N; }
  ok('harsh reader is detected (about −1.4)', err < .4, 'avg error ' + err.toFixed(2)); ok('correcting for readers picks more of the true top 48', adj > plain, `plain ${plain.toFixed(1)}, corrected ${adj.toFixed(1)} of 48`); }
process.exit(bad ? 1 : 0);
