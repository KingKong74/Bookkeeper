import { useState } from 'react';
import { formatDate } from '../../views/dashboardData';

export function SettlementModal({ kind, item, today, transactions, accounts, obligations, save, onClose }) {
  const receivable = kind === 'receivable';
  const [transactionId, setTransactionId] = useState(item.transactionId ?? '');
  const [paidOn, setPaidOn] = useState(item.paidOn ?? today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const used = new Set(obligations.filter(record => record !== item).map(record => record.transactionId));
  const candidates = transactions.filter(row => accounts[row.account_id]
    && !used.has(row.id) && row.date <= today
    && Math.round(row.amt * 100) === Math.round(Number(item.amount) * (receivable ? 100 : -100)))
    .sort((a, b) => b.date.localeCompare(a.date));
  const linked = candidates.find(row => row.id === transactionId);

  async function settle(reopen = false) {
    const date = reopen ? null : linked?.date ?? paidOn;
    const id = reopen ? null : linked?.id ?? null;
    if (!reopen && (!date || date > today || (transactionId && !linked))) {
      setError('Choose a posted transaction or enter a valid settlement date.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await save((items, settings) => {
        const current = items.find(record => record.id === item.id);
        if (!current || current.paidOn !== item.paidOn || current.transactionId !== item.transactionId
          || current.amount !== item.amount) {
          throw new Error('This item changed. Close this form and try again.');
        }
        const other = settings[receivable ? 'payables' : 'receivables'];
        if (id && [...items.filter(record => record.id !== item.id), ...(Array.isArray(other) ? other : [])]
          .some(record => record.transactionId === id)) {
          throw new Error('That bank transaction is already linked.');
        }
        return items.map(record => record.id === item.id ? { ...record, paidOn: date, transactionId: id, skipAutoMatch: reopen } : record);
      });
      onClose();
    } catch (failure) {
      setError(failure.message);
      setSaving(false);
    }
  }

  const title = item.paidOn ? 'Update settlement' : receivable ? 'Mark received' : 'Mark paid';
  return <div className="modal-bg" onMouseDown={() => { if (!saving) onClose(); }}>
    <form className="modal quick-modal" aria-labelledby="settlement-title"
      onMouseDown={event => event.stopPropagation()} onSubmit={event => { event.preventDefault(); settle(); }}>
      <div className="modal-head">
        <h3 id="settlement-title">{title}</h3>
        <button type="button" className="btn-ghost" aria-label="Close" disabled={saving} onClick={onClose}>×</button>
      </div>
      <div className="modal-body">
        <p>{item.contact}</p>
        <label className="field"><span>Bank transaction</span>
          <select value={transactionId} disabled={saving} onChange={event => setTransactionId(event.target.value)}>
            <option value="">Enter settlement date manually</option>
            {transactionId && !linked && <option value={transactionId}>Previously linked transaction unavailable</option>}
            {candidates.map(row => <option key={row.id} value={row.id}>
              {`${formatDate(row.date)} · ${accounts[row.account_id].name} · ${row.desc || row.payee || 'Transaction'}`}
            </option>)}
          </select>
        </label>
        <label className="field"><span>{receivable ? 'Date received' : 'Date paid'}</span>
          <input type="date" value={linked?.date ?? paidOn} max={today} required
            disabled={saving || Boolean(linked)} onChange={event => setPaidOn(event.target.value)} />
        </label>
        {error && <p className="quick-error" role="alert">{error}</p>}
      </div>
      <div className="modal-foot">
        {item.paidOn && <button type="button" className="btn" disabled={saving} onClick={() => settle(true)}>Reopen</button>}
        <button type="button" className="btn" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="submit" className="btn btn-a" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  </div>;
}
