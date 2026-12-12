/**
 * views/Banking/Transactions/TransactionFilters.jsx
 * Everything above the ledger table:
 *   header (period + actions) → stat strip → status tabs + account chips
 *   → filter row (search, type, payee, date) or the bulk-selection bar.
 *
 * Status tabs:
 *   'uncategorised' = To review   — needs a category
 *   'categorised'   = Categorised — has a category
 *   'all'           = All
 */
import React, { useRef, useEffect } from 'react';
import { fmt } from '../../../utils/helpers';
import { splitMoney } from './transactionHelpers';

const CAT_TYPE_ORDER  = ['income', 'expense', 'asset', 'liability', 'equity'];
const CAT_TYPE_LABELS = { income: 'Income', expense: 'Expenses', asset: 'Assets', liability: 'Liabilities', equity: 'Equity' };
const BANK_LABELS     = { checking: 'Checking', savings: 'Savings', credit_card: 'Credit card', loan: 'Loan', investment: 'Investment' };

function Money({ n }) {
  const { whole, cents } = splitMoney(n);
  return <>{whole}<span className="tx-cents">{cents}</span></>;
}

export function TransactionFilters({
  onTransfers,
  accounts, txns, accountTab, switchAccount, unlinkedCount,
  recon,
  allocTab, setAllocTab, matchingCount, categorisedCount,
  search, setSearch, typeFilter, setTypeFilter, payeeFilter, setPayeeFilter, payees,
  selected, clearSel, ft,
  bulkCatDD, setBulkCatDD, bulkBtnRef,
  bulkPayeeId, setBulkPayeeId, bulkCatQ, setBulkCatQ,
  bulkBankId, setBulkBankId,
  cats, catsByType,
  bulkAllocate, bulkAssignBank,
  sugIds, selSugIds, acceptSuggestions, approvalProgress,
  runCodexReview, canRunCodex, reviewStatus,
  setShowAdd, onImport, onPayees,
  allTxns,
  showFilter, setShowFilter,
  localDateFrom, setLocalDateFrom,
  localDateTo,   setLocalDateTo,
}) {
  const filterRef = useRef(null);

  // Close date popover on outside click
  useEffect(() => {
    if (!showFilter) return;
    function onOut(e) {
      if (filterRef.current && !filterRef.current.contains(e.target)) setShowFilter(false);
    }
    document.addEventListener('mousedown', onOut);
    return () => document.removeEventListener('mousedown', onOut);
  }, [showFilter, setShowFilter]);

  const hasDateFilter = !!(localDateFrom && localDateTo);
  const hasFilters    = !!(search || typeFilter || payeeFilter || hasDateFilter);

  // Selected account info
  const selectedAcct = accountTab && accountTab !== 'unlinked'
    ? (accounts || []).find(a => a.id === accountTab)
    : null;

  // Balance sign convention:
  // CC/loan: opening_balance = amount owed (positive). Spending (negative txns) adds to debt.
  //   balance_owed = opening_owed - sum_of_txns
  // Asset: balance = opening + sum_of_txns
  const _isCC = selectedAcct?.type === 'credit_card' || selectedAcct?.type === 'loan';
  // Only include opening_balance when opening_date is set (a statement has been imported/set)
  const _hasOpening = !!(selectedAcct?.opening_date || parseFloat(selectedAcct?.opening_balance));
  const _ob = _hasOpening ? (parseFloat(selectedAcct?.opening_balance) || 0) : 0;

  // Statement balance = opening + ALL imported transactions (reconciled + unreconciled)
  const stmtBal = selectedAcct
    ? (() => {
        const allSum = (allTxns || txns || [])
          .filter(t => t.account_id === selectedAcct.id)
          .reduce((s, t) => s + (t.amt ?? 0), 0);
        return _isCC ? _ob - allSum : _ob + allSum;
      })()
    : null;

  // Moniqr (reconciled) balance = opening_balance + only CATEGORISED transactions.
  // Show "—" when NOTHING has been reconciled (zero categorised txns for this account).
  const moniqrBal = selectedAcct
    ? (() => {
        const reconTxns = (allTxns || txns || []).filter(t => t.account_id === selectedAcct.id && !!t.cat);
        if (reconTxns.length === 0) return null; // nothing reconciled → show —
        const reconSum = reconTxns.reduce((s, t) => s + (t.amt ?? 0), 0);
        return _isCC ? _ob - reconSum : _ob + reconSum;
      })()
    : null;

  // FY quick-select: read the user's preferred FY cutoff month
  function getFYButtons() {
    const cutoff = localStorage.getItem('pref_fy_cutoff') || 'july';
    const fyMonthMap = { july: 6, january: 0, april: 3 };
    const fyMonth = fyMonthMap[cutoff] ?? 6; // 0-based month index
    const now = new Date();
    const thisYear = now.getFullYear();
    const thisMonth = now.getMonth(); // 0-based
    // Current FY start year
    const curFYYear = thisMonth >= fyMonth ? thisYear : thisYear - 1;
    const fyStart = (yr) => {
      const m = String(fyMonth + 1).padStart(2, '0');
      const endYear = fyMonth === 0 ? yr : yr + 1;
      const endMonth = fyMonth === 0 ? '12' : String(fyMonth).padStart(2, '0');
      const endDay = fyMonth === 0 ? '31' : fyMonth === 3 ? '31' : '30';
      return { from: `${yr}-${m}-01`, to: `${endYear}-${endMonth}-${endDay}`, label: cutoff === 'january' ? `CY ${yr}` : `FY ${yr}–${String(yr+1).slice(2)}` };
    };
    return [fyStart(curFYYear), fyStart(curFYYear - 1)];
  }
  const fyButtons = getFYButtons();
  const activeFY  = fyButtons.find(fy => localDateFrom === fy.from && localDateTo === fy.to);
  const dateLabel = !hasDateFilter ? 'Date' : activeFY ? activeFY.label : `${localDateFrom} → ${localDateTo}`;

  function clearFilters() {
    setSearch(''); setTypeFilter(''); setPayeeFilter('');
    setLocalDateFrom(''); setLocalDateTo('');
  }

  const pct      = recon.total > 0 ? recon.matched / recon.total * 100 : 0;
  const pctLabel = (pct > 0 && pct < 1 ? pct.toFixed(1) : Math.round(pct)) + '%';

  const tabs = [
    ['uncategorised', 'To review',   matchingCount - categorisedCount],
    ['categorised',   'Categorised', categorisedCount],
    ['all',           'All',         matchingCount],
  ];

  return (
    <>
      {/* ── Header ── */}
      <div className="tx-head">
        <div className="tx-head-sub">
          <strong>{selectedAcct ? selectedAcct.name : accountTab === 'unlinked' ? 'Unlinked transactions' : 'All accounts'}</strong>
          <span>·</span>
          <span>{hasDateFilter ? dateLabel : 'All dates'}</span>
        </div>
        <div className="tx-head-actions">
          <button className="tx-btn" onClick={onTransfers}>Match transfers</button>
          <button className="tx-btn" disabled={!canRunCodex} onClick={runCodexReview}>Run Codex review</button>
          {onPayees && <button className="tx-btn" onClick={onPayees}>Payees</button>}
          {onImport && <button className="tx-btn" onClick={onImport}>Import statement</button>}
          <button className="tx-btn tx-btn--primary" onClick={() => setShowAdd(true)}>Add transaction</button>
        </div>
      </div>

      {approvalProgress ? (
        <p role="status" style={{ marginBottom: 12, fontSize: 12 }}>
          Approving suggestions · {approvalProgress.done} of {approvalProgress.total} processed
        </p>
      ) : reviewStatus && <p role="status" style={{ marginBottom: 12, fontSize: 12 }}>{reviewStatus}</p>}

      {/* ── Stat strip ── */}
      <div className="tx-stats">
        <div className="tx-stat">
          <span className="tx-stat-lbl">Categorised</span>
          <span className="tx-stat-val">{recon.matched}<span className="tx-stat-of">of {recon.total} · {pctLabel}</span></span>
          <div className="tx-bar"><div style={{ width: `${pct}%`, background: pct === 100 ? 'var(--gn)' : undefined }} /></div>
        </div>
        <div className="tx-stat">
          <span className="tx-stat-lbl">To review</span>
          <span className="tx-stat-val" style={{ color: recon.unmatched > 0 ? 'var(--a2)' : 'var(--stone)' }}>{recon.unmatched}</span>
        </div>
        <div className="tx-stat">
          <span className="tx-stat-lbl">Money in</span>
          <span className="tx-stat-val"><Money n={recon.totalIn} /></span>
        </div>
        <div className="tx-stat">
          <span className="tx-stat-lbl">Money out</span>
          <span className="tx-stat-val"><Money n={recon.totalOut} /></span>
        </div>
      </div>

      {/* ── Selected account details ── */}
      {selectedAcct && (
        <div className="tx-acct-line">
          <span className="tx-dot" style={{ width: 8, height: 8, background: selectedAcct.colour || '#888' }} />
          <span>{selectedAcct.bank_name || BANK_LABELS[selectedAcct.type] || selectedAcct.type}</span>
          {selectedAcct.account_number && <span style={{ fontFamily: 'monospace' }}>{selectedAcct.account_number}</span>}
          <span>·</span>
          <span>Statement balance <b style={{ color: stmtBal != null && stmtBal < 0 ? 'var(--rd)' : undefined }}>{stmtBal != null ? fmt(stmtBal) : '—'}</b></span>
          <span>·</span>
          <span>Reconciled <b style={{ color: moniqrBal != null && moniqrBal < 0 ? 'var(--rd)' : 'var(--gn)' }}>{moniqrBal != null ? fmt(moniqrBal) : '—'}</b></span>
        </div>
      )}

      {/* ── Status tabs + account chips ── */}
      <div className="tx-bar-row">
        <div className="tx-bar-left">
          <div className="tx-seg">
            {tabs.map(([val, label, count]) => (
              <button key={val} className={allocTab === val ? 'on' : ''} onClick={() => { setAllocTab(val); clearSel(); }}>
                {label}<span className="tx-count">{count}</span>
              </button>
            ))}
          </div>
          <div className="tx-accts">
            <button className={`tx-acct${accountTab === null ? ' on' : ''}`} onClick={() => switchAccount(null)}>All accounts</button>
            {unlinkedCount > 0 && (
              <button className={`tx-acct warn${accountTab === 'unlinked' ? ' on' : ''}`} onClick={() => switchAccount('unlinked')} title="Transactions not linked to a bank account">
                <span className="tx-dot" style={{ background: 'var(--rd)' }} />Unlinked<span className="tx-count" style={{ fontSize: 11 }}>{unlinkedCount}</span>
              </button>
            )}
            {(accounts || []).map(a => (
              <button key={a.id} className={`tx-acct${accountTab === a.id ? ' on' : ''}`} onClick={() => switchAccount(a.id)} title={a.name}>
                <span className="tx-dot" style={{ background: a.colour || '#888' }} />{a.name}
              </button>
            ))}
          </div>
        </div>
        {selected.size === 0 && sugIds.length > 0 && (
          <button className="tx-accept-all" disabled={Boolean(approvalProgress)} onClick={() => acceptSuggestions(sugIds)}>
            Accept {sugIds.length} suggestion{sugIds.length === 1 ? '' : 's'}
          </button>
        )}
      </div>

      {/* ── Filter row / selection bar ── */}
      <div className="tx-filters">
        {selected.size === 0 ? (
          <>
            <div className="tx-search">
              <span className="tx-search-ico" />
              <input placeholder="Search description, payee, amount" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <select className="tx-select" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
              <option value="">All types</option>
              <option value="in">Money in</option>
              <option value="out">Money out</option>
            </select>
            <select className="tx-select" value={payeeFilter} onChange={e => setPayeeFilter(e.target.value)} style={{ minWidth: 150 }}>
              <option value="">All payees</option>
              <option value="__none">No payee</option>
              {[...(payees || [])].sort((a, b) => (a.name || '').localeCompare(b.name || '')).map(p => <option key={p.id} value={p.name}>{p.name}</option>)}
            </select>

            {/* Date range popover */}
            <div style={{ position: 'relative' }} ref={filterRef}>
              <button className={`tx-date-btn${hasDateFilter ? ' on' : ''}`} onClick={() => setShowFilter(v => !v)}>
                <svg viewBox="0 0 12 12" fill="none" style={{ width: 11, height: 11, color: 'var(--stone)' }}>
                  <path d="M1 2h10M3 6h6M5 10h2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                </svg>
                {dateLabel}
              </button>
              {showFilter && (
                <div className="tx-pop">
                  <div className="tx-pop-lbl">Date range</div>
                  {/* FY quick-select buttons — dynamic based on fy_cutoff preference */}
                  <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                    {fyButtons.map(fy => {
                      const isActive = localDateFrom === fy.from && localDateTo === fy.to;
                      return (
                        <button key={fy.label}
                          className={isActive ? 'btn btn-a btn-sm' : 'btn btn-sm'}
                          onClick={() => { setLocalDateFrom(fy.from); setLocalDateTo(fy.to); }}
                          style={{ flex: 1, fontSize: 11 }}>
                          {fy.label}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div>
                      <div style={{ fontSize: 10, color: 'var(--stone)', marginBottom: 3 }}>From</div>
                      <input type="date" value={localDateFrom} onChange={e => setLocalDateFrom(e.target.value)}
                        style={{ width: '100%', padding: '5px 8px', fontSize: 12, border: '0.5px solid var(--bd2)', borderRadius: 'var(--rr)' }} />
                    </div>
                    <div>
                      <div style={{ fontSize: 10, color: 'var(--stone)', marginBottom: 3 }}>To</div>
                      <input type="date" value={localDateTo} onChange={e => setLocalDateTo(e.target.value)}
                        style={{ width: '100%', padding: '5px 8px', fontSize: 12, border: '0.5px solid var(--bd2)', borderRadius: 'var(--rr)' }} />
                    </div>
                  </div>
                  {hasDateFilter && (
                    <button className="btn btn-sm" onClick={() => { setLocalDateFrom(''); setLocalDateTo(''); }}
                      style={{ marginTop: 8, width: '100%', textAlign: 'center', color: 'var(--rd)' }}>
                      Clear date filter
                    </button>
                  )}
                  <div style={{ marginTop: 8, fontSize: 10.5, color: 'var(--stone)' }}>
                    Leave empty to show all transactions
                  </div>
                </div>
              )}
            </div>

            {hasFilters && <button className="tx-link" onClick={clearFilters}>Clear filters</button>}
            <span className="tx-shown">{ft.length} shown</span>
          </>
        ) : (
          <div className="tx-selbar">
            <span className="tx-selbar-count">{selected.size} selected</span>
            <span style={{ flex: 1 }} />
            {accountTab === 'unlinked' && (
              <>
                <select className="tx-select" value={bulkBankId} onChange={e => setBulkBankId(e.target.value)} style={{ height: 24, fontSize: 12.5, maxWidth: 180 }}>
                  <option value="">Assign to account…</option>
                  {(accounts || []).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <button className="tx-btn tx-btn--sm" onClick={() => bulkAssignBank(bulkBankId)} disabled={!bulkBankId}>Move {selected.size}</button>
              </>
            )}
            {selSugIds.length > 0 && (
              <button className="tx-btn tx-btn--sm tx-btn--primary" disabled={Boolean(approvalProgress)} onClick={() => acceptSuggestions(selSugIds)}>
                Accept {selSugIds.length} suggestion{selSugIds.length === 1 ? '' : 's'}
              </button>
            )}
            <div style={{ position: 'relative' }}>
              <button ref={bulkBtnRef} className={`tx-btn tx-btn--sm${selSugIds.length ? '' : ' tx-btn--primary'}`} onClick={() => setBulkCatDD(v => !v)}>Categorise {selected.size} ▾</button>
              {bulkCatDD&&(()=>{
                const br = bulkBtnRef.current?.getBoundingClientRect();
                return (
                  <div style={{ position:'fixed', top:(br?.bottom??0)+4, right:window.innerWidth-(br?.right??0), background:'var(--bg-card)', border:'0.5px solid var(--bd2)', borderRadius:'var(--rr)', minWidth:280, maxHeight:360, overflowY:'auto', zIndex:9999, boxShadow:'0 8px 24px rgba(0,0,0,0.18)' }}>
                    <div style={{ padding:'8px 10px', borderBottom:'0.5px solid var(--bd)', background:'var(--sand2)', position:'sticky', top:0, zIndex:1 }}>
                      <div style={{ fontSize:10, color:'var(--stone)', marginBottom:4 }}>Assign payee (optional)</div>
                      <select value={bulkPayeeId} onChange={e=>setBulkPayeeId(e.target.value)} style={{ width:'100%', fontSize:12, padding:'4px 6px', border:'0.5px solid var(--bd2)', borderRadius:'var(--rr)', marginBottom:6 }}>
                        <option value="">— no payee —</option>
                        {(payees||[]).sort((a,b)=>(a.name||'').localeCompare(b.name||'')).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                      <input placeholder="Search accounts…" value={bulkCatQ||''} onChange={e=>setBulkCatQ(e.target.value)} style={{ width:'100%', fontSize:12, padding:'4px 6px', border:'0.5px solid var(--bd2)', borderRadius:'var(--rr)', boxSizing:'border-box' }} />
                    </div>
                    <div style={{ padding:'7px 10px', fontSize:12, cursor:'pointer', color:'var(--rd)', display:'flex', alignItems:'center', gap:7, borderBottom:'0.5px solid var(--bd)' }} onMouseEnter={e=>e.currentTarget.style.background='var(--rdb)'} onMouseLeave={e=>e.currentTarget.style.background=''} onClick={()=>bulkAllocate(null)}>
                      ✕ Unassign category
                    </div>
                    {CAT_TYPE_ORDER.filter(t=>catsByType[t]?.some(cat=>{ if(!bulkCatQ)return true; const q=bulkCatQ.toLowerCase(); return(cat.l||'').toLowerCase().includes(q)||(cat.code||'').includes(q); })).map(type=>(
                      <React.Fragment key={type}>
                        <div style={{ padding:'4px 10px 2px', fontSize:10, fontWeight:600, color:'var(--stone)', textTransform:'uppercase', letterSpacing:'0.05em', background:'var(--sand3)', borderTop:'0.5px solid var(--bd)' }}>{CAT_TYPE_LABELS[type]}</div>
                        {catsByType[type].filter(cat=>{ if(!bulkCatQ)return true; const q=bulkCatQ.toLowerCase(); return(cat.l||'').toLowerCase().includes(q)||(cat.code||'').includes(q); }).map(cat=>{
                          const hasSubs=(cats||[]).some(ch=>ch.parent_id===cat.id&&ch.is_active!==false);
                          if(hasSubs) return <div key={cat.id} style={{ padding:'4px 10px', fontSize:11.5, background:'var(--sand2)', color:'var(--stone)', display:'flex', alignItems:'center', gap:6, borderTop:'0.5px solid var(--bd)' }}><span style={{ width:7,height:7,borderRadius:'50%',background:cat.col,flexShrink:0 }}/>{cat.code&&<span style={{fontFamily:'monospace',fontSize:10}}>{cat.code}</span>}<span style={{fontWeight:500}}>{cat.l}</span></div>;
                          return <div key={cat.id} style={{ padding:'6px 10px', fontSize:12, cursor:'pointer', display:'flex', alignItems:'center', gap:7 }} onMouseEnter={e=>e.currentTarget.style.background='var(--al)'} onMouseLeave={e=>e.currentTarget.style.background=''} onClick={()=>bulkAllocate(cat.id)}><span style={{ width:7,height:7,borderRadius:'50%',background:cat.col,flexShrink:0 }}/>{cat.code&&<span style={{fontFamily:'monospace',fontSize:10,color:'var(--stone2)',flexShrink:0}}>{cat.code.includes('/')?'/'+cat.code.split('/')[1]:cat.code}</span>}<span style={{flex:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{cat.l}</span></div>;
                        })}
                      </React.Fragment>
                    ))}
                  </div>
                );
              })()}
            </div>
            <button className="tx-btn tx-btn--sm" onClick={clearSel}>Clear</button>
          </div>
        )}
      </div>
    </>
  );
}
