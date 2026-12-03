/**
 * Codex settings, folded at the foot of Auto-categorise.
 * autoApply (default on): Codex posts its allocations and you review the report.
 * Off: Codex only suggests, and nothing is posted until you approve it.
 */
import { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { updateOrgSetting } from '../../lib/supabase';

const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Brisbane', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

export function CodexSettings({ onNavigate }) {
  const { org, orgSettings, setOrgSettings, toast } = useApp();
  const config = orgSettings?.codexAllocation;
  const [draft, setDraft] = useState(() => ({ enabled: false, autoApply: true, startOn: today(), instructions: '', ...config }));
  const [saving, setSaving] = useState(false);

  async function save(event) {
    event.preventDefault();
    if (!org?.id) return;
    setSaving(true);
    try {
      const settings = await updateOrgSetting(org.id, 'codexAllocation', { ...draft, instructions: draft.instructions.trim() });
      setOrgSettings(settings);
      toast('Codex settings saved.');
    } catch (error) {
      toast('Could not save Codex settings: ' + error.message);
    } finally {
      setSaving(false);
    }
  }

  const on = config?.enabled;
  const auto = config?.autoApply !== false;
  return (
    <details className="card codex-digest-settings">
      <summary>Codex settings · {on ? (auto ? 'Allocating automatically' : 'Suggesting only') : 'Continuous review off'}</summary>
      <form onSubmit={save} style={{ paddingTop: 12 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />
          Review new Redbark transactions with Codex
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <input type="checkbox" checked={draft.autoApply !== false} onChange={event => setDraft({ ...draft, autoApply: event.target.checked })} />
          Allocate automatically, then I review the report
        </label>
        <p style={{ fontSize: 12, color: 'var(--stone)', margin: '6px 0 12px' }}>
          Saved rules are applied first. Codex allocates the rest from the description, amount, your chart of accounts and past allocations, and flags what you should check.
          Turn off automatic allocation to approve each suggestion before it is posted.
        </p>
        <div className="field">
          <label htmlFor="codex-allocation-date">Review transactions from</label>
          <input id="codex-allocation-date" type="date" required value={draft.startOn}
            onChange={event => setDraft({ ...draft, startOn: event.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="codex-allocation-instructions">Allocation instructions</label>
          <textarea id="codex-allocation-instructions" rows={4} maxLength={6000} value={draft.instructions}
            onChange={event => setDraft({ ...draft, instructions: event.target.value })}
            placeholder="For example, transfers to account 062-000 are to my savings account." />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-a btn-sm" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button>
          <button className="btn btn-sm" type="button" onClick={() => onNavigate('rules')}>Manage rules</button>
        </div>
      </form>
    </details>
  );
}
