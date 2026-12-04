import React, { useEffect, useRef, useState } from 'react';

// ── Searchable select (category / account) ───────────────────────────────────
export function SearchSelect({ label, value, onChange, options, placeholder = 'Search…', emptyLabel = '— None —', inline = false, style }) {
  const [q,    setQ]    = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const trigger = useRef(null);
  const query = q.trim().toLowerCase();

  const selected = options.find(o => o.value === value);
  const filtered = query
    ? options.filter(o => o.label.toLowerCase().includes(query))
    : options;

  // Group by `group` property if present
  const groups = {};
  filtered.forEach(o => {
    const g = o.group || '';
    if (!groups[g]) groups[g] = [];
    groups[g].push(o);
  });

  useEffect(() => {
    function down(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, []);

  function close() {
    setQ('');
    setOpen(false);
    trigger.current?.focus();
  }

  function pick(val) {
    close();
    onChange(val);
  }

  return (
    <div className={inline ? undefined : 'field'} ref={ref} style={style}
      onKeyDown={event => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}>
      {label && !inline && <label>{label}</label>}
      <button type="button" ref={trigger} aria-label={label}
        aria-expanded={open}
        onClick={() => { setQ(''); setOpen(v => !v); }}
        style={{
          display:'flex', alignItems:'center', justifyContent:'space-between',
          padding:'6px 9px', fontSize:12.5, width:'100%', fontFamily:'inherit', textAlign:'left', border:'0.5px solid var(--bd2)',
          borderRadius:'var(--rr)', background:'var(--bg-card)', cursor:'pointer',
          userSelect:'none', color: selected ? 'var(--ink)' : 'var(--stone)',
        }}
      >
        <span style={{ display:'flex', alignItems:'center', gap:6, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          {selected?.dot && <span style={{ width:8, height:8, borderRadius:'50%', background:selected.dot, flexShrink:0, display:'inline-block' }} />}
          {selected?.label || emptyLabel}
        </span>
        <span style={{ fontSize:10, color:'var(--stone)', flexShrink:0, marginLeft:6 }}>▾</span>
      </button>

      {open && (
        <div style={{
          position:inline ? 'relative' : 'absolute', zIndex:inline ? 'auto' : 800, background:'var(--bg-card)',
          border:'0.5px solid var(--bd2)', borderRadius:'var(--rl)',
          boxShadow:'0 6px 20px rgba(42,36,32,0.14)',
          width:'100%', maxHeight:260, display:'flex', flexDirection:'column',
          marginTop:2,
        }}>
          <div style={{ padding:6, borderBottom:'0.5px solid var(--bd)', flexShrink:0 }}>
            <input
              autoFocus
              value={q}
              onChange={e => setQ(e.target.value)}
              aria-label={placeholder.replace(/…$/, '')}
              placeholder={placeholder}
              onClick={e => e.stopPropagation()}
              style={{
                width:'100%', padding:'5px 9px', fontSize:12.5,
                border:'0.5px solid var(--bd2)', borderRadius:'var(--rr)',
                background:'var(--sand)', fontFamily:'var(--font-sans)',
              }}
            />
          </div>
          <div style={{ overflowY:'auto', flex:1 }}>
            <button type="button"
              onClick={() => pick('')}
              style={{ width:'100%', textAlign:'left', border:0, background:'transparent', fontFamily:'inherit', padding:'7px 12px', fontSize:12, color:'var(--stone)', cursor:'pointer', borderBottom:'0.5px solid var(--bd)' }}
              onMouseEnter={e => e.currentTarget.style.background='var(--sand)'}
              onMouseLeave={e => e.currentTarget.style.background=''}
            >{emptyLabel}</button>

            {Object.entries(groups).map(([group, items]) => (
              <React.Fragment key={group}>
                {group && (
                  <div style={{ padding:'4px 12px 2px', fontSize:10, fontWeight:600, color:'var(--stone)', textTransform:'uppercase', letterSpacing:'0.05em', background:'var(--sand)', borderTop:'0.5px solid var(--bd)' }}>
                    {group}
                  </div>
                )}
                {items.map(o => (
                  <button type="button"
                    key={o.value} title={o.label}
                    onClick={() => pick(o.value)}
                    style={{ width:'100%', textAlign:'left', border:0, color:'var(--ink)', fontFamily:'inherit', padding:'7px 12px', fontSize:12.5, cursor:'pointer', display:'flex', alignItems:'center', gap:7, fontWeight: o.value===value ? 500 : 400, background: o.value===value ? 'var(--al)' : 'transparent' }}
                    onMouseEnter={e => { if (o.value!==value) e.currentTarget.style.background='var(--sand)'; }}
                    onMouseLeave={e => { if (o.value!==value) e.currentTarget.style.background=''; }}
                  >
                    {o.dot && <span style={{ width:8, height:8, borderRadius:'50%', background:o.dot, flexShrink:0, display:'inline-block' }} />}
                    {o.icon && <span style={{ flexShrink:0 }}>{o.icon}</span>}
                    <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{o.label}</span>
                    {o.value===value && <span style={{ marginLeft:'auto', fontSize:10, color:'var(--a)', flexShrink:0 }}>✓</span>}
                  </button>
                ))}
              </React.Fragment>
            ))}
            {filtered.length === 0 && (
              <div style={{ padding:'12px', fontSize:12, color:'var(--stone)', textAlign:'center' }}>No matches</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
