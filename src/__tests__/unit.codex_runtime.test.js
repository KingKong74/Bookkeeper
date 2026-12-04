import { describe, it, expect } from 'vitest';
import { buildRuntime, formatDuration } from '../utils/codexRuntime';

const NOW = Date.parse('2026-12-04T06:00:00Z');
const at = minutesAgo => new Date(NOW - minutesAgo * 60_000).toISOString();
const run = (id, startedAgo, finishedAgo, extra = {}) => ({
  id, started_at: startedAgo == null ? null : at(startedAgo), finished_at: at(finishedAgo),
  reviewed: 48, by_rule: 8, by_codex: 30, flagged: 10, suggested: 0, new_accounts: 2, quality: 'fast', ...extra,
});

describe('buildRuntime', () => {
  it('measures throughput, time left and batch time from recent runs', () => {
    const r = buildRuntime({ remaining: 480, inFlight: 144, stalled: 0, runs: [
      run(1, 10, 9), run(2, 9, 8), run(3, 2, 1), run(4, 2, 0),
    ] }, NOW);
    expect(r.state).toBe('running');
    // 192 reviewed between 10 and 0 minutes ago.
    expect(r.perMinute).toBeCloseTo(19.2);
    expect(r.etaMinutes).toBeCloseTo(25);
    expect(r.avgSeconds).toBeCloseTo(75);
    expect(r.today).toMatchObject({ batches: 4, reviewed: 192, rule: 32, codex: 120, flagged: 40, newAccounts: 8 });
    expect(r.runs[0].id).toBe(4);
  });

  it('keeps a session together across a usage-limit pause but not across days', () => {
    const r = buildRuntime({ remaining: 100, inFlight: 0, runs: [
      run(1, 3 * 24 * 60, 3 * 24 * 60 - 1), run(2, 125, 124), run(3, 6, 5),
    ] }, NOW);
    expect(r.session).toMatchObject({ done: 96, batches: 2 });
    expect(r.session.start).toBe(NOW - 125 * 60_000);
    expect(r.progress).toBeCloseTo(96 / 196);
  });

  it('is waiting when work remains but nothing has saved lately', () => {
    const r = buildRuntime({ remaining: 50, inFlight: 0, stalled: 48, runs: [run(1, 61, 60)] }, NOW);
    expect(r.state).toBe('waiting');
    expect(r.perMinute).toBeNull();
    expect(r.etaMinutes).toBeNull();
    expect(r.stalled).toBe(48);
  });

  it('is up to date with nothing left, and copes with no runs or missing claim times', () => {
    expect(buildRuntime({ remaining: 0, inFlight: 0, runs: [] }, NOW)).toMatchObject({ state: 'done', avgSeconds: null, perMinute: null, progress: 1 });
    const r = buildRuntime({ remaining: 0, inFlight: 0, runs: [run(1, null, 2)] }, NOW);
    expect(r.runs[0].seconds).toBeNull();
    expect(r.avgSeconds).toBeNull();
    expect(r.perMinute).toBe(48); // a single save with no claim time counts as one minute
  });
});

describe('formatDuration', () => {
  it('reads naturally', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(0.4)).toBe('under a minute');
    expect(formatDuration(14.6)).toBe('15 min');
    expect(formatDuration(60)).toBe('1 h');
    expect(formatDuration(135)).toBe('2 h 15 min');
  });
});
