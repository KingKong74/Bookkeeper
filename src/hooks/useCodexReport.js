/**
 * hooks/useCodexReport.js — codex_allocations for the Auto-categorise report, and its actions.
 *
 * Rows are polled (30s). `unavailable` means the table isn't there (migration 023 not applied),
 * and the page falls back to the suggestion queue. "Wrong?" recategorises through the same path
 * as the Transactions screen; the database trigger records the correction, and the row is
 * patched locally so the report updates at once.
 */
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useTransactions } from './useTransactions';
import { supabase, createRule, createCategoryWithCode, updateOrgSetting, updateTransaction } from '../lib/supabase';
import { suggestAccountCode } from '../utils/accountCodes';
import { postCategoryJournal } from '../services/journalService';

const COLUMNS = 'id, transaction_id, method, category_id, rule_keyword, confidence, reason, review_flag, proposal, account_proposal, remember, allocated_at, reviewed_at, corrected_to, corrected_at, transactions!inner(id, description, amount, date, category_id, account_id)';
const MISSING = new Set(['42P01', 'PGRST205', 'PGRST200']);

function chunks(list, size = 100) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function useCodexReport() {
  const { org, txns, setTxns, cats, setCats, catMap, accounts, rules, setRules, orgSettings, setOrgSettings } = useApp();
  const { assignCategory } = useTransactions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const revision = useRef(0);
  const getTransactions = useEffectEvent(() => txns);

  useEffect(() => {
    if (!org?.id) return;
    let active = true;
    let loadingPage = false;
    async function load() {
      if (loadingPage) return;
      loadingPage = true;
      const startedAt = revision.current;
      const before = new Map(getTransactions().map(t => [t.id, t]));
      const since = new Date(Date.now() - 60 * 864e5).toISOString();
      const data = [];
      const pageSize = 500;
      try {
        for (let offset = 0; active; offset += pageSize) {
          const { data: page, error } = await supabase.from('codex_allocations').select(COLUMNS)
            .eq('org_id', org.id)
            .or(`allocated_at.gte.${since},reviewed_at.is.null`)
            .order('allocated_at', { ascending: false })
            .order('id')
            .range(offset, offset + pageSize - 1);
          if (!active || revision.current !== startedAt) return;
          if (error) throw error;
          data.push(...(page || []));
          if (!page || page.length < pageSize) break;
        }
        if (!active) return;
        setLoading(false);
        setUnavailable(false);
        setLoadError(false);
        setRows(data);
        // Codex posts on the server. Keep locally edited transactions intact.
        const posted = new Map(data.filter(r => r.transactions.category_id)
          .map(r => [r.transaction_id, r.transactions.category_id]));
        if (posted.size) {
          setTxns(previous => {
            let changed = false;
            const next = previous.map(t => {
              if (t.cat || before.get(t.id) !== t || !posted.has(t.id)) return t;
              changed = true;
              const categoryId = posted.get(t.id);
              return { ...t, cat: categoryId, category_id: categoryId };
            });
            return changed ? next : previous;
          });
        }
      } catch (error) {
        if (!active) return;
        setLoading(false);
        if (MISSING.has(error.code)) {
          setUnavailable(true);
          setLoadError(false);
          setRows([]);
        } else {
          setLoadError(true);
        }
      } finally {
        loadingPage = false;
      }
    }
    load();
    const timer = setInterval(load, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [org?.id, setTxns]);

  const patch = (ids, change) => {
    revision.current += 1;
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

  /** A new account in the chart, with the next free code in its type's range. */
  const createAccount = async ({ label, type, code: wanted = '' }) => {
    const name = label.trim();
    const code = String(wanted).trim() || suggestAccountCode(cats, type, name);
    const created = await createCategoryWithCode(org.id, {
      label: name, type, account_group: name,
      sort_order: parseInt(code, 10) || 0, code, parent_id: null,
    });
    const category = { ...created, l: created.label ?? '', t: created.type ?? '', col: created.colour ?? '#888780', ac: created.account_group ?? '', is_active: true };
    setCats(previous => [...(previous || []), category]);
    return category;
  };

  /** "Wrong?": move the transaction to another category (or allocate a flagged one). */
  const reallocate = async (row, categoryId, known = null) => {
    const category = known || catMap[categoryId];
    if (!category) return;
    const loaded = txns.find(t => t.id === row.transaction_id);
    if (loaded && !known) {
      await assignCategory(row.transaction_id, categoryId);
    } else {
      // Not loaded in the app, or a category created just now (not yet in the app's category map).
      const t = row.transactions;
      const txn = loaded || { id: t.id, date: t.date, amt: Number(t.amount), desc: t.description, account_id: t.account_id };
      await updateTransaction(t.id, { category_id: categoryId });
      await postCategoryJournal(org.id, txn, category, accounts.find(a => a.id === t.account_id) || null);
      if (loaded) setTxns(previous => previous.map(x => (x.id === t.id ? { ...x, cat: categoryId, category_id: categoryId } : x)));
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

  /**
   * Move many rows to one category in a single call (recategorise_transactions, migration 029).
   * Falls back to one at a time if that function isn't on the database yet.
   */
  const moveRows = async (list, category) => {
    const moved = new Set();
    for (const part of chunks(list, 500)) {
      const { data, error } = await supabase.rpc('recategorise_transactions', {
        target_org: org.id,
        picks: part.map(row => ({ transaction_id: row.transaction_id, category_id: category.id })),
      });
      if (error) {
        if (error.code !== 'PGRST202' && error.code !== '42883') throw error;
        for (const row of part) await reallocate(row, category.id, category);
        continue;
      }
      for (const id of data?.accepted ?? []) moved.add(id);
    }
    if (!moved.size) return;
    const at = new Date().toISOString();
    setTxns(previous => previous.map(t => (moved.has(t.id) ? { ...t, cat: category.id, category_id: category.id } : t)));
    patch(list.filter(row => moved.has(row.transaction_id)).map(row => row.id), r => ({
      ...r,
      transactions: { ...r.transactions, category_id: category.id },
      corrected_to: category.id === r.category_id ? null : category.id,
      corrected_at: category.id === r.category_id ? null : at,
      reviewed_at: r.reviewed_at || at,
    }));
    if (moved.size < list.length) throw new Error(`${list.length - moved.size} could not be moved.`);
  };

  const dismissProposal = async rowIds => {
    for (const part of chunks(rowIds)) {
      const { error } = await supabase.from('codex_allocations').update({ proposal: null })
        .eq('org_id', org.id).in('id', part);
      if (error) throw error;
    }
    patch(rowIds, row => ({ ...row, proposal: null }));
  };

  /** Change a proposed rule's keyword or category. Matching another proposal merges the two. */
  const editProposal = async (rowIds, { keyword, categoryId, note = null }) => {
    const value = { keyword: keyword.trim().toLowerCase().slice(0, 80), category_id: categoryId, note: note || null };
    for (const part of chunks(rowIds)) {
      const { error } = await supabase.from('codex_allocations').update({ proposal: value })
        .eq('org_id', org.id).in('id', part);
      if (error) throw error;
    }
    patch(rowIds, row => ({ ...row, proposal: value }));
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

  /** Move to a brand-new account: create it, then reallocate. */
  const reallocateToNew = async (row, account) => {
    const category = await createAccount(account);
    await reallocate(row, category.id, category);
    return category;
  };

  const dismissAccountProposal = async rowIds => {
    for (const part of chunks(rowIds)) {
      const { error } = await supabase.from('codex_allocations').update({ account_proposal: null })
        .eq('org_id', org.id).in('id', part);
      if (error) throw error;
    }
    patch(rowIds, row => ({ ...row, account_proposal: null }));
  };

  /** Create the account Codex suggested and move its transactions there. */
  const acceptAccountProposal = async proposal => {
    const category = await createAccount(proposal);
    await moveRows(proposal.rows, category);
    await dismissAccountProposal(proposal.rowIds);
    return category;
  };

  /** Rename or retype a suggested account. Renaming onto another suggestion merges the two. */
  const editAccountProposal = async (rowIds, { label, type, note = null }) => {
    const value = { label: label.trim().slice(0, 60), type, note: note || null };
    for (const part of chunks(rowIds)) {
      const { error } = await supabase.from('codex_allocations').update({ account_proposal: value })
        .eq('org_id', org.id).in('id', part);
      if (error) throw error;
    }
    patch(rowIds, row => ({ ...row, account_proposal: value }));
  };

  /** Move a suggestion's transactions to an account that already exists instead. */
  const moveProposalTo = async (proposal, category) => {
    await moveRows(proposal.rows, category);
    await dismissAccountProposal(proposal.rowIds);
  };

  /** Codex learns from corrections; "Forget" takes one out of what it is shown. */
  const setRemembered = async (rowId, remember) => {
    const { error } = await supabase.from('codex_allocations').update({ remember })
      .eq('org_id', org.id).eq('id', rowId);
    if (error) throw error;
    patch([rowId], row => ({ ...row, remember }));
  };

  const openFlags = rows.filter(row => row.method === 'flagged' && !row.reviewed_at && !row.corrected_to).length;

  return {
    rows, openFlags, loading, unavailable, loadError, markReviewed, markAllReviewed, reallocate, reallocateToNew,
    dismissProposal, acceptProposal, editProposal, dismissAccountProposal, acceptAccountProposal, editAccountProposal, moveProposalTo, setRemembered,
  };
}
