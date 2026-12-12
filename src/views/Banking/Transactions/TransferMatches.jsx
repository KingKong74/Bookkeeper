import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../../context/AppContext';
import { setTransferMatch } from '../../../services/transactionService';
import { fmt } from '../../../utils/helpers';
import { transferMatches } from '../../../utils/transferMatches';
import { shortDate } from './transactionHelpers';

export function TransferMatches({ initialId, startMatched = false, onClose }) {
  const { txns, accounts, catMap, org, refreshData } = useApp();
  const dialog = useRef(null);
  const [matched, setMatched] = useState(startMatched || Boolean(initialId));
  const [profitOnly, setProfitOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const pairs = useMemo(() => transferMatches(txns, accounts), [txns, accounts]);
  const banks = new Map(accounts.map(a => [a.id, a]));
  const query = search.trim().toLowerCase();
  const profitPairs = pairs.possible.filter(p => [p.out, p.into].some(t => ['income', 'expense'].includes(catMap[t.cat]?.t)));
  const visible = (matched ? pairs.matched : profitOnly ? profitPairs : pairs.possible).filter(p => [p.out, p.into].some(t =>
    [banks.get(t.account_id)?.name, t.desc, t.date, Math.abs(t.amt), fmt(t.amt), catMap[t.cat]?.l]
      .join(' ').toLowerCase().includes(query)));
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    if (initialId) el.querySelector('[data-current]')?.scrollIntoView({ block: 'center' });
    return () => el.close();
  }, [initialId]);

  async function save(out, into) {
    setBusy(out.id);
    setMessage('');
    try {
      await setTransferMatch(org.id, out, into);
      if (!await refreshData()) {
        setMessage('Saved. Reload the page to see the updated transactions.');
        return;
      }
      setMessage(matched ? 'Unmatched. Original allocations restored.' : 'Transfer matched. You can undo it under Matched.');
    } catch (error) {
      setMessage(error.message);
      await refreshData();
    } finally {
      setBusy('');
    }
  }

  function side(t, label) {
    return <div className="transfer-side">
      <small>{label} · {shortDate(t.date)}</small>
      <strong>{banks.get(t.account_id)?.name}</strong>
      <span>{t.desc}</span>
      {!matched && <small>{catMap[t.cat]?.l || 'Uncategorised'}</small>}
    </div>;
  }

  return (
    <dialog ref={dialog} className="transfer-dialog" aria-labelledby="transfer-title"
      onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
      <div className="modal-head">
        <h3 id="transfer-title">Match transfers</h3>
        <button className="btn-ghost" aria-label="Close" disabled={!!busy} onClick={onClose}>×</button>
      </div>
      <div className="transfer-tools">
        <p>{matched ? 'Unmatch to restore both original allocations and journal entries.' :
          'Pairs show equal amounts in the same currency within three days, across all accounts and dates. Match only your own transfers. Both entries stay on file and are excluded from income and expenses.'}</p>
        <div>
          <button className="tx-btn" aria-pressed={!matched} onClick={() => setMatched(false)} disabled={!!busy}>Possible ({pairs.possible.length})</button>
          <button className="tx-btn" aria-pressed={matched} onClick={() => setMatched(true)} disabled={!!busy}>Matched ({pairs.matched.length})</button>
          <input type="search" aria-label="Search transfers" placeholder="Account, description or amount" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        {!matched && <label><input type="checkbox" checked={profitOnly} onChange={e => setProfitOnly(e.target.checked)} /> Only pairs affecting income or expenses ({profitPairs.length})</label>}
        {message && <p role="status">{message}</p>}
      </div>
      <div className="transfer-list">
        {!visible.length && <p className="transfer-tools">{query || (!matched && profitOnly) ? 'No pairs match your search.' : matched ? 'No matched transfers yet.' : 'No possible transfers found.'}</p>}
        {visible.map(({ out, into, ambiguous }) => (
          <div key={out.id + into.id} className="transfer-pair" data-current={initialId && initialId === out.transfer_id ? true : undefined}>
            {side(out, 'From')}{side(into, 'To')}
            <div className="transfer-action">
              <strong>{banks.get(out.account_id)?.currency} {fmt(out.amt)}</strong>
              {ambiguous && <small>Multiple possible matches</small>}
              <button className="tx-btn" disabled={!!busy} onClick={() => save(out, into)}>
                {busy === out.id ? 'Saving…' : matched ? 'Unmatch' : 'Match transfer'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </dialog>
  );
}
