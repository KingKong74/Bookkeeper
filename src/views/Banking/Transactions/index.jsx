/**
 * views/Banking/Transactions/index.jsx
 * Page orchestrator — state, handlers, data flow.
 * Ledger layout (design 2): header, stat strip, status tabs + account chips,
 * filter row, then the table. UI lives in TransactionFilters and TransactionRow.
 */
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { codexReviewFlag } from '../../../utils/codexDigest';
import { useCodexReviews } from '../../../hooks/useCodexReviews';
import { useLocalStorage } from '../../../hooks/useLocalStorage';
import { useApp } from '../../../context/AppContext';
import { TransactionModal }    from '../TransactionModal';
import { AddTransactionModal } from '../AddTransactionModal';
import { fmt, filterByDateRange, runAutoCatRules, findMerchantSuggestion } from '../../../utils/helpers';
import { extractMerchantName } from '../../../utils/merchant.js';
import { updateTransaction, deleteTransaction, createCategory, createCategoryWithCode } from '../../../lib/supabase';
import { upsertPayee } from '../../../services/categoryService';
import { fetchJournals, postCategoryJournal } from '../../../services/journalService';
import { logAudit } from '../../../lib/audit';
import { transactionFlows } from '../../../utils/transferMatches';
import { TransferMatches } from './TransferMatches';
import { TransactionFilters } from './TransactionFilters';
import { TransactionRow }     from './TransactionRow';
import { DeleteToast }        from './DeleteToast';
import { SUPPRESS_KEY_PAYEE, SUPPRESS_KEY_CAT, recordSuppression, isSuppressed } from './transactionHelpers';

const CAT_TYPE_ORDER = ['income', 'expense', 'asset', 'liability', 'equity'];

export function Transactions({ transfers, defaultAccountTab = null, onClearDefaultTab, drill, onClearDrill, onNavigate }) {
  const { txns, setTxns, cats, setCats, catMap, rules, payees, setPayees,
          accounts, setJournals, toast, org, user, PALETTE, merchantHints, orgSettings } = useApp();

  const { reviews, approveChunks, dismiss: dismissCodex, requestReview } = useCodexReviews();
  const [transferView, setTransferView] = useState(null);
  const suggestedIds = useMemo(() => new Set(transfers.possible.flatMap(p => [p.out.id, p.into.id])), [transfers.possible]);
  const [requestingReview, setRequestingReview] = useState(false);
  const [reviewStatus, setReviewStatus] = useState('');
  const [approvalProgress, setApprovalProgress] = useState(null);
  const acceptingSuggestions = approvalProgress !== null;
  const codexByTransaction = useMemo(() => new Map(
    reviews.filter(review => !review.transactions.category_id && (review.suggested_cat_id || review.rule_note || review.reason || (review.review_flag && review.review_flag !== 'none')))
      .map(review => [review.transaction_id, review]),
  ), [reviews]);

  const [savedAccountTab, setAccountTab] = useLocalStorage('ledger.transactions.accountTab', null);
  const [allocTab,      setAllocTab]      = useLocalStorage('ledger.transactions.allocTab', 'uncategorised'); // default to Reconcile tab
  const [search,        setSearch]        = useState('');
  const [typeFilter,    setTypeFilter]    = useLocalStorage('ledger.transactions.typeFilter', '');
  const [payeeFilter,   setPayeeFilter]   = useLocalStorage('ledger.transactions.payeeFilter', '');
  const [selected,      setSelected]      = useState(new Set());
  const [showFilter,    setShowFilter]    = useState(false);
  // Local date range applies when both dates are set
  const [localDateFrom, setLocalDateFrom] = useLocalStorage('ledger.transactions.localDateFrom', '');
  const [localDateTo,   setLocalDateTo]   = useLocalStorage('ledger.transactions.localDateTo', '');
  const [sortCol,     setSortCol]     = useLocalStorage('ledger.transactions.sortCol', 'date');
  const [sortDir,     setSortDir]     = useLocalStorage('ledger.transactions.sortDir', 'desc');

  const [pageSize, setPageSize] = useLocalStorage('ledger.transactions.pageSize', 50);
  const [page, setPage] = useState({ key: '', index: 0 });
  const tableRef = useRef(null);

  const requestedAccountTab = defaultAccountTab ?? savedAccountTab;
  const accountTab = requestedAccountTab === 'unlinked' || accounts?.some(account => account.id === requestedAccountTab)
    ? requestedAccountTab
    : null;

  function toggleSort(col) {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortCol(col); setSortDir(col === 'date' ? 'desc' : 'asc'); }
  }

  // Auto-assign payees from description matching — runs once per session on mount.
  // Sequential (not parallel) to avoid overwhelming the browser connection pool.
  const autoPayeeRanRef = useRef(false);
  useEffect(() => {
    if (autoPayeeRanRef.current) return;
    if (!txns?.length || !payees?.length) return;
    autoPayeeRanRef.current = true;

    const unassigned = txns.filter(t => !t.payee_id);
    if (!unassigned.length) return;

    const sortedPayees = [...payees].sort((a, b) => (b.name || '').length - (a.name || '').length);
    const toAssign = [];
    for (const t of unassigned) {
      const desc = (t.desc || t.description || '').toLowerCase();
      if (!desc) continue;
      const _merchant = (extractMerchantName(t.desc || '') || '').toLowerCase();
      if (_merchant && isSuppressed(SUPPRESS_KEY_PAYEE, _merchant)) continue;
      let matched = sortedPayees.find(p => { const name = (p.name || '').toLowerCase(); return name.length >= 3 && desc.includes(name); });
      if (!matched && _merchant.length >= 3) {
        matched = sortedPayees.find(p => { const name = (p.name || '').toLowerCase(); return name === _merchant || _merchant.startsWith(name) || name.startsWith(_merchant); });
      }
      if (matched) toAssign.push({ txnId: t.id, payeeId: matched.id, payeeName: matched.name });
    }
    if (!toAssign.length) return;

    // Apply optimistically to UI immediately — no network wait
    setTxns(p => (p || []).map(t => {
      const found = toAssign.find(a => a.txnId === t.id);
      return found ? { ...t, payee: found.payeeName, payee_id: found.payeeId } : t;
    }));

    // Persist to DB in small sequential batches to avoid connection exhaustion
    (async () => {
      const BATCH = 5;
      for (let i = 0; i < toAssign.length; i += BATCH) {
        const chunk = toAssign.slice(i, i + BATCH);
        await Promise.allSettled(
          chunk.map(({ txnId, payeeId }) => updateTransaction(txnId, { payee_id: payeeId }).catch(() => {}))
        );
        // Small pause between batches
        if (i + BATCH < toAssign.length) await new Promise(r => setTimeout(r, 50));
      }
    })();
  }, []); // eslint-disable-line

  const [bulkCatDD,   setBulkCatDD]   = useState(false);
  const bulkBtnRef                    = useRef(null);
  const [bulkPayeeId, setBulkPayeeId] = useState('');
  const [bulkCatQ,    setBulkCatQ]    = useState('');
  const [bulkBankId,  setBulkBankId]  = useState('');
  const [detailId,    setDetailId]    = useState(null);
  const [showAdd,     setShowAdd]     = useState(false);
  const [newCatDraft, setNewCatDraft] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [justAllocated, setJustAllocated] = useState(new Set());
  const lastClickedIdx  = useRef(null);
  const journalTimers   = useRef({}); // debounce rapid re-categorisation

  useEffect(() => {
    if (defaultAccountTab !== null) { setAccountTab(defaultAccountTab); onClearDefaultTab?.(); }
  }, [defaultAccountTab]); // eslint-disable-line

  useEffect(() => {
    if (!drill) return;
    setAccountTab(drill.accountId);
    setAllocTab(drill.allocation);
    setLocalDateFrom('2000-01-01');
    setLocalDateTo(drill.to);
    setTypeFilter('');
    setPayeeFilter('');
    setSearch('');
    onClearDrill?.();
  }, [drill]); // eslint-disable-line

  const catsByType = useMemo(() => {
    const g = {}; CAT_TYPE_ORDER.forEach(t => { g[t] = []; });
    (cats || []).forEach(c => { if (g[c.t]) g[c.t].push(c); });
    return g;
  }, [cats]);

  const baseFt = useMemo(() => {
    // If local date filter set, use it; otherwise show ALL transactions (no date limit)
    let ft = (localDateFrom && localDateTo)
      ? filterByDateRange(txns || [], localDateFrom, localDateTo)
      : (txns || []);
    if (accountTab === 'unlinked') ft = ft.filter(t => !t.account_id);
    else if (accountTab)           ft = ft.filter(t => t.account_id === accountTab);
    return ft;
  }, [txns, localDateFrom, localDateTo, accountTab]);

  const pendingCatMap = useMemo(() => {
    // Only process VISIBLE uncategorised transactions (baseFt), not all 890+
    const unalloc = baseFt.filter(t => !t.cat && !t._dismissed);
    const map = {};
    runAutoCatRules(unalloc, rules || []).forEach(s => { map[s.txnId] = s; });
    for (const t of unalloc) {
      const review = codexByTransaction.get(t.id);
      if (review) {
        map[t.id] = { sugCat: review.suggested_cat_id, codexReview: review, reason: review.reason || review.rule_note };
        continue;
      }
      if (map[t.id]?.sugCat) continue;
      const suggestion = findMerchantSuggestion(t, cats, merchantHints, orgSettings);
      if (suggestion) map[t.id] = suggestion;
    }
    return map;
  }, [baseFt, rules, cats, merchantHints, orgSettings, codexByTransaction]);

  const recon = useMemo(() => {
    const total = baseFt.length, matched = baseFt.filter(t => !!t.cat).length;
    const { totalIn, totalOut } = transactionFlows(baseFt, accountTab);
    return { total, matched, unmatched: total - matched, pct: total > 0 ? Math.round(matched / total * 100) : 0, totalIn, totalOut };
  }, [baseFt, accountTab]);

  const matchingTxns = useMemo(() => {
    let ft = baseFt;
    if (search) { const q = search.toLowerCase(); ft = ft.filter(t => (t.desc || '').toLowerCase().includes(q) || (t.payee || '').toLowerCase().includes(q) || (t.date || '').includes(q) || Math.abs(t.amt ?? 0).toFixed(2).includes(q)); }
    if (typeFilter === 'in')  ft = ft.filter(t => t.amt > 0);
    if (typeFilter === 'out') ft = ft.filter(t => t.amt < 0);
    if (payeeFilter === '__none') ft = ft.filter(t => !t.payee);
    else if (payeeFilter) ft = ft.filter(t => t.payee === payeeFilter);
    return ft;
  }, [baseFt, search, typeFilter, payeeFilter]);

  const categorisedCount = matchingTxns.filter(t => !!t.cat).length;
  const ft = useMemo(() => {
    let ft = matchingTxns;
    if (allocTab === 'uncategorised') ft = ft.filter(t => !t.cat);
    if (allocTab === 'categorised') ft = ft.filter(t => !!t.cat);
    return [...ft].sort((a, b) => {
      let av, bv;
      if      (sortCol === 'date')  { av = a.date || '';  bv = b.date || ''; }
      else if (sortCol === 'desc')  { av = (a.desc || a.description || '').toLowerCase(); bv = (b.desc || b.description || '').toLowerCase(); }
      else if (sortCol === 'payee') { av = (a.payee || '').toLowerCase(); bv = (b.payee || '').toLowerCase(); }
      else if (sortCol === 'amt')   { av = a.amt ?? 0;   bv = b.amt ?? 0; }
      else if (sortCol === 'cat')   { av = (catMap[a.cat]?.l || '').toLowerCase(); bv = (catMap[b.cat]?.l || '').toLowerCase(); }
      else                          { av = a.date || '';  bv = b.date || ''; }
      if (av < bv) return sortDir === 'asc' ? -1 : 1;
      if (av > bv) return sortDir === 'asc' ? 1 : -1;
      // Same-day tiebreaker: use post_datetime (exact Basiq posting time) if available.
      // This gives us true intraday chronological order from the bank.
      const pa = a.post_datetime || '', pb = b.post_datetime || '';
      if (pa && pb && pa !== pb) {
        return sortDir === 'asc' ? pa.localeCompare(pb) : pb.localeCompare(pa);
      }
      // Fallback: credits post LAST chronologically = FIRST in desc display
      const aIsCredit = (a.amt ?? 0) > 0, bIsCredit = (b.amt ?? 0) > 0;
      if (aIsCredit !== bIsCredit) {
        return sortDir === 'asc'
          ? (aIsCredit ? 1 : -1)
          : (aIsCredit ? -1 : 1);
      }
      return 0;
    });
  }, [matchingTxns, allocTab, sortCol, sortDir, catMap]);

  const rowsPerPage = [25, 50, 100].includes(pageSize) ? pageSize : 50;
  const pageKey = JSON.stringify([accountTab, allocTab, search, typeFilter, payeeFilter, localDateFrom, localDateTo, sortCol, sortDir, rowsPerPage]);
  const pageCount = Math.max(1, Math.ceil(ft.length / rowsPerPage));
  const pageIndex = page.key === pageKey ? Math.min(page.index, pageCount - 1) : 0;
  const pageStart = pageIndex * rowsPerPage;
  const pageRows = useMemo(() => ft.slice(pageStart, pageStart + rowsPerPage), [ft, pageStart, rowsPerPage]);

  function goToPage(index) {
    setPage({ key: pageKey, index });
    lastClickedIdx.current = null;
    tableRef.current?.scrollIntoView({ block: 'start' });
  }

  useEffect(() => {
    function onKeyDown(event) {
      if (event.target.closest?.('dialog')) return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'a' &&
        !event.target.matches('input,textarea,select,[contenteditable="true"]')) {
        event.preventDefault();
        setSelected(previous => new Set([...previous, ...pageRows.filter(t => !t.transfer_id).map(t => t.id)]));
      }
      if (event.key === 'Escape') setSelected(new Set());
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [pageRows]);

  const showBalance = allocTab === 'all' && !!accountTab && accountTab !== 'unlinked'; // Running balance only for a single account's full list

  // Running balance: computed directly from ft (the displayed rows) in display order.
  // This guarantees the balance shown for each row matches exactly the order the user sees.
  // ft is already sorted newest-first; we reverse it to walk oldest→newest.
  // showBalance is only true when a single account is selected, so ft is already per-account.
  const runningBal = useMemo(() => {
    if (!showBalance || !accountTab) return {};
    const acct  = (accounts || []).find(a => a.id === accountTab);
    if (!acct) return {};
    const rawOb = parseFloat(acct.opening_balance) || 0;
    const isCC  = acct.type === 'credit_card' || acct.type === 'loan';

    // Walk oldest→newest (reverse of display order)
    const oldest = [...ft].reverse();

    // Determine starting balance before the first displayed transaction.
    // We use ob as the starting point — it represents the account balance
    // before we imported any transactions (Basiq ob = balance at sync time,
    // but we treat it as the balance before the oldest txn we show).
    // For CC: ob from Basiq is negative → abs(ob) = amount owed at start.
    let running = isCC ? Math.abs(rawOb) : rawOb;

    const map = {};
    oldest.forEach(t => {
      const amt = t.amt ?? 0;
      if (isCC) {
        // CC: spending (neg amt) → more owed; payment (pos) → less owed
        running = running - amt;
        map[t.id] = -running; // negative = liability convention (shows in brackets)
      } else {
        running += amt; // deposits +, spending -
        map[t.id] = running;
      }
    });
    return map;
  }, [ft, accounts, accountTab, showBalance]);

  const unlinkedCount = useMemo(() => (txns || []).filter(t => !t.account_id).length, [txns]);

  // Leaf-account suggestion for a txn (parents with active children aren't assignable)
  function sugFor(t) {
    const sid = !t.cat && pendingCatMap[t.id]?.sugCat;
    if (!sid || !catMap[sid]) return null;
    return (cats || []).some(ch => ch.parent_id === sid && ch.is_active !== false) ? null : sid;
  }
  const sugIds = ft.filter(t => {
    const review = pendingCatMap[t.id]?.codexReview;
    return sugFor(t) && (!review || !codexReviewFlag(review));
  }).map(t => t.id);
  const selSugIds = sugIds.filter(id => selected.has(id));

  const codexCandidates = ft.filter(t => !t.cat && !t.pending_import && (!selected.size || selected.has(t.id)));

  async function runCodexReview() {
    setRequestingReview(true);
    try {
      const ids = codexCandidates.map(t => t.id);
      let count = 0;
      for (let i = 0; i < ids.length; i += 1000) {
        count += await requestReview(ids.slice(i, i + 1000));
      }
      setReviewStatus(count
        ? `Queued ${count} transaction${count === 1 ? '' : 's'} for Codex. Suggestions will appear here.`
        : 'These transactions are already queued or reviewed.');
    } catch (error) {
      setReviewStatus('Could not queue Codex review: ' + error.message);
    } finally {
      setRequestingReview(false);
    }
  }

  async function acceptSuggestions(ids) {
    if (acceptingSuggestions) return;
    const byId = new Map(txns.map(t => [t.id, t]));
    const picks = ids.flatMap(id => {
      const t = byId.get(id);
      const catId = t && sugFor(t);
      return catId ? [{ txnId: id, catId, reviewId: pendingCatMap[id]?.codexReview?.id }] : [];
    });
    if (!picks.length) return;
    setApprovalProgress({ done: 0, total: picks.length });
    try {
      const { accepted, failed, skipped } = await approveChunks(picks, done => {
        setApprovalProgress({ done, total: picks.length });
      });
      clearSel();
      const summary = [`Accepted ${accepted} suggestion${accepted === 1 ? '' : 's'}.`];
      if (skipped) summary.push(`${skipped} already allocated or no longer available.`);
      if (failed) summary.push(`${failed} failed and can be retried.`);
      toast(summary.join(' '));
    } catch (error) {
      toast('Could not finish approving suggestions: ' + error.message);
    } finally {
      setApprovalProgress(null);
    }
  }

  async function dismissSuggestion(id) {
    try {
      await dismissCodex(pendingCatMap[id].codexReview);
      toast('Codex suggestion dismissed.');
    } catch (error) {
      toast('Could not dismiss suggestion: ' + error.message);
    }
  }

  // ── Handlers ──────────────────────────────────────────────────────────────
  async function allocateCat(txnId, catId) {
    const txn = txns.find(t => t.id === txnId);
    const prev = txn?.cat ? catMap[txn.cat]?.l : null;
    const next = catId ? catMap[catId]?.l : null;
    const pending = pendingCatMap[txnId];
    const sugPayeeName = (!txn?.payee && pending?.sugPayee) ? pending.sugPayee : null;

    // ── Optimistic UI update first — instant feedback ───────────────────────
    setTxns(p => (p || []).map(t => t.id === txnId ? { ...t, cat: catId ?? null, category_id: catId ?? null } : t));

    const updates = { category_id: catId ?? null };
    let newPayeeObj = null;
    if (sugPayeeName) {
      try {
        const col = PALETTE[(payees || []).length % (PALETTE || ['#888']).length];
        newPayeeObj = await upsertPayee(org.id, sugPayeeName, col);
        if (!payees?.find(x => x.name?.toLowerCase() === sugPayeeName.toLowerCase())) setPayees(prev => [...(prev || []), newPayeeObj]);
        updates.payee_id = newPayeeObj.id;
        setTxns(p => (p || []).map(t => t.id === txnId ? { ...t, payee: newPayeeObj.name, payee_id: newPayeeObj.id } : t));
      } catch (e) { console.warn('Payee assign failed:', e.message); }
    }

    updateTransaction(txnId, updates).catch(e => console.warn('updateTxn failed:', e.message));
    if (!catId && txn) { const k = (extractMerchantName(txn.desc || txn.description || '') || '').toLowerCase(); if (k) recordSuppression(SUPPRESS_KEY_CAT, k); }
    logAudit({ orgId: org.id, userId: user?.id, transaction: txn, action: catId ? 'category_changed' : 'unallocated', changedFields: { category: { from: prev ?? 'Unallocated', to: next ?? 'Unallocated' } } }).catch(() => {});
    if (catId) {
      const cat = catMap[catId], acct = txn?.account_id ? (accounts || []).find(a => a.id === txn.account_id) : null;
      // Debounce rapid re-categorisation: cancel pending journal post for this txn
      if (journalTimers.current[txnId]) clearTimeout(journalTimers.current[txnId]);
      journalTimers.current[txnId] = setTimeout(() => {
        delete journalTimers.current[txnId];
        postCategoryJournal(org.id, txn ?? { id: txnId, date: '', desc: '', amt: 0 }, cat, acct)
          .then(entry => {
            if (entry) {
              // Update transaction with the journal entry id
              setTxns(p => (p || []).map(t => t.id === txnId ? { ...t, journal_entry_id: entry.id } : t));
              // Refresh journals so GL and Journals view update without reload
              return fetchJournals(org.id).then(setJournals);
            }
          })
          .catch(e => toast('Could not update journal: ' + e.message));
      }, 400); // wait 400ms — if user changes category again, the timer resets
    }
    if (catId && allocTab === 'uncategorised') {
      setJustAllocated(p => new Set([...p, txnId]));
      setTimeout(() => setJustAllocated(p => { const n = new Set(p); n.delete(txnId); return n; }), 2500);
    }

  }

  async function allocatePayee(txnId, payeeObj) {
    const txn = txns.find(t => t.id === txnId);
    if (!payeeObj && txn) { const k = (extractMerchantName(txn.desc || txn.description || '') || '').toLowerCase(); if (k) recordSuppression(SUPPRESS_KEY_PAYEE, k); }
    setTxns(p => (p || []).map(t => t.id === txnId ? { ...t, payee: payeeObj?.name ?? '', payee_id: payeeObj?.id ?? null } : t));
    updateTransaction(txnId, { payee_id: payeeObj?.id ?? null }).catch(() => {});
    if (txn) logAudit({ orgId: org.id, userId: user?.id, transaction: txn, action: 'payee_changed', changedFields: { payee: { from: txn.payee || 'None', to: payeeObj?.name || 'None' } } }).catch(() => {});
  }

  async function handleCreateCat(label) {
    if (label.startsWith('__code__:')) {
      const code = label.replace('__code__:', '');
      if (code.includes('/')) {
        const [parentCode] = code.split('/');
        const parentAcc = (cats || []).find(c => c.code === parentCode && c.is_active !== false);
        return new Promise(resolve => setNewCatDraft({ label: '', code, parentAcc, suffix: code.split('/')[1], isSub: true, resolve }));
      }
      return new Promise(resolve => setNewCatDraft({ label: '', code, resolve }));
    }
    return new Promise(resolve => setNewCatDraft({ label: label.trim(), resolve }));
  }

  function suggestAccountCode(type, label) {
    const TYPE_RANGES = { asset: [100, 399], liability: [400, 599], equity: [600, 699], income: [700, 799], expense: [800, 998] };
    const [lo, hi] = TYPE_RANGES[type] || [800, 998];
    const used = new Set((cats || []).filter(c => c.code && !c.code.includes('/')).map(c => parseInt(c.code)).filter(n => !isNaN(n)));
    if (!label?.trim()) { for (let n = lo; n <= hi; n++) { if (!used.has(n)) return String(n); } return null; }
    const peers = (cats || []).filter(c => c.t === type && c.is_active !== false && c.code && !c.code.includes('/')).sort((a, b) => (a.l || '').localeCompare(b.l || ''));
    const insertIdx = peers.findIndex(p => (p.l || '').toLowerCase() > label.toLowerCase());
    const insertPos = insertIdx === -1 ? peers.length : insertIdx;
    const rangeSize = hi - lo + 1;
    const idealNum  = lo + Math.round((insertPos / (peers.length + 1)) * rangeSize);
    for (let delta = 0; delta <= rangeSize; delta++) {
      if (!used.has(idealNum + delta) && idealNum + delta <= hi) return String(idealNum + delta);
      if (!used.has(idealNum - delta) && idealNum - delta >= lo) return String(idealNum - delta);
    }
    return null;
  }

  async function confirmCreateCat(type) {
    if (!newCatDraft) return;
    const { label, code: draftCode, parentAcc, isSub, resolve } = newCatDraft;
    setNewCatDraft(null);
    const effectiveType = isSub && parentAcc ? parentAcc.t : type;
    const code = draftCode || suggestAccountCode(effectiveType, label);
    const payload = { label, type: effectiveType, account_group: label, colour: parentAcc?.col || PALETTE[(cats || []).length % PALETTE.length] || '#888780', sort_order: parseInt(code) || (cats || []).length, code, parent_id: parentAcc?.id || null };
    try {
      const created = await createCategoryWithCode(org.id, payload);
      const norm = { ...created, l: created.label, t: created.type, col: created.colour, ac: created.account_group, code: created.code || null, is_active: true, parent_id: created.parent_id || null };
      setCats(prev => [...(prev || []), norm]);
      toast(`Account "${label}" created${code ? ` (${code})` : ''}.`);
      resolve(norm);
    } catch (e) { toast('Could not create account: ' + e.message); resolve(null); }
  }

  async function saveDesc(txnId, desc) {
    await updateTransaction(txnId, { description: desc });
    setTxns(p => (p || []).map(t => t.id === txnId ? { ...t, desc, description: desc } : t));
  }

  async function bulkAssignBank(accountId) {
    if (!accountId || selected.size === 0) return;
    const ids = [...selected];
    // Optimistic update first
    setTxns(p => (p || []).map(t => selected.has(t.id) ? { ...t, account_id: accountId } : t));
    setSelected(new Set()); setBulkBankId('');
    toast(`${ids.length} transactions assigned to ${(accounts || []).find(a => a.id === accountId)?.name || 'account'}.`);
    // Sequential batches to avoid connection exhaustion
    const BATCH = 10;
    for (let i = 0; i < ids.length; i += BATCH) {
      await Promise.allSettled(ids.slice(i, i + BATCH).map(id => updateTransaction(id, { account_id: accountId }).catch(() => {})));
      if (i + BATCH < ids.length) await new Promise(r => setTimeout(r, 50));
    }
  }

  async function bulkAllocate(catId) {
    if (selected.size === 0) return;
    const ids = [...selected];
    const isUnassign = !catId;
    const updates = { category_id: catId || null };
    let payeeObj = null;
    if (!isUnassign && bulkPayeeId) { payeeObj = (payees || []).find(p => p.id === bulkPayeeId) || null; if (payeeObj) updates.payee_id = payeeObj.id; }
    await Promise.all(ids.map(id => updateTransaction(id, updates)));
    setTxns(p => (p || []).map(t => selected.has(t.id) ? { ...t, cat: catId ?? null, category_id: catId ?? null, payee: isUnassign ? '' : (payeeObj?.name ?? t.payee), payee_id: isUnassign ? null : (payeeObj?.id ?? t.payee_id) } : t));
    setSelected(new Set()); setBulkCatDD(false); setBulkPayeeId(''); setBulkCatQ('');
    toast(`${ids.length} transaction${ids.length > 1 ? 's' : ''} → ${isUnassign ? 'Unassigned' : catMap[catId]?.l}.`);
    if (!isUnassign) {
      const cat = catMap[catId];
      // Sequential batches — avoid ERR_INSUFFICIENT_RESOURCES from hundreds of simultaneous PATCHes
      const txnsToPost = (txns || []).filter(t => ids.includes(t.id));
      (async () => {
        const BATCH = 5;
        for (let i = 0; i < txnsToPost.length; i += BATCH) {
          const chunk = txnsToPost.slice(i, i + BATCH);
          await Promise.allSettled(chunk.map(txn => {
            const acct = txn.account_id ? (accounts || []).find(a => a.id === txn.account_id) : null;
            return postCategoryJournal(org.id, txn, cat, acct).catch(e => console.warn('Bulk journal failed:', e.message));
          }));
          if (i + BATCH < txnsToPost.length) await new Promise(r => setTimeout(r, 80));
        }
        await fetchJournals(org.id).then(setJournals).catch(e => toast('Could not refresh reports: ' + e.message));
      })();
    }
  }

  function requestDelete(e, txn) { e.stopPropagation(); setPendingDelete(txn); }
  async function confirmDelete() {
    const txn = pendingDelete; setPendingDelete(null);
    await logAudit({ orgId: org.id, userId: user?.id, transaction: txn, action: 'deleted' });
    await deleteTransaction(txn.id);
    setTxns(p => (p || []).filter(t => t.id !== txn.id));
    toast('Transaction deleted.');
  }



  function toggleSelect(e, id) {
    e.stopPropagation();
    const idx = pageRows.findIndex(t => t.id === id);
    const clicked = lastClickedIdx.current;
    if (e.shiftKey && clicked?.key === pageKey && clicked.index === pageIndex && pageRows[clicked.row]?.id === clicked.id) {
      const lo = Math.min(clicked.row, idx), hi = Math.max(clicked.row, idx);
      setSelected(previous => new Set([...previous, ...pageRows.slice(lo, hi + 1).filter(t => !t.transfer_id).map(t => t.id)]));
    } else {
      setSelected(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
      lastClickedIdx.current = { key: pageKey, index: pageIndex, row: idx, id };
    }
  }
  function selectPage(checked) {
    setSelected(previous => {
      const next = new Set(previous);
      for (const t of pageRows) {
        if (t.transfer_id) continue;
        if (checked) next.add(t.id);
        else next.delete(t.id);
      }
      return next;
    });
  }
  function clearSel()  { setSelected(new Set()); }
  function switchAccount(id) { setAccountTab(id); clearSel(); setAllocTab('all'); }

  return (
    <>
      <div className="tx-page">
        {transferView !== null && <TransferMatches transfers={transfers} initialId={transferView} onClose={() => setTransferView(null)} />}
        <TransactionFilters
          accounts={accounts} txns={txns}
          accountTab={accountTab} switchAccount={switchAccount} unlinkedCount={unlinkedCount}
          recon={recon}
          allocTab={allocTab} setAllocTab={setAllocTab} matchingCount={matchingTxns.length} categorisedCount={categorisedCount}
          search={search} setSearch={setSearch} typeFilter={typeFilter} setTypeFilter={setTypeFilter}
          payeeFilter={payeeFilter} setPayeeFilter={setPayeeFilter} payees={payees}
          selected={selected} clearSel={clearSel} ft={ft}
          bulkCatDD={bulkCatDD} setBulkCatDD={setBulkCatDD} bulkBtnRef={bulkBtnRef}
          bulkPayeeId={bulkPayeeId} setBulkPayeeId={setBulkPayeeId}
          bulkCatQ={bulkCatQ} setBulkCatQ={setBulkCatQ}
          bulkBankId={bulkBankId} setBulkBankId={setBulkBankId}
          cats={cats} catsByType={catsByType}
          bulkAllocate={bulkAllocate} bulkAssignBank={bulkAssignBank}
          sugIds={sugIds} selSugIds={selSugIds} acceptSuggestions={acceptSuggestions} approvalProgress={approvalProgress}
          runCodexReview={runCodexReview} canRunCodex={codexCandidates.length > 0 && !requestingReview} reviewStatus={reviewStatus}
          setShowAdd={setShowAdd} onImport={onNavigate ? () => onNavigate('import') : null} onPayees={onNavigate ? () => onNavigate('payees') : null}
          allTxns={txns}
          showFilter={showFilter} setShowFilter={setShowFilter}
          localDateFrom={localDateFrom} setLocalDateFrom={setLocalDateFrom}
          localDateTo={localDateTo} setLocalDateTo={setLocalDateTo}
        />

        <div className="tx-table-wrap" ref={tableRef}>
          <table className="tx-table">
            <colgroup>
              <col style={{ width: 32 }} />
              <col style={{ width: 76 }} />
              <col />
              <col style={{ width: 160 }} />
              <col style={{ width: 270 }} />
              {accountTab === null && <col style={{ width: 150 }} />}
              {showBalance && <col style={{ width: 110 }} />}
              <col style={{ width: 116 }} />
              <col style={{ width: 56 }} />
            </colgroup>
            <thead>
              <tr>
                <th className="tx-nosort">
                  <input type="checkbox" className="tx-check" aria-label="Select transactions on this page"
                    checked={pageRows.some(t => !t.transfer_id) && pageRows.every(t => t.transfer_id || selected.has(t.id))}
                    onChange={event => selectPage(event.target.checked)} />
                </th>
                {[['date', 'Date'], ['desc', 'Description'], ['payee', 'Payee'], ['cat', 'Category']].map(([col, label]) => (
                  <th key={col} className={sortCol === col ? 'sorted' : ''} onClick={() => toggleSort(col)}>
                    {label}<span className="tx-sort">{sortCol === col ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span>
                  </th>
                ))}
                {accountTab === null && <th className="tx-nosort">Source</th>}
                {showBalance && <th className="tx-nosort" style={{ textAlign: 'right' }}>Balance</th>}
                <th className={sortCol === 'amt' ? 'sorted' : ''} onClick={() => toggleSort('amt')} style={{ textAlign: 'right' }}>
                  Amount<span className="tx-sort">{sortCol === 'amt' ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span>
                </th>
                <th className="tx-nosort" />
              </tr>
            </thead>
            <tbody>
              {pageRows.map(t => (
                <TransactionRow suggestedTransfer={suggestedIds.has(t.id)} onTransfer={id => { clearSel(); setTransferView(id); }}
                  key={t.id}
                  t={t}
                  cats={cats} catMap={catMap} payees={payees} setPayees={setPayees}
                  accounts={accounts} accountTab={accountTab}
                  pendingCatMap={pendingCatMap} justAllocated={justAllocated} selected={selected}
                  allocateCat={allocateCat} allocatePayee={allocatePayee}
                  acceptSuggestion={id => acceptSuggestions([id])} dismissSuggestion={dismissSuggestion} acceptingSuggestions={acceptingSuggestions}
                  saveDesc={saveDesc} handleCreateCat={handleCreateCat}
                  toggleSelect={toggleSelect} requestDelete={requestDelete} setDetailId={setDetailId} openRuleFeedback={() => onNavigate?.('approve')}
                  org={org} PALETTE={PALETTE}
                  runningBal={showBalance ? runningBal[t.id] : null}
                  showBalance={showBalance}
                />
              ))}
              {ft.length === 0 && (
                <tr><td colSpan={7 + (accountTab === null ? 1 : 0) + (showBalance ? 1 : 0)} className="tx-empty">
                  {accountTab === 'unlinked' ? 'No unlinked transactions — all transactions are assigned to a bank account.'
                    : accountTab && baseFt.length === 0 ? 'No transactions linked to this account.'
                    : allocTab === 'uncategorised' && !search && !typeFilter && !payeeFilter ? 'All caught up — nothing to review.'
                    : 'No transactions match these filters.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        {ft.length > 0 && (
          <nav className="tx-pagination" aria-label="Transaction pages">
            <span role="status">Showing {pageStart + 1}–{Math.min(pageStart + rowsPerPage, ft.length)} of {ft.length.toLocaleString()}</span>
            <label>Rows per page
              <select className="tx-select" value={rowsPerPage} onChange={event => setPageSize(Number(event.target.value))}>
                {[25, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <div className="tx-page-buttons">
              <button type="button" className="tx-btn" disabled={pageIndex === 0} onClick={() => goToPage(pageIndex - 1)}>Previous</button>
              <span>Page {pageIndex + 1} of {pageCount}</span>
              <button type="button" className="tx-btn" disabled={pageIndex + 1 >= pageCount} onClick={() => goToPage(pageIndex + 1)}>Next</button>
            </div>
          </nav>
        )}
      </div>

      {/* Create-category modal */}
      {newCatDraft && (
        <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) { newCatDraft.resolve(null); setNewCatDraft(null); } }}>
          <div className="modal" style={{ width: 380 }} onClick={e => e.stopPropagation()}>
            <div className="modal-head">
              <h3>
                {newCatDraft.isSub
                  ? `New sub-account /${newCatDraft.suffix} under "${newCatDraft.parentAcc?.l || newCatDraft.code}"`
                  : newCatDraft.code ? `New account — code ${newCatDraft.code}` : 'New account'}
              </h3>
              <button className="btn-ghost" onClick={() => { newCatDraft.resolve(null); setNewCatDraft(null); }}>×</button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>Account name <span style={{ color: 'var(--rd)' }}>*</span></label>
                <input autoFocus type="text" defaultValue={newCatDraft.label || ''}
                  onChange={e => setNewCatDraft(p => ({ ...p, label: e.target.value }))}
                  placeholder={newCatDraft.isSub ? `e.g. ${newCatDraft.parentAcc?.l || 'Sub-account'} — Division` : 'e.g. Gym & Fitness'}
                  onKeyDown={e => { if (e.key === 'Enter' && newCatDraft.label?.trim()) { if (newCatDraft.isSub && newCatDraft.parentAcc) confirmCreateCat(newCatDraft.parentAcc.t); else confirmCreateCat('expense'); } }}
                />
              </div>
              {newCatDraft.isSub && newCatDraft.parentAcc && (
                <div style={{ padding: '8px 12px', background: 'var(--gnb)', borderRadius: 'var(--rr)', fontSize: 12, color: 'var(--gn)', marginBottom: 14 }}>
                  Sub-account of <strong>{newCatDraft.parentAcc.l}</strong> · type: <strong>{newCatDraft.parentAcc.t}</strong> · code: <strong>{newCatDraft.code}</strong>
                </div>
              )}
              {newCatDraft.isSub ? (
                <button className="btn btn-a" style={{ width: '100%' }} disabled={!newCatDraft.label?.trim()} onClick={() => newCatDraft.label?.trim() && confirmCreateCat(newCatDraft.parentAcc?.t || 'expense')}>Create sub-account</button>
              ) : (
                <>
                  <div style={{ fontSize: 12, color: 'var(--stone)', marginBottom: 10 }}>Choose account type:</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {[['expense', 'Expense', 'Money going out — food, bills, transport'], ['income', 'Income', 'Money coming in — salary, freelance'], ['asset', 'Asset', 'Things you own — investments, savings'], ['liability', 'Liability', 'Money you owe — loans, credit cards'], ['equity', 'Equity', 'Net worth, retained earnings']].map(([type, label, desc]) => {
                      const sugCode = newCatDraft.code || suggestAccountCode(type, newCatDraft?.label);
                      return (
                        <button key={type} className="btn" disabled={!newCatDraft.label?.trim()} onClick={() => newCatDraft.label?.trim() && confirmCreateCat(type)} style={{ textAlign: 'left', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10, opacity: newCatDraft.label?.trim() ? 1 : 0.45 }}>
                          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span style={{ fontWeight: 500, fontSize: 12.5 }}>{label}</span>
                            <span style={{ fontSize: 11, color: 'var(--stone)', fontWeight: 400 }}>{desc}</span>
                          </div>
                          {sugCode && <span style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--stone)', flexShrink: 0 }}>{sugCode}</span>}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
            <div className="modal-foot" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-sm" onClick={() => { newCatDraft.resolve(null); setNewCatDraft(null); }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {detailId !== null && <TransactionModal txnId={detailId} onClose={() => setDetailId(null)} />}
      {showAdd && <AddTransactionModal onClose={() => setShowAdd(false)} />}
      <DeleteToast txn={pendingDelete} onConfirm={confirmDelete} onCancel={() => setPendingDelete(null)} />

    </>
  );
}
