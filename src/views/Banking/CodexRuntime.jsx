/**
 * Runtime report for the Codex allocation worker: progress through what is in scope,
 * throughput, time left, and the recent batches (codex_allocation_status, migration 028).
 */
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { buildRuntime, formatDuration } from '../../utils/codexRuntime';

const PAGE = 10;
const STATES = {
  running: { label: 'Running', cls: 'on' },
  waiting: { label: 'Waiting', cls: 'wait' },
  done: { label: 'Up to date', cls: '' },
};

const clock = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const stamp = ms => {
  const date = new Date(ms);
  const today = new Date().toDateString() === date.toDateString();
  return today ? clock(ms) : `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${clock(ms)}`;
};
const seconds = value => (value == null ? '—' : value < 90 ? `${Math.round(value)}s` : `${(value / 60).toFixed(1)} min`);
const n = value => Number(value).toLocaleString();

export function CodexRuntime() {
  const { org } = useApp();
  const [status, setStatus] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const runtime = useMemo(() => (status ? buildRuntime(status, now) : null), [status, now]);
  const fast = runtime?.state === 'running';

  useEffect(() => {
    if (!org?.id || unavailable) return undefined;
    let live = true;
    async function load() {
      const { data, error } = await supabase.rpc('codex_allocation_status', { target_org: org.id });
      if (!live) return;
      if (error) {
        // Migration 028 not applied.
        if (error.code === 'PGRST202' || error.code === '42883') setUnavailable(true);
        return;
      }
      setStatus(data);
      setNow(Date.now());
    }
    load();
    const timer = setInterval(load, fast ? 15_000 : 60_000);
    return () => { live = false; clearInterval(timer); };
  }, [org?.id, unavailable, fast]);

  if (unavailable) return <p role="status" style={{ color: 'var(--stone)' }}>The runtime report isn't available on this database yet.</p>;
  if (!runtime) return <p role="status" style={{ color: 'var(--stone)' }}>Loading the runtime report…</p>;
  return <RuntimeCard runtime={runtime} />;
}

export function RuntimeCard({ runtime }) {
  const [page, setPage] = useState(0);
  const { state, remaining, inFlight, stalled, session, progress, perMinute, etaMinutes, avgSeconds, today, runs } = runtime;
  const pill = STATES[state];
  const pages = Math.max(1, Math.ceil(runs.length / PAGE));
  const current = Math.min(page, pages - 1);
  const first = current * PAGE;

  let headline;
  if (state === 'done') headline = runs.length ? 'Everything in scope is allocated' : 'Codex has not run yet';
  else if (state === 'running') headline = `${n(remaining)} left to allocate`;
  else headline = `${n(remaining)} waiting for Codex`;

  let sub;
  if (state === 'running') {
    sub = etaMinutes != null ? `About ${formatDuration(etaMinutes)} to go at the current pace.` : 'Working on the first batches.';
  } else if (state === 'waiting') {
    sub = runtime.last
      ? `No batch since ${stamp(runtime.last.finished)}. The worker may be paused for the Codex usage limit, or offline.`
      : 'The worker has not saved a batch yet. Check that it is running.';
  } else {
    sub = runtime.last ? `Last batch saved ${stamp(runtime.last.finished)}.` : 'Turn the agent on in Agent settings, or run it on uncategorised transactions there.';
  }

  return (
    <div className="acr">
      <section className="card acr-sec crt" aria-labelledby="crt-title">
        <div className="crt-head">
          <div>
            <div className="crt-title-row">
              <h3 id="crt-title">Runtime</h3>
              <span className={`crt-status ${pill.cls}`}><i />{pill.label}</span>
            </div>
            <div className="crt-headline">{headline}</div>
            <div className="acr-note">{sub}</div>
          </div>
          {session.batches > 0 && (
            <div className="crt-session">
              <b>{n(session.done)}</b>
              <span>done this session · since {stamp(session.start)}</span>
            </div>
          )}
        </div>

        {(session.done > 0 || remaining > 0) && (
          <div className="crt-progress" role="progressbar" aria-label="Progress through transactions in scope"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <i style={{ width: `${Math.max(progress * 100, progress ? 1 : 0)}%` }} />
          </div>
        )}

        <div className="crt-stats">
          <div><b>{n(remaining)}</b><span>Remaining{inFlight ? ` · ${n(inFlight)} in progress` : ''}</span></div>
          <div><b>{perMinute != null ? `${n(Math.round(perMinute))}/min` : '—'}</b><span>Throughput · last 15 min</span></div>
          <div><b>{state === 'done' ? '—' : formatDuration(etaMinutes)}</b><span>Time left</span></div>
          <div><b>{seconds(avgSeconds)}</b><span>Average batch</span></div>
          <div><b>{n(today.reviewed)}</b><span>Reviewed · 24 h ({n(today.batches)} batch{today.batches === 1 ? '' : 'es'})</span></div>
        </div>

        {today.reviewed > 0 && (
          <div className="acr-legend crt-legend">
            <span><i className="rule" /><b>{n(today.rule)}</b> by saved rule</span>
            <span><i className="codex" /><b>{n(today.codex)}</b> by Codex</span>
            <span><i className="flag" /><b>{n(today.flagged)}</b> flagged</span>
            {today.suggested > 0 && <span><b>{n(today.suggested)}</b> left as suggestions</span>}
            {today.newAccounts > 0 && <span><b>{n(today.newAccounts)}</b> new accounts suggested</span>}
          </div>
        )}

        {stalled > 0 && (
          <p className="crt-warn" role="status">
            {n(stalled)} transaction{stalled === 1 ? ' is' : 's are'} from a batch that did not finish. They go back in the queue automatically.
          </p>
        )}

        {runs.length > 0 && (
          <>
            <div className="crt-table" role="table" aria-label="Recent batches">
              <div className="crt-tr crt-th" role="row">
                <span role="columnheader">Saved</span>
                <span role="columnheader">Took</span>
                <span role="columnheader">Batch</span>
                <span role="columnheader">Rule</span>
                <span role="columnheader">Codex</span>
                <span role="columnheader">Flagged</span>
                <span role="columnheader">New accts</span>
                <span role="columnheader">Quality</span>
              </div>
              {runs.slice(first, first + PAGE).map(run => (
                <div key={run.id} className="crt-tr" role="row">
                  <span role="cell">{stamp(run.finished)}</span>
                  <span role="cell">{seconds(run.seconds)}</span>
                  <span role="cell">{n(run.reviewed)}</span>
                  <span role="cell">{n(run.by_rule)}</span>
                  <span role="cell">{n(run.by_codex)}</span>
                  <span role="cell">{n(run.flagged)}</span>
                  <span role="cell">{run.new_accounts ? n(run.new_accounts) : '—'}</span>
                  <span role="cell" className="crt-q">{run.quality ?? '—'}</span>
                </div>
              ))}
            </div>
            {pages > 1 && (
              <div className="acr-pager">
                <span>{first + 1}–{Math.min(first + PAGE, runs.length)} of {runs.length} batches</span>
                <button className="acr-btn acr-btn-sm" disabled={current === 0} onClick={() => setPage(current - 1)}>‹ Previous</button>
                <span className="acr-pager-n">Page {current + 1} of {pages}</span>
                <button className="acr-btn acr-btn-sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next ›</button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
