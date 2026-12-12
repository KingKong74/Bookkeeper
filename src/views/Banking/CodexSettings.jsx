/**
 * The Codex allocation agent, configured like an agent: what it is told (instructions and facts),
 * how much it may do on its own (autonomy and a confidence threshold), what it works on (scope),
 * and what it can use (saved rules, past allocations, rule proposals). Stored in
 * organisations.settings.codexAllocation; the worker receives it through get_codex_allocation_batch
 * (migration 024). "Run now" queues recent uncategorised transactions for the next run.
 */
import { isOpenFlag } from '../../utils/codexReport';
import { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { supabase, updateOrgSetting } from '../../lib/supabase';

const RUN_LIMIT = 48;
const DEFAULTS = { enabled: false, autoApply: true, matchTransfers: false, instructions: '', facts: [], minConfidence: 0, proposeRules: true, quality: 'fast' };
const QUALITY = [
  ['fast', 'Fast', 'Light reasoning. Right for most bank feeds.'],
  ['balanced', 'Balanced', 'Thinks more. Slower, for trickier books.'],
  ['thorough', 'Thorough', 'Thinks hardest. Slowest, uses the most Codex usage.'],
];

const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Brisbane', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
const stamp = iso => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const normalise = config => {
  const draft = { ...DEFAULTS, startOn: today(), ...config };
  return { ...draft, facts: Array.isArray(draft.facts) ? draft.facts : [], minConfidence: Number(draft.minConfidence) || 0 };
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function Switch({ checked, onChange, label }) {
  return (
    <label className="cxa-switch">
      <input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.target.checked)} />
      <span aria-hidden="true" />
      <span className="cxa-sr">{label}</span>
    </label>
  );
}

export function CodexSettings({ onNavigate, rows = [], onRemember }) {
  const { org, orgSettings, setOrgSettings, rules, txns, catMap, toast } = useApp();
  const saved = useMemo(() => normalise(orgSettings?.codexAllocation), [orgSettings?.codexAllocation]);
  const [draft, setDraft] = useState(saved);
  const [fact, setFact] = useState('');
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [now] = useState(() => Date.now());
  const [showAllLearned, setShowAllLearned] = useState(false);
  const dirty = !same(draft, saved);
  const learned = useMemo(() => rows.filter(row => row.corrected_to)
    .sort((a, b) => String(b.corrected_at).localeCompare(String(a.corrected_at))), [rows]);
  const remembered = learned.filter(row => row.remember !== false).length;

  async function remember(row, value) {
    try {
      await onRemember(row.id, value);
    } catch (error) {
      toast('That did not save: ' + error.message);
    }
  }
  const set = change => setDraft(previous => ({ ...previous, ...change }));

  const stats = useMemo(() => {
    const since = now - 30 * 864e5;
    const recent = rows.filter(row => Date.parse(row.allocated_at) >= since);
    const last = rows.reduce((max, row) => (row.allocated_at > max ? row.allocated_at : max), '');
    const open = rows.filter(isOpenFlag).length;
    return { recent: recent.length, last, open };
  }, [rows, now]);

  const candidates = useMemo(() => {
    const done = new Set(rows.map(row => row.transaction_id));
    return txns.filter(t => !t.cat && !t.pending_import && !done.has(t.id))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, RUN_LIMIT);
  }, [txns, rows]);

  async function save(event) {
    event?.preventDefault();
    if (!org?.id) return;
    setSaving(true);
    try {
      const value = { ...draft, instructions: draft.instructions.trim(), facts: draft.facts.map(f => f.trim()).filter(Boolean) };
      const settings = await updateOrgSetting(org.id, 'codexAllocation', value);
      setOrgSettings(settings);
      setDraft(normalise(value));
      toast('Agent saved.');
    } catch (error) {
      toast('Could not save the agent: ' + error.message);
    } finally {
      setSaving(false);
    }
  }

  async function runNow() {
    if (!candidates.length) return;
    setRunning(true);
    try {
      const { data, error } = await supabase.rpc('request_codex_allocations', {
        target_org: org.id, transaction_ids: candidates.map(t => t.id),
      });
      if (error) throw error;
      toast(data ? `Queued ${data} transaction${data === 1 ? '' : 's'}. Codex picks them up within a minute or two.` : 'Those transactions are already queued.');
    } catch (error) {
      toast('Could not queue the run: ' + error.message);
    } finally {
      setRunning(false);
    }
  }

  function addFact(event) {
    event.preventDefault();
    const text = fact.trim();
    if (!text) return;
    set({ facts: [...draft.facts, text.slice(0, 300)] });
    setFact('');
  }

  const status = !saved.enabled ? 'Paused' : saved.autoApply ? 'Allocating' : 'Suggesting';
  return (
    <form className="card cxa" onSubmit={save} aria-labelledby="cxa-title">
      <div className="cxa-head">
        <div className="cxa-avatar" aria-hidden="true">Cx</div>
        <div className="cxa-id">
          <div className="cxa-title-row">
            <h3 id="cxa-title">Codex</h3>
            <span className="cxa-role">Allocation agent</span>
            <span className={`cxa-status ${saved.enabled ? 'on' : ''}`}><i />{status}</span>
          </div>
          <p className="cxa-blurb">Allocates new bank transactions to your chart of accounts, then reports back here.</p>
          <div className="cxa-stats">
            <span>{stats.last ? `Last run ${stamp(stats.last)}` : 'Not run yet'}</span>
            <span>{stats.recent.toLocaleString()} allocated in 30 days</span>
            <span>{stats.open ? `${stats.open} open flag${stats.open === 1 ? '' : 's'}` : 'No open flags'}</span>
          </div>
        </div>
        <div className="cxa-head-acts">
          <button type="button" className="cxa-btn" disabled={running || !candidates.length} onClick={runNow}
            title="Queue the most recent uncategorised transactions for the next run">
            {running ? 'Queuing…' : candidates.length ? `Run on ${candidates.length} uncategorised` : 'Nothing to run on'}
          </button>
          <Switch checked={draft.enabled} onChange={enabled => set({ enabled })} label="Review new Redbark transactions automatically" />
        </div>
      </div>

      <div className="cxa-grid">
        <div className="cxa-col">
          <section className="cxa-sec">
            <h4>Instructions</h4>
            <p className="cxa-help">How it should allocate. It reads this before every run.</p>
            <textarea id="cxa-instructions" aria-label="Instructions" rows={6} maxLength={4000} value={draft.instructions}
              onChange={event => set({ instructions: event.target.value })}
              placeholder={'For example:\nI\'m a sole trader. Treat meals under $30 as personal unless the description says otherwise.\nNever allocate to Suspense.'} />
          </section>

          <section className="cxa-sec">
            <h4>Things it knows</h4>
            <p className="cxa-help">Facts about your accounts, people and payees. One per line, kept short.</p>
            {draft.facts.length > 0 && (
              <ul className="cxa-facts">
                {draft.facts.map((text, index) => (
                  <li key={index}>
                    <span>{text}</span>
                    <button type="button" className="cxa-x" aria-label={`Remove: ${text}`}
                      onClick={() => set({ facts: draft.facts.filter((_, i) => i !== index) })}>×</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="cxa-add">
              <input type="text" aria-label="New fact" value={fact} maxLength={300} onChange={event => setFact(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') addFact(event); }}
                placeholder="Transfers to 014111-162551681 are to my savings account" />
              <button type="button" className="cxa-btn" disabled={!fact.trim()} onClick={addFact}>Add</button>
            </div>
          </section>
          <section className="cxa-sec">
            <h4>Learned from your corrections</h4>
            <p className="cxa-help">
              {learned.length
                ? `When you move something Codex or a rule allocated, Codex remembers it and allocates similar transactions your way. Using ${remembered} of ${learned.length}.`
                : 'When you move something Codex or a rule allocated, it shows here and Codex allocates similar transactions your way.'}
            </p>
            {learned.length > 0 && (
              <ul className="cxa-learned">
                {(showAllLearned ? learned : learned.slice(0, 6)).map(row => {
                  const on = row.remember !== false;
                  return (
                    <li key={row.id} className={on ? '' : 'off'}>
                      <div>
                        <b title={row.transactions?.description}>{row.transactions?.description}</b>
                        <span>{catMap[row.category_id]?.l || 'No category'} → {catMap[row.corrected_to]?.l || 'Unknown'}</span>
                      </div>
                      <button type="button" className="cxa-btn cxa-btn-sm" onClick={() => remember(row, !on)}>{on ? 'Forget' : 'Remember'}</button>
                    </li>
                  );
                })}
              </ul>
            )}
            {learned.length > 6 && (
              <button type="button" className="cxa-link" onClick={() => setShowAllLearned(!showAllLearned)}>
                {showAllLearned ? 'Show fewer' : `Show all ${learned.length}`}
              </button>
            )}
          </section>
        </div>

        <div className="cxa-col">
          <section className="cxa-sec">
            <h4>Autonomy</h4>
            <div className="cxa-modes" role="radiogroup" aria-label="Autonomy">
              {[
                [true, 'Allocate, then I review', 'Posts its allocations straight away. You check the report above.'],
                [false, 'Suggest only', 'Nothing is posted until you approve each suggestion.'],
              ].map(([value, title, help]) => (
                <label key={title} className={`cxa-mode ${draft.autoApply === value ? 'on' : ''}`}>
                  <input type="radio" name="cxa-autonomy" checked={draft.autoApply === value} onChange={() => set({ autoApply: value })} />
                  <b>{title}</b>
                  <span>{help}</span>
                </label>
              ))}
            </div>
            <div className="cxa-range">
              <label htmlFor="cxa-threshold">Flag for review below</label>
              <input id="cxa-threshold" type="range" min={0} max={100} step={5} value={draft.minConfidence}
                onChange={event => set({ minConfidence: Number(event.target.value) })} />
              <b>{draft.minConfidence ? `${draft.minConfidence}%` : 'Off'}</b>
            </div>
            <p className="cxa-help">
              {draft.minConfidence
                ? `Anything Codex is less than ${draft.minConfidence}% sure of is flagged instead of posted.`
                : 'Codex decides what to flag on its own.'}
            </p>
          </section>

          <section className="cxa-sec">
            <h4>Quality</h4>
            <div className="cxa-modes cxa-modes-3" role="radiogroup" aria-label="Quality">
              {QUALITY.map(([value, title, help]) => (
                <label key={value} className={`cxa-mode ${draft.quality === value ? 'on' : ''}`}>
                  <input type="radio" name="cxa-quality" checked={draft.quality === value} onChange={() => set({ quality: value })} />
                  <b>{title}</b>
                  <span>{help}</span>
                </label>
              ))}
            </div>
          </section>

          <section className="cxa-sec">
            <h4>Scope</h4>
            <div className="cxa-line">
              <label htmlFor="cxa-start">New Redbark transactions from</label>
              <input id="cxa-start" type="date" required value={draft.startOn} onChange={event => set({ startOn: event.target.value })} />
            </div>
            <p className="cxa-help">Older transactions only when you use Run, or ask from Transactions.</p>
          </section>

          <section className="cxa-sec">
            <h4>Tools</h4>
            <ul className="cxa-tools">
              <li>
                <div><b>Saved rules</b><span>{(rules || []).length} rule{(rules || []).length === 1 ? '' : 's'}, applied before Codex looks</span></div>
                <button type="button" className="cxa-btn cxa-btn-sm" onClick={() => onNavigate('rules')}>Manage</button>
              </li>
              <li>
                <div><b>Match transfers</b><span>During automatic allocation, link same-day bank transfers with matching references and recurring card repayments between your accounts. Unmatched pairs stay separate.</span></div>
                <Switch checked={draft.matchTransfers} onChange={matchTransfers => set({ matchTransfers })} label="Match transfers automatically" />
              </li>
              <li>
                <div><b>Past allocations</b><span>How you allocated the same description before</span></div>
                <span className="cxa-always">Always on</span>
              </li>
              <li>
                <div><b>Propose new rules</b><span>Suggests a saved rule when a keyword would decide it</span></div>
                <Switch checked={draft.proposeRules} onChange={proposeRules => set({ proposeRules })} label="Propose new rules" />
              </li>
            </ul>
          </section>
        </div>
      </div>

      <div className="cxa-foot">
        <span className="cxa-help">{dirty ? 'Unsaved changes' : 'Saved'}</span>
        <button type="button" className="cxa-btn" disabled={!dirty || saving} onClick={() => setDraft(saved)}>Discard</button>
        <button className="cxa-btn cxa-btn-primary" disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save agent'}</button>
      </div>
    </form>
  );
}
