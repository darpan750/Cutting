import { reportTables } from './production.js';
import { useLiveFilters } from './live-filters.js';
import { useCallback, useState } from 'react';
import { rpc, useResource } from './api.js';
import { downloadExcel, downloadPdf } from './exports.js';
import { dateLabel, number } from './model.js';
import { DataTable, Empty, ErrorNotice, Field, Panel } from './ui.jsx';

const modes = [['lot','By lot'],['date','By cutting date'],['colour','By fabric'],['size','By size'],['total','Total production']];

export function Reports({ signal, lot, settings }) {
  const {draft:filters,applied,change,submit,invalid,pending}=useLiveFilters({ group_by:'lot', start_on:'', end_on:'', lot_filter:lot || '', colour_filter:'' });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);
  const load = useCallback(() => rpc('fabric_report', { ...applied, start_on:applied.start_on || null, end_on:applied.end_on || null }), [applied]);
  const resource = useResource(load,JSON.stringify(applied),signal);
  const {error,refresh}=resource;
  const data=pending?null:resource.data;
  const loading=pending||resource.loading;
  const tables=reportTables(data?.details || [],settings);
  const mode = modes.find(([id]) => id === applied.group_by)[1];
  const context = [mode, applied.start_on ? `From ${dateLabel(applied.start_on)}` : 'All start dates',
    applied.end_on ? `Through ${dateLabel(applied.end_on)}` : 'No end date',applied.lot_filter && `Lot ${applied.lot_filter.trim().toUpperCase()}`,
    applied.colour_filter && `Fabric ${applied.colour_filter.trim()}`].filter(Boolean).join(' · ');

  async function exportReport(download) {
    setExporting(true);
    setExportError(null);
    try { await download({...data,tables},`${settings.business_name} | Cutting production`,context); }
    catch (failure) { setExportError(failure); }
    finally { setExporting(false); }
  }

  return <>
    <div className="page-heading"><div><p className="eyebrow">GARMENT PRODUCTION</p><h1>Production reports</h1><p>Based on cutting entry dates and saved size quantities.</p></div></div>
    <Panel title="Report filters" className="no-print"><form className="filters" onSubmit={submit}>
      <div className="form-grid">{[
        ['group_by','Group by',{ options:modes }],['start_on','Cut date from',{ type:'date', max:filters.end_on || undefined }],
        ['end_on','Cut date to',{ type:'date', min:filters.start_on || undefined }],['lot_filter','Lot number (exact)',{ maxLength:60 }],
        ['colour_filter','Fabric (exact)',{ maxLength:100 }],
      ].map(([key,label,props]) => <Field key={key} label={label} {...props} value={filters[key]} change={value => change(key,value,props.type==='date'||props.options)} />)}</div>
      <button className="button primary">Run report</button>
    </form></Panel>
    <Panel title={mode} secondary={context} actions={<>
      <button className="button small" disabled={!data || loading || !!error || exporting} onClick={() => exportReport(downloadPdf)}>Download PDF</button>
      <button className="button small" disabled={!data || loading || !!error || exporting} onClick={() => exportReport(downloadExcel)}>Download Excel</button>
      <button className="button small" disabled={!data || loading || !!error} onClick={() => window.print()}>Print</button>
    </>}>
      <ErrorNotice error={error} retry={refresh} /><ErrorNotice error={exportError} />
      {invalid?<Empty>End date must be on or after start date.</Empty>:!data && loading && <Empty>Loading report…</Empty>}
      {data && <>
        <div className="print-only"><strong>{settings.business_name}</strong></div>
        {!data.rows.length && <Empty>No pieces match these filters.</Empty>}
        <DataTable label="Production report" headings={['Group','Cutting entries','Main pieces','Balance pieces','Total pieces']} className="numeric">
          <tbody>{data.rows.map(row => <tr key={row.label}><th scope="row">{applied.group_by === 'date' ? dateLabel(row.label) : row.label}</th>
            <td>{number(row.entries)}</td><td>{number(row.main)}</td><td>{number(row.balance)}</td><td>{number(row.total)}</td></tr>)}</tbody>
          <tfoot><tr><th scope="row">Grand total</th><td>{number(data.entries)}</td><td>{number(data.main)}</td><td>{number(data.balance)}</td><td>{number(data.total)}</td></tr></tfoot>
        </DataTable>
      </>}
    </Panel>
    {tables.map(t=><Panel key={t.title} title={t.title}>
      <DataTable label={t.title} headings={t.headers}>
        <tbody>{t.rows.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody>
      </DataTable>
    </Panel>)}
  </>;
}
