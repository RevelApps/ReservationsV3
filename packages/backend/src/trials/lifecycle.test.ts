import { describe, expect, it } from 'vitest';
import { type OpenTrial, trialLifecycleFromEnv, trialStep } from './lifecycle.ts';

// Block B28b (decisions B5, B9; DR-83): the pure decision of the hourly sweep.
const DAY = 86_400_000;
const start = Date.parse('2026-12-01T10:00:00Z');
const at = (days: number, ms = 0) => new Date(start + days * DAY + ms);
const trial = (overrides: Partial<OpenTrial> = {}): OpenTrial => ({
  state: 'trial',
  trialEndsAt: at(30),
  graceEndsAt: at(37),
  deletionDueAt: at(127),
  notices: {},
  ...overrides,
});

describe('trialStep', () => {
  it('does nothing early in the trial', () => {
    expect(trialStep(trial(), at(10), false)).toEqual({ skipped: [] });
  });

  it('warns once, 7 days before the trial ends', () => {
    expect(trialStep(trial(), at(23, -1), false)).toEqual({ skipped: [] });
    expect(trialStep(trial(), at(23), false)).toEqual({ notice: 'trial_ending', skipped: [] });
    expect(trialStep(trial({ notices: { trial_ending: 'x' } }), at(25), false)).toEqual({ skipped: [] });
  });

  it('moves to grace at the trial end, to read-only at the grace end, to deletion-due at the date', () => {
    const sent = { trial_ending: 'x' };
    expect(trialStep(trial({ notices: sent }), at(30), false)).toEqual({
      state: 'grace',
      notice: 'grace_started',
      skipped: [],
    });
    const grace = trial({ state: 'grace', notices: { ...sent, grace_started: 'x' } });
    expect(trialStep(grace, at(37, -1), false)).toEqual({ skipped: [] });
    expect(trialStep(grace, at(37), false)).toEqual({ state: 'read_only', notice: 'read_only_started', skipped: [] });
    const readOnly = trial({ state: 'read_only', notices: { ...sent, grace_started: 'x', read_only_started: 'x' } });
    expect(trialStep(readOnly, at(127), false)).toEqual({ state: 'deletion_scheduled', skipped: [] });
    // While deletion is off, a deletion-due trial stays there and nothing more is sent.
    expect(trialStep({ ...readOnly, state: 'deletion_scheduled' }, at(400), false)).toEqual({ skipped: [] });
  });

  it('a sweep that was down catches up in one step and sends only the latest notice', () => {
    expect(trialStep(trial(), at(40), false)).toEqual({
      state: 'read_only',
      notice: 'read_only_started',
      skipped: ['trial_ending', 'grace_started'],
    });
  });

  it('sends the deletion notices 30 and 7 days before, only while deletion is switched on', () => {
    const readOnly = trial({
      state: 'read_only',
      notices: { trial_ending: 'x', grace_started: 'x', read_only_started: 'x' },
    });
    expect(trialStep(readOnly, at(97), false)).toEqual({ skipped: [] });
    expect(trialStep(readOnly, at(97, -1), true)).toEqual({ skipped: [] });
    expect(trialStep(readOnly, at(97), true)).toEqual({ notice: 'deletion_30', skipped: [] });
    const thirty = { ...readOnly, notices: { ...readOnly.notices, deletion_30: 'x' } };
    expect(trialStep(thirty, at(119), true)).toEqual({ skipped: [] });
    expect(trialStep(thirty, at(120), true)).toEqual({ notice: 'deletion_7', skipped: [] });
    // Switched on late: only the 7-day notice, the 30-day one is recorded as skipped.
    expect(trialStep(readOnly, at(121), true)).toEqual({ notice: 'deletion_7', skipped: ['deletion_30'] });
    // At the date itself no deletion notice is sent any more.
    expect(trialStep(readOnly, at(127), true)).toEqual({ state: 'deletion_scheduled', skipped: [] });
  });

  it('the switches are off unless exactly `on`', () => {
    expect(trialLifecycleFromEnv({})).toEqual({ delete: false, purgeRegistrations: false });
    expect(trialLifecycleFromEnv({ TRIAL_DELETION: 'true', REGISTRATION_PURGE: '1' })).toEqual({
      delete: false,
      purgeRegistrations: false,
    });
    expect(trialLifecycleFromEnv({ TRIAL_DELETION: 'on', REGISTRATION_PURGE: 'on' })).toEqual({
      delete: true,
      purgeRegistrations: true,
    });
  });
});
