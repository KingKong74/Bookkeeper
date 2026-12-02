import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { updateOrgSetting } from '../../lib/supabase';
import { RuleBuilderModal } from '../../components/RuleBuilderModal';
import { extractMerchantName } from '../../utils/merchant';
import { fmtAcct } from '../../utils/helpers';

const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Brisbane', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

export function CodexAllocation({ onNavigate, codex }) {
  const { org, orgSettings, setOrgSettings, cats, setCats, catMap, rules, setRules, toast } = useApp();
  const { reviews, loadError, approve, dismiss } = codex;
  const config = orgSettings?.codexAllocation;
  const [draft, setDraft] = useState(() => ({ enabled: false, startOn: today(), instructions: '', ...config }));
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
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

  async function decide(review, accepting) {
    setBusyId(review.id);
    try {
      if (accepting) await approve(review);
      else await dismiss(review);
      toast(accepting ? 'Allocation approved.' : 'Suggestion dismissed.');
    } catch (error) {
      toast('Codex review: ' + error.message);
    } finally {
      setBusyId(null);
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

  const visible = reviews.filter(review => (!review.transactions.category_id && review.suggested_cat_id) || review.rule_note);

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
      {!loadError && config?.enabled && visible.length === 0 && (
        <p role="status" style={{ padding: '0 14px 12px' }}>No Codex reviews waiting.</p>
      )}
      {visible.length > 0 && (
        <div style={{ padding: '0 14px 12px' }}>
          <h3>Codex review queue ({visible.length})</h3>
          {visible.slice(0, 100).map(review => {
            const transaction = review.transactions;
            const category = catMap[review.suggested_cat_id];
            return (
              <div key={review.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--bd)' }}>
                <div>
                  <strong>{transaction.description}</strong> · {fmtAcct(Number(transaction.amount))}
                  {category && !transaction.category_id && <div>Suggested category · {category.l}</div>}
                  {review.reason && <div style={{ color: 'var(--stone)' }}>{review.reason}</div>}
                  {review.rule_note && <div><strong>Rule feedback</strong> · {review.rule_note}</div>}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                  {category && !transaction.category_id && <button className="btn btn-a btn-sm" disabled={busyId !== null} onClick={() => decide(review, true)}>Approve</button>}
                  {review.rule_note && <button className="btn btn-sm" onClick={() => draftRule(review)}>Draft rule</button>}
                  <button className="btn btn-sm" disabled={busyId !== null} onClick={() => decide(review, false)}>Dismiss</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {ruleDraft && <RuleBuilderModal initialForms={ruleDraft} cats={cats} setCats={setCats} rules={rules}
        org={org} setRules={setRules} toast={toast} onClose={() => setRuleDraft(null)} />}
    </section>
  );
}
