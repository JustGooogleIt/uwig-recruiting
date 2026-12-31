// Data access for ATP admissions. Kept apart from app/sync.ts: applicants' data loads only when exec open the page.
import { fromRow, supabase, toRow } from '../app/sync';
import type { ApplicantDetail, Approval, Comment, Cycle, NoteFile, PlanPair, Round, Scores, SetupSection, Snapshot } from './types';

export type CycleInput = Partial<Omit<Cycle, 'id' | 'round' | 'released' | 'rev' | 'createdAt'>>;
export interface ImportRow { name: string; email: string; classYear?: string; major?: string; linkedin?: string; resumeUrl?: string; answers: Record<string, string> }
export interface AtpApi {
  demo?: boolean;
  load(cycleId?: string): Promise<Snapshot>;
  detail(applicantId: string): Promise<ApplicantDetail>;
  /** Temporary link to an applicant's PDF. */
  applicantFile(path: string): Promise<string | undefined>;
  resumeLink(d: ApplicantDetail): Promise<string | undefined>;
  createCycle(c: CycleInput): Promise<string>;
  /** With `rev`, saves only if nobody else changed the setup since that version. */
  updateCycle(id: string, c: CycleInput, rev?: number): Promise<void>;
  comment(cycleId: string, section: SetupSection, body: string): Promise<void>;
  resolveComment(id: string, resolved: boolean): Promise<void>;
  approve(cycleId: string, memberId: string, rev: number | null): Promise<void>;
  deleteCycle(id: string): Promise<void>;
  importRows(cycleId: string, rows: ImportRow[]): Promise<number>;
  assign(cycleId: string, pairs: PlanPair[]): Promise<void>;
  swap(assignmentId: string, reviewerId: string): Promise<void>;
  clearPlan(cycleId: string): Promise<void>;
  release(cycleId: string): Promise<void>;
  saveScore(assignmentId: string, scores: Scores, note: string, submit: boolean): Promise<void>;
  reassign(assignmentId: string): Promise<void>;
  addReader(applicantId: string): Promise<void>;
  /** "I'm interviewing this person." Resolves to the score to fill in. */
  startInterview(applicantId: string): Promise<string>;
  dropInterview(assignmentId: string): Promise<void>;
  acceptSingle(applicantId: string): Promise<void>;
  addFile(assignmentId: string, file: File): Promise<void>;
  removeFile(f: NoteFile): Promise<void>;
  fileLinks(files: NoteFile[]): Promise<Record<string, string>>;
  finalize(cycleId: string, round: Round, advance: string[], snapshot: Record<string, { score?: number; rank?: number; reason?: string }>): Promise<void>;
  reopen(cycleId: string): Promise<void>;
  setOutcome(applicantId: string, outcome: 'active' | 'withdrawn' | 'accepted', why: string): Promise<void>;
  setInterview(applicantId: string, round: 'technical' | 'behavioral', at: string | null): Promise<void>;
  markNotified(decisionIds: string[]): Promise<void>;
}

const BUCKET = 'atp-resumes';
export const NOTE_TYPES: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', txt: 'text/plain', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
export const NOTE_MAX = 5 * 1024 * 1024;
const NOTES = 'atp-notes';
const LIST_COLS = 'single_rounds,id,cycle_id,name,email,class_year,major,source,round,outcome,technical_at,behavioral_at,submitted_at';
type Res = { data: unknown; error: { message: string } | null };
function must<T>(r: Res): T {
  if (r.error) throw new Error(/row-level security|permission denied/.test(r.error.message) ? 'You do not have permission to do that.' : r.error.message);
  return r.data as T;
}
type Raw = Record<string, unknown>;
/** Reads every page; PostgREST returns at most 1,000 rows at a time. */
async function all<T>(q: (from: number, to: number) => PromiseLike<Res>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) { const page = must<Raw[]>(await q(from, from + 999)); out.push(...page.map(r => fromRow(r) as T)); if (page.length < 1000) return out; }
}
const rpc = async (fn: string, args: Raw) => must<unknown>(await supabase.rpc(fn, args));

export const supabaseApi: AtpApi & { waiting(meId: string): Promise<number> } = {
  /** Released applicants this exec still has to score. */
  async waiting(meId) {
    const { data: c } = await supabase.from('atp_cycles').select('id,round').eq('released', true).neq('round', 'done').order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!c) return 0;
    const { count } = await supabase.from('atp_assignments').select('id,atp_applicants!inner(cycle_id,outcome)', { count: 'exact', head: true }).eq('reviewer_id', meId).eq('round', c.round as string).eq('recused', false).is('submitted_at', null).eq('atp_applicants.cycle_id', c.id as string).eq('atp_applicants.outcome', 'active');
    return count ?? 0;
  },
  async load(cycleId) {
    const cycles = await all<Cycle>((a, b) => supabase.from('atp_cycles').select('*').order('created_at', { ascending: false }).range(a, b));
    const cycle = cycles.find(c => c.id === cycleId) ?? cycles[0];
    if (!cycle) return { cycles, applicants: [], assignments: [], scores: [], files: [], decisions: [], comments: [], approvals: [] };
    const [applicants, assignments, scores, files, decisions, comments, approvals] = await Promise.all([
      all<Snapshot['applicants'][0]>((a, b) => supabase.from('atp_applicants').select(LIST_COLS).eq('cycle_id', cycle.id).order('id').range(a, b)),
      all<Snapshot['assignments'][0]>((a, b) => supabase.from('atp_assignments').select('id,applicant_id,round,reviewer_id,practice,recused,submitted_at,atp_applicants!inner(cycle_id)').eq('atp_applicants.cycle_id', cycle.id).order('id').range(a, b)),
      all<Snapshot['scores'][0]>((a, b) => supabase.from('atp_scores').select('assignment_id,scores,note,atp_assignments!inner(atp_applicants!inner(cycle_id))').eq('atp_assignments.atp_applicants.cycle_id', cycle.id).order('assignment_id').range(a, b)),
      all<NoteFile>((a, b) => supabase.from('atp_files').select('id,assignment_id,path,name,size,atp_assignments!inner(atp_applicants!inner(cycle_id))').eq('atp_assignments.atp_applicants.cycle_id', cycle.id).order('id').range(a, b)),
      all<Snapshot['decisions'][0]>((a, b) => supabase.from('atp_decisions').select('*').eq('cycle_id', cycle.id).order('id').range(a, b)),
      all<Comment>((a, b) => supabase.from('atp_comments').select('id,section,body,author_id,resolved,created_at').eq('cycle_id', cycle.id).order('created_at').range(a, b)),
      all<Approval>((a, b) => supabase.from('atp_approvals').select('member_id,rev').eq('cycle_id', cycle.id).order('member_id').range(a, b)),
    ]);
    return { cycles, cycle, applicants, assignments, scores, files, decisions, comments, approvals };
  },
  async detail(id) { return fromRow(must<Raw>(await supabase.from('atp_applicants').select('answers,linkedin,resume_path,resume_url').eq('id', id).single())) as unknown as ApplicantDetail; },
  async applicantFile(path) { return must<{ signedUrl: string }>(await supabase.storage.from(BUCKET).createSignedUrl(path, 3600)).signedUrl; },
  async resumeLink(d) {
    return d.resumePath ? this.applicantFile(d.resumePath) : d.resumeUrl;
  },
  async createCycle(c) { const id = crypto.randomUUID(); must(await supabase.from('atp_cycles').insert({ id, ...toRow(c as Raw) })); return id; },
  async updateCycle(id, c, rev) {
    let q = supabase.from('atp_cycles').update(toRow(c as Raw)).eq('id', id); if (rev !== undefined) q = q.eq('rev', rev);
    if (!must<Raw[]>(await q.select('id')).length) throw new Error(rev === undefined ? 'You do not have permission to do that.' : 'Someone else saved the setup while you were editing. Their changes are in now and yours are kept, so check and save again.');
  },
  async comment(cycle_id, section, body) { must(await supabase.from('atp_comments').insert({ id: crypto.randomUUID(), cycle_id, section, body })); },
  async resolveComment(id, resolved) { must(await supabase.from('atp_comments').update({ resolved }).eq('id', id)); },
  async approve(cycle_id, member_id, rev) { must(rev === null ? await supabase.from('atp_approvals').delete().eq('cycle_id', cycle_id).eq('member_id', member_id) : await supabase.from('atp_approvals').upsert({ cycle_id, member_id, rev })); },
  async deleteCycle(id) {
    // Files first: once the rows are gone, nothing records which files belonged to this cycle.
    const f = await rpc('atp_begin_delete', { cycle: id }) as { resumes: string[]; notes: string[] };
    for (const [bucket, paths] of [[BUCKET, f.resumes], [NOTES, f.notes]] as const) for (let i = 0; i < paths.length; i += 100) must(await supabase.storage.from(bucket).remove(paths.slice(i, i + 100)));
    must(await supabase.from('atp_cycles').delete().eq('id', id));
  },
  async importRows(cycle, rows) { return await rpc('atp_import', { cycle, rows }) as number; },
  async assign(cycle, pairs) { await rpc('atp_assign', { cycle, pairs }); },
  async swap(assignment, new_reviewer) { await rpc('atp_swap', { assignment, new_reviewer }); },
  async clearPlan(cycle) { await rpc('atp_clear_plan', { cycle }); },
  async release(cycle) { await rpc('atp_release', { cycle }); },
  async saveScore(assignment, new_scores, new_note, submit) { await rpc('atp_save_score', { assignment, new_scores, new_note, submit }); },
  async reassign(assignment) { await rpc('atp_reassign', { assignment }); },
  async addReader(applicant) { await rpc('atp_add_reader', { applicant }); },
  async startInterview(applicant) { return await rpc('atp_start_interview', { applicant }) as string; },
  async dropInterview(assignment) {
    const files = must<{ path: string }[]>(await supabase.from('atp_files').select('path').eq('assignment_id', assignment));
    if (files.length) await supabase.storage.from(NOTES).remove(files.map(f => f.path));   // leads can't see someone else's; those go with the cycle
    await rpc('atp_drop_interview', { assignment });
  },
  async acceptSingle(applicant) { await rpc('atp_accept_single', { applicant }); },
  async addFile(assignment_id, file) {
    const ext = file.name.split('.').pop()!.toLowerCase(), id = crypto.randomUUID(), path = `${assignment_id}/${id}.${ext}`;
    must(await supabase.storage.from(NOTES).upload(path, file, { contentType: NOTE_TYPES[ext] }));
    must(await supabase.from('atp_files').insert({ id, assignment_id, path, name: file.name.slice(-200), size: file.size }));
  },
  async removeFile(f) { must(await supabase.storage.from(NOTES).remove([f.path])); must(await supabase.from('atp_files').delete().eq('id', f.id)); },
  async fileLinks(files) {
    if (!files.length) return {};
    const out = must<{ path: string | null; signedUrl: string }[]>(await supabase.storage.from(NOTES).createSignedUrls(files.map(f => f.path), 3600));
    return Object.fromEntries(out.filter(x => x.path && x.signedUrl).map(x => [x.path!, x.signedUrl]));
  },
  async finalize(cycle, rnd, advance, snapshot) { await rpc('atp_finalize', { cycle, rnd, advance, snapshot }); },
  async reopen(cycle) { await rpc('atp_reopen', { cycle }); },
  async setOutcome(applicant, new_outcome, why) { await rpc('atp_set_outcome', { applicant, new_outcome, why }); },
  async setInterview(id, round, at) { must(await supabase.from('atp_applicants').update({ [`${round}_at`]: at }).eq('id', id)); },
  async markNotified(decision_ids) { await rpc('atp_mark_notified', { decision_ids }); },
};
