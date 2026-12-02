/* ───────────────────────────────────────────────────────────────────────────
 * The staff note on a slip and the "ticked against the bank account" mark
 * (work orders 1867 / 1868, mig 1868–1869).
 *
 * One note per slip, written over by anyone with access, across the whole
 * system: the slip review panel and the ตรวจสลิปชนบัญชี page edit the same
 * field through fn_payment_submission_set_note. Empty = delete. No history
 * (owner: "ช่องเดียว แก้ทับได้ทั้งระบบ"). The old add-one-note RPCs are gone (404).
 * ─────────────────────────────────────────────────────────────────────────── */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, IconText, Input, Modal, TextArea, Tooltip } from 'tsp-form';
import { Pencil, StickyNote, XCircle } from 'lucide-react';
import { apiClient } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { DateTime } from './DateTime';

export const SLIP_NOTE_MAX = 1000;

export interface SlipNoteResult {
  submission_id: number;
  staff_last_note: string | null;
  staff_last_note_at: string | null;
  staff_last_note_by: number | null;
  staff_last_note_by_name: string | null;
}

export interface SlipReconCheckResult {
  submission_id: number;
  recon_checked: boolean;
  recon_checked_at: string | null;
  recon_checked_by: number | null;
  recon_checked_by_name: string | null;
  /** false = someone else ticked (or unticked) it first; show the result as is. */
  changed: boolean;
}

export function setSlipNote(submissionId: number, note: string): Promise<SlipNoteResult> {
  return apiClient.rpc<SlipNoteResult>('fn_payment_submission_set_note', { p_submission_id: submissionId, p_note: note });
}

export function setSlipReconCheck(submissionId: number, checked: boolean): Promise<SlipReconCheckResult> {
  return apiClient.rpc<SlipReconCheckResult>('fn_payment_submission_recon_check', { p_submission_id: submissionId, p_checked: checked });
}

/** "แก้ล่าสุดโดย … · <when>" under or behind a note. */
function NoteByLine({ by, at }: { by: string | null; at: string | null }) {
  const { t } = useTranslation();
  if (!at) return null;
  return (
    <span>
      {t('slipNote.lastBy', { name: by ?? '—' })} · <DateTime value={at} showTime />
    </span>
  );
}

/** The staff note of one slip in the slip review panel. Most slips have none, so
 *  with no note there is only `addButton`; with one, `box` shows the text and its
 *  own edit button. Either press turns the box into the editor in place and scrolls
 *  the panel to it. A failed save keeps what was typed. `readOnly` (a viewer) sees
 *  the note only.
 *
 *  `guard(go)` runs `go`, asking first when a typed note would be lost. Render
 *  `dialog` outside anything that unmounts on close. */
export function useSlipStaffNote({ submissionId, note, noteAt, noteBy, readOnly, onSaved }: {
  submissionId: number | null;
  note: string | null;
  noteAt: string | null;
  noteBy: string | null;
  readOnly: boolean;
  onSaved: (r: SlipNoteResult) => void;
}) {
  const { t } = useTranslation();
  // What the database holds now — the props are the list's snapshot, so a save
  // here is shown at once without waiting for the list to come back.
  const [saved, setSaved] = useState({ note, at: noteAt, by: noteBy });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<(() => void) | null>(null);

  // Another slip closes the editor; a new note on the same slip never touches
  // what is being typed.
  useEffect(() => { setEditing(false); setDraft(''); setError(null); }, [submissionId]);
  useEffect(() => { setSaved({ note, at: noteAt, by: noteBy }); }, [submissionId, note, noteAt, noteBy]);

  const text = draft.trim();
  const dirty = editing && text !== (saved.note ?? '');
  const tooLong = text.length > SLIP_NOTE_MAX;
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [dirty]);

  // The editor opens at the top of the panel, wherever the press came from, with
  // the cursor after the note that is there already.
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editing) return;
    boxRef.current?.closest('.better-scroll')?.scrollTo({ top: 0 });
    const field = boxRef.current?.querySelector('textarea');
    if (!field) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollTop = field.scrollHeight;
  }, [editing]);

  const open = () => { setDraft(saved.note ?? ''); setError(null); setEditing(true); };
  const close = () => { setEditing(false); setDraft(''); setError(null); };

  const write = async (value: string) => {
    if (submissionId == null) return;
    setBusy(true); setError(null);
    try {
      const r = await setSlipNote(submissionId, value);
      setSaved({ note: r.staff_last_note, at: r.staff_last_note_at, by: r.staff_last_note_by_name });
      close();
      onSaved(r);
    } catch (e) {
      setError(translateApiError(e, t));
    } finally {
      setBusy(false);
    }
  };

  const guard = (go: () => void) => {
    if (dirtyRef.current) setPending(() => go);
    else go();
  };

  const addButton = readOnly || saved.note || editing ? null : (
    <Button size="sm" variant="ghost" startIcon={<StickyNote />} onClick={open} data-testid="slip-staff-note-add">
      {t('slipNote.add')}
    </Button>
  );

  const title = <IconText className="text-xs text-subtle" startIcon={<StickyNote />}>{t('slipNote.title')}</IconText>;

  const box = editing ? (
    <div ref={boxRef} className="rounded-md border border-line bg-surface px-3 py-2 flex flex-col gap-2" data-testid="slip-staff-note" data-editing="true">
      {title}
      <TextArea
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape' && !dirty) { e.stopPropagation(); close(); } }}
        placeholder={t('slipNote.placeholder')}
        aria-label={t('slipNote.title')}
        rows={3}
        size="sm"
        disabled={busy}
        error={tooLong}
        className="w-full"
      />
      {tooLong && <div className="text-xs text-danger-fg">{t('slipNote.tooLong', { max: SLIP_NOTE_MAX })}</div>}
      {error && (
        <div className="alert alert-danger">
          <XCircle size={16} />
          <div className="alert-description text-xs">{error}</div>
        </div>
      )}
      <div className="flex items-center gap-2">
        {saved.note && (
          <Button size="sm" variant="ghost" color="danger" disabled={busy} onClick={() => { void write(''); }} data-testid="slip-staff-note-delete">
            {t('slipNote.delete')}
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {dirty && (
            <span className={`text-xs tabular-nums ${tooLong ? 'text-danger-fg' : 'text-subtle'}`}>{text.length}/{SLIP_NOTE_MAX}</span>
          )}
          <Button size="sm" variant="ghost" disabled={busy} onClick={close}>{t('common.cancel')}</Button>
          <Button size="sm" color="primary" disabled={busy || !dirty || tooLong || text === ''} onClick={() => { void write(draft); }} data-testid="slip-staff-note-save">
            {busy ? t('common.loading') : t('common.save')}
          </Button>
        </div>
      </div>
    </div>
  ) : saved.note ? (
    <div className="rounded-md border border-line bg-surface px-3 py-2" data-testid="slip-staff-note">
      <div className="flex items-center gap-2 min-h-7">
        {title}
        <span className="min-w-0 truncate text-xs text-subtle"><NoteByLine by={saved.by} at={saved.at} /></span>
        {!readOnly && (
          <Button size="sm" variant="ghost" className="ml-auto shrink-0 -mr-2" startIcon={<Pencil />} onClick={open} data-testid="slip-staff-note-edit">
            {t('slipNote.edit')}
          </Button>
        )}
      </div>
      <div className="text-sm whitespace-pre-wrap break-words">{saved.note}</div>
    </div>
  ) : null;

  const dialog = (
    <Modal open={!!pending} onClose={() => setPending(null)} maxWidth="400px" ariaLabel={t('common.unsavedChanges')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('common.unsavedChanges')}</h2>
        <button type="button" className="modal-close-btn" onClick={() => setPending(null)} aria-label={t('common.close')}>&times;</button>
      </div>
      <div className="modal-content"><p>{t('slipNote.unsaved')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={() => setPending(null)}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={() => { const go = pending; setPending(null); dirtyRef.current = false; close(); go?.(); }}>{t('common.discard')}</Button>
      </div>
    </Modal>
  );

  return { addButton, box, dialog, guard, dirty };
}

/** The note in one row of the reconcile table: type, then Enter or leave the
 *  field to save; Esc puts the saved text back. A failed save puts the saved
 *  text back too and reports the error through `onError` (never leaves the
 *  row looking saved when it isn't). */
export function SlipNoteCell({ submissionId, note, noteAt, noteBy, readOnly, onSaved, onError }: {
  submissionId: number;
  note: string | null;
  noteAt: string | null;
  noteBy: string | null;
  readOnly: boolean;
  onSaved: (r: SlipNoteResult) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(note ?? '');
  const [busy, setBusy] = useState(false);
  const skipBlur = useRef(false);

  useEffect(() => { setDraft(note ?? ''); }, [submissionId, note]);

  const commit = async () => {
    if (draft.trim() === (note ?? '')) { setDraft(note ?? ''); return; }
    setBusy(true);
    try {
      onSaved(await setSlipNote(submissionId, draft));
    } catch (e) {
      setDraft(note ?? '');
      onError(translateApiError(e, t));
    } finally {
      setBusy(false);
    }
  };

  const by = noteAt ? <NoteByLine by={noteBy} at={noteAt} /> : null;

  if (readOnly) {
    const text = <span className="block truncate text-sm">{note ?? '—'}</span>;
    return by ? <Tooltip content={by}>{text}</Tooltip> : text;
  }

  const input = (
    <Input
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
        if (e.key === 'Escape') { skipBlur.current = true; setDraft(note ?? ''); (e.target as HTMLInputElement).blur(); }
      }}
      onBlur={() => {
        if (skipBlur.current) { skipBlur.current = false; return; }
        void commit();
      }}
      maxLength={SLIP_NOTE_MAX}
      placeholder={t('slipNote.cellPlaceholder')}
      size="sm"
      className={`w-full ${busy ? 'opacity-60' : ''}`}
      aria-label={t('slipNote.title')}
      data-testid="slip-note-cell"
    />
  );
  return by ? <Tooltip content={by}>{input}</Tooltip> : input;
}
