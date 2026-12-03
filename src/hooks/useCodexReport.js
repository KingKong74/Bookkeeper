/**
 * hooks/useCodexReport.js — codex_allocations for the Auto-categorise report, and its actions.
 *
 * Rows are polled (30s). `unavailable` means the table isn't there (migration 023 not applied),
 * and the page falls back to the suggestion queue. "Wrong?" recategorises through the same path
 * as the Transactions screen; the database trigger records the correction, and the row is
 * patched locally so the report updates at once.
 */
import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useTransactions } from './useTransactions';
import { supabase, createRule, updateOrgSetting, updateTransaction } from '../lib/supabase';
import { postCategoryJournal } from '../services/journalService';

const COLUMNS = 'id, transaction_id, method, category_id, rule_keyword, confidence, reason, review_flag, proposal, allocated_at, reviewed_at, corrected_to, corrected_at, transactions!inner(id, description, amount, date, category_id, account_id)';
const MISSING = new Set(['42P01', 'PGRST205', 'PGRST200']);

function chunks(list, size = 100) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function useCodexReport() {
  const { org, txns, setTxns, catMap, accounts, rules, setRules, orgSettings, setOrgSettings } = useApp();
  const { assignCategory } = useTransactions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!org?.id) return;
    let active = true;
    async function load() {
      const since = new Date(Date.now() - 60 * 864e5).toISOString();
      const { data, error } = await supabase.from('codex_allocations').select(COLUMNS)
        .eq('org_id', org.id)
        .or(`allocated_at.gte.${since},reviewed_at.is.null`)
        .order('allocated_at', { ascending: false })
        .limit(2000);
      if (!active) return;
      setLoading(false);
      if (error) {
        if (MISSING.has(error.code)) setUnavailable(true);
        else setLoadError(true);
        return;
      }
      setUnavailable(false);
      setLoadError(false);
      setRows(data || []);
      // Codex posts on the server: bring the app's copy of those transactions up to date.
      const posted = new Map((data || []).filter(r => r.transactions.category_id).map(r => [r.transaction_id, r.transactions.category_id]));
      if (posted.size) {
        setTxns(previous => {
          let changed = false;
          const next = previous.map(t => {
            if (t.cat || !posted.has(t.id)) return t;
            changed = true;
            return { ...t, cat: posted.get(t.id), category_id: posted.get(t.id) };
          });
          return changed ? next : previous;
        });
      }
    }
    load();
    const timer = setInterval(load, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [org?.id, setTxns]);

  const patch = (ids, change) => {
    const set = new Set(ids);
    setRows(previous => previous.map(row => (set.has(row.id) ? change(row) : row)));
  };

  const markReviewed = async ids => {
    if (!ids.length) return;
    const at = new Date().toISOString();
    for (const part of chunks(ids)) {
      const { error } = await supabase.from('codex_allocations').update({ reviewed_at: at })
        .eq('org_id', org.id).in('id', part);
      if (error) throw error;
    }
    patch(ids, row => ({ ...row, reviewed_at: row.reviewed_at || at }));
  };

  /** "Mark as reviewed": everything in the report is seen, and the next report starts now. */
  const markAllReviewed = async ids => {
    await markReviewed(ids);
    const at = new Date().toISOString();
    const settings = await updateOrgSetting(org.id, 'codexReview', { ...(orgSettings?.codexReview || {}), lastReviewedAt: at });
    setOrgSettings(previous => ({ ...previous, ...settings }));
  };

  /** "Wrong?": move the transaction to another category (or allocate a flagged one). */
  const reallocate = async (row, categoryId) => {
    const category = catMap[categoryId];
    if (!category) return;
    const known = txns.find(t => t.id === row.transaction_id);
    if (known) {
      await assignCategory(row.transaction_id, categoryId);
    } else {
      const t = row.transactions;
      const txn = { id: t.id, date: t.date, amt: Number(t.amount), desc: t.description, account_id: t.account_id };
      await updateTransaction(t.id, { category_id: categoryId });
      await postCategoryJournal(org.id, txn, category, accounts.find(a => a.id === t.account_id) || null);
    }
    const at = new Date().toISOString();
    patch([row.id], r => ({
      ...r,
      transactions: { ...r.transactions, category_id: categoryId },
      corrected_to: categoryId === r.category_id ? null : categoryId,
      corrected_at: categoryId === r.category_id ? null : at,
    }));
    await markReviewed([row.id]);
  };

  const dismissProposal = async rowIds => {
    for (const part of chunks(rowIds)) {
      const { error } = await supabase.from('codex_allocations').update({ proposal: null })
        .eq('org_id', org.id).in('id', part);
      if (error) throw error;
    }
    patch(rowIds, row => ({ ...row, proposal: null }));
  };

  const acceptProposal = async proposal => {
    const created = await createRule(org.id, {
      keyword: proposal.keyword.trim().toLowerCase(),
      category_id: proposal.categoryId,
      payee_name: '',
      amt_exact: null, amt_min: null, amt_max: null, direction: null,
      sort_order: (rules || []).length,
    });
    setRules(previous => [...previous, {
      ...created, catId: created.category_id ?? '', payee: created.payee_name ?? '', keyword: created.keyword ?? '',
      amtExact: '', amtMin: '', amtMax: '', direction: created.direction ?? '',
    }]);
    await dismissProposal(proposal.rowIds);
    return created;
  };

  return { rows, loading, unavailable, loadError, markReviewed, markAllReviewed, reallocate, dismissProposal, acceptProposal };
}

/** Open flagged allocations, for the sidebar badge. 0 when the table isn't there. */
export function useOpenCodexFlags(orgId) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!orgId) return;
    let active = true;
    async function load() {
      const { count: open, error } = await supabase.from('codex_allocations').select('id', { count: 'exact', head: true })
        .eq('org_id', orgId).eq('method', 'flagged').is('reviewed_at', null).is('corrected_to', null);
      if (active) setCount(error ? 0 : open || 0);
    }
    load();
    const timer = setInterval(load, 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [orgId]);
  return count;
}
