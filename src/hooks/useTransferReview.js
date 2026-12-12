import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { fetchTransferDismissals, dismissTransferPairs, setTransferMatch } from '../services/transactionService';
import { transferMatches } from '../utils/transferMatches';

export function useTransferReview() {
  const { org, txns, accounts, orgSettings, refreshData, toast } = useApp();
  const [loaded, setLoaded] = useState(null);
  const [busy, setBusy] = useState('');
  const orgId = org?.id;
  useEffect(() => {
    if (!orgId) return;
    let active = true;
    fetchTransferDismissals(orgId).then(ids => {
      if (active) setLoaded({ orgId, ids });
    }).catch(() => {
      if (active) toast('Could not load transfer suggestions. Refresh to retry.');
    });
    return () => { active = false; };
  }, [orgId, toast]);

  const enabled = orgSettings?.codexAllocation?.matchTransfers !== false;
  const hidden = loaded?.orgId === orgId ? loaded?.ids : null;
  const pairs = useMemo(() => transferMatches(txns, accounts, hidden, enabled && !!hidden),
    [txns, accounts, hidden, enabled]);

  function hide(ids) {
    setLoaded(prev => prev?.orgId === orgId ? { orgId, ids: new Set([...prev.ids, ...ids]) } : prev);
  }

  async function dismissAll(ids) {
    const chosen = new Set(ids);
    setBusy('all');
    try {
      await dismissTransferPairs(orgId, pairs.possible.filter(pair => chosen.has(pair.id)));
      hide(ids);
    } finally {
      setBusy('');
    }
  }

  async function review(pair, dismiss = false) {
    if (busy) return;
    const { out, into, id } = pair;
    setBusy(id);
    try {
      if (dismiss) await dismissTransferPairs(orgId, [pair]);
      else await setTransferMatch(orgId, out, into);
      if (dismiss || out.transfer_id) hide([id]);
      if (!dismiss && !await refreshData()) return 'Saved. Reload to see the updated transactions.';
      return dismiss ? 'Suggestion dismissed.' : out.transfer_id ? 'Original allocations restored.' : 'Both entries allocated to Internal transfers.';
    } catch (error) {
      if (!dismiss) await refreshData();
      return error.message;
    } finally {
      setBusy('');
    }
  }
  return { ...pairs, busy, review, dismissAll };
}
