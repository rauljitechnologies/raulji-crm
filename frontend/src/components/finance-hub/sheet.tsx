'use client';
// The Google Sheet copy of the hub: when it was last written, and buttons to write it now or save CSV files
import { useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Note, Rows, saveBlob, useHub, useLoad } from '@/components/finance-hub/kit';

const when = (v: string) => new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function SheetCard() {
  const h = useHub(), load = useLoad('sheet'), [busy, setBusy] = useState(''), d = load.data;
  const act = async (name: string, f: () => Promise<void>) => { setBusy(name); try { await f(); } catch (e: any) { h.toast(e.message, 'err'); } finally { setBusy(''); load.reload(); } };
  if (!d) return load.error ? <Note tone="bad">{load.error}</Note> : null;
  return (
    <Card title="Google Sheet" sub={d.connected ? 'A copy of all the finance data, written every night at 11:30 PM' : 'The Google Sheet is not connected yet'}
      actions={<><Btn disabled={!!busy} onClick={() => act('csv', async () => saveBlob(await hubApi.sheetCsv(), `finance_${h.setup.today}.zip`))}>{busy === 'csv' ? 'Preparing…' : 'Download CSV'}</Btn>
        {d.connected && <Btn pri disabled={!!busy} onClick={() => act('sync', async () => { await hubApi.send('sheet/sync', {}); h.toast('The Google Sheet is up to date.'); })}>{busy === 'sync' ? 'Syncing…' : 'Sync to Google Sheet'}</Btn>}</>}>
      {d.connected && <>
        <Rows rows={[['Last sync', d.last ? `${when(d.last.at)}${d.last.auto ? ', automatic' : ''}` : 'Not yet'], d.last && ['Rows in the sheet', String(d.last.rows)], ['Status', d.changed ? 'New changes are not in the sheet yet' : 'Up to date']]} />
        {d.error && <Note tone="bad">The last sync did not work. {d.error}</Note>}
        <p className="fh-sub" style={{ marginTop: 10 }}><a className="fh-link" href={d.url} target="_blank" rel="noopener noreferrer">Open the Google Sheet</a></p>
      </>}
    </Card>
  );
}
