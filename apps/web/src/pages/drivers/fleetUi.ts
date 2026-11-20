import { phnomPenhNow } from '../sealplans/loadStatus';

const DAY = 86_400_000;
const toDay = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
export const addDays = (iso: string, n: number) =>
  new Date(toDay(iso) + n * DAY).toISOString().slice(0, 10);
export const today = () => phnomPenhNow().date;

/** The Monday of the week holding `iso`. */
export function mondayOf(iso: string): string {
  const dow = new Date(toDay(iso)).getUTCDay(); // 0 Sun
  return addDays(iso, -((dow + 6) % 7));
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const weekday = (iso: string) => WEEKDAY[new Date(toDay(iso)).getUTCDay()]!;

/** Days until an expiry date (negative once expired). */
export const daysUntil = (iso: string) => Math.round((toDay(iso) - toDay(today())) / DAY);

/** An expiry's tone: expired, within 30 days, or fine. */
export function expiryTone(iso: string | null): 'exception' | 'pending' | undefined {
  if (!iso) return undefined;
  const d = daysUntil(iso);
  return d < 0 ? 'exception' : d <= 30 ? 'pending' : undefined;
}
export function expiryText(iso: string): string {
  const d = daysUntil(iso);
  if (d < 0) return `expired ${-d} day${d === -1 ? '' : 's'} ago`;
  if (d === 0) return 'expires today';
  return `in ${d} day${d === 1 ? '' : 's'}`;
}
