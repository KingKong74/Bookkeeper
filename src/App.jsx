/**
 * App.jsx
 * Root component: auth gate, shell layout, view routing.
 * Tab switching is instant — no background refresh on navigation.
 * Data stays fresh from the initial load + optimistic UI updates in each view.
 */

import React, { useState, useEffect, useTransition, Suspense } from 'react';
import { useLocalStorage } from './hooks/useLocalStorage';
import { useApp } from './context/AppContext';
import { Sidebar } from './components/layout/Sidebar';
import { QuickAdd } from './components/layout/QuickAdd';
import { Toast } from './components/ui/index';
import { AuthScreen } from './views/Auth';
import { Dashboard }       from './views/Dashboard';
import { Transactions }    from './views/Banking/Transactions';
import { AutoCategorise }  from './views/Banking/AutoCategorise';
import { ImportStatement } from './views/Banking/ImportStatement';
import { BankAccounts }   from './views/Banking/BankAccounts';
import { Reconciliation }  from './views/Banking/Reconciliation';
import { Journals, ChartOfAccounts, Categories, AutoCatRules, Budgets } from './views/Accounting/index';
import { TrialBalance, ProfitAndLoss, BalanceSheet, PayeeReport } from './views/Reports/index';
import { TaxTracker } from './views/Tax/TaxTracker';
import { AuditTrailReport } from './views/Reports/AuditTrailReport';
import { Settings } from './views/Settings/index';
import { runAutoCatRules, dateRangeLabel, fyLabel } from './utils/helpers';
import { signOut } from './lib/supabase';
import { applyTheme } from './utils/theme';
import { useCodexReport } from './hooks/useCodexReport';

const VIEW_TITLES = {
  dashboard:'Dashboard', transactions:'Transactions', approve:'Auto-categorise',
  import:'Import statement', accounts:'Bank accounts', reconcile:'Reconciliation', journals:'Journals',
  coa:'Chart of accounts', categories:'Categories', rules:'Auto-cat rules',
  budgets:'Budgets', tax:'Tax tracker', trial:'Trial balance',
  pl:'Profit & loss', balance:'Balance sheet', payees:'Payee report', auditlog:'Audit trail', settings:'Settings',
};

export default function App() {
  const { session, authLoading, dataLoading, error, org } = useApp();

  useEffect(() => { applyTheme(); }, []);

  if (authLoading) return <Splash text="Loading…" />;
  if (!session)    return <AuthScreen />;
  if (dataLoading) return <Splash text="Loading your data…" />;
  if (error)       return <ErrorScreen message={error} />;
  return <LedgerShell key={org?.id} />;
}

function LedgerShell() {
  const { txns, rules, dateFrom, dateTo, fyMode, toastMsg, toast, user, org } = useApp();
  const report = useCodexReport();

  const [savedView, setView] = useLocalStorage('ledger.activeView', 'dashboard');
  const view = Object.hasOwn(VIEW_TITLES, savedView) ? savedView : 'dashboard';
  const dashboard = view === 'dashboard';
  const studioReport = view === 'pl' || view === 'balance';
  const responsiveShell = dashboard || studioReport;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = React.useRef(null);
  const sidebar = React.useRef(null);

  function closeMenu() {
    setMenuOpen(false);
    requestAnimationFrame(() => menuButton.current?.focus());
  }

  useEffect(() => {
    if (menuOpen) sidebar.current?.querySelector('button')?.focus();
  }, [menuOpen]);
  useEffect(() => {
    const mobile = matchMedia('(max-width: 720px)');
    const resetMenu = event => { if (!event.matches) setMenuOpen(false); };
    mobile.addEventListener('change', resetMenu);
    return () => mobile.removeEventListener('change', resetMenu);
  }, []);
  // sandboxParsedFiles persists across navigation within session (sessionStorage).
  // Cleared on page reload. Allows user to leave import screen and come back.
  const [sandboxParsedFiles, _setSandboxParsedFiles] = useState(() => {
    try {
      const saved = sessionStorage.getItem('moniqr_pending_import');
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  function setSandboxParsedFiles(pf) {
    _setSandboxParsedFiles(pf);
    try {
      if (pf) sessionStorage.setItem('moniqr_pending_import', JSON.stringify(pf));
      else     sessionStorage.removeItem('moniqr_pending_import');
    } catch {}
  }
  const [defaultAccountTab, setDefaultAccountTab] = useState(null);
  const [transactionDrill, setTransactionDrill] = useState(null);
  const [isPending, startTransition] = useTransition();

  function navigateTo(nextView, drill) {
    if (menuOpen) closeMenu();
    startTransition(() => {
      if (nextView === 'transactions' && drill?.accountId) setTransactionDrill(drill);
      setView(nextView);
    });
  }

  const unallocated = txns.filter(t => !t.cat).length;
  const unlinked = txns.filter(t => !t.account_id).length;
  const pendingReview = report.unavailable ? runAutoCatRules(txns, rules).length : report.openFlags;
  const periodLabel  = typeof fyMode === 'number' ? fyLabel(fyMode) : dateRangeLabel(dateFrom, dateTo);

  function renderView() {
    switch (view) {
      case 'dashboard':    return <Dashboard       onNavigate={navigateTo} />;
      case 'transactions': return <Transactions transfers={report.transfers} defaultAccountTab={defaultAccountTab} onClearDefaultTab={() => setDefaultAccountTab(null)} drill={transactionDrill} onClearDrill={() => setTransactionDrill(null)} onNavigate={navigateTo} />;
      case 'approve':      return <AutoCategorise onNavigate={navigateTo} report={report} />;
      case 'import':       return <ImportStatement onNavigate={navigateTo} initialParsedFiles={sandboxParsedFiles} onClearInitial={() => setSandboxParsedFiles(null)} />;
      case 'accounts':     return <BankAccounts
        onNavigate={(v, acctId) => { setDefaultAccountTab(acctId || null); startTransition(() => setView(v)); }}
        onSandboxReview={pf => { setSandboxParsedFiles(pf); startTransition(() => setView('import')); }}
      />;
      case 'reconcile':    return <Reconciliation />;
      case 'journals':     return <Journals />;
      case 'coa':          return <ChartOfAccounts />;
      case 'categories':   return <Categories />;
      case 'rules':        return <AutoCatRules />;
      case 'budgets':      return <Budgets />;
      case 'tax':          return <TaxTracker />;
      case 'auditlog':     return <AuditTrailReport />;
      case 'settings':     return <Settings />;
      case 'trial':        return <TrialBalance />;
      case 'pl':           return <ProfitAndLoss />;
      case 'balance':      return <BalanceSheet onNavigate={navigateTo} />;
      case 'payees':       return <PayeeReport />;
      default:             return <Dashboard onNavigate={navigateTo} />;
    }
  }

  async function handleSignOut() {
    await signOut();
    toast('Signed out.');
  }

  const navigation = <Sidebar
    currentView={view}
    onNavigate={navigateTo}
    badges={{ ua: unallocated, approve: pendingReview, unlinked }}
    user={user}
    orgName={org?.name}
    onSignOut={handleSignOut}
    responsiveDashboard={responsiveShell}
    onCloseMenu={menuOpen ? closeMenu : undefined}
  />;

  return (
    <div className={`shell${responsiveShell ? ' shell-dashboard' : ''}${studioReport ? ' shell-reports' : ''}`} onKeyDown={event => {
      if (menuOpen && event.key === 'Escape') closeMenu();
    }}>
      {responsiveShell ? <div id="dashboard-navigation" ref={sidebar} className={menuOpen ? 'dash-side is-open' : 'dash-side'}>
        {navigation}
      </div> : navigation}
      {responsiveShell && menuOpen && <button tabIndex={-1} className="dash-backdrop" aria-label="Close menu" onClick={closeMenu} />}
      <div className="main" inert={menuOpen}>
        <div className="topbar">
          <div className="tb-left">
            {responsiveShell && <button className="btn btn-ghost dash-menu" type="button" ref={menuButton}
              aria-label="Menu" aria-expanded={menuOpen} aria-controls="dashboard-navigation"
              onClick={() => setMenuOpen(!menuOpen)}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                <path d="M2 4h12M2 8h12M2 12h12" />
              </svg>
            </button>}
            <h2>{VIEW_TITLES[view] || view}</h2>
            {!dashboard && <span className="tb-pill">{periodLabel}</span>}
          </div>
          <div className="tb-right">
            {dashboard && pendingReview > 0 && <button className="btn dash-review" onClick={() => navigateTo('approve')}>
              {pendingReview} to review
            </button>}
            {['trial','pl','balance','payees','tax'].includes(view) && (!studioReport || typeof sendPrompt === 'function') && (
              <button className="btn" onClick={() => typeof sendPrompt === 'function' && sendPrompt(`Analyse my ${VIEW_TITLES[view]} for ${periodLabel}`)}>
                Ask Claude ↗
              </button>
            )}
            <QuickAdd />
            <ProfileCircle user={user} />
          </div>
        </div>
        <div className="content" style={{ position: 'relative' }}>
          {isPending && (
            <div style={{
              position: 'absolute', inset: 0, zIndex: 50,
              background: 'var(--sand)', opacity: 0.65,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <ViewSpinner />
            </div>
          )}
          {renderView()}
        </div>
      </div>
      <Toast message={toastMsg} />
    </div>
  );
}

function ProfileCircle({ user }) {
  const initials = user?.email ? user.email.slice(0, 2).toUpperCase() : '?';
  const hue = user?.email
    ? user.email.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360
    : 200;
  return (
    <div
      title={user?.email || 'Profile'}
      style={{
        width: 30, height: 30, borderRadius: '50%',
        background: `hsl(${hue},42%,44%)`,
        color: '#fff', fontSize: 11, fontWeight: 600,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0, userSelect: 'none', letterSpacing: '0.02em',
        cursor: 'default',
      }}
    >
      {initials}
    </div>
  );
}

function ViewSpinner() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
      <div style={{
        width: 20, height: 20,
        border: '2px solid var(--bd2)',
        borderTopColor: 'var(--a)',
        borderRadius: '50%',
        animation: 'spin 0.7s linear infinite',
      }} />
      <span style={{ fontSize: 11, color: 'var(--stone)' }}>Loading…</span>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

function Splash({ text }) {
  return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center', background:'var(--sand)' }}>
      <div style={{ textAlign:'center' }}>
        <div style={{ width:24, height:24, background:'var(--a)', transform:'rotate(45deg)', borderRadius:3, margin:'0 auto 14px', opacity:0.8 }} />
        <p style={{ fontSize:13, color:'var(--stone)' }}>{text}</p>
      </div>
    </div>
  );
}

function ErrorScreen({ message }) {
  return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center', background:'var(--sand)' }}>
      <div className="card" style={{ maxWidth:400, padding:24, textAlign:'center' }}>
        <p style={{ fontWeight:500, marginBottom:8 }}>Failed to load data</p>
        <p style={{ fontSize:12, color:'var(--stone)', marginBottom:16 }}>{message}</p>
        <button className="btn btn-a" onClick={() => window.location.reload()}>Retry</button>
      </div>
    </div>
  );
}
