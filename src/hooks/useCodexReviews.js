import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { supabase } from '../lib/supabase';
import { fetchJournals } from '../services/journalService';

export function useCodexReviews() {
  const { org, setTxns, setJournals, toast } = useApp();
  const [reviews, setReviews] = useState([]);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!org?.id) return;
    let active = true;
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      const rows = [];
      try {
        const pageSize = 500;
        for (let offset = 0;; offset += pageSize) {
          const { data, error } = await supabase.from('pending_suggestions')
            .select('id, transaction_id, suggested_cat_id, reason, rule_note, transactions!inner(id, description, amount, date, category_id, account_id)')
            .eq('org_id', org.id)
            .eq('source', 'codex')
            .or('suggested_cat_id.not.is.null,rule_note.not.is.null')
            .order('created_at', { ascending: false })
            .order('id')
            .range(offset, offset + pageSize - 1);
          if (error) throw error;
          if (!active) return;
          rows.push(...(data || []));
          if (!data || data.length < pageSize) break;
        }
        setReviews(rows);
        setLoadError(false);
      } catch {
        if (active) setLoadError(true);
      } finally {
        loading = false;
      }
    }
    load();
    const timer = setInterval(load, 15_000);
    return () => { active = false; clearInterval(timer); };
  }, [org?.id]);

  function refreshJournals() {
    return fetchJournals(org.id).then(setJournals)
      .catch(() => toast('Allocations saved. Refresh to update the journal view.'));
  }

  async function approve(review, { refresh = true } = {}) {
    const { data: journalId, error } = await supabase.rpc('approve_codex_allocation', {
      review_id: review.id,
      expected_category: review.suggested_cat_id,
    });
    if (error) throw error;
    const txn = review.transactions;
    const transaction = {
      ...txn,
      desc: txn.description,
      amt: Number(txn.amount),
      cat: review.suggested_cat_id,
      category_id: review.suggested_cat_id,
      journal_entry_id: journalId,
    };
    setTxns(previous => previous.some(item => item.id === transaction.id)
      ? previous.map(item => item.id === transaction.id ? { ...item, ...transaction } : item)
      : [...previous, transaction]);
    setReviews(previous => previous.map(item => item.id === review.id
      ? { ...item, suggested_cat_id: null, reason: null,
          transactions: { ...item.transactions, category_id: review.suggested_cat_id } }
      : item));
    if (refresh) await refreshJournals();
  }

  async function dismiss(review) {
    const { error } = await supabase.from('pending_suggestions')
      .update({ suggested_cat_id: null, reason: null, rule_note: null })
      .eq('id', review.id).eq('org_id', org.id).eq('source', 'codex');
    if (error) throw error;
    setReviews(previous => previous.filter(item => item.id !== review.id));
  }

  async function requestReview(ids) {
    const { data, error } = await supabase.rpc('request_codex_allocations', {
      target_org: org.id,
      transaction_ids: ids,
    });
    if (error) throw error;
    return data;
  }

  return { reviews, loadError, approve, dismiss, requestReview };
}
