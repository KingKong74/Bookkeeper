/**
 * views/Banking/Transactions/InlineCatPicker.jsx
 * Chip-style category picker (categorised / suggested / to-do) with a searchable,
 * keyboard-navigable dropdown and create-on-the-fly.
 */
import React, { useState, useEffect, useRef } from 'react';

const CAT_TYPE_ORDER  = ['income','expense','asset','liability','equity'];
const CAT_TYPE_LABELS = { income:'Income', expense:'Expenses', asset:'Assets', liability:'Liabilities', equity:'Equity' };

export function InlineCatPicker({ txnId, currentCatId, cats, catMap, onSelect, onCreateCat, suggestionCatId, suggestionLabel, suggestionReason,
  onAcceptSuggestion, onDismissSuggestion, acceptingSuggestion, onRuleFeedback }) {
  const [q,    setQ]    = useState('');
  const [open, setOpen] = useState(false);
  const [hi,   setHi]   = useState(0);
  const containerRef    = useRef(null);

  // Build the option list only when this row's picker is open.
  const parentIds = open ? new Set(cats.filter(c => c.is_active !== false).map(c => c.parent_id)) : null;
  const selectable = open ? cats.filter(c => c.is_active !== false && !parentIds.has(c.id)) : [];
  const flat = q.trim()
    ? selectable.filter(c => {
        const lq = q.toLowerCase();
        return (c.l||'').toLowerCase().includes(lq) || (c.code||'').includes(lq);
      })
    : selectable;

  useEffect(() => setHi(0), [q]);

  useEffect(() => {
    if (!open) return;
    function down(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, [open]);

  function pick(catId) {
    onSelect(txnId, catId);
    setQ('');
    setOpen(false);
  }

  function handleKey(e) {
    if (!open) { if (e.key !== 'Escape') setOpen(true); return; }
    if (e.key === 'Escape')   { setOpen(false); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(i => Math.min(i+1, flat.length-1)); return; }
    if (e.key === 'ArrowUp')   { e.preventDefault(); setHi(i => Math.max(i-1, 0)); return; }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      if (flat[hi]) { pick(flat[hi].id); return; }
      const trimQ = q.trim();
      // Code pattern: "831" or "831/002" — create with pre-filled code
      if (/^\d{1,3}(\/\d{1,3})?$/.test(trimQ) && onCreateCat) {
        onCreateCat('__code__:' + trimQ).then(cat => { if (cat) pick(cat.id); });
        return;
      }
      if (flat.length === 0 && trimQ.length > 1 && onCreateCat) {
        onCreateCat(trimQ).then(cat => { if (cat) pick(cat.id); });
      }
    }
  }

  const current    = currentCatId    ? catMap[currentCatId]    : null;
  const suggestion = suggestionCatId ? catMap[suggestionCatId] : null;
  const isSuggestion = !current && !!suggestion;

  // Group for display — with parent headers and numeric code sort
  function buildSectionItems(items) {
    const withParent = items.filter(c=>c.parent_id);
    const standalone = items.filter(c=>!c.parent_id);
    const byParent = {};
    withParent.forEach(c=>{if(!byParent[c.parent_id])byParent[c.parent_id]=[];byParent[c.parent_id].push(c);});
    const result = [];
    Object.keys(byParent).forEach(pid => {
      const parent = cats.find(x=>x.id===pid);
      if (parent) result.push({c:parent, isHeader:true, indent:false});
      byParent[pid].sort((a,b)=>(parseInt(a.code)||9999)-(parseInt(b.code)||9999))
        .forEach(ch=>result.push({c:ch, isHeader:false, indent:true}));
    });
    standalone.sort((a,b)=>(parseInt(a.code)||9999)-(parseInt(b.code)||9999))
      .forEach(c=>result.push({c, isHeader:false, indent:false}));
    return result;
  }
  const groups = {};
  CAT_TYPE_ORDER.forEach(t => { groups[t] = []; });
  flat.forEach(c => { if (groups[c.t]) groups[c.t].push(c); });
  const sections = q.trim()
    ? [{ label:'', items: flat.map(c=>({c, isHeader:false, indent:!!c.parent_id})) }]
    : CAT_TYPE_ORDER.filter(t=>groups[t].length>0).map(t=>({
        label: CAT_TYPE_LABELS[t],
        items: buildSectionItems(groups[t]),
      }));

  let globalIdx = 0;

  const srcLabel = suggestionLabel === 'codex' ? (onRuleFeedback ? 'Codex · Check' : 'Codex') : suggestionLabel === 'intel' ? 'Merchant' : 'Rule';
  function openPicker(e) { e.stopPropagation(); setQ(''); setOpen(o => !o); }

  // Flip the dropdown above the trigger when there isn't room below
  const rect = open && containerRef.current ? containerRef.current.getBoundingClientRect() : null;
  const flipUp = rect ? rect.bottom + 300 > window.innerHeight && rect.top > 300 : false;

  return (
    <div ref={containerRef} className="tx-cat" style={{ position:'relative' }} onClick={e => e.stopPropagation()}>
      {/* Trigger — chip reflects state: categorised / suggested / to do */}
      {current ? (
        <>
          <button type="button" className="tx-chip" onClick={openPicker} title={current.code ? `${current.code} · ${current.l}` : current.l}>
            <span className="tx-chip-sw" style={{ background: current.col }} />
            <span className="tx-chip-lbl">{current.l}</span>
          </button>
          <button type="button" className="tx-x inline-clear-btn" title="Remove category"
            onClick={e => { e.stopPropagation(); onSelect(txnId, null); }}>×</button>
        </>
      ) : isSuggestion ? (
        <>
          <button type="button" className="tx-chip tx-chip--sug" onClick={openPicker} title={suggestionReason || `Suggested by ${srcLabel}`}>
            <span className="tx-chip-sw" style={{ background: suggestion.col }} />
            <span className="tx-chip-lbl">{suggestion.l}</span>
            <span className="tx-chip-src">{srcLabel}</span>
          </button>
          {onDismissSuggestion && <button type="button" className="tx-x" title="Dismiss Codex suggestion"
            aria-label="Dismiss Codex suggestion" disabled={acceptingSuggestion} onClick={onDismissSuggestion}>×</button>}
          <button type="button" className="tx-accept" title={`Apply ${suggestion.l}`} disabled={acceptingSuggestion}
            onClick={() => onAcceptSuggestion ? onAcceptSuggestion() : onSelect(txnId, suggestionCatId)}>
            {onAcceptSuggestion ? 'Approve' : 'Accept'}
          </button>
        </>
      ) : (
        <>
          <button type="button" className="tx-chip tx-chip--todo" onClick={openPicker}>
            Choose category<span style={{ fontSize:10 }}>▾</span>
          </button>
          {onRuleFeedback && <button type="button" className="tx-btn tx-btn--sm" title={suggestionReason}
            onClick={onRuleFeedback}>Codex has feedback</button>}
        </>
      )}

      {/* Dropdown */}
      {open && (
        <div style={{
          position:'fixed',
          left: rect ? Math.min(rect.left, window.innerWidth - 290) : 0,
          ...(flipUp ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect ? rect.bottom + 4 : 0 }),
          zIndex:700, background:'var(--bg-card)', border:'1px solid var(--bd2)',
          borderRadius:10, width:280, maxHeight:340, overflowY:'auto',
          boxShadow:'0 16px 40px rgba(0,0,0,0.18)',
        }}>
          <div style={{ position:'sticky', top:0, background:'var(--bg-card)', borderBottom:'0.5px solid var(--bd)', zIndex:1 }}>
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={handleKey}
              placeholder="Search categories…"
              style={{ width:'100%', boxSizing:'border-box', padding:'7px 10px', fontSize:12.5, border:'none', background:'var(--bg-card)', outline:'none', fontFamily:'var(--font-sans)' }} />
          </div>
          {current && (
            <div style={{ padding:'5px 10px', fontSize:11.5, color:'var(--stone)', borderBottom:'0.5px solid var(--bd)', cursor:'pointer' }}
              onMouseDown={() => { onSelect(txnId, null); setOpen(false); }}>
              <span style={{ fontSize:11, marginRight:6 }}>✕</span>Remove account
            </div>
          )}
          {sections.map(({ label, items }) => (
            <React.Fragment key={label}>
              {label && <div style={{ padding:'4px 10px 2px', fontSize:10, fontWeight:600, color:'var(--stone)', textTransform:'uppercase', letterSpacing:'0.05em', background:'var(--sand)', borderTop:'0.5px solid var(--bd)' }}>{label}</div>}
              {items.map(({c, isHeader, indent}) => {
                if (isHeader) return (
                  <div key={'h:'+c.id} style={{ padding:'4px 10px', fontSize:11, display:'flex', alignItems:'center', gap:6, background:'var(--sand)', color:'var(--stone)', borderTop:'0.5px solid var(--bd)', cursor:'default' }}>
                    <span style={{ width:7, height:7, borderRadius:'50%', background:c.col, flexShrink:0 }} />
                    {c.code && <span style={{ fontFamily:'monospace', fontSize:10, color:'var(--stone2)' }}>{c.code}</span>}
                    <span style={{ fontWeight:500 }}>{c.l}</span>
                  </div>
                );
                const idx = globalIdx++;
                return (
                  <div key={c.id}
                    style={{ padding:'6px 10px 6px '+(indent?'22px':'10px'), fontSize:12, cursor:'pointer', display:'flex', alignItems:'center', gap:7, background:idx===hi?'var(--al)':'', fontWeight:c.id===currentCatId?500:400 }}
                    onMouseEnter={() => setHi(idx)}
                    onMouseDown={() => pick(c.id)}
                  >
                    {indent && <span style={{ fontSize:9, color:'var(--stone2)' }}>└</span>}
                    <span style={{ width:7, height:7, borderRadius:'50%', background:c.col, flexShrink:0 }} />
                    {c.code && <span style={{ fontFamily:'monospace', fontSize:10, color:'var(--stone2)', flexShrink:0 }}>
                      {indent && c.code.includes('/') ? '/' + c.code.split('/')[1] : c.code}
                    </span>}
                    <span style={{ flex:1, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{c.l}</span>
                  </div>
                );
              })}
            </React.Fragment>
          ))}
          {q.trim().length > 0 && (
            <div
              style={{ padding:'8px 10px', fontSize:12, cursor:'pointer', color:'var(--a2)', fontWeight:500, display:'flex', alignItems:'center', gap:6 }}
              onMouseDown={async () => {
                if (!onCreateCat) return;
                const trimQ = q.trim();
                const isCode = /^\d{1,3}(\/\d{1,3})?$/.test(trimQ);
                const signal = isCode ? '__code__:' + trimQ : trimQ;
                const cat = await onCreateCat(signal);
                if (cat) pick(cat.id);
              }}
            >
              <span style={{ fontSize:13 }}>+</span>
              {/^\d{1,3}(\/\d{1,3})?$/.test(q.trim())
                ? <span>Create account with code <strong style={{ fontFamily:'monospace' }}>{q.trim()}</strong></span>
                : <span>Create account &ldquo;{q.trim()}&rdquo;</span>
              }
            </div>
          )}
          {flat.length === 0 && !q.trim() && <div style={{ padding:'10px', fontSize:12, color:'var(--stone)', textAlign:'center' }}>No matches</div>}
          <div style={{ padding:'3px 10px', fontSize:10, color:'var(--sand4)', borderTop:'0.5px solid var(--bd)' }}>↑↓ · Enter/Tab · Esc</div>
        </div>
      )}
    </div>
  );
}

// ── Inline payee picker ───────────────────────────────────────────────────────
