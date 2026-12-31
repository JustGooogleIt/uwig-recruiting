import React from 'react';
import { useApp } from '../app/store';
import { Icon } from '../ui/kit';
import { NOTE_MAX, NOTE_TYPES } from './api';
import { useAtp } from './context';

/** Photos, PDFs or documents attached to one person's interview score. */
export function NoteFiles({ assignmentId, edit }: { assignmentId: string; edit?: boolean }) {
  const { api, snap, run } = useAtp(); const { toast } = useApp();
  const files = snap.files.filter(f => f.assignmentId === assignmentId), key = files.map(f => f.id).join();
  const [links, setLinks] = React.useState<Record<string, string>>({}), [busy, setBusy] = React.useState(false);
  React.useEffect(() => { let on = true; api.fileLinks(files).then(l => { if (on) setLinks(l); }, () => {}); return () => { on = false; }; }, [key, api]);
  const add = async (list: FileList | null) => {
    const picked = Array.from(list ?? []); if (!picked.length) return;
    const wrong = picked.find(f => !NOTE_TYPES[f.name.split('.').pop()?.toLowerCase() ?? '']), big = picked.find(f => f.size > NOTE_MAX);
    if (wrong) { toast({ text: `${wrong.name} can't be attached. Use a photo, PDF, Word or text file.`, tone: 'error' }); return; }
    if (big) { toast({ text: `${big.name} is over 5 MB.`, tone: 'error' }); return; }
    setBusy(true); await run(async () => { for (const f of picked) await api.addFile(assignmentId, f); }, picked.length > 1 ? 'Files attached.' : 'File attached.'); setBusy(false);
  };
  if (!edit && !files.length) return null;
  return <div className="atp-files">
    {files.length > 0 && <ul>{files.map(f => <li key={f.id}><Icon name="file" size={15} />{links[f.path] ? <a href={links[f.path]} target="_blank" rel="noopener noreferrer">{f.name}</a> : <span>{f.name}</span>}<small className="muted">{f.size > 1048576 ? `${(f.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(f.size / 1024))} KB`}</small>
      {edit && <button type="button" className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => run(() => api.removeFile(f), 'File removed.')}><Icon name="x" size={14} /></button>}</li>)}</ul>}
    {edit && <label className="btn btn-secondary btn-sm atp-file"><Icon name="upload" size={14} />{busy ? 'Attaching…' : 'Attach notes'}<input type="file" multiple disabled={busy} accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.docx" onChange={e => { add(e.target.files); e.target.value = ''; }} /></label>}
    {edit && !files.length && <small className="muted">Photo, PDF or Word, up to 5 MB each</small>}
  </div>;
}
