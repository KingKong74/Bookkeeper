// Search seven calendar days by amount, without comparing every row with every other row.
export function transferMatches(txns, accounts, hidden = new Set(), suggest = true) {
  const currencies = new Map(accounts.map(a => [a.id, a.currency]));
  const credits = new Map();
  const linked = new Map();
  const possible = [];
  const counts = new Map();
  const day = t => Date.parse(t.date) / 86400000;
  const key = (t, offset) => [currencies.get(t.account_id), Math.round(Math.abs(t.amt) * 100), day(t) + offset].join('|');
  const eligible = t => suggest && !t.pending_import && !t.transfer_id && currencies.get(t.account_id) && Number.isFinite(t.amt);
  for (const t of txns) {
    if (t.transfer_id) {
      if (!linked.has(t.transfer_id)) linked.set(t.transfer_id, {});
      linked.get(t.transfer_id)[t.amt < 0 ? 'out' : 'into'] = t;
    } else if (eligible(t) && t.amt > 0) {
      const k = key(t, 0);
      if (!credits.has(k)) credits.set(k, []);
      credits.get(k).push(t);
    }
  }
  for (const out of txns) {
    if (!eligible(out) || out.amt >= 0 || !Number.isFinite(day(out))) continue;
    for (let offset = -3; offset <= 3; offset++) {
      for (const into of credits.get(key(out, offset)) || []) {
        if (out.account_id === into.account_id || out.amt !== -into.amt) continue;
        const id = out.id + ':' + into.id;
        if (hidden.has(id)) continue;
        const ref = out.desc?.match(/^transfer to .+ #(\d{6,})$/i)?.[1];
        const reference = !!ref && ref === into.desc?.match(/^transfer from .+ #(\d{6,})$/i)?.[1];
        possible.push({ id, out, into, gap: Math.abs(offset), reference });
        for (const t of [out, into]) counts.set(t.id, (counts.get(t.id) || 0) + 1);
      }
    }
  }
  for (const pair of possible) pair.ambiguous = counts.get(pair.out.id) > 1 || counts.get(pair.into.id) > 1;
  const newest = (a, b) => b.out.date.localeCompare(a.out.date);
  possible.sort((a, b) => b.reference - a.reference || a.ambiguous - b.ambiguous || a.gap - b.gap || newest(a, b));
  return { possible, matched: [...linked.values()].filter(p => p.out && p.into)
    .map(p => ({ ...p, id: p.out.id + ':' + p.into.id })).sort(newest) };
}

// A transfer changes each bank balance, but adds no external cash flow.
export function transactionFlows(rows, accountTab) {
  let totalIn = 0, totalOut = 0;
  for (const t of rows) {
    if (accountTab == null && t.transfer_id) continue;
    if (t.amt > 0) totalIn += t.amt;
    if (t.amt < 0) totalOut += t.amt;
  }
  return { totalIn, totalOut };
}
