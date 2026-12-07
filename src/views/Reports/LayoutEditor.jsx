/**
 * views/Reports/LayoutEditor.jsx
 * "Edit layout" on the P&L and Balance Sheet. Accounts sit directly under their section, A–Z.
 * Add a group (e.g. Motor Vehicle) to give some accounts a subtotal, then drag accounts into it,
 * or back out to the section. Groups take their A–Z place by title. Saved to the organisation
 * (settings.reportLayouts).
 */
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { addLayoutGroup, assignAccount, looseId, removeLayoutGroup, sectionEntries } from './reportLayout';

const NEW = '__new__';
const LAST = '￿';

export function LayoutEditor({ sections, groups: initial, names, onSave, onReset, onCancel }) {
  const { toast } = useApp();
  const [groups, setGroups] = useState(() => initial.map(g => ({ ...g, keys: [...g.keys] })));
  const [saving, setSaving] = useState(false);
  // Groups sort by the title they had before editing began, so a group doesn't jump while its name is typed.
  const [sortTitles, setSortTitles] = useState({});
  const titleOf = g => sortTitles[g.id] ?? g.title;
  const focusId = useRef(null);
  const dragKey = useRef(null);
  const [dragging, setDragging] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);

  // Focus the name of a group just added, once it is on the page.
  useEffect(() => {
    if (!focusId.current) return;
    const input = document.querySelector(`[data-layout-title="${CSS.escape(focusId.current)}"]`);
    focusId.current = null;
    input?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    input?.focus();
    input?.select();
  }, [groups]);

  const sectionOf = key => groups.find(g => g.keys.includes(key))?.section;

  function addGroup(section, title, withKey) {
    const result = addLayoutGroup(groups, section, title);
    setGroups(withKey ? assignAccount(result.groups, withKey, result.id) : result.groups);
    setSortTitles(previous => ({ ...previous, [result.id]: LAST }));
    focusId.current = result.id;
  }

  function move(key, toId) {
    if (toId === NEW) addGroup(sectionOf(key), names.get(key) || 'New group', key);
    else setGroups(list => assignAccount(list, key, toId));
  }

  function endDrag() {
    dragKey.current = null;
    setDragging(null);
    setDropTarget(null);
  }

  function dropProps(target) {
    const allowed = () => dragKey.current && sectionOf(dragKey.current) === target.section && !target.keys.includes(dragKey.current);
    const home = () => dragKey.current && target.keys.includes(dragKey.current);
    return {
      onDragOver: event => {
        if (home()) {
          // Over the account's own group: no drop here, and don't let the section underneath take it.
          event.stopPropagation();
          if (dropTarget !== null) setDropTarget(null);
          return;
        }
        if (!allowed()) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        if (dropTarget !== target.id) setDropTarget(target.id);
      },
      onDrop: event => {
        if (home()) event.stopPropagation();
        if (!allowed()) return;
        event.preventDefault();
        event.stopPropagation();
        move(dragKey.current, target.id);
        endDrag();
      },
    };
  }

  async function save() {
    setSaving(true);
    try {
      await onSave(groups);
      toast?.('Layout saved.');
    } catch (error) {
      toast?.('Could not save the layout: ' + error.message);
      setSaving(false);
    }
  }

  function account(key, groupId, section) {
    const options = groups.filter(g => g.section === section && g.kind !== 'loose')
      .sort((a, b) => a.title.localeCompare(b.title));
    return <li key={key} draggable={!saving} className={`xl-account${dragging === key ? ' xl-dragging' : ''}`}
      onDragStart={event => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', names.get(key));
        dragKey.current = key;
        setDragging(key);
      }}>
      <span className="xl-grip" aria-hidden="true">⠿</span>
      <span className="xl-name">{names.get(key)}</span>
      <select aria-label={`Group for ${names.get(key)}`} value={groupId} onChange={event => move(key, event.target.value)}>
        <option value={looseId(section)}>No group</option>
        {options.map(o => <option key={o.id} value={o.id}>{o.title || 'Untitled'}</option>)}
        <option value={NEW}>New group…</option>
      </select>
    </li>;
  }

  return (
    <div className="xl" onDragEnd={endDrag}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null); }}>
      <p className="xl-intro">Accounts list A–Z under their section. Add a group for accounts that need a subtotal, then drag accounts into it, or drag them back out to ungroup them.</p>
      {sections.map(([section, title]) => {
        const loose = groups.find(g => g.id === looseId(section));
        const entries = sectionEntries(groups, section, names, titleOf);
        return (
          <section key={section} className={`xl-sec${dropTarget === loose.id ? ' xl-drop-into' : ''}`}
            aria-label={`${title} layout`} {...dropProps(loose)}>
            <div className="xl-sec-h">
              <h3>{title}</h3>
              <button type="button" className="xl-btn xl-add-group" disabled={saving} onClick={() => addGroup(section)}>
                <span aria-hidden="true">+</span> Add group
              </button>
            </div>
            <ul className="xl-list">
              {entries.length === 0 && <li className="xl-empty">No accounts</li>}
              {entries.map(entry => entry.group ? (
                <li key={entry.group.id} className={`xl-group${dropTarget === entry.group.id ? ' xl-drop-into' : ''}`} {...dropProps(entry.group)}>
                  <div className="xl-group-h">
                    <input type="text" aria-label="Group name" value={entry.group.title} maxLength={60} data-layout-title={entry.group.id}
                      onFocus={() => setSortTitles(previous => ({ ...previous, [entry.group.id]: previous[entry.group.id] ?? entry.group.title }))}
                      onChange={event => {
                        const value = event.target.value;
                        setGroups(list => list.map(g => (g.id === entry.group.id ? { ...g, title: value } : g)));
                      }}
                      onBlur={() => setSortTitles(previous => {
                        const next = { ...previous };
                        delete next[entry.group.id];
                        return next;
                      })} />
                    <span className="xl-count">Subtotal · {entry.keys.length} {entry.keys.length === 1 ? 'account' : 'accounts'}</span>
                    <button type="button" className="xl-icon xl-remove" aria-label={`Remove group ${entry.group.title}`}
                      title="Remove group (its accounts go back to the section)"
                      onClick={() => setGroups(list => removeLayoutGroup(list, entry.group.id))}>×</button>
                  </div>
                  <ul>
                    {entry.keys.map(key => account(key, entry.group.id, section))}
                    {entry.keys.length === 0 && <li className="xl-empty">Drag accounts here</li>}
                  </ul>
                </li>
              ) : account(entry.key, loose.id, section))}
            </ul>
          </section>
        );
      })}
      <div className="xl-foot">
        <button type="button" className="xl-btn xl-ghost" disabled={saving} onClick={onReset}
          title="Remove all groups and saved placements">Reset to default</button>
        <span className="xr-gap" />
        <button type="button" className="xl-btn" disabled={saving} onClick={onCancel}>Cancel</button>
        <button type="button" className="xl-btn xl-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save layout'}</button>
      </div>
    </div>
  );
}
