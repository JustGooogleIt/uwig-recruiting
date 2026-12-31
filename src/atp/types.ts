// ATP admissions types. Field names are the camelCase form of the atp_* columns.
export type Round = 'application' | 'technical' | 'behavioral';
export type CycleRound = Round | 'done';
export const ROUNDS: Round[] = ['application', 'technical', 'behavioral'];
export const ROUND_LABEL: Record<CycleRound, string> = { application: 'Application', technical: 'Technical interview', behavioral: 'Behavioral interview', done: 'Class chosen' };

export interface Question { id: string; label: string; help?: string; maxWords: number; required: boolean; criterion?: string }
/** anchors describe scores 1–2, 3–4, 5–6, 7–8 and 9–10. */
export interface Criterion { key: string; label: string; hint: string; weight: number; anchors: string[]; prompts?: string[] }
export type Rubric = Record<Round, Criterion[]>;
export type Scores = Record<string, number>;

export interface Cycle {
  id: string; name: string; opensAt: string; closesAt: string; published: boolean; round: CycleRound; targetSize: number;
  reviewerIds: string[]; leadIds: string[]; released: boolean; questions: Question[]; rubric: Rubric; roundWeights: Record<Round, number>; adjustReaders: boolean;
  bookingUrl?: string; emails: Record<string, { subject: string; body: string }>; createdAt: string;
}
export interface Applicant {
  id: string; cycleId: string; name: string; email: string; classYear?: number; major?: string; source: 'form' | 'import';
  round: Round; outcome: 'active' | 'rejected' | 'withdrawn' | 'accepted'; technicalAt?: string; behavioralAt?: string; submittedAt: string;
  /** Interview rounds where a lead accepted one interviewer's score. */
  singleRounds: Round[];
}
/** Loaded one applicant at a time so the list stays light. */
export interface ApplicantDetail { answers: Record<string, string>; linkedin?: string; resumePath?: string; resumeUrl?: string }
export interface Assignment { id: string; applicantId: string; round: Round; reviewerId: string; practice: boolean; recused: boolean; submittedAt?: string }
export interface ScoreRow { assignmentId: string; scores: Scores; note: string }
export interface NoteFile { id: string; assignmentId: string; path: string; name: string; size: number }
export interface Decision { id: string; applicantId: string; round: Round; decision: 'advance' | 'reject' | 'accept' | 'withdraw' | 'reinstate'; score?: number; rank?: number; reason?: string; decidedBy?: string; createdAt: string; notifiedAt?: string }
export interface Snapshot { cycles: Cycle[]; cycle?: Cycle; applicants: Applicant[]; assignments: Assignment[]; scores: ScoreRow[]; files: NoteFile[]; decisions: Decision[] }

export interface OpenCycle { id: string; name: string; opensAt: string; closesAt: string; questions: Question[]; accepting: boolean; domain: string }
export interface MyApplication { name: string; classYear: number; major: string; linkedin?: string; answers: Record<string, string>; hasResume: boolean; submittedAt: string; updatedAt: string }
export interface SubmitPayload { name: string; classYear: string; major: string; linkedin: string; answers: Record<string, string> }
export interface PlanPair { applicantId: string; reviewerId: string; practice: boolean }
