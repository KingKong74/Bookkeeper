/**
 * views/Banking/Transactions/TransactionRow.jsx
 * Single ledger row — date, description, payee, category chip, source account,
 * optional running balance, signed amount, actions.
 */
import { codexReviewFlag } from '../../../utils/codexDigest';
import { fmt, fmtAcct } from '../../../utils/helpers';
import { InlineCatPicker }  from './InlineCatPicker';
import { InlinePayeePicker } from './InlinePayeePicker';
import { InlineDescEditor }  from './InlineDescEditor';
import { shortDate } from './transactionHelpers';

export function TransactionRow({
  suggestedTransfer, onTransfer, t, cats, catMap, payees, setPayees, accounts, accountTab,
  pendingCatMap, justAllocated, selected,
  allocateCat, allocatePayee, saveDesc, handleCreateCat,
  acceptSuggestion, dismissSuggestion, acceptingSuggestions,
  toggleSelect, requestDelete, setDetailId, openRuleFeedback,
  org, PALETTE,
  runningBal,
  showBalance,
}) {
  const pending    = !t.cat && pendingCatMap[t.id];
  const isSelected = selected.has(t.id);
  const isManual   = !t.imported && !t.basiq_txn_id && !t.import_hash;

  // Only suggest leaf accounts (parents with active children aren't selectable)
  const suggestionCatId = (() => {
    const sid = pending?.sugCat && catMap[pending.sugCat] ? pending.sugCat : null;
    if (!sid) return null;
    return (cats || []).some(ch => ch.parent_id === sid && ch.is_active !== false) ? null : sid;
  })();

  const acct = accountTab === null ? (accounts || []).find(a => a.id === t.account_id) : null;
  const cls  = [isSelected && 'sel', justAllocated.has(t.id) && 'fading'].filter(Boolean).join(' ');

  return (
    <tr className={cls}>
      <td onClick={e => !t.transfer_id && toggleSelect(e, t.id)} style={{ cursor: 'pointer' }}>
        <input type="checkbox" disabled={!!t.transfer_id} className="tx-check" checked={isSelected} onChange={() => {}} />
      </td>
      <td className="tx-date" title={t.date}>
        {shortDate(t.date)}
        {isManual && <span className="tx-manual" title="Manually added">M</span>}
      </td>
      <td className="tx-desc">
        <div className="tx-desc-content">
          <InlineDescEditor txnId={t.id} value={t.desc} note={t.note} onSave={saveDesc} />
          {suggestedTransfer && (
            <button type="button" className="tx-btn tx-btn--sm tx-transfer-suggestion"
              aria-haspopup="dialog" title="Review transfer match" onClick={() => onTransfer(t.id)}>
              Match found
            </button>
          )}
        </div>
      </td>
      <td style={{ overflow: 'hidden' }}>
        <InlinePayeePicker
          txnId={t.id} currentPayee={t.payee}
          payees={payees || []} setPayees={setPayees}
          onSelect={allocatePayee} org={org} PALETTE={PALETTE}
        />
      </td>
      <td style={{ overflow: 'visible' }}>
        {t.transfer_id ? <button className="tx-btn tx-btn--sm" onClick={() => onTransfer(t.id)}>Matched transfer</button> : <InlineCatPicker
          txnId={t.id}
          currentCatId={t.cat}
          cats={cats || []}
          catMap={catMap}
          onSelect={allocateCat}
          onCreateCat={handleCreateCat}
          suggestionCatId={suggestionCatId}
          suggestionLabel={pending?.codexReview ? 'codex' : pending?.fromIntel ? 'intel' : 'rule'}
          suggestionReason={pending?.reason}
          onAcceptSuggestion={pending?.codexReview ? () => acceptSuggestion(t.id) : undefined}
          onDismissSuggestion={pending?.codexReview ? () => dismissSuggestion(t.id) : undefined}
          acceptingSuggestion={acceptingSuggestions}
          onRuleFeedback={pending?.codexReview && (pending.codexReview.rule_note || codexReviewFlag(pending.codexReview)) ? openRuleFeedback : undefined}
        />}
      </td>
      {accountTab === null && (
        <td title={acct?.name || 'Not linked to a bank account'}>
          {acct ? (
            <span className="tx-src">
              <span className="tx-dot" style={{ width: 7, height: 7, background: acct.colour || '#888' }} />
              <span>{acct.name}</span>
            </span>
          ) : (
            <span style={{ fontSize: 12.5, color: 'var(--rd)', fontStyle: 'italic' }}>Unlinked</span>
          )}
        </td>
      )}
      {showBalance && (
        <td className="tx-bal" style={{ color: runningBal != null && runningBal < -0.005 ? 'var(--rd)' : undefined }}>
          {runningBal != null ? fmtAcct(runningBal) : '—'}
        </td>
      )}
      <td className={`tx-amt${t.amt >= 0 ? ' in' : ''}`}>
        {t.amt < 0 ? '−' : '+'}{fmt(t.amt)}
      </td>
      <td className="tx-actions">
        <button title="Open details" onClick={e => { e.stopPropagation(); setDetailId(t.id); }}>⋯</button>
        {!t.transfer_id && <button className="del" title="Delete" onClick={e => requestDelete(e, t)}>×</button>}
      </td>
    </tr>
  );
}
