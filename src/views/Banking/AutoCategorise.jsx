/**
 * Review Codex proposals, saved-rule matches, and merchant hints in one queue.
 */
import { useMemo } from 'react';
import { useCodexReviews } from '../../hooks/useCodexReviews';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useApp } from '../../context/AppContext';
import { codexReviewFlag } from '../../utils/codexDigest';
import { runAutoCatRules, findMerchantSuggestion } from '../../utils/helpers';
import { supabase, upsertPayee } from '../../lib/supabase';
import { CodexAllocation } from './CodexAllocation';
import { CodexReport } from './CodexReport';
import { CodexSettings } from './CodexSettings';
import { useCodexReport } from '../../hooks/useCodexReport';

export function AutoCategorise({ onNavigate }) {
  const { txns, setTxns, cats, catMap, rules, payees, setPayees,
    org, merchantHints, orgSettings, PALETTE } = useApp();
  const codex = useCodexReviews();
  const report = useCodexReport();
  const [dismissed, setDismissed] = useLocalStorage(`ledger.suggestions.dismissed.${org?.id}`, []);
  const matches = useMemo(() => {
    const seen = new Set([...dismissed, ...codex.reviews
      .filter(review => !review.transactions.category_id && (review.suggested_cat_id || codexReviewFlag(review)))
      .map(review => review.transaction_id)]);
    const byId = new Map(txns.map(t => [t.id, t]));
    const parentIds = new Set(cats.filter(c => c.is_active !== false).map(c => c.parent_id));
    const result = [];
    function add(suggestion, source) {
      if (seen.has(suggestion.txnId)) return;
      const t = byId.get(suggestion.txnId);
      if (!t) return;
      const category = catMap[suggestion.sugCat];
      const assignable = category?.is_active !== false && category?.t
        && !parentIds.has(category.id);
      const catId = assignable ? category.id : null;
      if (!catId && !suggestion.sugPayee) return;
      seen.add(t.id);
      result.push({
        id: `${source}:${t.id}`,
        transaction_id: t.id,
        transactions: { category_id: t.cat, description: t.desc, amount: t.amt, date: t.date },
        suggested_cat_id: catId,
        suggested_payee: suggestion.sugPayee,
        reason: source === 'rule' ? `Saved rule: ${suggestion.rule}` : suggestion.reason,
        source,
      });
    }
    for (const rule of runAutoCatRules(txns, rules)) add(rule, 'rule');
    for (const t of txns) {
      if (seen.has(t.id)) continue;
      const suggestion = findMerchantSuggestion(t, cats, merchantHints, orgSettings);
      if (suggestion) add(suggestion, 'merchant');
    }
    return result;
  }, [txns, cats, catMap, rules, merchantHints, orgSettings, codex.reviews, dismissed]);

  async function approvePayees(rows) {
    const byName = new Map();
    for (const row of rows) {
      if (!row.suggested_payee) continue;
      const name = row.suggested_payee.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!byName.has(key)) byName.set(key, { name, ids: [] });
      byName.get(key).ids.push(row.transaction_id);
    }
    const existing = new Map(payees.map(payee => [payee.name.toLowerCase(), payee]));
    const assigned = new Set();
    let failed = 0;
    for (const [key, { name, ids }] of byName) {
      try {
        let payee = existing.get(key);
        if (!payee) {
          payee = await upsertPayee(org.id, name, PALETTE[existing.size % PALETTE.length]);
          existing.set(key, payee);
          setPayees(previous => previous.some(item => item.id === payee.id) ? previous : [...previous, payee]);
        }
        for (let offset = 0; offset < ids.length; offset += 100) {
          const chunk = ids.slice(offset, offset + 100);
          const { data, error } = await supabase.from('transactions').update({ payee_id: payee.id })
            .eq('org_id', org.id).is('payee_id', null).in('id', chunk).select('id');
          if (error) {
            failed += chunk.length;
            continue;
          }
          const updated = new Set(data.map(item => item.id));
          updated.forEach(id => assigned.add(id));
          setTxns(previous => previous.map(t => updated.has(t.id) ? { ...t, payee_id: payee.id, payee: payee.name } : t));
        }
      } catch {
        failed += ids.length;
      }
    }
    return { assigned, failed };
  }

  // The report is the page. Suggestions still waiting for approval (saved-rule and merchant
  // matches on imported statements, or Codex with automatic allocation off) sit underneath.
  const waiting = matches.length + codex.reviews.filter(review => !review.transactions.category_id
    && (review.suggested_cat_id || review.rule_note || codexReviewFlag(review))).length;
  const queue = (
    <CodexAllocation key={org?.id} title={report.unavailable ? 'Allocation digest' : 'Waiting for approval'}
      codex={codex} matches={matches} approvePayees={approvePayees}
      dismissMatch={review => setDismissed(previous => [...new Set([...previous, review.transaction_id])])} />
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {!report.unavailable && (report.loading
        ? <p role="status" style={{ color: 'var(--stone)' }}>Loading the Codex report…</p>
        : <CodexReport key={org?.id} report={report} />)}
      {report.loadError && <p role="status" style={{ color: 'var(--stone)' }}>Could not load the Codex report. Retrying automatically.</p>}
      {(report.unavailable || waiting > 0) && queue}
      <CodexSettings key={`settings-${org?.id}`} onNavigate={onNavigate} />
    </div>
  );
}
