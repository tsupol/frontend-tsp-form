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
import { Button, Input, TextArea, Tooltip } from 'tsp-form';
import { XCircle } from 'lucide-react';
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

/** The staff note box in the slip review panel: the note, who wrote it last,
 *  and an editor whose Save/Cancel appear once the text changes. A failed save
 *  keeps what was typed. `readOnly` (a viewer) shows the note only. */
export function SlipStaffNoteBox({ submissionId, note, noteAt, noteBy, readOnly, onSaved }: {
  submissionId: number;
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
  const [draft, setDraft] = useState(note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSaved({ note, at: noteAt, by: noteBy });
    setDraft(note ?? '');
    setError(null);
  }, [submissionId, note, noteAt, noteBy]);

  const dirty = draft.trim() !== (saved.note ?? '');
  const tooLong = draft.trim().length > SLIP_NOTE_MAX;

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const r = await setSlipNote(submissionId, draft);
      setSaved({ note: r.staff_last_note, at: r.staff_last_note_at, by: r.staff_last_note_by_name });
      setDraft(r.staff_last_note ?? '');
      onSaved(r);
    } catch (e) {
      setError(translateApiError(e, t));
    } finally {
      setBusy(false);
    }
  };

  if (readOnly) {
    return (
      <div data-testid="slip-staff-note">
        <div className="text-sm whitespace-pre-wrap break-words">{saved.note ?? '—'}</div>
        <div className="text-xs text-subtle mt-1"><NoteByLine by={saved.by} at={saved.at} /></div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5" data-testid="slip-staff-note">
      <TextArea
        value={draft}
        onChange={e => setDraft(e.target.value)}
        placeholder={t('slipNote.placeholder')}
        rows={2}
        size="sm"
        disabled={busy}
        className="w-full"
      />
      <div className="flex items-center gap-2 text-xs text-subtle min-h-7">
        <span className="min-w-0 truncate">
          <NoteByLine by={saved.by} at={saved.at} />
        </span>
        {dirty && (
          <span className={`ml-auto shrink-0 tabular-nums ${tooLong ? 'text-danger-fg' : ''}`}>
            {draft.trim().length}/{SLIP_NOTE_MAX}
          </span>
        )}
        {dirty && (
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setDraft(saved.note ?? ''); setError(null); }}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" color="primary" disabled={busy || tooLong} onClick={() => { void save(); }} data-testid="slip-staff-note-save">
              {busy ? t('common.loading') : draft.trim() === '' ? t('slipNote.delete') : t('common.save')}
            </Button>
          </>
        )}
      </div>
      {tooLong && <div className="text-xs text-danger-fg">{t('slipNote.tooLong', { max: SLIP_NOTE_MAX })}</div>}
      {error && (
        <div className="alert alert-danger">
          <XCircle size={16} />
          <div className="alert-description text-xs">{error}</div>
        </div>
      )}
    </div>
  );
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
