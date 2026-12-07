/**
 * components/layout/QuickAdd.jsx — the topbar "+" menu: new invoice (owed to you), bill to pay,
 * spend money and receive money. Invoices and bills are kept in organisations.settings
 * (receivables / payables) until they have their own table.
 */
import { useEffect, useRef, useState } from 'react';
import { AddTransactionModal } from '../../views/Banking/AddTransactionModal';
import { newId, useOrgSetting } from '../../hooks/useOrgSetting';
import { useApp } from '../../context/AppContext';

const ITEMS = [
  ['receivable', 'Invoice', 'Money someone owes you'],
  ['payable', 'Bill', 'A bill you need to pay'],
  ['expense', 'Spend money', 'Record a payment'],
  ['income', 'Receive money', 'Record money received'],
];

const OBLIGATION_KINDS = {
  receivable: { key: 'receivables', title: 'New invoice', contact: 'Who owes you', due: 'Expected', saved: 'Invoice added.' },
  payable: { key: 'payables', title: 'New bill', contact: 'Who you pay', due: 'Due', saved: 'Bill added.' },
};

export function ObligationModal({ kind, onClose }) {
  const { toast } = useApp();
  const meta = OBLIGATION_KINDS[kind];
  const [, save] = useOrgSetting(meta.key, []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const today = new Date().toISOString().slice(0, 10);

  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const amount = Math.round(parseFloat(fields.amount) * 100) / 100;
    if (!fields.contact.trim()) return setError('Enter a name.');
    if (!(amount > 0)) return setError('Enter an amount above zero.');
    if (fields.due && fields.issued && fields.due < fields.issued) return setError('The due date is before the issue date.');
    setSaving(true);
    try {
      const record = {
        id: newId(), contact: fields.contact.trim(), description: fields.description.trim(),
        reference: fields.reference.trim(), amount, issued: fields.issued || today, due: fields.due || null, paidOn: null,
      };
      await save(list => [...(Array.isArray(list) ? list : []), record]);
      toast(meta.saved);
      onClose();
    } catch (failure) {
      setError(failure.message);
      setSaving(false);
    }
  }

  return <div className="modal-bg" onMouseDown={onClose}>
    <form className="modal quick-modal" onMouseDown={event => event.stopPropagation()} onSubmit={submit}
      onChange={() => setError('')} aria-labelledby="quick-modal-title">
      <div className="modal-head">
        <h3 id="quick-modal-title">{meta.title}</h3>
        <button type="button" className="btn-ghost" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="modal-body">
        <label className="field"><span>{meta.contact}</span><input name="contact" autoFocus required /></label>
        <label className="field"><span>Description</span><input name="description" placeholder={kind === 'payable' ? 'e.g. Quarterly electricity' : 'e.g. Share of December electricity'} /></label>
        <div className="quick-grid">
          <label className="field"><span>Amount</span><input name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required /></label>
          <label className="field"><span>{kind === 'payable' ? 'Invoice number' : 'Reference'}</span><input name="reference" /></label>
          <label className="field"><span>{kind === 'payable' ? 'Received' : 'Issued'}</span><input name="issued" type="date" defaultValue={today} /></label>
          <label className="field"><span>{meta.due}</span><input name="due" type="date" /></label>
        </div>
        {error && <p className="quick-error" role="alert">{error}</p>}
      </div>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn btn-a" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  </div>;
}

export function QuickAdd() {
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState(null);
  const root = useRef(null);
  const button = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open]);

  return <div className="quick-add" ref={root}>
    <button ref={button} type="button" className="btn btn-icon quick-add-btn" aria-label="Create new"
      aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
        <path d="M8 3v10M3 8h10" />
      </svg>
    </button>
    {open && <div className="quick-menu" role="menu">
      <span className="quick-menu-label">Create new</span>
      {ITEMS.map(([kind, label, hint]) => <button key={kind} type="button" role="menuitem"
        onClick={() => { setOpen(false); setModal(kind); }}>
        <span>{label}</span><small>{hint}</small>
      </button>)}
    </div>}
    {OBLIGATION_KINDS[modal] && <ObligationModal kind={modal} onClose={() => setModal(null)} />}
    {(modal === 'expense' || modal === 'income') &&
      <AddTransactionModal initialType={modal} title={modal === 'income' ? 'Receive money' : 'Spend money'} onClose={() => setModal(null)} />}
  </div>;
}
