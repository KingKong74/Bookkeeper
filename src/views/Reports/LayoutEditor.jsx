/**
 * views/Reports/LayoutEditor.jsx
 * "Edit layout" on the P&L and Balance Sheet. Drag accounts between groups, drag groups and
 * headings to reorder them, and use + to add a group (accounts with a subtotal) or a heading
 * (a title row). Saved to the organisation (settings.reportLayouts).
 */
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { insertLayoutItem, moveLayoutItem } from './reportLayout';

const NEW = '__new__';
const ADD_OPTIONS = [
  ['group', 'Group', 'Accounts with a subtotal'],
  ['heading', 'Heading', 'A title row above groups'],
];

function AddMenu({ label, onAdd, disabled }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open]);
  return <div className="xl-add" ref={root}>
    <button type="button" className="xl-add-btn" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
      disabled={disabled} onClick={() => setOpen(value => !value)}>+</button>
    {open && <div className="xl-add-menu" role="menu">
      {ADD_OPTIONS.map(([kind, name, hint]) => <button key={kind} type="button" role="menuitem"
        onClick={() => { setOpen(false); onAdd(kind); }}><b>{name}</b><small>{hint}</small></button>)}
    </div>}
  </div>;
}

export function LayoutEditor({ sections, groups: initial, names, onSave, onReset, onCancel }) {
  const { toast } = useApp();
  const [groups, setGroups] = useState(() => initial.map(g => ({ ...g, keys: [...g.keys] })));
  const [saving, setSaving] = useState(false);
  const focusId = useRef(null);
  const update = (id, change) => setGroups(list => list.map(g => (g.id === id ? { ...g, ...change(g) } : g)));

  const dragSource = useRef(null);
  const [dragging, setDragging] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);

  // Focus the title of a group or heading just added, once it is on the page.
  useEffect(() => {
    if (!focusId.current) return;
    const input = document.querySelector(`[data-layout-title="${CSS.escape(focusId.current)}"]`);
    focusId.current = null;
    input?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    input?.focus();
    input?.select();
  }, [groups]);

  function startDrag(event, source, preview = event.currentTarget) {
    event.stopPropagation();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', source.key == null ? 'Group' : 'Account');
    const rect = preview.getBoundingClientRect();
    event.dataTransfer.setDragImage(preview, event.clientX - rect.left, event.clientY - rect.top);
    dragSource.current = source;
    setDragging(source);
  }

  function endDrag() {
    dragSource.current = null;
    setDragging(null);
    setDropTarget(null);
  }

  function handleDropTarget(event, group, key = null) {
    const source = dragSource.current;
    if (saving || !source || source.section !== group.section) return;
    const movingAccount = source.key != null;
    if (movingAccount && group.kind === 'heading') return;
    if (!movingAccount && (key != null || source.groupId === group.id)) return;
    event.stopPropagation();
    if (key != null && source.key === key) {
      setDropTarget(null);
      return;
    }
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const target = {
      groupId: group.id,
      key,
      after: event.clientY >= rect.top + rect.height / 2,
      position: key == null && movingAccount ? 'into' : null,
    };
    if (event.type === 'drop') {
      setGroups(list => moveLayoutItem(list, source, target));
      endDrag();
    } else {
      event.dataTransfer.dropEffect = 'move';
      setDropTarget(previous => previous?.groupId === target.groupId && previous.key === target.key
        && previous.after === target.after && previous.position === target.position ? previous : target);
    }
  }

  function dropClass(groupId, key = null) {
    if (dropTarget?.groupId !== groupId || dropTarget.key !== key) return '';
    return ' xl-drop-' + (dropTarget.position || (dropTarget.after ? 'after' : 'before'));
  }

  const dropProps = (group, key = null) => ({
    onDragOver: event => handleDropTarget(event, group, key),
    onDrop: event => handleDropTarget(event, group, key),
  });

  function moveGroup(groupId, targetId, after) {
    setGroups(list => moveLayoutItem(list, { groupId }, { groupId: targetId, after }));
  }

  function moveAccount(groupId, key, targetKey, after) {
    setGroups(list => moveLayoutItem(list, { groupId, key }, { groupId, key: targetKey, after }));
  }

  function add(section, kind, afterId = null) {
    const result = insertLayoutItem(groups, section, kind, afterId);
    setGroups(result.groups);
    focusId.current = result.id;
  }

  function reassign(fromId, key, toId, section) {
    if (toId !== NEW) {
      setGroups(list => moveLayoutItem(list, { groupId: fromId, key }, { groupId: toId }));
      return;
    }
    const result = insertLayoutItem(groups, section, 'group', fromId);
    const named = result.groups.map(g => (g.id === result.id ? { ...g, title: names.get(key) || 'New group' } : g));
    setGroups(moveLayoutItem(named, { groupId: fromId, key }, { groupId: result.id }));
    focusId.current = result.id;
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

  const arrows = (label, index, length, onMove) => <span className="xl-arrows">
    <button type="button" className="xl-icon" aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => onMove(-1)}>▲</button>
    <button type="button" className="xl-icon" aria-label={`Move ${label} down`} disabled={index === length - 1} onClick={() => onMove(1)}>▼</button>
  </span>;

  return (
    <div className="xl" onDragEnd={endDrag} onDragOver={() => setDropTarget(null)}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null);
      }}>
      <p className="xl-intro">Drag accounts between groups and drag groups or headings by their handle to reorder them. Use <b>+</b> to add a group or heading.</p>
      {sections.map(([section, title]) => {
        const inSection = groups.filter(g => g.section === section);
        return (
          <section key={section} className="xl-sec" aria-label={`${title} layout`}>
            <div className="xl-sec-h">
              <h3>{title}</h3>
              <AddMenu label={`Add to ${title}`} disabled={saving} onAdd={kind => add(section, kind)} />
            </div>
            {inSection.map((g, gi) => {
              const isDragged = dragging?.groupId === g.id && dragging.key == null;
              const onMove = step => moveGroup(g.id, inSection[gi + step]?.id, step > 0);
              const grip = <span className="xl-grip" title="Drag to reorder" aria-hidden="true" draggable={!saving}
                onDragStart={event => startDrag(event, { groupId: g.id, section }, event.currentTarget.closest('.xl-item'))}>⠿</span>;
              const titleInput = <input type="text" aria-label={g.kind === 'heading' ? 'Heading' : 'Group name'} value={g.title} maxLength={60}
                data-layout-title={g.id} onChange={event => update(g.id, () => ({ title: event.target.value }))} />;

              if (g.kind === 'heading') return (
                <div key={g.id} className={`xl-item xl-heading${dropClass(g.id)}${isDragged ? ' xl-dragging' : ''}`} {...dropProps(g)}>
                  {grip}
                  <span className="xl-kind">Heading</span>
                  {titleInput}
                  {arrows(g.title, gi, inSection.length, onMove)}
                  <button type="button" className="xl-icon xl-remove" aria-label={`Remove heading ${g.title}`} title="Remove heading"
                    onClick={() => setGroups(list => list.filter(x => x.id !== g.id))}>×</button>
                </div>
              );

              const shown = g.keys.filter(k => names.has(k));
              return (
                <div key={g.id} className={`xl-item xl-group${dropClass(g.id)}${isDragged ? ' xl-dragging' : ''}`} {...dropProps(g)}>
                  <div className="xl-group-h">
                    {grip}
                    {titleInput}
                    <span className="xl-count">{shown.length} {shown.length === 1 ? 'account' : 'accounts'}</span>
                    {arrows(g.title, gi, inSection.length, onMove)}
                    <button type="button" className="xl-icon xl-remove" disabled={shown.length > 0}
                      aria-label={`Remove group ${g.title}`}
                      title={shown.length ? 'Move its accounts to another group first' : 'Remove group'}
                      onClick={() => setGroups(list => list.filter(x => x.id !== g.id))}>×</button>
                  </div>
                  <ul>
                    {shown.map((key, ki) => (
                      <li key={key} draggable={!saving}
                        onDragStart={event => startDrag(event, { groupId: g.id, section, key })}
                        className={`xl-account${dropClass(g.id, key)}${dragging?.groupId === g.id && dragging.key === key ? ' xl-dragging' : ''}`}
                        {...dropProps(g, key)}>
                        <span className="xl-grip" aria-hidden="true">⠿</span>
                        <span className="xl-name">{names.get(key)}</span>
                        {arrows(names.get(key), ki, shown.length, step => moveAccount(g.id, key, shown[ki + step], step > 0))}
                        <select aria-label={`Group for ${names.get(key)}`} value={g.id} onChange={event => reassign(g.id, key, event.target.value, section)}>
                          {inSection.filter(o => o.kind !== 'heading').map(o => <option key={o.id} value={o.id}>{o.title || 'Untitled'}</option>)}
                          <option value={NEW}>New group…</option>
                        </select>
                      </li>
                    ))}
                    {shown.length === 0 && <li className="xl-empty">Drag accounts here</li>}
                  </ul>
                </div>
              );
            })}
          </section>
        );
      })}
      <div className="xl-foot">
        <button type="button" className="xl-btn xl-ghost" disabled={saving} onClick={onReset}>Reset to default</button>
        <span className="xr-gap" />
        <button type="button" className="xl-btn" disabled={saving} onClick={onCancel}>Cancel</button>
        <button type="button" className="xl-btn xl-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save layout'}</button>
      </div>
    </div>
  );
}
