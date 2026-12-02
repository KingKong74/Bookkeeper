import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { supabase, updateOrgSetting } from '../../lib/supabase';
import { fetchJournals } from '../../services/journalService';
import { fmtAcct } from '../../utils/helpers';

const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Brisbane', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

export function CodexAllocation({ onNavigate }) {
  const { org, orgSettings, setOrgSettings, setTxns, setJournals, catMap, toast } = useApp();
  const config = orgSettings?.codexAllocation;
  const [draft, setDraft] = useState(() => ({ enabled: false, startOn: today(), instructions: '', ...config }));
  const [reviews, setReviews] = useState([]);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!org?.id) return;
    let active = true;
    async function load() {
      const { data, error } = await supabase.from('pending_suggestions')
        .select('id, transaction_id, suggested_cat_id, reason, rule_note, transactions!inner(id, description, amount, date, category_id, account_id)')
        .eq('org_id', org.id)
        .eq('source', 'codex')
        .or('suggested_cat_id.not.is.null,rule_note.not.is.null')
        .order('created_at', { ascending: false })
        .limit(100);
      if (!active) return;
      setLoadError(Boolean(error));
      if (!error) setReviews(data || []);
    }
    load();
    const timer = setInterval(load, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [org?.id]);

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

  async function decide(review, approve) {
    setBusyId(review.id);
    try {
      if (approve) {
        const category = catMap[review.suggested_cat_id];
        if (!category) throw new Error('This category is no longer available.');
        const { data: journalId, error } = await supabase.rpc('approve_codex_allocation', {
          review_id: review.id,
          expected_category: category.id,
        });
        if (error) throw error;
        const transaction = {
          ...review.transactions,
          desc: review.transactions.description,
          amt: Number(review.transactions.amount),
          cat: category.id,
          category_id: category.id,
          journal_entry_id: journalId,
        };
        setTxns(previous => previous.some(item => item.id === transaction.id)
          ? previous.map(item => item.id === transaction.id ? { ...item, ...transaction } : item)
          : [...previous, transaction]);
        setReviews(previous => previous.map(item => item.id === review.id
          ? { ...item, suggested_cat_id: null, reason: null, transactions: { ...item.transactions, category_id: category.id } }
          : item));
        fetchJournals(org.id).then(setJournals).catch(() => toast('Allocation saved. Refresh to update the journal view.'));
      } else {
        const { error } = await supabase.from('pending_suggestions')
          .update({ suggested_cat_id: null, reason: null, rule_note: null })
          .eq('id', review.id).eq('org_id', org.id).eq('source', 'codex');
        if (error) throw error;
        setReviews(previous => previous.filter(item => item.id !== review.id));
      }
      toast(approve ? 'Allocation approved.' : 'Suggestion dismissed.');
    } catch (error) {
      toast('Codex review: ' + error.message);
    } finally {
      setBusyId(null);
    }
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
          <h3>Codex review queue</h3>
          {visible.map(review => {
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
                  <button className="btn btn-sm" disabled={busyId !== null} onClick={() => decide(review, false)}>Dismiss</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
