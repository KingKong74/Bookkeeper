// Turns codex_allocation_status (migration 028) into the Auto-categorise runtime report.

const MIN = 60_000;
// Runs closer together than this belong to one session, so a usage-limit pause (up to a few
// hours) does not start a new one.
export const SESSION_GAP = 6 * 60 * MIN;
const RATE_WINDOW = 15 * MIN;

const time = value => (value ? new Date(value).getTime() : null);

export function buildRuntime(status, now = Date.now()) {
  const runs = (status?.runs ?? []).map(run => {
    const finished = time(run.finished_at);
    const started = time(run.started_at);
    return { ...run, finished, started, seconds: started != null ? Math.max(0, (finished - started) / 1000) : null };
  }).sort((a, b) => b.finished - a.finished);
  const remaining = Number(status?.remaining ?? 0);
  const inFlight = Number(status?.inFlight ?? 0);
  const stalled = Number(status?.stalled ?? 0);
  const last = runs[0] ?? null;

  // The current session: back from the newest run until a long gap.
  const session = [];
  for (const run of runs) {
    const previous = session[session.length - 1];
    if (previous && (previous.started ?? previous.finished) - run.finished > SESSION_GAP) break;
    session.push(run);
  }
  const sessionDone = session.reduce((sum, run) => sum + run.reviewed, 0);
  const sessionStart = session.length ? Math.min(...session.map(run => run.started ?? run.finished)) : null;

  // Throughput over the last 15 minutes of saved batches.
  const recent = runs.filter(run => now - run.finished <= RATE_WINDOW);
  let perMinute = null;
  if (recent.length) {
    const from = Math.min(...recent.map(run => run.started ?? run.finished));
    const to = Math.max(...recent.map(run => run.finished));
    const minutes = Math.max(1, (to - from) / MIN);
    perMinute = recent.reduce((sum, run) => sum + run.reviewed, 0) / minutes;
  }
  // In-flight transactions are still counted in remaining.
  const etaMinutes = remaining && perMinute ? remaining / perMinute : null;

  const timed = runs.filter(run => run.seconds != null).slice(0, 20);
  const avgSeconds = timed.length ? timed.reduce((sum, run) => sum + run.seconds, 0) / timed.length : null;

  const day = runs.filter(run => now - run.finished <= 24 * 60 * MIN);
  const sum = key => day.reduce((total, run) => total + (run[key] ?? 0), 0);
  const today = {
    batches: day.length, reviewed: sum('reviewed'), rule: sum('by_rule'), codex: sum('by_codex'),
    flagged: sum('flagged'), suggested: sum('suggested'), newAccounts: sum('new_accounts'),
  };

  const active = inFlight > 0 || (last && now - last.finished < 3 * MIN);
  const state = remaining === 0 && inFlight === 0 ? 'done' : active ? 'running' : 'waiting';
  const progress = remaining + sessionDone ? sessionDone / (remaining + sessionDone) : 1;

  return {
    runs, last, state, remaining, inFlight, stalled, queued: Number(status?.queued ?? 0),
    session: { done: sessionDone, start: sessionStart, batches: session.length }, progress,
    perMinute, etaMinutes, avgSeconds, today,
  };
}

export function formatDuration(minutes) {
  if (minutes == null || !Number.isFinite(minutes)) return '—';
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes - hours * 60);
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
