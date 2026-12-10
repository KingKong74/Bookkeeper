/**
 * hooks/useReportLayout.js — the saved P&L or Balance Sheet layout ('pl' | 'bs') and its save,
 * kept in organisations.settings.reportLayouts.
 */
import { useApp } from '../context/AppContext';
import { changeOrgSetting } from '../lib/supabase';
import { layoutToSave } from '../views/Reports/reportLayout';

export function useReportLayout(kind) {
  const { org, orgSettings, setOrgSettings } = useApp();
  const saved = orgSettings?.reportLayouts?.[kind] ?? null;
  async function save(groups, title, order) {
    const settings = await changeOrgSetting(org.id, 'reportLayouts', current => ({
      ...current, [kind]: groups ? { ...layoutToSave(groups), order, ...(title?.trim() && { title: title.trim() }) } : null,
    }));
    setOrgSettings(previous => ({ ...previous, ...settings }));
  }
  return { saved, save };
}

