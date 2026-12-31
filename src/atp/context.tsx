import React from 'react';
import type { AtpApi } from './api';
import type { Applicant, Cycle, Snapshot } from './types';
import { useApp } from '../app/store';

interface AtpCtx {
  /** Leads run the cycle; other exec only read and score. The database enforces the same rule. */
  lead: boolean; api: AtpApi; snap: Snapshot; cycle: Cycle; busy: boolean;
  /** Run a server change, reload, and toast on failure. Resolves true on success. */
  run: (work: () => Promise<unknown>, done?: string) => Promise<boolean>;
  refresh: (cycleId?: string) => Promise<void>;
  open: (applicantId: string) => void; tab: string; setTab: (t: string) => void;
}
export const AtpContext = React.createContext<AtpCtx>(null as unknown as AtpCtx);
export const useAtp = () => React.useContext(AtpContext);
export function useNames() {
  const { db } = useApp();
  return React.useCallback((id?: string) => db.members.find(m => m.id === id)?.name ?? 'Former exec', [db.members]);
}
export const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? n;
export const byline = (a: Applicant) => [a.major, a.classYear ? `’${String(a.classYear).slice(2)}` : ''].filter(Boolean).join(' ');
export const fmt1 = (n?: number) => n === undefined ? '–' : n.toFixed(2);
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
