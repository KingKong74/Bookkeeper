import { useId, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { LayoutEditor } from './LayoutEditor';
import { A4Paper } from './reportComponents';
import { ReportControls } from './ReportTable';

export function ReportWorkspace({ title, subtitle, layout, groups, defaultGroups, names, sections, amounts, accountCodes, children, controls, controlsKey, exportable = false, metrics }) {
  const { org } = useApp();
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [pane, setPane] = useState('structure');
  const [panel, setPanel] = useState('preview');
  const [width, setWidth] = useState(42);
  const workspace = useRef(null);
  const report = useRef(null);
  const editButton = useRef(null);
  const previewId = useId();
  const savedTitle = layout.saved?.title || title;
  const resize = value => setWidth(Math.min(58, Math.max(24, value)));
  const paper = (currentGroups, currentTitle, preview = false, order = layout.saved?.order) => (
    <A4Paper studio title={currentTitle} subtitle={subtitle}>{children(currentGroups, preview, order)}</A4Paper>
  );

  function closeEditor() {
    setEditing(false);
    requestAnimationFrame(() => editButton.current?.focus());
  }

  function exportCsv() {
    const rows = [...report.current.querySelectorAll('[role="row"]')].map(row =>
      [...row.children].map(cell => {
        if (cell.dataset.amount != null) return Number(cell.dataset.amount).toFixed(2);
        const text = cell.textContent.trim();
        return '"' + (/^[=+\-@\t\r]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
      }).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([rows], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'balance-sheet.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (!editing) return <div className="report-studio">
    <ReportControls key={controlsKey} {...controls} onExport={exportable ? exportCsv : undefined} />
    {metrics}
    <div className="xr-tools"><button ref={editButton} type="button" className="xl-btn" onClick={() => {
      setDraftTitle(savedTitle);
      setPane('structure');
      setPanel('details');
      setEditing(true);
    }}>Edit layout</button></div>
    <div ref={report}>{paper(groups, savedTitle)}</div>
  </div>;

  return <div className="report-studio report-layout-mode">
    <LayoutEditor sections={sections} groups={groups} defaultGroups={defaultGroups} names={names} amounts={amounts}
      initialOrder={layout.saved?.order} accountCodes={accountCodes}
      onSave={async (draft, order) => { await layout.save(draft, draftTitle.trim() || savedTitle, order); closeEditor(); }}
      onReset={() => setPanel('details')}
      onCancel={closeEditor}
      onInspect={showPane => { setPanel('details'); if (showPane) setPane('preview'); }}
      workspace={({ structure, actions, details, groups: draft, order, saving }) => <>
        <div className="report-layout-bar">
          <h2>{title} layout</h2>
          <div className="report-layout-switch" aria-label="Layout view" role="group">
            {['structure', 'preview'].map(value => <button key={value} type="button" className="xl-btn"
              aria-pressed={pane === value} onClick={() => setPane(value)}>
              {value === 'structure' ? 'Structure' : 'Preview'}
            </button>)}
          </div>
          {actions}
        </div>
        <div className="report-layout-workspace" ref={workspace} data-pane={pane} style={{ '--preview-width': width + '%' }}>
          <section className="report-layout-structure" aria-label="Statement structure">
            <h3 className="report-pane-heading">Statement structure</h3>
            <div className="report-pane-scroll">
              <div className="report-structure-heading">
                <input aria-label="Report title" value={draftTitle} maxLength={70} disabled={saving}
                  onChange={event => setDraftTitle(event.target.value)} />
                <div>{org?.name || 'Personal accounts'}</div>
                <div>{subtitle}</div>
              </div>
              {structure}
            </div>
          </section>
          <div className="report-pane-divider" role="separator" tabIndex={0} aria-label="Resize report preview"
            aria-orientation="vertical" aria-controls={previewId} aria-valuemin={24} aria-valuemax={58} aria-valuenow={width} aria-valuetext={`${width}% preview width`}
            onDoubleClick={() => setWidth(42)} onPointerDown={event => {
              if (event.button !== 0) return;
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const bounds = workspace.current.getBoundingClientRect();
              resize(Math.round(100 * (bounds.right - event.clientX) / bounds.width));
            }}
            onKeyDown={event => {
              const step = event.shiftKey ? 10 : 2;
              const values = { ArrowLeft: width + step, ArrowRight: width - step, Home: 58, End: 24 };
              if (!(event.key in values)) return;
              event.preventDefault();
              resize(values[event.key]);
            }} />
          <section className="report-layout-preview" id={previewId} aria-label="Report preview">
            <div className="report-pane-heading report-preview-tabs" role="group" aria-label="Report editor panel">
              {['details', 'preview'].map(value => <button key={value} type="button" aria-pressed={panel === value}
                onClick={() => setPanel(value)}>{value === 'details' ? 'Details' : 'Preview'}</button>)}
              <span className="report-preview-width">{width}%</span>
            </div>
            <div className="report-pane-scroll">
              {panel === 'preview' ? paper(draft, draftTitle.trim() || savedTitle, true, order) : (
                <div className="report-layout-details">{details}</div>
              )}
            </div>
          </section>
        </div>
      </>} />
  </div>;
}
