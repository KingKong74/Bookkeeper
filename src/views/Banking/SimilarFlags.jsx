/**
 * After "Looks right" on a flagged transaction: offer to confirm the other flagged ones that
 * look the same (same merchant, same account, same direction) in one go.
 */
import { fmt } from '../../utils/helpers';

const SHOW = 5;
const day = iso => (iso ? new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : '');
const money = n => (n < 0 ? '−' : '+') + fmt(n);

export function SimilarFlags({ prompt, flagged, catMap, busy, onConfirm, onClose }) {
  if (!prompt) return null;
  const rows = flagged.filter(row => prompt.ids.includes(row.id));
  if (!rows.length) return null;
  const category = catMap[prompt.row.transactions.category_id]?.l || 'the same account';
  const n = rows.length;
  return (
    <div className="acr-similar" role="status">
      <p>
        Marked <b>{prompt.row.transactions.description}</b> → {category} as right.{' '}
        {n === 1 ? '1 more flagged transaction looks the same:' : `${n} more flagged transactions look the same:`}
      </p>
      <ul>
        {rows.slice(0, SHOW).map(row => (
          <li key={row.id}>
            <span>{day(row.transactions.date)}</span>
            <span className="acr-similar-desc">{row.transactions.description}</span>
            <span className="acr-similar-amt">{money(Number(row.transactions.amount))}</span>
          </li>
        ))}
        {n > SHOW && <li className="acr-similar-more">and {n - SHOW} more</li>}
      </ul>
      <div className="acr-similar-acts">
        <button type="button" className="acr-btn acr-btn-ok" disabled={busy === 'similar'} onClick={() => onConfirm(rows.map(row => row.id))}>
          {busy === 'similar' ? 'Saving…' : n === 1 ? 'Mark it as right too' : `Mark all ${n} as right`}
        </button>
        <button type="button" className="acr-btn acr-btn-ghost" onClick={onClose}>Not now</button>
      </div>
    </div>
  );
}
