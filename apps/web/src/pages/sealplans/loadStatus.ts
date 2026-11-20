import type { SealPlanRow } from '@gs/shared';

/**
 * Loading follow-up for Seal Plans. A container must be loaded by its cut-off: the Friday
 * before its ETD, 12:00 noon Phnom Penh time. Dates are plain calendar days (YYYY-MM-DD).
 */
export const CUTOFF_HOUR = 12;

const DAY = 86_400_000;
const toDay = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const fromDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The Friday before the ETD day (ETD Mon 10 Nov → Fri 7 Nov; ETD Fri 14 Nov → Fri 7 Nov). */
export function cutoffDate(etd: string): string {
  const d = toDay(etd);
  const dow = new Date(d).getUTCDay(); // 0 Sun … 5 Fri
  const back = (dow - 5 + 7) % 7 || 7;
  return fromDay(d - back * DAY);
}

/** "Now" in Phnom Penh: its date and hour. */
export function phnomPenhNow(at = new Date()): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Phnom_Penh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

export type LoadState =
  /** Loaded and the broker has verified the seals: nothing left to do. */
  | 'done'
  /** Loaded (loading date reached), seals not verified yet. */
  | 'verify'
  /** Not loaded and the cut-off has passed. */
  | 'missed'
  /** Loading date set after the cut-off. */
  | 'late-plan'
  /** Not loaded, cut-off within 3 days (or today before noon). */
  | 'due'
  /** Loading date set, on or before the cut-off. */
  | 'scheduled'
  /** No loading date yet, cut-off more than 3 days away. */
  | 'unscheduled'
  /** No ETD: no cut-off to check against. */
  | 'no-etd';

export interface LoadStatus {
  state: LoadState;
  cutoff: string | null;
  /** Whole days from today to the cut-off day (negative once past). */
  daysLeft: number | null;
  loaded: boolean;
  verified: boolean;
  /** Loading falls on the cut-off Friday itself: it must be in before noon. */
  onCutoffDay: boolean;
}

export function loadStatus(
  r: Pick<SealPlanRow, 'etd' | 'loadingDate' | 'sealVerifiedAt'>,
  now = phnomPenhNow(),
): LoadStatus {
  const verified = !!r.sealVerifiedAt;
  const loaded = !!r.loadingDate && r.loadingDate <= now.date;
  const cutoff = r.etd ? cutoffDate(r.etd) : null;
  const daysLeft = cutoff ? Math.round((toDay(cutoff) - toDay(now.date)) / DAY) : null;
  const onCutoffDay = !!cutoff && r.loadingDate === cutoff;
  const base = { cutoff, daysLeft, loaded, verified, onCutoffDay };
  if (loaded) return { ...base, state: verified ? 'done' : 'verify' };
  if (!cutoff || daysLeft === null) return { ...base, state: 'no-etd' };
  const past = daysLeft < 0 || (daysLeft === 0 && now.hour >= CUTOFF_HOUR);
  if (past) return { ...base, state: 'missed' };
  if (r.loadingDate && r.loadingDate > cutoff) return { ...base, state: 'late-plan' };
  if (daysLeft <= 3) return { ...base, state: 'due' };
  return { ...base, state: r.loadingDate ? 'scheduled' : 'unscheduled' };
}

export const LOAD_LABEL: Record<LoadState, string> = {
  done: 'Loaded · verified',
  verify: 'Loaded · verify seals',
  missed: 'Missed cut-off',
  'late-plan': 'Loads after cut-off',
  due: 'Due soon',
  scheduled: 'Scheduled',
  unscheduled: 'Not scheduled',
  'no-etd': 'No ETD',
};

/** Follow-up order: the most urgent first. */
export const LOAD_ORDER: LoadState[] = [
  'missed',
  'late-plan',
  'due',
  'verify',
  'unscheduled',
  'scheduled',
  'no-etd',
  'done',
];

/** "in 3 days", "today", "2 days ago". */
export function relDays(n: number): string {
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}
