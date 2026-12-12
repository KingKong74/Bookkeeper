/**
 * views/Banking/CodexReport.jsx — Auto-categorise as a report: "Codex allocates, you review".
 * Design: Auto-cat page redesign (Turn 1, option 1a). Reads top to bottom, flagged first:
 * the summary, Flagged (best guesses to check), Codex judgement (lowest confidence first),
 * Applied by saved rules; beside them the rules Codex proposes and where the money went.
 * Nothing needs a hover. Data and actions: hooks/useCodexReport.js; sections: utils/codexReport.js.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { fmt } from '../../utils/helpers';
import { buildCodexReport, reportSince, FLAG_LABELS, CONFIDENT } from '../../utils/codexReport';
import { RuleBuilderModal } from '../../components/RuleBuilderModal';
import { TransferMatches, TransferPair } from './Transactions/TransferMatches';
import { SimilarFlags } from './SimilarFlags';
import { similarFlagged } from '../../utils/similarFlags';
import { suggestAccountCode, codeTaken } from '../../utils/accountCodes';

const MINUS = '−';
const PAGE = 10;

/** A list shown ten at a time, with Previous / Next when there is more than one page. */
function Paged({ rows, page, setPage, render }) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages - 1);
  const first = current * PAGE;
  return (
    <>
      {rows.slice(first, first + PAGE).map(render)}
      {pages > 1 && (
        <div className="acr-pager">
          <span>{first + 1}–{Math.min(first + PAGE, rows.length)} of {rows.length}</span>
          <button className="acr-btn acr-btn-sm" disabled={current === 0} onClick={() => setPage(current - 1)}>‹ Previous</button>
          <span className="acr-pager-n">Page {current + 1} of {pages}</span>
          <button className="acr-btn acr-btn-sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next ›</button>
        </div>
      )}
    </>
  );
}
const money = (n, plus = true) => (n < -0.005 ? MINUS + fmt(n) : (plus && n > 0.005 ? '+' : '') + fmt(n));
const day = iso => {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  return y ? new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : '';
};
const stamp = ms => new Date(ms).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const shortDay = iso => (iso ? new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : '');
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function Cat({ id, catMap, none = 'No category' }) {
  const c = catMap[id];
  if (!c) return <span className="acr-cat acr-cat-none">{none}</span>;
  return <span className="acr-cat" title={c.l}><i style={{ background: c.col }} />{c.l}</span>;
}

const NEW = '__new__';
const TYPES = [['expense', 'Expense'], ['income', 'Income'], ['asset', 'Asset'], ['liability', 'Liability'], ['equity', 'Equity']];

/**
 * Move a transaction to another category, or to a new account made on the spot.
 * A native select: keyboard and touch friendly.
 */
function Reallocate({ row, options, onSave, onSaveNew, onCancel }) {
  const [value, setValue] = useState(row.transactions.category_id || '');
  const suggestion = row.account_dismissed ? null : row.account_proposal;
  const [name, setName] = useState(suggestion?.label || '');
  const [type, setType] = useState(suggestion?.type || (Number(row.transactions.amount) > 0 ? 'income' : 'expense'));
  const [saving, setSaving] = useState(false);
  const making = value === NEW;
  const taken = making && options.some(group => group.cats.some(c => c.l.trim().toLowerCase() === name.trim().toLowerCase()));
  const ready = making ? name.trim() && !taken : value && value !== row.transactions.category_id;
  async function submit() {
    setSaving(true);
    try {
      if (making) await onSaveNew(row, { label: name.trim(), type });
      else await onSave(row, value);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="acr-fix">
      <label htmlFor={`fix-${row.id}`}>Move to</label>
      <select id={`fix-${row.id}`} value={value} onChange={e => setValue(e.target.value)} autoFocus>
        <option value="">Choose a category…</option>
        <option value={NEW}>＋ New account…</option>
        {options.map(group => (
          <optgroup key={group.type} label={group.label}>
            {group.cats.map(c => <option key={c.id} value={c.id}>{c.l}</option>)}
          </optgroup>
        ))}
      </select>
      {making && (
        <>
          <input type="text" aria-label="New account name" placeholder="Account name" value={name} maxLength={60}
            onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && ready) submit(); }} autoFocus />
          <select aria-label="Account type" className="acr-type" value={type} onChange={e => setType(e.target.value)}>
            {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </>
      )}
      <button className="acr-btn acr-btn-primary" disabled={!ready || saving} onClick={submit}>
        {saving ? 'Saving…' : making ? 'Create and move' : 'Save'}
      </button>
      <button className="acr-btn" onClick={onCancel}>Cancel</button>
      {taken && <span className="acr-why">That account already exists. Choose it from the list.</span>}
    </div>
  );
}

function Desc({ row, children }) {
  return (
    <div className="acr-desc">
      <div className="acr-desc-top"><b title={row.transactions.description}>{row.transactions.description}</b>{children}</div>
      {row.reason && <div className="acr-why">{row.reason}</div>}
      {!row.account_dismissed && row.account_proposal?.label && !row.corrected_to && (
        <div className="acr-why acr-why-acct">Suggests a new account: <b>{row.account_proposal.label}</b></div>
      )}
    </div>
  );
}

/**
 * A popout over the page: a fixed band of fields under the title (always in view) and a body
 * that scrolls. Esc, ✕ or a click outside closes it; focus goes back where it was.
 */
function Popout({ id, title, sub, fields, footer, onSubmit, onClose, children }) {
  const dialog = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    dialog.current?.focus();
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); before?.focus?.(); };
  }, [onClose]);
  return createPortal(
    <div className="acr">
      <div className="modal-bg" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
        <form ref={dialog} tabIndex={-1} className="modal acr-pop" role="dialog" aria-modal="true" aria-labelledby={id}
          onSubmit={event => { event.preventDefault(); onSubmit(); }}>
          <div className="modal-head">
            <div>
              <h3 id={id}>{title}</h3>
              {sub && <div className="acr-pop-sub">{sub}</div>}
            </div>
            <button type="button" className="acr-btn acr-btn-ghost" aria-label="Close" onClick={onClose}>✕</button>
          </div>
          {fields && <div className="acr-pop-fixed">{fields}</div>}
          <div className="acr-pop-body">{children}</div>
          <div className="modal-foot acr-pop-foot">{footer}</div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

const slug = key => key.replace(/[^a-z0-9]+/gi, '-');

/** A new account Codex suggests, as a card. Clicking it opens the popout. */
function AccountProposal({ p, r, catMap, cats, options, existing, busy, run }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const count = plural(p.rows.length, 'transaction');
  return (
    <div className="acr-prop">
      <button type="button" className="acr-prop-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="acr-prop-h"><b>{p.label}</b><span className="acr-type-pill">{TYPES.find(([v]) => v === p.type)?.[1] || p.type}</span>
          <span className="acr-prop-view">View ›</span></span>
        <span className="acr-prop-n">
          <span>{count} now in {p.from.map(id => catMap[id]?.l).filter(Boolean).join(', ') || 'no category'}</span>
          <span>{money(p.total)}</span>
        </span>
        {p.note && <span className="acr-prop-why acr-prop-clamp">{p.note}</span>}
      </button>
      <div className="acr-prop-acts">
        <button className="acr-btn acr-btn-primary" disabled={busy === `acct:${p.key}`}
          onClick={() => run(`acct:${p.key}`, () => r.acceptAccountProposal(p), `Created ${p.label} and moved ${count}.`)}>
          {busy === `acct:${p.key}` ? 'Moving…' : `Create and move ${p.rows.length}`}
        </button>
        <button className="acr-btn acr-btn-ghost" disabled={busy === `dacct:${p.key}`}
          onClick={() => run(`dacct:${p.key}`, () => r.dismissAccountProposal(p.rowIds))}>Dismiss</button>
      </div>
      {open && <AccountProposalDialog p={p} r={r} catMap={catMap} cats={cats} options={options} existing={existing} busy={busy} run={run} onClose={close} />}
    </div>
  );
}

/**
 * The transactions Codex grouped under a new account, each removable, with the name and type
 * editable. A name that already exists moves the transactions there instead of creating one.
 */
function AccountProposalDialog({ p, r, catMap, cats, options, existing, busy, run, onClose }) {
  const [mode, setMode] = useState('new');
  const [name, setName] = useState(p.label);
  const [type, setType] = useState(p.type);
  const [codeInput, setCodeInput] = useState(null);  // null: follow the suggestion
  const [targetId, setTargetId] = useState('');
  const suggested = suggestAccountCode(cats, type, name);
  const code = codeInput ?? suggested;
  const clash = codeTaken(cats, code);
  const match = mode === 'new' ? existing.get(name.trim().toLowerCase()) : null;
  const target = mode === 'existing' ? catMap[targetId] : match;
  const changed = name.trim() !== p.label || type !== p.type;
  const working = busy === `acct:${p.key}` || busy === `dacct:${p.key}`;
  const count = plural(p.rows.length, 'transaction');
  const ready = target ? true : mode === 'new' && name.trim() && code.trim() && !clash;

  // Close straight away; the card shows it working and a toast says when it is done.
  function act(key, work, done) {
    onClose();
    run(key, work, done);
  }
  function create() {
    if (!ready || working) return;
    if (target) act(`acct:${p.key}`, () => r.moveProposalTo(p, target), `Moved ${count} to ${target.l}.`);
    else act(`acct:${p.key}`, () => r.acceptAccountProposal({ ...p, label: name.trim(), type, code: code.trim() }),
      `Created ${name.trim()} and moved ${count}.`);
  }

  return (
    <Popout id={`acr-acct-${slug(p.key)}`} title="New account suggestion" sub={`${count} · ${money(p.total)}`}
      onClose={onClose} onSubmit={create}
      fields={(
        <>
          <div className="acr-seg" role="radiogroup" aria-label="Where should these go?">
            <button type="button" role="radio" aria-checked={mode === 'new'} className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>New account</button>
            <button type="button" role="radio" aria-checked={mode === 'existing'} className={mode === 'existing' ? 'on' : ''} onClick={() => setMode('existing')}>Existing account</button>
          </div>
          {mode === 'new' ? (
            <>
              <div className="acr-pop-fields">
                <label>
                  <span>Account name</span>
                  <input type="text" value={name} maxLength={60} onChange={event => setName(event.target.value)} />
                </label>
                <label>
                  <span>Type</span>
                  <select value={type} disabled={Boolean(match)} onChange={event => { setType(event.target.value); setCodeInput(null); }}>
                    {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
                <label>
                  <span>Code</span>
                  <input type="text" value={code} maxLength={12} disabled={Boolean(match)}
                    onChange={event => setCodeInput(event.target.value.replace(/[^0-9A-Za-z/.-]/g, ''))} />
                </label>
              </div>
              {match && <p className="acr-why">{match.l} already exists. The transactions will move there and no new account is made.</p>}
              {!match && clash && <p className="acr-why">Code {code} is already used. Choose another.</p>}
            </>
          ) : (
            <div className="acr-pop-fields acr-pop-fields-1">
              <label>
                <span>Move them to</span>
                <select value={targetId} onChange={event => setTargetId(event.target.value)}>
                  <option value="">Choose an account…</option>
                  {options.map(group => (
                    <optgroup key={group.type} label={group.label}>
                      {group.cats.map(c => <option key={c.id} value={c.id}>{c.code ? `${c.code}  ` : ''}{c.l}</option>)}
                    </optgroup>
                  ))}
                </select>
              </label>
            </div>
          )}
        </>
      )}
      footer={(
        <>
          <button type="button" className="acr-btn acr-btn-ghost" disabled={working}
            onClick={() => act(`dacct:${p.key}`, () => r.dismissAccountProposal(p.rowIds))}>Dismiss suggestion</button>
          <span className="acr-pop-gap" />
          {mode === 'new' && changed && !match && (
            <button type="button" className="acr-btn" disabled={!name.trim() || working}
              onClick={() => act(`acct:${p.key}`, () => r.editAccountProposal(p.rowIds, { label: name, type, note: p.note }), 'Suggestion updated.')}>
              Save for later
            </button>
          )}
          <button type="submit" className="acr-btn acr-btn-primary" disabled={!ready || working}>
            {busy === `acct:${p.key}` ? 'Working…' : target ? `Move ${p.rows.length} to ${target.l}`
              : mode === 'existing' ? 'Choose an account' : `Create ${name.trim() || 'account'} and move ${p.rows.length}`}
          </button>
        </>
      )}>
      {p.note && <div className="acr-prop-why"><div className="acr-prop-why-l">Why Codex suggests it</div><p>{p.note}</p></div>}
      <div className="acr-pop-list-h">Transactions it grouped</div>
      <ul className="acr-prop-txns" aria-label="Transactions it grouped">
        {p.rows.map(row => (
          <li key={row.id}>
            <span className="acr-date">{day(row.transactions.date)}</span>
            <span className="acr-prop-desc">
              <span title={row.transactions.description}>{row.transactions.description}</span>
              <small>Now in {catMap[row.transactions.category_id]?.l || 'no category'}</small>
            </span>
            <span className={`acr-amt${row.transactions.amount > 0 ? ' pos' : ''}`}>{money(Number(row.transactions.amount))}</span>
            <button type="button" className="acr-btn acr-btn-ghost acr-btn-sm" title="Leave this one where it is"
              aria-label={`Remove ${row.transactions.description} from this suggestion`} disabled={busy === `rm:${row.id}`}
              onClick={() => run(`rm:${row.id}`, () => r.dismissAccountProposal([row.id]))}>Remove</button>
          </li>
        ))}
      </ul>
    </Popout>
  );
}

/** A rule Codex proposes, as a card. Clicking it opens the popout. */
function RuleProposal({ p, r, catMap, options, txns, busy, run, onAdvanced }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className="acr-prop">
      <button type="button" className="acr-prop-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="acr-prop-h">Contains <code>{p.keyword.toUpperCase()}</code> → <Cat id={p.categoryId} catMap={catMap} />
          <span className="acr-prop-view">View ›</span></span>
        <span className="acr-prop-n"><span>Would match {p.wouldMatch} past</span><span>{p.agree} already {catMap[p.categoryId]?.l}</span></span>
        <span className="acr-prop-bar"><i style={{ width: `${p.wouldMatch ? (p.agree / p.wouldMatch) * 100 : 0}%` }} /></span>
        {p.note && <span className="acr-prop-why acr-prop-clamp">{p.note}</span>}
      </button>
      <div className="acr-prop-acts">
        <button className="acr-btn acr-btn-primary" disabled={busy === `rule:${p.key}`}
          onClick={() => run(`rule:${p.key}`, () => r.acceptProposal(p), `Rule saved: ${p.keyword.toUpperCase()} → ${catMap[p.categoryId]?.l}.`)}>Accept rule</button>
        <button className="acr-btn acr-btn-ghost" disabled={busy === `dis:${p.key}`}
          onClick={() => run(`dis:${p.key}`, () => r.dismissProposal(p.rowIds))}>Dismiss</button>
      </div>
      {open && <RuleProposalDialog p={p} r={r} catMap={catMap} options={options} txns={txns} busy={busy} run={run}
        onClose={close} onAdvanced={edited => { close(); onAdvanced(edited); }} />}
    </div>
  );
}

const SHOWN = 300;

/**
 * A proposed rule: keyword and category editable at the top, and every past transaction the
 * keyword would match, with where each one sits now.
 */
function RuleProposalDialog({ p, r, catMap, options, txns, busy, run, onClose, onAdvanced }) {
  const [keyword, setKeyword] = useState(p.keyword);
  const [categoryId, setCategoryId] = useState(p.categoryId);
  const word = keyword.trim().toLowerCase();
  const matching = useMemo(() => (word.length < 2 ? [] : txns
    .filter(t => String(t.desc ?? t.description ?? '').toLowerCase().includes(word))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))), [txns, word]);
  const agree = matching.filter(t => (t.cat ?? t.category_id) === categoryId).length;
  const changed = word !== p.keyword || categoryId !== p.categoryId;
  const working = busy === `rule:${p.key}` || busy === `dis:${p.key}`;
  const category = catMap[categoryId];

  // Close straight away; the card shows it working and a toast says when it is done.
  function act(key, work, done) {
    onClose();
    run(key, work, done);
  }
  function accept() {
    if (word.length < 2 || !category || working) return;
    act(`rule:${p.key}`, () => r.acceptProposal({ ...p, keyword: word, categoryId }), `Rule saved: ${word.toUpperCase()} → ${category.l}.`);
  }

  return (
    <Popout id={`acr-rule-${slug(p.key)}`} title="Proposed rule"
      sub={word.length < 2 ? 'Type at least 2 characters' : `Matches ${plural(matching.length, 'past transaction')} · ${agree.toLocaleString()} already in ${category?.l ?? '—'}`}
      onClose={onClose} onSubmit={accept}
      fields={(
        <div className="acr-pop-fields">
          <label>
            <span>Description contains</span>
            <input type="text" value={keyword} maxLength={80} onChange={event => setKeyword(event.target.value)} />
          </label>
          <label>
            <span>Allocate to</span>
            <select value={categoryId} onChange={event => setCategoryId(event.target.value)}>
              {options.map(group => (
                <optgroup key={group.type} label={group.label}>
                  {group.cats.map(c => <option key={c.id} value={c.id}>{c.l}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
      )}
      footer={(
        <>
          <button type="button" className="acr-btn acr-btn-ghost" disabled={working}
            onClick={() => act(`dis:${p.key}`, () => r.dismissProposal(p.rowIds))}>Dismiss proposal</button>
          <button type="button" className="acr-btn acr-btn-ghost" disabled={working}
            onClick={() => onAdvanced({ ...p, keyword: word, categoryId, wouldMatch: matching.length })}>Amount and direction…</button>
          <span className="acr-pop-gap" />
          {changed && (
            <button type="button" className="acr-btn" disabled={word.length < 2 || working}
              onClick={() => act(`rule:${p.key}`, () => r.editProposal(p.rowIds, { keyword: word, categoryId, note: p.note }), 'Proposal updated.')}>
              Save for later
            </button>
          )}
          <button type="submit" className="acr-btn acr-btn-primary" disabled={word.length < 2 || !category || working}>
            {busy === `rule:${p.key}` ? 'Saving…' : 'Accept rule'}
          </button>
        </>
      )}>
      {(p.note || p.moves.length > 0) && (
        <div className="acr-prop-why">
          <div className="acr-prop-why-l">Why Codex proposes it</div>
          {p.note && <p>{p.note}</p>}
          {p.moves.map(mv => (
            <div key={mv.id} className="acr-move">
              <span>{shortDay(mv.at)}</span>
              <span>You moved one: {catMap[mv.from]?.l || 'Unallocated'} → {catMap[mv.to]?.l}</span>
            </div>
          ))}
        </div>
      )}
      <div className="acr-pop-list-h">Past transactions it would match</div>
      {matching.length === 0
        ? <p className="acr-empty acr-pop-empty">{word.length < 2 ? 'Type a longer keyword to see matches.' : 'No past transactions contain that.'}</p>
        : (
          <ul className="acr-prop-txns" aria-label="Past transactions it would match">
            {matching.slice(0, SHOWN).map(t => {
              const now = t.cat ?? t.category_id;
              const amt = Number(t.amt ?? t.amount);
              return (
                <li key={t.id} className="acr-rule-txn">
                  <span className="acr-date">{day(t.date)}</span>
                  <span className="acr-prop-desc">
                    <span title={t.desc ?? t.description}>{t.desc ?? t.description}</span>
                    <small>{now === categoryId ? `Already in ${category?.l}` : `Now in ${catMap[now]?.l || 'no category'}`}</small>
                  </span>
                  <span className={`acr-amt${amt > 0 ? ' pos' : ''}`}>{money(amt)}</span>
                  <span className={`acr-agree${now === categoryId ? ' yes' : ''}`} aria-hidden="true">{now === categoryId ? '✓' : '•'}</span>
                </li>
              );
            })}
          </ul>
        )}
      {matching.length > SHOWN && <p className="acr-empty acr-pop-empty">Showing the latest {SHOWN} of {matching.length.toLocaleString()}.</p>}
    </Popout>
  );
}

export function CodexReport({ report: r }) {
  const { cats, setCats, catMap, txns, rules, setRules, org, orgSettings, toast } = useApp();
  const [transferView, setTransferView] = useState(null);
  const [transferPage, setTransferPage] = useState(0);
  const [profitOnly, setProfitOnly] = useState(false);
  const pairs = r.transfers;
  const profitPairs = pairs.possible.filter(p => [p.out, p.into].some(t => ['income', 'expense'].includes(catMap[t.cat]?.t)));
  const [fixing, setFixing] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const closeConfirmation = useCallback(() => setConfirmation(null), []);
  const [busy, setBusy] = useState('');
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulePage, setRulePage] = useState(0);
  const [editing, setEditing] = useState(null);
  const [flagPage, setFlagPage] = useState(0);
  const [judgePage, setJudgePage] = useState(0);
  const [similar, setSimilar] = useState(null);  // after Looks right: { row, ids } of look-alikes

  const lastReviewedAt = orgSettings?.codexReview?.lastReviewedAt;
  const since = reportSince(lastReviewedAt);
  const report = useMemo(() => buildCodexReport({ rows: r.rows, cats, txns, rules, since }), [r.rows, cats, txns, rules, since]);

  const options = useMemo(() => {
    const parents = new Set(cats.filter(c => c.is_active !== false).map(c => c.parent_id));
    const usable = cats.filter(c => c.is_active !== false && c.t && !parents.has(c.id));
    const order = [['expense', 'Expenses'], ['income', 'Income'], ['asset', 'Assets'], ['liability', 'Liabilities'], ['equity', 'Equity']];
    const known = new Set(order.map(([t]) => t));
    return [...order, ['other', 'Other']].map(([type, label]) => ({
      type, label,
      cats: usable.filter(c => (type === 'other' ? !known.has(c.t) : c.t === type)).sort((a, b) => a.l.localeCompare(b.l)),
    })).filter(g => g.cats.length);
  }, [cats]);

  // Accounts a suggestion can be moved into instead: active, with a type, no children.
  const existing = useMemo(() => {
    const parents = new Set(cats.filter(c => c.is_active !== false).map(c => c.parent_id));
    return new Map(cats.filter(c => c.is_active !== false && c.t && !parents.has(c.id))
      .map(c => [String(c.l ?? c.label ?? '').trim().toLowerCase(), c]));
  }, [cats]);

  async function run(key, work, done) {
    setBusy(key);
    try {
      await work();
      if (done) toast(done);
      return true;
    } catch (error) {
      toast('That did not save: ' + error.message);
      return false;
    } finally {
      setBusy('');
    }
  }

  const save = (row, catId) => run(`fix:${row.id}`, async () => { await r.reallocate(row, catId); setFixing(null); },
    `Moved to ${catMap[catId]?.l}.`);
  const saveNew = (row, account) => run(`fix:${row.id}`, async () => { await r.reallocateToNew(row, account); setFixing(null); },
    `Created ${account.label} and moved the transaction there.`);

  const { counts, money: m } = report;
  const split = [
    { key: 'rule', n: counts.rule, label: 'by saved rule', cls: 'rule' },
    { key: 'codex', n: counts.codex, label: 'by Codex judgement', cls: 'codex' },
    { key: 'flagged', n: counts.flagged, label: 'best guess, flagged', cls: 'flag' },
  ];
  const transfers = m.transfers.length === 1 ? `one ${fmt(m.transfers[0])} transfer`
    : m.transfers.length > 1 ? `${m.transfers.length} transfers, ${fmt(m.transfers.reduce((s, v) => s + Math.abs(v), 0))}` : '';
  const summary = [
    m.out > 0.005 && `${fmt(m.out)} out across ${plural(m.categories, 'category', 'categories')}`,
    m.income > 0.005 && `${fmt(m.income)} in`,
    transfers,
  ].filter(Boolean).join(' · ');
  const maxSpend = report.whereItWent[0]?.total || 1;
  const enabled = orgSettings?.codexAllocation?.enabled;

  // Looks right, then offer the flagged ones that look the same.
  async function looksRight(row) {
    const matches = similarFlagged(row, report.flagged);
    if (await run(`ok:${row.id}`, () => r.markReviewed([row.id]))) setSimilar(matches.length ? { row, ids: matches.map(m => m.id) } : null);
  }

  function dismissAll(items, label, dismiss, explanation) {
    if (!items.length) return null;
    const key = 'dismiss:' + label;
    const count = plural(items.length, label);
    return (
      <button className="acr-btn acr-btn-sm" disabled={Boolean(busy)} aria-label={`Dismiss all ${count}`}
        onClick={() => setConfirmation({
          key, count, explanation, dismiss, ids: items.flatMap(item => item.rowIds ?? [item.id]),
        })}>{busy === key ? 'Dismissing…' : 'Dismiss all'}</button>
    );
  }

  const flagRow = row => {
    return (
      <div key={row.id} className="acr-row acr-row-flag">
        <span className="acr-date">{day(row.transactions.date)}</span>
        <Desc row={row}><span className="acr-flag">{FLAG_LABELS[row.review_flag] || 'Check'}</span></Desc>
        <Cat id={row.transactions.category_id} catMap={catMap} />
        <span className={`acr-amt${row.transactions.amount > 0 ? ' pos' : ''}`}>{money(Number(row.transactions.amount))}</span>
        <div className="acr-acts">
          {row.transactions.category_id && (
            <button className="acr-btn acr-btn-ok" disabled={Boolean(busy)}
              onClick={() => looksRight(row)}>Looks right</button>
          )}
          <button className="acr-btn" onClick={() => setFixing(fixing === row.id ? null : row.id)}>
            {row.transactions.category_id ? 'Wrong?' : 'Allocate…'}
          </button>
          <button className="acr-btn acr-btn-ghost" disabled={Boolean(busy)}
            title="Clear this flag without approving the category"
            onClick={() => run(`dismiss:${row.id}`, () => r.dismissFlags([row.id]), 'Flag dismissed without approval.')}>Dismiss</button>
        </div>
        {fixing === row.id && <Reallocate row={row} options={options} onSave={save} onSaveNew={saveNew} onCancel={() => setFixing(null)} />}
      </div>
    );
  };

  return (
    <div className="acr">
      {confirmation && (
        <Popout id="acr-confirm-dismiss" title={`Dismiss all ${confirmation.count}?`}
          onClose={closeConfirmation}
          onSubmit={() => {
            if (busy) return;
            const { key, count, dismiss, ids } = confirmation;
            closeConfirmation();
            run(key, () => dismiss(ids), `Dismissed ${count}.`);
          }}
          footer={(
            <>
              <button type="button" className="acr-btn" onClick={closeConfirmation}>Cancel</button>
              <button type="submit" className="acr-btn acr-btn-primary" disabled={Boolean(busy)}>Dismiss all</button>
            </>
          )}>
          <div>{confirmation.explanation} This only clears the review list. It won’t change how Codex makes suggestions.</div>
        </Popout>
      )}
      {/* ── Summary ── */}
      <section className="card acr-head">
        <div className="acr-head-top">
          <div>
            <div className="acr-eyebrow">{lastReviewedAt ? `Since your last visit · ${stamp(since)}` : 'Last 30 days'}</div>
            <h2>{report.total ? `Codex allocated ${plural(report.total, 'transaction')}` : pairs.possible.length ? 'Transfers to review' : 'Nothing new to review'}</h2>
            <div className="acr-sub">
              {report.total ? (summary || 'No money moved yet.')
                : enabled ? 'New Redbark transactions appear here once Codex has allocated them.'
                  : 'Continuous review is off. Turn it on in Agent settings, or ask Codex from Transactions.'}
            </div>
          </div>
          <div className="acr-head-right">
            {report.accuracy && (
              <div className="acr-acc">
                <b>{report.accuracy.pct.toFixed(1)}%</b>
                <span>kept as allocated · last 30 days</span>
              </div>
            )}
            <button className="acr-btn acr-btn-primary" disabled={!report.toReview.length || Boolean(busy)}
              onClick={() => run('all', () => r.markAllReviewed(report.toReview), 'Marked as reviewed.')}>
              {busy === 'all' ? 'Saving…' : 'Mark as reviewed'}
            </button>
          </div>
        </div>
        {report.total > 0 && (
          <>
            <div className="acr-split" aria-hidden="true">
              {split.filter(s => s.n).map(s => <i key={s.key} className={s.cls} style={{ flexGrow: s.n }} />)}
            </div>
            <div className="acr-legend">
              {split.map(s => <span key={s.key}><i className={s.cls} /><b>{s.n}</b> {s.label}</span>)}
            </div>
          </>
        )}
      </section>

      {(pairs.matched.length > 0 || pairs.possible.length > 0 || transferView) && (
        <section className="card acr-sec">
          <div className="acr-sec-h">
            <h3>Possible transfer matches</h3>
            <span className="acr-note">{pairs.possible.length} open · Equal amounts within three days</span>
            {!!pairs.matched.length && <button className="acr-btn acr-btn-sm acr-right" onClick={() => setTransferView('matched')}>
              View {pairs.matched.length} matched
            </button>}
            {!pairs.busy && !profitOnly && dismissAll(pairs.possible, 'transfer suggestion', pairs.dismissAll, 'Neither bank entry will change.')}
          </div>
          {pairs.possible.length > 0 && <>
            <div className="transfer-tools">
              <p>Allocate both entries to Internal transfers to exclude them from income and expenses. Dismiss leaves both entries unchanged.</p>
              <label><input type="checkbox" checked={profitOnly} onChange={e => { setProfitOnly(e.target.checked); setTransferPage(0); }} />
                Only pairs affecting income or expenses ({profitPairs.length})</label>
            </div>
            {profitOnly && !profitPairs.length && <p className="acr-empty">No remaining pairs affect income or expenses.</p>}
            <Paged rows={profitOnly ? profitPairs : pairs.possible} page={transferPage} setPage={setTransferPage}
              render={pair => <TransferPair key={pair.id} pair={pair} transfers={pairs} />} />
          </>}
          {transferView && <TransferMatches transfers={pairs} onClose={() => setTransferView(null)} />}
        </section>
      )}

      <div className="acr-grid">
        <div className="acr-main">
          {/* ── Flagged ── */}
          {report.flagged.length > 0 && (
            <section className="card acr-sec">
              <div className="acr-sec-h">
                <h3>Flagged</h3><span className="acr-note">Dismiss clears the flag without approving the category.</span>
                <span className="acr-right">{report.flagged.length} open</span>
                {dismissAll(report.flagged, 'flag', r.dismissFlags, 'Transactions and categories stay unchanged.')}
              </div>
              <SimilarFlags prompt={similar} flagged={report.flagged} catMap={catMap} busy={busy} onClose={() => setSimilar(null)}
                onConfirm={async ids => { if (await run('similar', () => r.markReviewed(ids), `Marked ${ids.length} more as right.`)) setSimilar(null); }} />
              <Paged rows={report.flagged} page={flagPage} setPage={setFlagPage} render={flagRow} />
            </section>
          )}

          {/* ── Codex judgement ── */}
          {(report.judgement.length > 0 || report.confidentCount > 0) && (
            <section className="card acr-sec">
              <div className="acr-sec-h">
                <h3>Codex judgement</h3><span className="acr-note">No rule matched. Lowest confidence first.</span>
                <span className="acr-right">Confidence</span>
              </div>
              <Paged rows={report.judgement} page={judgePage} setPage={setJudgePage} render={row => (
                <div key={row.id} className="acr-row acr-row-judge">
                  <span className="acr-date">{day(row.transactions.date)}</span>
                  <Desc row={row} />
                  <Cat id={row.transactions.category_id} catMap={catMap} />
                  <span className={`acr-amt${row.transactions.amount > 0 ? ' pos' : ''}`}>{money(Number(row.transactions.amount))}</span>
                  <span className="acr-conf">
                    {row.confidence != null && <><span className="acr-conf-bar"><i style={{ width: `${row.confidence}%` }} /></span>{row.confidence}%</>}
                  </span>
                  <div className="acr-acts">
                    {row.corrected_to ? <span className="acr-state">Moved</span>
                      : <button className="acr-btn" onClick={() => setFixing(fixing === row.id ? null : row.id)}>Wrong?</button>}
                  </div>
                  {fixing === row.id && <Reallocate row={row} options={options} onSave={save} onSaveNew={saveNew} onCancel={() => setFixing(null)} />}
                </div>
              )} />
              {report.confidentCount > 0 && (
                <div className="acr-foot">{report.confidentCount.toLocaleString()} more at {CONFIDENT}% confidence or higher · applied without flags</div>
              )}
            </section>
          )}

          {/* ── Applied by saved rules ── */}
          {report.ruleGroups.length > 0 && (
            <section className="card acr-sec">
              <h3 className="acr-sec-toggle-h">
                <button type="button" className="acr-sec-h acr-sec-toggle" aria-expanded={rulesOpen} aria-controls="acr-rule-groups"
                  onClick={() => setRulesOpen(open => !open)}>
                  <span className="acr-chev" aria-hidden="true">{rulesOpen ? '▾' : '▸'}</span>
                  <span className="acr-sec-title">Applied by saved rules</span>
                  <span className="acr-note">{plural(counts.rule, 'transaction')} · {plural(report.ruleCount, 'rule')}</span>
                </button>
              </h3>
              {rulesOpen && <div id="acr-rule-groups"><Paged rows={report.ruleGroups} page={rulePage} setPage={setRulePage} render={g => {
                const open = openGroups.has(g.keyword);
                return (
                  <div key={g.keyword} className="acr-group">
                    <button className="acr-group-h" aria-expanded={open}
                      onClick={() => setOpenGroups(prev => { const next = new Set(prev); if (open) next.delete(g.keyword); else next.add(g.keyword); return next; })}>
                      <span className="acr-chev">{open ? '▾' : '▸'}</span>
                      <b>{String(g.keyword).toUpperCase()}</b>
                      <Cat id={g.categoryId} catMap={catMap} />
                      <span className={`acr-amt${g.total > 0 ? ' pos' : ''}`}>{money(g.total)}</span>
                      <span className="acr-count">{plural(g.rows.length, 'txn')}</span>
                    </button>
                    {open && g.rows.map(row => (
                      <div key={row.id} className="acr-sub-row">
                        <span className="acr-date">{day(row.transactions.date)}</span>
                        <span className="acr-sub-desc">{row.transactions.description}</span>
                        {row.corrected_to && <Cat id={row.transactions.category_id} catMap={catMap} />}
                        <span className={`acr-amt${row.transactions.amount > 0 ? ' pos' : ''}`}>{money(Number(row.transactions.amount))}</span>
                        <button className="acr-btn acr-btn-sm" onClick={() => setFixing(fixing === row.id ? null : row.id)}>Wrong?</button>
                        {fixing === row.id && <Reallocate row={row} options={options} onSave={save} onSaveNew={saveNew} onCancel={() => setFixing(null)} />}
                      </div>
                    ))}
                  </div>
                );
              }} /></div>}
            </section>
          )}
        </div>

        <aside className="acr-side">
          {/* ── New accounts ── */}
          {report.accountProposals.length > 0 && (
            <section className="card acr-sec">
              <div className="acr-sec-h"><h3>Codex suggests new accounts</h3><span className="acr-right">{report.accountProposals.length} open</span>
              {dismissAll(report.accountProposals, 'account suggestion', r.dismissAccountProposal, 'No accounts will be created or transactions moved.')}
            </div>
              <div className="acr-scroll">
              {report.accountProposals.map(p => (
                <AccountProposal key={p.key} p={p} r={r} catMap={catMap} cats={cats} options={options} existing={existing} busy={busy} run={run} />
              ))}
              </div>
            </section>
          )}

          {/* ── Rule proposals ── */}
          <section className="card acr-sec">
            <div className="acr-sec-h"><h3>Codex proposes rules</h3><span className="acr-right">{report.proposals.length} open</span>
              {dismissAll(report.proposals, 'rule proposal', r.dismissProposal, 'No rules will be saved.')}
            </div>
            {report.proposals.length === 0 && <p className="acr-empty">No rule proposals. Codex suggests one when a merchant keeps landing in the same category.</p>}
            <div className="acr-scroll">
            {report.proposals.map(p => (
              <RuleProposal key={p.key} p={p} r={r} catMap={catMap} options={options} txns={txns} busy={busy} run={run} onAdvanced={setEditing} />
            ))}
            </div>
          </section>

          {/* ── Where it went ── */}
          {report.whereItWent.length > 0 && (
            <section className="card acr-sec">
              <div className="acr-sec-h"><h3>Where it went</h3><span className="acr-note">Spend, excl. transfers</span></div>
              {report.whereItWent.map(w => (
                <div key={w.id} className="acr-where">
                  <span className="acr-where-l"><i style={{ background: w.col }} />{w.label}</span>
                  <span className="acr-count">{w.count}</span>
                  <span className="acr-amt">{fmt(w.total)}</span>
                  <span className="acr-where-bar"><i style={{ width: `${(w.total / maxSpend) * 100}%`, background: w.col }} /></span>
                </div>
              ))}
            </section>
          )}
        </aside>
      </div>

      {editing && (
        <RuleBuilderModal
          initialForms={[{ id: editing.key, keyword: editing.keyword, catId: editing.categoryId, catLabel: catMap[editing.categoryId]?.l ?? '',
            payee: '', amtExact: '', amtMin: '', amtMax: '', direction: '', enabled: true, count: editing.wouldMatch, example: editing.note }]}
          cats={cats} setCats={setCats} rules={rules} org={org} setRules={setRules} toast={toast}
          onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
