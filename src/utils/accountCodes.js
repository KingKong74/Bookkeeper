/**
 * utils/accountCodes.js — the next free account code for a new account, placed alphabetically
 * among its peers within its type's range (asset 100-399, liability 400-599, equity 600-699,
 * income 700-799, expense 800-998).
 */
export function suggestAccountCode(cats, type, label) {
  const TYPE_RANGES = { asset:[100,399], liability:[400,599], equity:[600,699], income:[700,799], expense:[800,998] };
  const [lo, hi] = TYPE_RANGES[type] || [800,998];
  const used = new Set((cats||[]).filter(c=>c.code&&!c.code.includes('/')).map(c=>parseInt(c.code)).filter(n=>!isNaN(n)));
  if (!label?.trim()) {
    for (let n=lo; n<=hi; n++) { if (!used.has(n)) return String(n); }
    return '';
  }
  const peers = (cats||[]).filter(c=>c.t===type&&c.is_active!==false&&c.code&&!c.code.includes('/'))
    .sort((a,b)=>(a.l||'').localeCompare(b.l||''));
  const insertIdx = peers.findIndex(p=>(p.l||'').toLowerCase()>(label||'').toLowerCase());
  const insertPos = insertIdx===-1 ? peers.length : insertIdx;
  const rangeSize = hi-lo+1;
  const idealNum  = lo+Math.round((insertPos/(peers.length+1))*rangeSize);
  for (let delta=0; delta<=rangeSize; delta++) {
    if (!used.has(idealNum+delta)&&idealNum+delta<=hi) return String(idealNum+delta);
    if (!used.has(idealNum-delta)&&idealNum-delta>=lo) return String(idealNum-delta);
  }
  return '';
}

/** The next sub-account code under a parent: "820/001", "820/002", … (the chart's convention). */
export function nextSubCode(cats, parent) {
  if (!parent?.code) return '';
  const prefix = String(parent.code).split('/')[0];
  const used = (cats || []).filter(c => c.parent_id === parent.id && String(c.code || '').startsWith(`${prefix}/`))
    .map(c => parseInt(String(c.code).split('/')[1], 10)).filter(n => !Number.isNaN(n));
  const next = used.length ? Math.max(...used) + 1 : 1;
  return `${prefix}/${String(next).padStart(3, '0')}`;
}

/** True when another account already uses this code. */
export function codeTaken(cats, code) {
  const wanted = String(code || '').trim().toLowerCase();
  return Boolean(wanted) && (cats || []).some(c => String(c.code || '').trim().toLowerCase() === wanted);
}
