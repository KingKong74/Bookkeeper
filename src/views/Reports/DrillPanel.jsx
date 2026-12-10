/**
 * views/Reports/DrillPanel.jsx
 * Slide-out / pop-out transaction drill panel with inline re-categorisation.
 */
import React, { useEffect, useRef, useState } from 'react';
import { SearchSelect } from '../../components/ui/SearchSelect';
import { useApp } from '../../context/AppContext';
import { updateTransaction } from '../../lib/supabase';
import { postCategoryJournal } from '../../services/journalService';
import { filterByDateRange, fmt, dateRangeLabel } from '../../utils/helpers';

function ReportDrillDialog({ label, popout, onClose, children }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className={`report-drill-dialog${popout ? ' report-drill-popout' : ''}`}
    aria-label={label} onCancel={event => { event.preventDefault(); onClose(); }}>
    {children}
  </dialog>;
}

export function DrillPanel({ cat, txns, dateFrom, dateTo, onClose, subCatIds=[], studio=false }) {
  if (!cat) return null;
  const{catMap,org,accounts}=useApp();
  const [editTxnId, setEditTxnId] = useState(null);
  const [txnsLocal, setTxnsLocal] = useState(null);
  const [popout, setPopout] = useState(false);
  const allIds=new Set([cat.id,...subCatIds].filter(Boolean));
  const baseTxns=txnsLocal?txns.map(t=>{const ov=txnsLocal.find(x=>x.id===t.id);return ov||t;}):txns;
  const catTxns=filterByDateRange(baseTxns,dateFrom,dateTo).filter(t=>cat._isBankDrill ? t.account_id === cat.id : allIds.has(t.cat)).sort((a,b)=>b.date.localeCompare(a.date));
  const total=catTxns.reduce((s,t)=>s+t.amt,0);

  const destinations = Object.values(catMap)
    .filter(account => account.is_active !== false)
    .sort((a, b) => (a.code || '9999').localeCompare(b.code || '9999', undefined, { numeric: true }))
    .map(account => ({ value: account.id, label: account.code ? `${account.code} · ${account.l}` : account.l }));

  async function moveToAccount(transaction, value) {
    const categoryId = value || null;
    if (categoryId === (transaction.cat || null)) return;
    setTxnsLocal(previous => (previous || txns).map(item =>
      item.id === transaction.id ? { ...item, cat: categoryId, category_id: categoryId } : item));
    setEditTxnId(null);
    await updateTransaction(transaction.id, { category_id: categoryId });
    const bankAccount = accounts?.find(account => account.id === transaction.account_id);
    postCategoryJournal(org?.id, transaction, catMap[categoryId] ?? null, bankAccount).catch(() => {});
  }

  const header=(<div style={{ padding:'14px 18px', borderBottom:'0.5px solid var(--bd)', display:'flex', alignItems:'center', gap:12, flexShrink:0 }}>
    <span style={{ width:10, height:10, borderRadius:'50%', background:cat.col, flexShrink:0, display:'inline-block' }}/>
    <div style={{ flex:1 }}><div style={{ fontWeight:500, fontSize:14 }}>{cat.l}{subCatIds.length>0&&<span style={{ fontSize:11, fontWeight:400, color:'var(--stone)', marginLeft:8 }}>incl. {subCatIds.length} sub-account{subCatIds.length>1?'s':''}</span>}</div><div style={{ fontSize:11, color:'var(--stone)', marginTop:1 }}>{cat.ac} · {cat.t} · {dateRangeLabel(dateFrom,dateTo)}</div></div>
    <button onClick={()=>setPopout(v=>!v)} aria-label={popout?'Dock to side':'Pop out to centre'} title={popout?'Dock to side':'Pop out to centre'} style={{ background:'none', border:'0.5px solid var(--bd2)', borderRadius:4, cursor:'pointer', fontSize:12, color:'var(--stone)', padding:'2px 8px', marginRight:4 }}>{popout?'⤡':'⤢'}</button>
    <button onClick={onClose} aria-label="Close transactions" style={{ background:'none', border:'none', cursor:'pointer', fontSize:20, color:'var(--stone)', lineHeight:1, padding:0 }}>×</button>
  </div>);

  const stats=(<div style={{ padding:'10px 18px', background:'var(--sand)', borderBottom:'0.5px solid var(--bd)', display:'flex', gap:20, flexShrink:0 }}>
    {[{label:'Transactions',val:catTxns.length},{label:'Total',val:(total>=0?'+':'')+fmt(total),cls:total>=0?'vp':'vn'},{label:'Average',val:catTxns.length>0?fmt(Math.abs(total/catTxns.length)):'—'}].map(m=><div key={m.label}><div style={{ fontSize:10, color:'var(--stone)', textTransform:studio?undefined:'uppercase', letterSpacing:studio?undefined:'0.05em', fontWeight:500 }}>{m.label}</div><div style={{ fontSize:16, fontWeight:500 }} className={m.cls||''}>{m.val}</div></div>)}
  </div>);

  const body=(<div style={{ flex:1, overflowY:'auto' }}>
    {catTxns.length===0?<div style={{ padding:24, textAlign:'center', color:'var(--stone)', fontSize:12 }}>No transactions in current date range.</div>:(
      <table style={{ width:'100%', borderCollapse:'collapse' }}>
        <thead><tr style={{ background:'var(--sand)', position:'sticky', top:0 }}>
          {['Date','Description','Amount'].map((h,i)=><th key={h} style={{ padding:'7px 18px', fontSize:11, fontWeight:500, color:'var(--stone)', textAlign:i===2?'right':'left', textTransform:studio?undefined:'uppercase', letterSpacing:studio?undefined:'0.04em' }}>{h}</th>)}
        </tr></thead>
        <tbody>{catTxns.map(t=>{const isEditing=editTxnId===t.id;return(
          <tr key={t.id} style={{ borderBottom:'0.5px solid var(--bd)', background:isEditing?'var(--al)':undefined, cursor:'pointer' }} onClick={()=>setEditTxnId(isEditing?null:t.id)}>
            <td style={{ padding:'8px 18px', fontSize:12, color:'var(--stone)', whiteSpace:'nowrap' }}>{t.date}</td>
            <td style={{ padding:'8px 10px', fontSize:12 }}>
              <div style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', maxWidth:popout?400:200 }}>{studio ? <button type="button" className="report-drill-edit" aria-expanded={isEditing} onClick={event => {
                event.stopPropagation();
                setEditTxnId(isEditing ? null : t.id);
              }}>{t.desc || 'Transaction'}</button> : t.desc}</div>
              {t.payee&&<div style={{ fontSize:11, color:'var(--stone)' }}>{t.payee}</div>}
              {isEditing&&(<div style={{ marginTop:6, display:'flex', alignItems:'flex-start', gap:6 }} onClick={e=>e.stopPropagation()}>
                <SearchSelect inline label="Move to account" value={t.cat || ''}
                  onChange={value => moveToAccount(t, value)} options={destinations}
                  placeholder="Search by account name or code…" emptyLabel="— unassign —"
                  style={{ flex:1, minWidth:0 }} />
                <button onClick={()=>setEditTxnId(null)} style={{ fontSize:11,padding:'3px 8px',border:'0.5px solid var(--bd2)',borderRadius:'var(--rr)',background:'var(--sand)',cursor:'pointer' }}>Cancel</button>
              </div>)}
            </td>
            <td style={{ padding:'8px 18px', fontSize:12, textAlign:'right', fontVariantNumeric:'tabular-nums', fontWeight:500 }} className={t.amt>=0?'vp':studio?undefined:'vn'}>{t.amt>=0?'+':''}{fmt(t.amt)}</td>
          </tr>
        );})}</tbody>
      </table>
    )}
  </div>);

  if (studio) return <ReportDrillDialog label={`${cat.l} transactions`} popout={popout} onClose={onClose}>
    {header}{stats}{body}
  </ReportDrillDialog>;
  if(popout)return(<div style={{ position:'fixed', inset:0, background:'rgba(42,36,32,0.45)', zIndex:900, display:'flex', alignItems:'center', justifyContent:'center' }} onClick={()=>setPopout(false)}><div style={{ background:'var(--sand)', borderRadius:12, boxShadow:'0 12px 40px rgba(42,36,32,0.25)', width:'min(90vw,800px)', maxHeight:'85vh', display:'flex', flexDirection:'column', overflow:'hidden' }} onClick={e=>e.stopPropagation()}>{header}{stats}{body}</div></div>);
  return(<div style={{ position:'fixed', top:0, right:0, bottom:0, width:480, background:'var(--sand)', boxShadow:'-4px 0 24px rgba(42,36,32,0.15)', zIndex:800, display:'flex', flexDirection:'column', borderLeft:'0.5px solid var(--bd2)' }}>{header}{stats}{body}</div>);
}
