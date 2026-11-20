import { describe, expect, it } from 'vitest';
import { cutoffDate, loadStatus, phnomPenhNow } from './loadStatus';

describe('cutoffDate', () => {
  it('is the Friday before the ETD day', () => {
    expect(cutoffDate('2026-11-10')).toBe('2026-11-06'); // Tue → Fri 6
    expect(cutoffDate('2026-11-09')).toBe('2026-11-06'); // Mon → Fri 6
    expect(cutoffDate('2026-11-14')).toBe('2026-11-13'); // Sat → Fri 13
    expect(cutoffDate('2026-11-13')).toBe('2026-11-06'); // Fri → the Friday before
  });
});

describe('phnomPenhNow', () => {
  it('reads the date and hour in Phnom Penh (UTC+7)', () => {
    expect(phnomPenhNow(new Date('2026-11-20T18:30:00Z'))).toEqual({ date: '2026-11-21', hour: 1 });
  });
});

describe('loadStatus', () => {
  const now = { date: '2026-11-04', hour: 9 }; // Wed; ETD Tue 10 Nov → cut-off Fri 6 Nov
  const row = { etd: '2026-11-10', loadingDate: null, sealVerifiedAt: null };

  it('counts down to the cut-off', () => {
    const s = loadStatus(row, now);
    expect(s).toMatchObject({ state: 'due', cutoff: '2026-11-06', daysLeft: 2 });
  });
  it('is missed after Friday noon, not before', () => {
    expect(loadStatus(row, { date: '2026-11-06', hour: 11 }).state).toBe('due');
    expect(loadStatus(row, { date: '2026-11-06', hour: 12 }).state).toBe('missed');
    expect(loadStatus(row, { date: '2026-11-07', hour: 8 }).state).toBe('missed');
  });
  it('flags a loading date after the cut-off', () => {
    expect(loadStatus({ ...row, loadingDate: '2026-11-07' }, now).state).toBe('late-plan');
    expect(loadStatus({ ...row, loadingDate: '2026-11-06' }, now)).toMatchObject({
      state: 'due',
      onCutoffDay: true,
    });
  });
  it('waits for the broker once loaded', () => {
    const loaded = { ...row, loadingDate: '2026-11-03' };
    expect(loadStatus(loaded, now).state).toBe('verify');
    expect(loadStatus({ ...loaded, sealVerifiedAt: '2026-11-03T05:00:00Z' }, now).state).toBe(
      'done',
    );
  });
  it('separates scheduled, unscheduled and no ETD', () => {
    const far = { ...row, etd: '2026-11-24' };
    expect(loadStatus(far, now).state).toBe('unscheduled');
    expect(loadStatus({ ...far, loadingDate: '2026-11-18' }, now).state).toBe('scheduled');
    expect(loadStatus({ ...row, etd: null }, now).state).toBe('no-etd');
  });
});
