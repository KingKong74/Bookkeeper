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

  async function approveChunks(picks, onProgress) {
    const acceptedIds = new Set();
    let failed = 0;
    const chunkSize = 40;
    for (let offset = 0; offset < picks.length; offset += chunkSize) {
      const chunk = picks.slice(offset, offset + chunkSize);
      const { data, error } = await supabase.rpc('approve_suggestion_chunk', {
        target_org: org.id,
        picks: chunk.map(pick => ({
          transaction_id: pick.txnId,
          category_id: pick.catId,
          review_id: pick.reviewId ?? null,
        })),
      });
      if (error) {
        failed += chunk.length;
      } else {
        const ids = new Set(data?.accepted ?? []);
        const categories = new Map(chunk.filter(pick => ids.has(pick.txnId)).map(pick => [pick.txnId, pick.catId]));
        ids.forEach(id => acceptedIds.add(id));
        if (ids.size) {
          setTxns(previous => {
            const known = new Set(previous.map(item => item.id));
            const updated = previous.map(item => categories.has(item.id)
              ? { ...item, cat: categories.get(item.id), category_id: categories.get(item.id), journal_entry_id: data.journalId }
              : item);
            for (const pick of chunk) {
              if (known.has(pick.txnId) || !ids.has(pick.txnId) || !pick.transaction) continue;
              updated.push({
                ...pick.transaction, desc: pick.transaction.description, amt: Number(pick.transaction.amount),
                cat: pick.catId, category_id: pick.catId, journal_entry_id: data.journalId,
              });
            }
            return updated;
          });
          setReviews(previous => previous.map(item => categories.has(item.transaction_id)
            ? { ...item, suggested_cat_id: null, reason: null,
                transactions: { ...item.transactions, category_id: categories.get(item.transaction_id) } }
            : item));
        }
      }
      onProgress?.(offset + chunk.length, acceptedIds.size);
    }
    const accepted = acceptedIds.size;
    if (accepted) await refreshJournals();
    return { accepted, acceptedIds, failed, skipped: picks.length - accepted - failed };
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

  return { reviews, loadError, approveChunks, dismiss, requestReview };
}
