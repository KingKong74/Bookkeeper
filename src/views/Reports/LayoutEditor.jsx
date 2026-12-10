import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { statementAmount } from './reportPeriods';
import { addLayoutGroup, assignAccount, entryKey, looseId, removeLayoutGroup, sectionEntries } from './reportLayout';

export function LayoutEditor({
  sections, groups: initial, defaultGroups, initialOrder = {}, names, amounts, accountCodes,
  onSave, onReset, onCancel, workspace, onInspect,
}) {
  const { toast } = useApp();
  const [groups, setGroups] = useState(initial);
  const [order, setOrder] = useState(initialOrder);
  const [selection, setSelection] = useState(() => {
    const first = sections.flatMap(([section]) => sectionEntries(initial, section, names, undefined, initialOrder[section]))
      .flatMap(entry => entry.keys ?? [entry.key])[0];
    return first ? { account: first } : null;
  });
  const [saving, setSaving] = useState(false);
  const [drop, setDrop] = useState(null);
  const drag = useRef(null);
  const groupInput = useRef(null);
  const focusGroup = useRef(false);
  const entriesFor = (section, list = groups) => sectionEntries(list, section, names, undefined, order[section]);
  const selectedGroup = groups.find(group => group.id === selection?.group);
  const accountGroup = groups.find(group => group.keys.includes(selection?.account));
  const selectedSection = selectedGroup?.section ?? accountGroup?.section ?? selection?.section;
  const sectionTitle = sections.find(([section]) => section === selectedSection)?.[1];

  useEffect(() => {
    if (!focusGroup.current || !groupInput.current) return;
    focusGroup.current = false;
    groupInput.current.focus();
    groupInput.current.select();
  }, [selection]);

  function select(next, showPane = false) {
    setSelection(next);
    onInspect(showPane);
  }

  function createGroup(section) {
    const next = addLayoutGroup(groups, section);
    setGroups(next.groups);
    setOrder(previous => ({ ...previous, [section]: [...entriesFor(section).map(entryKey), `group:${next.id}`] }));
    focusGroup.current = true;
    select({ group: next.id }, true);
  }

  function moveEarlierOrLater(section, key, offset) {
    const keys = entriesFor(section).map(entryKey);
    const index = keys.indexOf(key);
    if (index < 0 || index + offset < 0 || index + offset >= keys.length) return;
    [keys[index], keys[index + offset]] = [keys[index + offset], keys[index]];
    setOrder(previous => ({ ...previous, [section]: keys }));
  }

  function dragProps(section, key, account) {
    return {
      draggable: !saving,
      onDragStart(event) {
        event.stopPropagation();
        event.dataTransfer.setData('text/plain', key);
        event.dataTransfer.effectAllowed = 'move';
        drag.current = { section, key, account };
      },
    };
  }

  function dropProps(section, before, group) {
    function destination() {
      const source = drag.current;
      if (!source || source.section !== section) return null;
      if (group && source.account) return { group };
      if (before === source.key || (source.account && before && !entriesFor(section).some(entry => entryKey(entry) === before))) return null;
      return { before };
    }
    return {
      onDragOver(event) {
        const target = destination();
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        setDrop(target.group ?? target.before ?? section);
      },
      onDrop(event) {
        const target = destination();
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();
        const source = drag.current;
        const next = source.account ? assignAccount(groups, source.account, target.group ?? looseId(section)) : groups;
        setGroups(next);
        if (!target.group) {
          const keys = entriesFor(section, next).map(entryKey).filter(key => key !== source.key);
          const index = keys.indexOf(target.before);
          keys.splice(index < 0 ? keys.length : index, 0, source.key);
          setOrder(previous => ({ ...previous, [section]: keys }));
        }
        drag.current = null;
        setDrop(null);
      },
    };
  }

  async function save() {
    setSaving(true);
    try {
      await onSave(groups, order);
      toast?.('Layout saved.');
    } catch (error) {
      toast?.('Could not save the layout: ' + error.message);
      setSaving(false);
    }
  }

  const sum = keys => keys.reduce((total, key) => total + (amounts.get(key) ?? 0), 0);
  const number = value => <span className="editor-number">{statementAmount(value)}</span>;
  const total = (label, value) => <div className="editor-row editor-total"><span className="editor-label">{label}</span>{number(value)}</div>;

  function accountRow(key, section, grouped = false) {
    const id = `account:${key}`;
    return <button key={key} type="button"
      className={`editor-row editor-account${grouped ? ' editor-member' : ''}${drop === id ? ' editor-drop-before' : ''}`}
      aria-pressed={selection?.account === key} onClick={() => select({ account: key })}
      {...dragProps(section, id, key)} {...(!grouped && dropProps(section, id))}>
      <span className="editor-label">{names.get(key)}</span>{number(amounts.get(key))}
    </button>;
  }

  const amountWidth = statementAmount(
    [...amounts.values()].reduce((upperBound, value) => upperBound + Math.abs(value), 0)
  ).length + 1;
  const structure = <div className="report-structure" style={{ '--editor-number-width': `${amountWidth}ch` }}
    onDragEnd={() => { drag.current = null; setDrop(null); }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDrop(null); }}>
    {sections.map(([section, label]) => {
      const entries = entriesFor(section);
      return <section key={section} className={`editor-section${drop === section ? ' editor-drop-target' : ''}`}
        aria-label={`${label} layout`} {...dropProps(section)}>
        <div className="editor-row editor-section-heading">
          <button type="button" className="editor-label" aria-pressed={selection?.section === section}
            onClick={() => select({ section })}>{label === 'Income Tax' ? 'Income tax' : label}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={saving}
            onClick={() => createGroup(section)}>Add group</button>
        </div>
        {entries.map(entry => {
          if (!entry.group) return accountRow(entry.key, section);
          const { group, keys } = entry;
          const id = entryKey(entry);
          const title = group.title.trim() || 'Untitled group';
          return <div key={id} className={`editor-group${drop === group.id ? ' editor-drop-target' : ''}${drop === id ? ' editor-drop-before' : ''}`}
            {...dropProps(section, id, group.id)}>
            <button type="button" className="editor-row editor-account editor-group-heading"
              aria-pressed={selection?.group === group.id} onClick={() => select({ group: group.id })}
              {...dragProps(section, id)}>
              <span className="editor-label">{title}</span>{number(sum(keys))}
            </button>
            {keys.map(key => accountRow(key, section, true))}
            {total(`Total ${title}`, sum(keys))}
          </div>;
        })}
        {total(`Total ${label.toLowerCase()}`, sum(entries.flatMap(entry => entry.keys ?? [entry.key])))}
      </section>;
    })}
  </div>;

  const actions = <div className="editor-actions">
    <button type="button" className="btn btn-sm" disabled={saving} onClick={() => {
      setGroups(defaultGroups());
      setOrder({});
      setSelection(null);
      onReset();
    }}>Reset to default</button>
    <button type="button" className="btn btn-sm" disabled={saving} onClick={onCancel}>Cancel</button>
    <button type="button" className="btn btn-sm btn-a" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Update layout'}</button>
  </div>;

  let details = <p>Select a row to see its details.</p>;
  if (selectedGroup) {
    const members = selectedGroup.keys.filter(key => names.has(key));
    const key = `group:${selectedGroup.id}`;
    const entries = entriesFor(selectedSection).map(entryKey);
    const index = entries.indexOf(key);
    details = <>
      <label>Group name<input ref={groupInput} value={selectedGroup.title} maxLength={60} disabled={saving}
        onChange={event => {
          const title = event.target.value;
          setGroups(current => current.map(group => group.id === selectedGroup.id ? { ...group, title } : group));
        }} /></label>
      <div><h4>Accounts · {members.length}</h4>
        {members.length ? <ul>{members.map(id => <li key={id}>{names.get(id)}</li>)}</ul> : <p>No accounts in this group.</p>}
      </div>
      <div className="editor-actions">
        <button type="button" className="btn btn-sm" disabled={saving || index <= 0}
          onClick={() => moveEarlierOrLater(selectedSection, key, -1)}>Move earlier</button>
        <button type="button" className="btn btn-sm" disabled={saving || index === entries.length - 1}
          onClick={() => moveEarlierOrLater(selectedSection, key, 1)}>Move later</button>
        <button type="button" className="btn btn-sm" disabled={saving} onClick={() => {
          setGroups(current => removeLayoutGroup(current, selectedGroup.id));
          select({ section: selectedSection });
        }}>Remove group</button>
      </div>
    </>;
  } else if (accountGroup) details = <>
    <div><h3>{names.get(selection.account)}</h3>
      <p>{[accountCodes.get(selection.account), sectionTitle].filter(Boolean).join(' · ')}</p></div>
    <label>Move to group<select disabled={saving} value={accountGroup.id}
      onChange={event => {
        const destination = event.target.value;
        setGroups(current => assignAccount(current, selection.account, destination));
      }}>
      <option value={looseId(selectedSection)}>Ungrouped</option>
      {groups.filter(group => group.section === selectedSection && group.kind !== 'loose').map(group =>
        <option value={group.id} key={group.id}>{group.title || 'Untitled group'}</option>)}
    </select></label>
  </>;
  else if (selectedSection) details = <>
    <div><h3>{sectionTitle}</h3><p>{entriesFor(selectedSection).flatMap(entry => entry.keys ?? [entry.key]).length} accounts</p></div>
    <button type="button" className="btn btn-sm" disabled={saving}
      onClick={() => createGroup(selectedSection)}>Add group</button>
  </>;
  return workspace({ structure, actions, details, groups, order, saving });
}
