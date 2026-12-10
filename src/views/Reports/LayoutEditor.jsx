/**
 * views/Reports/LayoutEditor.jsx
 * "Edit layout" on the P&L and Balance Sheet. Accounts sit directly under their section, A–Z.
 * Add a group (e.g. Motor Vehicle) to give some accounts a subtotal, then drag accounts into it,
 * or back out to the section. Groups take their A–Z place by title. Saved to the organisation
 * (settings.reportLayouts).
 */
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { statementAmount } from './reportPeriods';
import { addLayoutGroup, assignAccount, looseId, removeLayoutGroup, sectionEntries } from './reportLayout';

const NEW = '__new__';
const LAST = '￿';

export function LayoutEditor({ sections, groups: initial, names, amounts, onSave, onReset, onCancel, workspace, onInspect }) {
  const { toast } = useApp();
  const [groups, setGroups] = useState(() => initial.map(g => ({ ...g, keys: [...g.keys] })));
  const [saving, setSaving] = useState(false);
  const [checked, setChecked] = useState([]);
  const [selection, setSelection] = useState(null);
  const [target, setTarget] = useState('');
  const [groupName, setGroupName] = useState('');
  const select = value => { setChecked([]); setSelection(value); onInspect(); };
  const rename = (id, title) => setGroups(list => list.map(group => group.id === id ? { ...group, title } : group));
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

  async function save(action = () => onSave(groups)) {
    setSaving(true);
    try {
      await action();
      toast?.('Layout saved.');
    } catch (error) {
      toast?.('Could not save the layout: ' + error.message);
      setSaving(false);
    }
  }

  function groupOptions(section) {
    return groups.filter(g => g.section === section && g.kind !== 'loose')
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  function account(key) {
    return <li key={key} draggable={!saving} className={`xl-account${dragging === key ? ' xl-dragging' : ''}`}
      onDragStart={event => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', names.get(key));
        dragKey.current = key;
        setDragging(key);
      }}>
      <span className="xl-grip" aria-hidden="true">⠿</span>
      <input type="checkbox" aria-label={`Select ${names.get(key)}`} checked={checked.includes(key)} disabled={saving}
        onChange={event => {
          setChecked(current => event.target.checked ? [...current, key] : current.filter(id => id !== key));
          setTarget('');
          onInspect();
        }} />
      <button type="button" className="xl-name xl-inspect" aria-pressed={selection?.account === key}
        onClick={() => select({ account: key })}>{names.get(key)}</button>
      <span className="xl-figure">{statementAmount(amounts.get(key))}</span>
    </li>;
  }

  const structure = (
    <div className="xl" onDragEnd={endDrag}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null); }}>
      <p className="xl-intro">Accounts list A–Z under their section. Add a group for accounts that need a subtotal, then drag accounts into it, or drag them back out to ungroup them.</p>
      {sections.map(([section, title]) => {
        const loose = groups.find(g => g.id === looseId(section));
        const entries = sectionEntries(groups, section, names, titleOf);
        const subtotal = groups.filter(group => group.section === section).flatMap(group => group.keys)
          .reduce((total, key) => total + (amounts.get(key) ?? 0), 0);
        return (
          <section key={section} className={`xl-sec${dropTarget === loose.id ? ' xl-drop-into' : ''}`}
            aria-label={`${title} layout`} {...dropProps(loose)}>
            <div className="xl-sec-h">
              <h3><button type="button" className="xl-inspect" onClick={() => select({ section })}>{title}</button></h3>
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
                    <button type="button" className="xl-btn" onClick={() => select({ group: entry.group.id })}>Details</button>
                    <span className="xl-figure">{statementAmount(entry.keys.reduce((total, key) => total + (amounts.get(key) ?? 0), 0))}</span>
                    <button type="button" className="xl-icon xl-remove" aria-label={`Remove group ${entry.group.title}`}
                      title="Remove group (its accounts go back to the section)"
                      onClick={() => setGroups(list => removeLayoutGroup(list, entry.group.id))}>×</button>
                  </div>
                  <ul>
                    {entry.keys.map(key => account(key))}
                    {entry.keys.length === 0 && <li className="xl-empty">Drag accounts here</li>}
                  </ul>
                </li>
              ) : account(entry.key))}
            </ul>
            <div className="xl-section-total"><span>Total {title.toLowerCase()}</span><span className="xl-figure">{statementAmount(subtotal)}</span></div>
          </section>
        );
      })}
    </div>
  );
  const actions = (
      <div className="xl-foot">
        <button type="button" className="xl-btn xl-ghost" disabled={saving} onClick={() => save(onReset)}
          title="Remove all groups and saved placements">Reset to default</button>
        <span className="xr-gap" />
        <button type="button" className="xl-btn" disabled={saving} onClick={onCancel}>Cancel</button>
        <button type="button" className="xl-btn xl-primary" disabled={saving} onClick={() => save()}>{saving ? 'Saving…' : 'Update layout'}</button>
      </div>
  );
  const selectedGroup = groups.find(group => group.id === selection?.group);
  const selectedSection = selectedGroup?.section ?? selection?.section ?? sectionOf(selection?.account);
  const checkedSection = checked.length && sectionOf(checked[0]);
  const sameSection = checked.every(key => sectionOf(key) === checkedSection);
  const memberList = keys => <ul>{keys.filter(key => names.has(key)).map(key => <li key={key}>{names.get(key)}</li>)}</ul>;
  const optionsFor = section => <>
    <option value={looseId(section)}>No group</option>
    {groupOptions(section).map(group => <option value={group.id} key={group.id}>{group.title}</option>)}
    <option value={NEW}>New group…</option>
  </>;
  function applySelection() {
    let destination = target;
    let next = groups;
    if (target === NEW) {
      const result = addLayoutGroup(groups, checkedSection, groupName.trim() || 'New group');
      next = result.groups;
      destination = result.id;
    }
    setGroups(checked.reduce((list, key) => assignAccount(list, key, destination), next));
    setChecked([]);
    setTarget('');
    setGroupName('');
    setSelection({ group: destination });
  }

  let details = <p>Select a row to see its details.</p>;
  if (checked.length) details = <>
    <h3>{checked.length} selected</h3>{memberList(checked)}
    {sameSection ? <>
      <label>Move to group<select value={target} onChange={event => setTarget(event.target.value)}>
        <option value="">Choose a group</option>{optionsFor(checkedSection)}
      </select></label>
      {target === NEW && <label>Group name<input maxLength={60} value={groupName}
        onChange={event => setGroupName(event.target.value)} /></label>}
      <button type="button" className="xl-btn" disabled={!target || saving} onClick={applySelection}>Group selection</button>
    </> : <p>Select accounts from the same section to group them.</p>}
    <button type="button" className="xl-btn" onClick={() => setChecked([])}>Clear selection</button>
  </>;
  else if (selectedGroup && selectedGroup.kind !== 'loose') details = <>
    <label>Group name<input value={selectedGroup.title} maxLength={60} disabled={saving}
      onChange={event => rename(selectedGroup.id, event.target.value)} /></label>
    <h3>Accounts · {selectedGroup.keys.length}</h3>
    {selectedGroup.keys.length ? memberList(selectedGroup.keys) : <p>No accounts in this group.</p>}
    <button type="button" className="xl-btn" disabled={saving} onClick={() => {
      setGroups(list => removeLayoutGroup(list, selectedGroup.id));
      setSelection({ section: selectedSection });
    }}>Remove group</button>
  </>;
  else if (selection?.account && selectedSection) details = <>
    <h3>{names.get(selection.account)}</h3>
    <label>Move to group<select value={groups.find(group => group.keys.includes(selection.account))?.id}
      onChange={event => move(selection.account, event.target.value)}>{optionsFor(selectedSection)}</select></label>
  </>;
  else if (selectedSection) details = <>
    <h3>{sections.find(([section]) => section === selectedSection)?.[1]}</h3>
    <p>{groups.filter(group => group.section === selectedSection).flatMap(group => group.keys).filter(key => names.has(key)).length} accounts</p>
    <button type="button" className="xl-btn" disabled={saving} onClick={() => addGroup(selectedSection)}>Add group</button>
  </>;
  return workspace({ structure, actions, details, groups, saving });
}
