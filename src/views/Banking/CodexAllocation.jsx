import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { updateOrgSetting } from '../../lib/supabase';
import { RuleBuilderModal } from '../../components/RuleBuilderModal';
import { extractMerchantName } from '../../utils/merchant';
import { fmtAcct } from '../../utils/helpers';

const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Brisbane', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

export function CodexAllocation({ onNavigate, codex, matches, approvePayees, dismissMatch }) {
  const { org, orgSettings, setOrgSettings, cats, setCats, catMap, rules, setRules, toast } = useApp();
  const { reviews, loadError, approveChunks, dismiss } = codex;
  const config = orgSettings?.codexAllocation;
  const [draft, setDraft] = useState(() => ({ enabled: false, startOn: today(), instructions: '', ...config }));
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [filter, setFilter] = useState('all');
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

  const hasAllocation = row => !row.transactions.category_id && Boolean(row.suggested_cat_id);
  const canApprove = row => hasAllocation(row) || Boolean(row.suggested_payee);
  const combined = [
    ...reviews.filter(row => hasAllocation(row) || row.rule_note).map(row => ({ ...row, source: 'codex' })),
    ...matches,
  ].sort((a, b) => String(b.transactions.date).localeCompare(String(a.transactions.date)) || a.id.localeCompare(b.id));
  const filters = [
    { id: 'all', label: 'All', matches: () => true },
    { id: 'allocations', label: 'Allocations', matches: canApprove },
    { id: 'rules', label: 'Rules', matches: row => row.rule_note || row.source === 'rule' },
    { id: 'merchant', label: 'Merchant hints', matches: row => row.source === 'merchant' },
  ];
  const visible = combined.filter(filters.find(item => item.id === filter).matches);
  const approvable = visible.filter(canApprove);


  return (
    <section className="card" style={{ marginBottom: 14 }}>
      <div className="ch"><h3>Codex allocation</h3></div>
      <form onSubmit={saveSettings} style={{ padding: '12px 14px' }}>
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
      {loadError && <p role="status" style={{ padding: '0 14px 12px' }}>Could not load Codex reviews. Retrying automatically.</p>}
      <div style={{ padding: '0 14px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <h3>Review queue</h3>
          {approvable.length > 0 && (
            <button className="btn btn-sm" disabled={busy} onClick={() => approveRows(approvable)}>
              Approve {approvable.length} suggestions
            </button>
          )}
        </div>
        <div role="group" aria-label="Filter review queue" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
          {filters.map(item => (
            <button key={item.id} className={`btn btn-sm${filter === item.id ? ' btn-a' : ''}`}
              aria-pressed={filter === item.id} onClick={() => { setFilter(item.id); setPageSize(50); }}>
              {item.label} ({combined.filter(item.matches).length})
            </button>
          ))}
        </div>
        {progress && <p role="status">{progress}</p>}
        {visible.length === 0 && <p style={{ color: 'var(--stone)', padding: '8px 0' }}>No suggestions in this filter.</p>}
        {visible.slice(0, pageSize).map(review => {
          const transaction = review.transactions;
          const category = catMap[review.suggested_cat_id];
          return (
            <div key={review.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--bd)' }}>
              <div>
                <strong>{transaction.description}</strong> · {fmtAcct(Number(transaction.amount))}
                <div style={{ color: 'var(--stone)' }}>{review.source === 'codex' ? 'Codex' : review.source === 'rule' ? 'Saved rule' : 'Merchant hint'}</div>
                {category && hasAllocation(review) && <div>Suggested category · {category.l}</div>}
                {review.suggested_payee && <div>Suggested payee · {review.suggested_payee}</div>}
                {review.reason && <div style={{ color: 'var(--stone)' }}>{review.reason}</div>}
                {review.rule_note && <div><strong>Rule feedback</strong> · {review.rule_note}</div>}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignContent: 'flex-start', gap: 6 }}>
                {canApprove(review) && <button className="btn btn-a btn-sm" disabled={busy} onClick={() => approveRows([review])}>Approve</button>}
                {review.rule_note && <button className="btn btn-sm" onClick={() => draftRule(review)}>Draft rule</button>}
                <button className="btn btn-sm" disabled={busy} onClick={() => dismissRow(review)}>Dismiss</button>
              </div>
            </div>
          );
        })}
        {pageSize < visible.length && <button className="btn btn-sm" style={{ marginTop: 8 }}
          onClick={() => setPageSize(size => size + 50)}>Show more</button>}
      </div>
      {ruleDraft && <RuleBuilderModal initialForms={ruleDraft} cats={cats} setCats={setCats} rules={rules}
        org={org} setRules={setRules} toast={toast} onClose={() => setRuleDraft(null)} />}
    </section>
  );
}
