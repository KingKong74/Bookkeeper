/**
 * views/Reports/reportComponents.jsx
 * Shared display components for all report pages.
 */
import React, { createContext, useContext } from 'react';
import { useApp } from '../../context/AppContext';

// Monochrome mode context — when true, suppress red/green colouring on report lines
export const MonoContext = createContext(false);
export function useMono() { return useContext(MonoContext); }

export function A4Paper({ title, subtitle, children, wide=false }) {
  const { org } = useApp();
  const today = new Date().toLocaleDateString('en-AU', { day:'2-digit', month:'long', year:'numeric' });
  // Reactive dark mode — updates when data-theme changes without page reload
  const [isDark, setIsDark] = React.useState(
    typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark'
  );
  React.useEffect(() => {
    const obs = new MutationObserver(() => {
      setIsDark(document.documentElement.getAttribute('data-theme') === 'dark');
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);
  return (
    <div className="a4-paper" style={{ maxWidth: wide ? 1060 : 760, margin: '0 auto', fontFamily: 'var(--font-sans)' }}>
      <div className="report-rule report-paper-header" style={{ padding: '24px 32px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          {/* Moniqr branding — uses the same icon as sidebar */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <img
                src={isDark ? '/icon-dark.png' : '/icon-light.png'}
                alt="Moniqr"
                style={{ width: 20, height: 20, borderRadius: 5, flexShrink: 0 }}
              />
              <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--ink)' }}>Moniqr</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--stone)' }}>{org?.name || 'Personal accounts'}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 20, fontWeight: 600, color: 'var(--ink)', letterSpacing: '-0.01em' }}>{title}</div>
            {subtitle && <div style={{ fontSize: 12, color: 'var(--stone)', marginTop: 3 }}>{subtitle}</div>}
            <div style={{ fontSize: 11, color: 'var(--stone)', marginTop: 3 }}>Prepared {today}</div>
          </div>
        </div>
      </div>
      <div>{children}</div>
    </div>
  );
}

export function StHead({children}){return<div className="report-rule" style={{ padding:'7px 32px 3px', fontSize:10, fontWeight:600, color:'var(--stone)', letterSpacing:'0.07em', textTransform:'uppercase', background:'var(--sand)' }}>{children}</div>;}
export function StRow({label,value,valueB,indent=false,sub=false,valueClass='',onClick,clickable=false,isParentHeader=false}){
  const mono = useMono();
  const leftPad = sub ? '60px' : indent ? '44px' : '32px';
  return (
    <div className={isParentHeader ? undefined : 'report-rule'} onClick={onClick} style={{ display:'flex', justifyContent:'space-between', padding:`5px 32px 5px ${leftPad}`, fontSize:12.5, cursor:clickable&&!isParentHeader?'pointer':'default', alignItems:'center' }} onMouseEnter={e=>{if(clickable&&!isParentHeader)e.currentTarget.style.background='var(--al)';}} onMouseLeave={e=>{e.currentTarget.style.background='';}}><span style={{ color:'var(--ink)', display:'flex', alignItems:'center', gap:5, fontWeight:isParentHeader?600:400 }}>{label}{clickable&&!isParentHeader&&<span style={{ fontSize:10, color:'var(--stone)', opacity:0.6 }}>↗</span>}</span><div style={{ display:'flex', gap:32, flexShrink:0 }}><span className={mono?'':valueClass} style={{ fontVariantNumeric:'tabular-nums', minWidth:90, textAlign:'right', color: mono ? 'var(--ink)' : undefined }}>{value}</span>{valueB!==undefined&&<span style={{ fontVariantNumeric:'tabular-nums', color:'var(--stone2)', minWidth:90, textAlign:'right', fontSize:12 }}>{valueB}</span>}</div>
    </div>
  );
}
function ReportTotal({ label, value, valueB, valueClass = '', variant = '' }) {
  const mono = useMono();
  return (
    <div className={`report-total ${variant}`}>
      <span>{label}</span>
      <div className="report-total-values">
        <span className={mono ? undefined : valueClass}>{value}</span>
        {valueB !== undefined && <span className="report-total-prior">{valueB}</span>}
      </div>
    </div>
  );
}

export function StGroupTotal({ label, ...props }) {
  return <ReportTotal {...props} label={`${label} total`} variant="report-total-group" />;
}

export function StTotal(props) {
  return <ReportTotal {...props} />;
}

export function StGrand(props) {
  return <ReportTotal {...props} variant="report-total-grand" />;
}

export function CompareHeader({labelA,labelB}){return(<div className="report-rule" style={{ display:'flex', justifyContent:'flex-end', padding:'4px 32px', gap:32, background:'var(--sand)' }}><span style={{ fontSize:10, fontWeight:600, color:'var(--ink)', textTransform:'uppercase', letterSpacing:'0.05em', minWidth:90, textAlign:'right' }}>{labelA} (current)</span><span style={{ fontSize:10, fontWeight:600, color:'var(--stone)', textTransform:'uppercase', letterSpacing:'0.05em', minWidth:90, textAlign:'right' }}>{labelB} (prior)</span></div>);}
export function CompareBar({compare,setCompare}){return(<div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:14, padding:'8px 12px', background:'var(--sand)', borderRadius:'var(--rr)', border:'0.5px solid var(--bd)' }}><span style={{ fontSize:11.5, color:'var(--stone)', fontWeight:500, marginRight:4 }}>⇄ Compare:</span>{[['none','Off'],['prior','Prior period'],['year','Prior year'],['ytd','YTD']].map(([v,l])=><button key={v} onClick={()=>setCompare(v)} style={{ padding:'4px 12px', fontSize:12, border:'0.5px solid var(--bd2)', borderRadius:'var(--rr)', cursor:'pointer', fontFamily:'var(--font-sans)', background:compare===v?'var(--a)':'var(--sand)', color:compare===v?'#fff':'var(--stone)', fontWeight:compare===v?500:400, transition:'all 0.12s' }}>{l}</button>)}{compare!=='none'&&<span style={{ marginLeft:'auto', fontSize:11, color:'var(--a2)', fontStyle:'italic' }}>Click any row to drill into transactions</span>}</div>);}
export function BSRow({label,value,valueB,isNeg=false,onClick,clickable=false}){const mono=useMono();return(<div onClick={onClick} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', padding:'3px 32px', fontSize:12.5, cursor:clickable?'pointer':'default' }} onMouseEnter={e=>{if(clickable)e.currentTarget.style.background='var(--al)';}} onMouseLeave={e=>{e.currentTarget.style.background=''}}><span style={{ color:'var(--ink)', display:'flex', alignItems:'center', gap:5 }}>{label}{clickable&&<span style={{ fontSize:10, color:'var(--stone)', opacity:0.5 }}>↗</span>}</span><div style={{ display:'flex', gap:32 }}><span style={{ fontVariantNumeric:'tabular-nums', minWidth:110, textAlign:'right', color:mono?'var(--ink)':isNeg?'var(--rd)':'var(--a2)', fontSize:12.5 }}>{value}</span>{valueB!==undefined&&<span style={{ fontVariantNumeric:'tabular-nums', minWidth:110, textAlign:'right', color:'var(--stone2)', fontSize:12 }}>{valueB}</span>}</div></div>);}
export function BSTotalRow({ isNeg = false, ...props }) {
  return <ReportTotal {...props} valueClass={isNeg ? 'vn' : ''} variant="report-total-detail" />;
}
