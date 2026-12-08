import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, FormErrorMessage, Input, MaskedInput, Modal, RadioGroup, Skeleton } from 'tsp-form';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { formatTel } from '../../lib/format';
import { ModalErrorBand } from '../ModalErrorBand';
import { ActionDoneView } from '../../pages/contracts/ActionDoneView';
import {
  occupationName, useContactPersons, useCustomerProfiles, useOccupationRefs, useOccupationWrites,
  type ContactPerson,
} from './occupationApi';

const thaiPhoneMask = (digits: string) => {
  if (digits.startsWith('02')) return '##-###-####';
  const prefix = digits.slice(0, 2);
  if (['03', '04', '05', '07'].includes(prefix)) return '###-###-###';
  return '###-###-####';
};

type ContactDraft = { id: number | null; name: string; tel: string; note: string };

export type OccupationPart = 'occupation' | 'contacts';

/**
 * One customer's occupation OR workplace contacts (UI 179): each row's button
 * opens the window of its own part, so neither pushes the other off screen.
 *  - `occupation`: a form saved with the footer button, ending on a done step.
 *  - `contacts`: a list edited in place (add / edit / remove, each saved on its
 *    own button), so the list in front of the user is what the database holds.
 */
export function OccupationModal({ open, part, customerId, customerName, canEdit, onClose }: {
  open: boolean;
  part: OccupationPart;
  customerId: number | null;
  customerName: string | null;
  canEdit: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  // Keep the last customer while the close animation runs.
  const lastId = useRef(customerId);
  if (customerId != null) lastId.current = customerId;
  const cid = customerId ?? lastId.current;
  const lastName = useRef(customerName);
  if (customerName != null) lastName.current = customerName;

  const refs = useOccupationRefs();
  const profiles = useCustomerProfiles(cid != null ? [cid] : []);
  const profile = cid != null ? profiles.data?.get(cid) : undefined;
  const contacts = useContactPersons(cid, open && part === 'contacts');
  const writes = useOccupationWrites(cid ?? 0);

  const [view, setView] = useState<'form' | 'done'>('form');
  const [code, setCode] = useState<string>('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ContactDraft | null>(null);
  const [draftErr, setDraftErr] = useState<{ name?: boolean; tel?: boolean }>({});
  const [confirmEnd, setConfirmEnd] = useState<number | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<{ code: string | null; detail: string | null } | null>(null);

  // Reset when the window opens (not when the id changes), from the profile.
  const seeded = useRef(false);
  useEffect(() => {
    if (!open) { seeded.current = false; return; }
    setView('form'); setBusy(false); setError(null); setDraft(null); setDraftErr({});
    setConfirmEnd(null); setSaved(null);
  }, [open]);
  useEffect(() => {
    if (open && profile && !seeded.current) {
      seeded.current = true;
      setCode(profile.occupation_code ?? '');
      setDetail(profile.occupation_detail ?? '');
    }
  }, [open, profile]);

  const occDirty = !!profile && (code !== (profile.occupation_code ?? '') || detail.trim() !== (profile.occupation_detail ?? ''));
  const labelClass = canEdit ? 'form-label' : 'text-xs text-subtle';
  const draftDirty = !!draft && (draft.name.trim() !== '' || draft.tel !== '' || draft.note.trim() !== '');
  const isDirty = part === 'occupation' ? occDirty : draftDirty;

  const handleClose = () => {
    if (view === 'done') { onClose(); return; }
    if (isDirty && !busy) { setConfirmDiscard(true); return; }
    onClose();
  };
  const forceClose = () => { setConfirmDiscard(false); onClose(); };

  const errText = (err: unknown) => err instanceof ApiError || err instanceof Error ? translateApiError(err, t) : String(err);

  const saveOccupation = async () => {
    if (!profile) return;
    setError(null); setBusy(true);
    try {
      const changes: { occupation_code?: string | null; occupation_detail?: string | null } = {};
      if (code !== (profile.occupation_code ?? '')) changes.occupation_code = code || null;
      if (detail.trim() !== (profile.occupation_detail ?? '')) changes.occupation_detail = detail.trim() || null;
      const res = await writes.setProfile(changes);
      if (res.unchanged) { onClose(); return; }
      setSaved({ code: res.occupation_code, detail: res.occupation_detail });
      setView('done');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CUSTOMER.VALIDATION.OCCUPATION_INVALID') refs.refetch();
      setError(errText(err));
    } finally { setBusy(false); }
  };

  const saveDraft = async () => {
    if (!draft) return;
    const name = draft.name.trim();
    const tel = draft.tel.replace(/\D/g, '');
    const missing = { name: !name, tel: !tel };
    setDraftErr(missing);
    if (missing.name || missing.tel) return;
    setError(null); setBusy(true);
    try {
      if (draft.id == null) await writes.addContact({ name, tel, note: draft.note.trim() || null });
      else await writes.updateContact(draft.id, { name, tel, note: draft.note.trim() || null });
      setDraft(null); setDraftErr({});
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'CUSTOMER.VALIDATION.CONTACT_PERSON_NAME_REQUIRED') { setDraftErr({ name: true }); return; }
        if (err.code === 'CUSTOMER.VALIDATION.CONTACT_PERSON_TEL_REQUIRED') { setDraftErr({ tel: true }); return; }
        if (err.code === 'CUSTOMER.STATE.CONTACT_PERSON_ENDED' || err.code === 'CUSTOMER.NOT_FOUND.CONTACT_PERSON') {
          writes.reloadContacts(); setDraft(null);
        }
      }
      setError(errText(err));
    } finally { setBusy(false); }
  };

  const endContact = async (id: number) => {
    setError(null); setBusy(true);
    try {
      await writes.endContact(id);
      setConfirmEnd(null);
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'CUSTOMER.STATE.CONTACT_PERSON_ENDED' || err.code === 'CUSTOMER.NOT_FOUND.CONTACT_PERSON')) {
        writes.reloadContacts(); setConfirmEnd(null);
      }
      setError(errText(err));
    } finally { setBusy(false); }
  };

  const startEdit = (c: ContactPerson) => { setDraft({ id: c.id, name: c.name, tel: c.tel, note: c.note ?? '' }); setDraftErr({}); setConfirmEnd(null); };

  const options = (refs.data ?? []).map(r => ({
    value: r.code,
    label: (
      <div className="flex flex-col">
        <span>{i18n.language.startsWith('th') ? r.name_th : (r.name_en || r.name_th)}</span>
        {r.hint_th && <span className="text-xs text-subtle">{r.hint_th}</span>}
      </div>
    ),
  }));

  const draftForm = draft && (
    <div className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3" data-testid="contact-person-form">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="flex flex-col">
          <label className="form-label">{t('occupation.contactName')}</label>
          <Input className="w-full" value={draft.name} error={draftErr.name}
                 onChange={(e) => setDraft(d => d && { ...d, name: e.target.value })} />
          <FormErrorMessage error={draftErr.name ? { message: t('occupation.nameRequired') } : undefined} />
        </div>
        <div className="flex flex-col">
          <label className="form-label">{t('occupation.contactTel')}</label>
          <MaskedInput className="w-full" dynamicMask={thaiPhoneMask} value={draft.tel} error={draftErr.tel}
                       inputMode="tel" onChange={(raw: string) => setDraft(d => d && { ...d, tel: raw })} />
          <FormErrorMessage error={draftErr.tel ? { message: t('occupation.telRequired') } : undefined} />
        </div>
      </div>
      <div className="flex flex-col">
        <label className="form-label">{t('occupation.contactNote')}</label>
        <Input className="w-full" value={draft.note} placeholder={t('occupation.contactNotePlaceholder')}
               onChange={(e) => setDraft(d => d && { ...d, note: e.target.value })} />
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setDraft(null); setDraftErr({}); }}>{t('common.cancel')}</Button>
        <Button size="sm" color="primary" disabled={busy} onClick={saveDraft} data-testid="contact-person-save">
          {draft.id == null ? t('occupation.addContact') : t('common.save')}
        </Button>
      </div>
    </div>
  );

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="34rem" width="100%">
        <div className="modal-header">
          <h2 className="modal-title">{part === 'occupation' ? t('occupation.occupation') : t('occupation.workContacts')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>×</button>
        </div>

        {view === 'done' && saved ? (
          <ActionDoneView
            headline={t('occupation.saved')}
            contractCode={lastName.current ?? ''}
            detailRows={[
              { label: t('occupation.occupation'), value: occupationName(refs.data, saved.code, i18n.language) ?? t('occupation.notSet'), emphasis: true },
              { label: t('occupation.detail'), value: saved.detail || '—' },
            ]}
            onClose={onClose}
          />
        ) : (
          <>
            <div className="modal-content flex flex-col gap-4 min-w-0">
              <div className="bg-surface border border-line rounded-md px-3 py-2">
                <div className="font-semibold">{lastName.current}</div>
              </div>

              {/* form-label is inset to line up with a control; read-only values have none. */}
              {!profile ? <Skeleton className="h-40 w-full" /> : part === 'occupation' ? (
                  <section className="form-grid pb-0">
                    <div className="flex flex-col">
                      <div className={labelClass}>{t('occupation.occupation')}</div>
                      {canEdit ? (
                        refs.isLoading ? <Skeleton className="h-40 w-full" /> : (
                          <RadioGroup name={`occupation-${cid}`} value={code} onChange={(v) => setCode(v)} options={options} className="flex flex-col gap-2" />
                        )
                      ) : (
                        <div className="text-sm">{occupationName(refs.data, profile.occupation_code, i18n.language) ?? t('occupation.notSet')}</div>
                      )}
                      {canEdit && code !== '' && (
                        <div className="mt-2">
                          <Button size="xs" variant="ghost" onClick={() => setCode('')}>{t('occupation.clear')}</Button>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col">
                      <label className={labelClass}>{t('occupation.detail')}</label>
                      {canEdit ? (
                        <Input className="w-full" value={detail} placeholder={t('occupation.detailPlaceholder')}
                               onChange={(e) => setDetail(e.target.value)} data-testid="occupation-detail" />
                      ) : (
                        <div className="text-sm">{profile.occupation_detail || '—'}</div>
                      )}
                    </div>
                  </section>
              ) : (
                  <section className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs text-subtle min-w-0">{t('occupation.workContactsHint')}</div>
                      {canEdit && !draft && (
                        <Button size="sm" variant="ghost" className="shrink-0" startIcon={<Plus />} data-testid="contact-person-add"
                                onClick={() => { setDraft({ id: null, name: '', tel: '', note: '' }); setDraftErr({}); setConfirmEnd(null); }}>
                          {t('occupation.addContact')}
                        </Button>
                      )}
                    </div>
                    {contacts.isLoading ? <Skeleton className="h-10 w-full" /> : (
                      <div className="flex flex-col gap-2">
                        {(contacts.data ?? []).map(c => draft?.id === c.id ? <div key={c.id}>{draftForm}</div> : (
                          <div key={c.id} className="flex items-center gap-2 rounded-md border border-line px-3 py-2 min-w-0" data-testid="contact-person-row">
                            <div className="flex-1 min-w-0">
                              <div className="text-sm truncate">{c.name} · <span className="tabular-nums">{formatTel(c.tel)}</span></div>
                              {c.note && <div className="text-xs text-subtle truncate">{c.note}</div>}
                            </div>
                            {canEdit && (confirmEnd === c.id ? (
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="text-xs text-subtle">{t('occupation.removeConfirm')}</span>
                                <Button size="xs" variant="ghost" disabled={busy} onClick={() => setConfirmEnd(null)}>{t('common.cancel')}</Button>
                                <Button size="xs" color="danger" disabled={busy} onClick={() => endContact(c.id)}>{t('common.delete')}</Button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1 shrink-0">
                                <Button size="sm" variant="ghost" startIcon={<Pencil />} aria-label={t('common.edit')} disabled={busy || !!draft} onClick={() => startEdit(c)} />
                                <Button size="sm" variant="ghost" startIcon={<Trash2 />} aria-label={t('common.delete')} disabled={busy || !!draft} onClick={() => setConfirmEnd(c.id)} />
                              </div>
                            ))}
                          </div>
                        ))}
                        {draft?.id == null && draftForm}
                        {(contacts.data ?? []).length === 0 && !draft && (
                          <div className="text-sm text-subtler">{t('occupation.noWorkContacts')}</div>
                        )}
                      </div>
                    )}
                  </section>
              )}
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError(null)} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={busy}>{/* Contacts save as they are added, so only an unsaved occupation makes this a cancel. */}
                {canEdit && part === 'occupation' && occDirty ? t('common.cancel') : t('common.close')}</Button>
              {canEdit && part === 'occupation' && (
                <Button color="primary" onClick={saveOccupation} disabled={busy || !occDirty} data-testid="occupation-save">
                  {busy ? t('common.saving') : t('occupation.saveOccupation')}
                </Button>
              )}
            </div>
          </>
        )}
      </Modal>

      <Modal open={confirmDiscard} onClose={() => setConfirmDiscard(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmDiscard(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
