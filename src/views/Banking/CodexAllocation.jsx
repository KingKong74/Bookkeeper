import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { updateOrgSetting } from '../../lib/supabase';
import { RuleBuilderModal } from '../../components/RuleBuilderModal';
import { extractMerchantName } from '../../utils/merchant';
import { fmt, fmtAcct } from '../../utils/helpers';
import { buildCodexDigest, CODEX_FLAGS } from '../../utils/codexDigest';
import { TransactionModal } from './TransactionModal';

const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Brisbane', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

export function CodexAllocation({ onNavigate, codex, matches, approvePayees, dismissMatch }) {
  const { org, orgSettings, setOrgSettings, cats, setCats, catMap, rules, setRules, txns, toast } = useApp();
  const { reviews, loadError, loadingReviews, approveChunks, dismiss } = codex;
  const config = orgSettings?.codexAllocation;
  const [draft, setDraft] = useState(() => ({ enabled: false, startOn: today(), instructions: '', ...config }));
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [filter, setFilter] = useState('digest');
  const [scope, setScope] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [pageSize, setPageSize] = useState(50);
  const [ruleDraft, setRuleDraft] = useState(null);

  async function saveSettings(event) {
    event.preventDefault();
    if (!org?.id) return;
    setSaving(true);
    try {
      const settings = await updateOrgSetting(org.id, 'codexAllocation', { ...draft, instructions: draft.instructions.trim() });
      setOrgSettings(settings);
      toast('Codex allocation settings saved.');
    } catch (error) {
      toast('Could not save Codex settings: ' + error.message);
    } finally {
      setSaving(false);
    }
  }

  async function approveRows(rows) {
    if (busy) return;
    setBusy(true);
    setProgress('Approving suggestions…');
    try {
      const allocations = rows.filter(hasAllocation);
      const results = await approveChunks(allocations.map(row => ({
        txnId: row.transaction_id,
        catId: row.suggested_cat_id,
        reviewId: row.source === 'codex' ? row.id : null,
        transaction: row.source === 'codex' ? row.transactions : null,
      })), (done, accepted) => setProgress(`Approving allocations · ${done} of ${allocations.length} processed (${accepted} accepted)`));
      const payeeRows = rows.filter(row => row.suggested_payee
        && (!hasAllocation(row) || results.acceptedIds.has(row.transaction_id)));
      const payees = await approvePayees(payeeRows);
      const completed = new Set([...results.acceptedIds, ...payees.assigned]).size;
      const failed = results.failed + payees.failed;
      toast(`Approved ${completed} of ${rows.length} suggestions.${failed ? ` ${failed} changes failed and can be retried.` : ''}`);
    } catch (error) {
      toast('Could not finish approving suggestions: ' + error.message);
    } finally {
      setBusy(false);
      setProgress('');
    }
  }

  async function dismissRow(review) {
    setBusy(true);
    try {
      if (review.source === 'codex') await dismiss(review);
      else dismissMatch(review);
      toast('Suggestion dismissed.');
    } catch (error) {
      toast('Could not dismiss suggestion: ' + error.message);
    } finally {
      setBusy(false);
    }
  }

  function draftRule(review) {
    const txn = review.transactions;
    const catId = review.suggested_cat_id || txn.category_id || '';
    setRuleDraft([{
      id: review.id,
      keyword: extractMerchantName(txn.description) || '',
      catId,
      catLabel: catMap[catId]?.l ?? '',
      payee: '',
      amtExact: '',
      amtMin: '',
      amtMax: '',
      direction: Number(txn.amount) < 0 ? 'out' : 'in',
      enabled: true,
      count: 1,
      example: review.rule_note,
    }]);
  }

  const { ready, categoryGroups, exceptions, ruleProposals } = useMemo(() => buildCodexDigest(reviews, cats), [reviews, cats]);
  const exceptionById = new Map([...exceptions].flatMap(([flag, rows]) => rows.map(row => [row.id, flag])));
  const readyIds = new Set(ready.map(row => row.id));
  const exceptionCount = exceptionById.size;
  const knownTransactions = new Set(txns.map(transaction => transaction.id));
  const hasAllocation = row => !row.transactions.category_id && Boolean(row.suggested_cat_id);
  const canApprove = row => Boolean(row.suggested_payee || (
    hasAllocation(row) && catMap[row.suggested_cat_id] && exceptionById.get(row.id) !== 'unavailable'
  ));
  const combined = [
    ...reviews.filter(row => readyIds.has(row.id) || exceptionById.has(row.id) || row.rule_note)
      .map(row => ({ ...row, source: 'codex' })),
    ...matches,
  ].sort((a, b) => String(b.transactions.date).localeCompare(String(a.transactions.date)) || a.id.localeCompare(b.id));
  const filters = [
    { id: 'all', label: 'All', matches: () => true },
    { id: 'ready', label: 'Ready', matches: row => readyIds.has(row.id) },
    { id: 'exceptions', label: 'Needs review', matches: row => exceptionById.has(row.id) },
    { id: 'rules', label: 'Rule suggestions', matches: row => row.rule_note || row.source === 'rule' },
    { id: 'other', label: 'Other suggestions', matches: row => row.source !== 'codex' },
  ];
  const details = filters.find(item => item.id === filter);
  const visible = details ? combined.filter(row => details.matches(row) && (
    !scope || (filter === 'ready' ? row.suggested_cat_id === scope : exceptionById.get(row.id) === scope)
  )) : [];
  const approvable = visible.filter(row => canApprove(row) && !exceptionById.has(row.id));

  function show(view, group = null) {
    setFilter(view);
    setScope(group);
    setPageSize(50);
  }

  function describeFlow(group) {
    return [group.spent > 0 && `${fmt(group.spent)} out`, group.received > 0 && `${fmt(group.received)} in`]
      .filter(Boolean).join(' · ');
  }

  return (
    <section className="card" style={{ marginBottom: 14 }}>
      <div className="ch"><h3>Allocation digest</h3></div>
      {loadingReviews && <p role="status" className="codex-digest-body">Loading Codex reviews…</p>}
      {loadError && <p role="status" className="codex-digest-body">Could not load Codex reviews. Retrying automatically.</p>}
      <div className="codex-digest-body">
        <div role="group" aria-label="Allocation review view" className="codex-digest-tabs">
          <button type="button" className={`btn btn-sm${filter === 'digest' ? ' btn-a' : ''}`}
            aria-pressed={filter === 'digest'} onClick={() => show('digest')}>Digest</button>
          {filters.map(item => (
            <button key={item.id} type="button" className={`btn btn-sm${filter === item.id ? ' btn-a' : ''}`}
              aria-pressed={filter === item.id} onClick={() => show(item.id)}>
              {item.label} ({combined.filter(item.matches).length})
            </button>
          ))}
        </div>
        {progress && <p role="status">{progress}</p>}
        {filter === 'digest' ? (
          <>
            <div className="codex-digest-summary">
              <div className="codex-digest-stat">
                <strong>{ready.length.toLocaleString()}</strong><span>Ready to approve</span>
                {ready.length > 0 && <button className="btn btn-a btn-sm" disabled={busy || loadError}
                  onClick={() => approveRows(ready.map(row => ({ ...row, source: 'codex' })))}>Approve all {ready.length.toLocaleString()}</button>}
              </div>
              <div className="codex-digest-stat">
                <strong>{exceptionCount.toLocaleString()}</strong><span>Needs review</span>
                {exceptionCount > 0 && <button className="btn btn-sm" onClick={() => show('exceptions')}>Inspect exceptions</button>}
              </div>
              <div className="codex-digest-stat">
                <strong>{ruleProposals.length.toLocaleString()}</strong><span>Codex rule proposals</span>
                {ruleProposals.length > 0 && <button className="btn btn-sm" onClick={() => show('rules')}>Review rules</button>}
              </div>
            </div>
            <div className="codex-digest-groups">
              <section aria-label="Ready allocations by category">
                <h4>Ready by category</h4>
                {categoryGroups.length === 0 && <p>{loadingReviews ? 'Checking ready allocations…' : 'No Codex allocations ready.'}</p>}
                {categoryGroups.slice(0, 8).map(group => (
                  <button key={group.id} type="button" className="codex-digest-row" onClick={() => show('ready', group.id)}>
                    <span><strong>{group.label}</strong><small>{describeFlow(group)}</small></span>
                    <span>{group.rows.length} ›</span>
                  </button>
                ))}
                {categoryGroups.length > 8 && <button className="btn btn-sm" onClick={() => show('ready')}>See all ready allocations</button>}
              </section>
              <section aria-label="Codex exceptions">
                <h4>What Codex flagged</h4>
                {exceptionCount === 0 && <p>{loadingReviews ? 'Checking exceptions…' : 'No exceptions waiting.'}</p>}
                {[...exceptions].map(([flag, rows]) => (
                  <button key={flag} type="button" className="codex-digest-row" onClick={() => show('exceptions', flag)}>
                    <span><strong>{CODEX_FLAGS[flag]}</strong><small>{rows[0].reason || rows[0].rule_note || rows[0].transactions.description}</small></span>
                    <span>{rows.length} ›</span>
                  </button>
                ))}
              </section>
            </div>
          </>
        ) : (
          <>
            <div className="codex-digest-heading">
              <h4>{scope ? (filter === 'ready' ? catMap[scope]?.l : CODEX_FLAGS[scope]) : details?.label}</h4>
              {approvable.length > 0 && (
                <button className="btn btn-sm" disabled={busy || loadError} onClick={() => approveRows(approvable)}>
                  Approve {approvable.length} ready
                </button>
              )}
            </div>
            {visible.length === 0 && <p style={{ color: 'var(--stone)', padding: '8px 0' }}>No suggestions in this view.</p>}
            {visible.slice(0, pageSize).map(review => {
              const transaction = review.transactions;
              const category = catMap[review.suggested_cat_id];
              const flag = exceptionById.get(review.id);
              return (
                <div key={review.id} className="codex-digest-detail">
                  <div>
                    <strong>{transaction.description}</strong> · {fmtAcct(Number(transaction.amount))}
                    <div style={{ color: 'var(--stone)' }}>
                      {flag ? CODEX_FLAGS[flag] : review.source === 'codex' ? 'Codex' : review.source === 'rule' ? 'Saved rule' : 'Merchant hint'}
                    </div>
                    {category && hasAllocation(review) && <div>Suggested category · {category.l}</div>}
                    {review.suggested_payee && <div>Suggested payee · {review.suggested_payee}</div>}
                    {review.reason && <div style={{ color: 'var(--stone)' }}>{review.reason}</div>}
                    {review.rule_note && <div><strong>Rule feedback</strong> · {review.rule_note}</div>}
                  </div>
                  <div className="codex-digest-tabs">
                    {canApprove(review) && <button className="btn btn-a btn-sm" disabled={busy}
                      onClick={() => approveRows([review])}>Approve</button>}
                    {flag && knownTransactions.has(review.transaction_id) && <button className="btn btn-sm"
                      onClick={() => setDetailId(review.transaction_id)}>Open transaction</button>}
                    {review.rule_note && <button className="btn btn-sm" onClick={() => draftRule(review)}>Draft rule</button>}
                    <button className="btn btn-sm" disabled={busy} onClick={() => dismissRow(review)}>Dismiss</button>
                  </div>
                </div>
              );
            })}
            {pageSize < visible.length && <button className="btn btn-sm" style={{ marginTop: 8 }}
              onClick={() => setPageSize(size => size + 50)}>Show more</button>}
          </>
        )}
      </div>
      <details className="codex-digest-settings">
        <summary>Codex settings · Continuous review {config?.enabled ? 'on' : 'off'}</summary>
        <form onSubmit={saveSettings} style={{ paddingTop: 12 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />
            Suggest allocations for Redbark transactions
          </label>
          <p style={{ fontSize: 12, color: 'var(--stone)', margin: '6px 0 12px' }}>
            Codex reads transaction descriptions and amounts, your chart of accounts, saved rules, and past allocations for matching descriptions. You approve allocations and rule changes.
          </p>
          <div className="field">
            <label htmlFor="codex-allocation-date">Review transactions from</label>
            <input id="codex-allocation-date" type="date" required value={draft.startOn}
              onChange={event => setDraft({ ...draft, startOn: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="codex-allocation-instructions">Allocation instructions</label>
            <textarea id="codex-allocation-instructions" rows={4} maxLength={6000} value={draft.instructions}
              onChange={event => setDraft({ ...draft, instructions: event.target.value })}
              placeholder="For example, leave transfers between my accounts for review." />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-a btn-sm" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button>
            <button className="btn btn-sm" type="button" onClick={() => onNavigate('rules')}>Manage rules</button>
          </div>
        </form>
      </details>
      {detailId && <TransactionModal txnId={detailId} onClose={() => setDetailId(null)} />}
      {ruleDraft && <RuleBuilderModal initialForms={ruleDraft} cats={cats} setCats={setCats} rules={rules}
        org={org} setRules={setRules} toast={toast} onClose={() => setRuleDraft(null)} />}
    </section>
  );
}
