/**
 * views/Reports/LayoutEditor.jsx
 * "Edit layout" on the P&L and Balance Sheet: rename, add, reorder and remove headings, and move
 * accounts between them. Saved to the organisation (settings.reportLayouts).
 */
import { useState } from 'react';
import { useApp } from '../../context/AppContext';

const NEW = '__new__';

/** An id no group in the list has yet. */
function freshId(list, section) {
  let n = list.length + 1;
  while (list.some(g => g.id === `new-${section}-${n}`)) n += 1;
  return `new-${section}-${n}`;
}

const move = (list, from, to) => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

export function LayoutEditor({ sections, groups: initial, names, onSave, onReset, onCancel }) {
  const { toast } = useApp();
  const [groups, setGroups] = useState(() => initial.map(g => ({ ...g, keys: [...g.keys] })));
  const [saving, setSaving] = useState(false);
  const update = (id, change) => setGroups(list => list.map(g => (g.id === id ? { ...g, ...change(g) } : g)));

  function moveGroup(id, step) {
    setGroups(list => {
      const index = list.findIndex(g => g.id === id);
      const section = list[index].section;
      let target = index + step;
      while (target >= 0 && target < list.length && list[target].section !== section) target += step;
      return target < 0 || target >= list.length ? list : move(list, index, target);
    });
  }
  function moveAccount(groupId, key, step) {
    update(groupId, g => {
      const index = g.keys.indexOf(key);
      const target = index + step;
      return target < 0 || target >= g.keys.length ? {} : { keys: move(g.keys, index, target) };
    });
  }
  function reassign(fromId, key, toId, section) {
    setGroups(list => {
      let next = list.map(g => (g.id === fromId ? { ...g, keys: g.keys.filter(k => k !== key) } : g));
      if (toId === NEW) {
        const id = freshId(next, section);
        const at = next.findIndex(g => g.id === fromId) + 1;
        next = [...next.slice(0, at), { id, title: names.get(key) || 'New group', section, keys: [key] }, ...next.slice(at)];
      } else {
        next = next.map(g => (g.id === toId ? { ...g, keys: [...g.keys, key] } : g));
      }
      return next;
    });
  }
  function addGroup(section) {
    setGroups(list => {
      const id = freshId(list, section);
      const last = list.map(g => g.section).lastIndexOf(section);
      const at = last < 0 ? list.length : last + 1;
      return [...list.slice(0, at), { id, title: 'New group', section, keys: [] }, ...list.slice(at)];
    });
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

  return (
    <div className="xl">
      <div className="xl-intro">
        <p>Group accounts under headings. Each heading prints with its accounts and a total. A heading holding one account of the same name prints as a single line.</p>
      </div>
      {sections.map(([section, title]) => {
        const inSection = groups.filter(g => g.section === section);
        return (
          <section key={section} className="xl-sec" aria-label={`${title} layout`}>
            <h3>{title}</h3>
            {inSection.map((g, gi) => (
              <div key={g.id} className="xl-group">
                <div className="xl-group-h">
                  <input type="text" aria-label="Heading" value={g.title} maxLength={60}
                    onChange={event => update(g.id, () => ({ title: event.target.value }))} />
                  <button type="button" className="xl-icon" aria-label={`Move ${g.title} up`} disabled={gi === 0} onClick={() => moveGroup(g.id, -1)}>▲</button>
                  <button type="button" className="xl-icon" aria-label={`Move ${g.title} down`} disabled={gi === inSection.length - 1} onClick={() => moveGroup(g.id, 1)}>▼</button>
                  <button type="button" className="xl-btn xl-ghost" disabled={g.keys.some(k => names.has(k))}
                    title={g.keys.some(k => names.has(k)) ? 'Move its accounts to another heading first' : 'Remove this heading'}
                    onClick={() => setGroups(list => list.filter(x => x.id !== g.id))}>Remove</button>
                </div>
                <ul>
                  {g.keys.filter(k => names.has(k)).map((key, ki, shown) => (
                    <li key={key}>
                      <span className="xl-name">{names.get(key)}</span>
                      <button type="button" className="xl-icon" aria-label={`Move ${names.get(key)} up`} disabled={ki === 0} onClick={() => moveAccount(g.id, key, -1)}>▲</button>
                      <button type="button" className="xl-icon" aria-label={`Move ${names.get(key)} down`} disabled={ki === shown.length - 1} onClick={() => moveAccount(g.id, key, 1)}>▼</button>
                      <select aria-label={`Heading for ${names.get(key)}`} value={g.id} onChange={event => reassign(g.id, key, event.target.value, section)}>
                        {inSection.map(o => <option key={o.id} value={o.id}>{o.title || 'Untitled'}</option>)}
                        <option value={NEW}>New heading…</option>
                      </select>
                    </li>
                  ))}
                  {!g.keys.some(k => names.has(k)) && <li className="xl-empty">No accounts yet. Move one here with its heading menu.</li>}
                </ul>
              </div>
            ))}
            <button type="button" className="xl-btn" onClick={() => addGroup(section)}>+ Add heading</button>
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
