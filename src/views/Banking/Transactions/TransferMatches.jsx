import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../../context/AppContext';
import { fmt } from '../../../utils/helpers';
import { shortDate } from './transactionHelpers';

export function TransferPair({ pair, transfers, onResult }) {
  const { accounts, catMap, toast } = useApp();
  const { out, into, ambiguous, reference, gap } = pair;
  const { busy, review } = transfers;
  const bank = t => accounts.find(a => a.id === t.account_id);
  const matched = !!out.transfer_id;

  function side(t, label) {
    return <div className="transfer-side">
      <small>{label} · {shortDate(t.date)}</small>
      <strong>{bank(t)?.name}</strong>
      <span>{t.desc}</span>
      {!matched && <small>{catMap[t.cat]?.l || 'Uncategorised'}</small>}
    </div>;
  }

  async function act(dismiss) {
    const result = await review(pair, dismiss);
    if (result) (onResult || toast)(result);
  }

  return (
    <div className="transfer-pair">
      {side(out, 'From')}{side(into, 'To')}
      <div className="transfer-action">
        <strong>{bank(out)?.currency} {fmt(out.amt)}</strong>
        {!matched && <small>{reference ? 'Same bank reference' : gap ? `${gap} day${gap > 1 ? 's' : ''} apart` : 'Same day'}</small>}
        {ambiguous && <small className="transfer-warning">Multiple possible matches</small>}
        <div>
          {!matched && <button className="tx-btn tx-btn--sm" disabled={!!busy} onClick={() => act(true)}>Dismiss</button>}
          <button className="tx-btn tx-btn--sm tx-btn--primary" disabled={!!busy} onClick={() => act(false)}>
            {busy === pair.id ? 'Saving…' : matched ? 'Unmatch' : 'Allocate both'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function TransferMatches({ transfers, initialId, onClose }) {
  const { accounts } = useApp();
  const dialog = useRef(null);
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  const contains = p => p.out.id === initialId || p.into.id === initialId;
  const matched = !initialId || transfers.matched.some(contains);
  const query = search.trim().toLowerCase();
  const visible = (matched ? transfers.matched : transfers.possible).filter(p => initialId ? contains(p) :
    [p.out, p.into].some(t => [accounts.find(a => a.id === t.account_id)?.name, t.desc, t.date, Math.abs(t.amt), fmt(t.amt)]
      .join(' ').toLowerCase().includes(query)));
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);

  return (
    <dialog ref={dialog} className="transfer-dialog" aria-labelledby="transfer-title"
      onCancel={e => { e.preventDefault(); if (!transfers.busy) onClose(); }}>
      <div className="modal-head">
        <h3 id="transfer-title">{matched ? 'Matched transfers' : 'Review transfer matches'}</h3>
        <button className="btn-ghost" aria-label="Close" disabled={!!transfers.busy} onClick={onClose}>×</button>
      </div>
      <div className="transfer-tools">
        <p>{matched ? 'Unmatch to restore both original allocations and journal entries.' :
          'Allocate both entries to Internal transfers only if the money moved between your own accounts. Dismiss leaves both unchanged.'}</p>
        {!initialId && <div><input type="search" aria-label="Search transfers" placeholder="Account, description or amount" value={search} onChange={e => setSearch(e.target.value)} /></div>}
        {message && <p role="status">{message}</p>}
      </div>
      <div className="transfer-list">
        {!visible.length && <p className="transfer-tools">{query ? 'No pairs match your search.' : 'No more pairs to review.'}</p>}
        {visible.map(pair => <TransferPair key={pair.id} pair={pair} transfers={transfers} onResult={setMessage} />)}
      </div>
    </dialog>
  );
}
