import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Modal, Button, Input, Select, MaskedInput, InputDatePicker } from 'tsp-form';
import type { UploadedImage } from 'tsp-form';
import { Search, Loader2, CheckCircle, XCircle, Keyboard } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { passesThaiCidChecksum } from '../../lib/ocr/extractIdCard';
import { toLocalDateStr, parseLocalDate, makeDatePickerFormat } from '../../lib/format';
import { beMediaUploadFromImage } from '../../lib/beMedia';
import { invalidateMediaUrl } from '../../lib/upload';
import { IdCardScanner, type DetectedIdCardFields } from '../../components/IdCardScanner';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { useCustomerMatch, type MatchedCustomer } from './workspace/useCustomerMatch';
import { CustomerMatchResults } from './workspace/CustomerMatchResults';

const KNOWN_TH_PREFIXES = new Set(['นาย', 'นาง', 'นางสาว']);

const ID_TYPE_VALUES = ['CITIZEN_ID', 'PASSPORT'] as const;
const PREFIX_OPTIONS = [
  { value: '', label: '-' },
  { value: 'นาย', label: 'นาย' }, { value: 'นาง', label: 'นาง' }, { value: 'นางสาว', label: 'นางสาว' },
  { value: 'Mr.', label: 'Mr.' }, { value: 'Mrs.', label: 'Mrs.' }, { value: 'Ms.', label: 'Ms.' },
];

const thaiPhoneMask = (digits: string) => {
  if (digits.startsWith('02')) return '##-###-####';
  const prefix = digits.slice(0, 2);
  if (['03', '04', '05', '07'].includes(prefix)) return '###-###-###';
  return '###-###-####';
};

interface SelectedCustomer {
  id: number;
  id_type: string;
  id_number: string;
  prefix: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  tel: string | null;
  tel2: string | null;
  date_of_birth: string | null;
}

interface CustomerRegisterResult {
  customer_id: number;
  full_name: string;
  id_number: string;
  action: 'CREATED' | 'UPDATED' | 'BLOCK';
}

interface Props {
  open: boolean;
  title: string;
  /** Why a found customer can't be picked here (already on the contract), or
   *  null. Such a row stays in the list, greyed, with this text — filtering it
   *  out would turn a real match into "no customer found". */
  disabledReason?: (customerId: number) => string | null;
  onClose: () => void;
  onPick: (customerId: number, fullName: string) => Promise<void> | void;
}

export function CustomerPickerModal({ open, title, disabledReason, onClose, onPick }: Props) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();

  const [idType, setIdType] = useState<'CITIZEN_ID' | 'PASSPORT'>('CITIZEN_ID');
  const [idNumber, setIdNumber] = useState('');
  const [prefix, setPrefix] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [tel, setTel] = useState('');
  const [tel2, setTel2] = useState('');
  const [isTypingDob, setIsTypingDob] = useState(false);

  const [selected, setSelected] = useState<SelectedCustomer | null>(null);
  // Search = fn_customer_match (unmasked CID + verdict), same as the contract
  // workspace. It used to filter v_customers directly, whose id_number is
  // masked, so a 13-digit ID found nobody (BUG 2026-11-30 co-lessee search).
  const { result: matchResult, matching: searching, errorObj: searchErrorObj, runMatch, checkBeforeRegister, reset: resetMatch, blocked } = useCustomerMatch();
  const [hasSearched, setHasSearched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // OCR-scanned ID card — uploaded as ID_CARD_FRONT once we have a new
  // customer_id (register path only; an existing customer keeps their docs).
  const pendingScanRef = useRef<UploadedImage | null>(null);

  useEffect(() => {
    if (!open) return;
    setIdType('CITIZEN_ID'); setIdNumber(''); setPrefix(''); setFirstName('');
    setLastName(''); setDateOfBirth(''); setTel(''); setTel2('');
    setSelected(null); resetMatch(); setHasSearched(false);
    setSubmitting(false); setError('');
    pendingScanRef.current = null;
  }, [open, resetMatch]);

  // Editing the ID or name after a search makes its result stale — clear it.
  // Not while a customer is selected: picking a row fills these fields itself.
  useEffect(() => {
    if (selected) return;
    resetMatch();
    setHasSearched(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idNumber, firstName, lastName]);

  const handleClose = () => {
    resetMatch(); // drop a search still in flight
    onClose();
  };

  // Apply OCR-detected fields. Each scan overwrites the previous values so
  // re-scanning works; skipped once an existing customer is selected.
  const handleOcrDetected = (f: DetectedIdCardFields) => {
    if (selected) return;
    if (f.cid) { setIdType('CITIZEN_ID'); setIdNumber(f.cid); }
    if (f.prefix && KNOWN_TH_PREFIXES.has(f.prefix)) setPrefix(f.prefix);
    if (f.firstName) setFirstName(f.firstName);
    if (f.lastName) setLastName(f.lastName);
    if (f.dob) setDateOfBirth(f.dob);
  };

  // Persist the scanned ID card image as the customer's ID_CARD_FRONT document.
  const persistScannedIdCard = async (custId: number, image: UploadedImage) => {
    try {
      const results = await beMediaUploadFromImage({
        type: 'customer_id_card',
        image,
        params: { customer_id: custId },
      });
      const key = results.lg?.key ?? Object.values(results)[0]?.key;
      if (!key) throw new Error('be-media returned no key');
      await apiClient.rpc('fn_customer_document_upload', {
        p_customer_id: custId,
        p_doc_type: 'ID_CARD_FRONT',
        p_file_url: `/${key}`,
      });
      invalidateMediaUrl(key);
      queryClient.invalidateQueries({ queryKey: ['entity-media', 'CUSTOMER', custId] });
    } catch (err) {
      // Customer is saved; only the ID photo failed. Surface the real reason
      // (never swallow — this class of error hid a cross-holding DB collision).
      console.error('[id-card] persist failed', err);
      setError(err instanceof ApiError ? translateApiError(err, t) : (err instanceof Error ? err.message : String(err)));
    }
  };

  const canSearch = !!(idNumber.trim() || firstName.trim() || lastName.trim());
  const isExisting = !!selected;
  // CITIZEN_ID must pass the Thai 13-digit checksum before we register — the
  // backend rejects it as CORE.VALIDATION.INVALID_CITIZEN_ID otherwise.
  const cidDigits = idNumber.replace(/\D/g, '');
  const cidValid = !!selected || idType !== 'CITIZEN_ID' || passesThaiCidChecksum(cidDigits);
  // ID_MATCH_NAME_MISMATCH: this CID belongs to a different-named customer —
  // registering would overwrite that person, so it is blocked outright.
  const canRegisterAndPick = !blocked && !!idNumber.trim() && !!firstName.trim() && !!lastName.trim() && !!tel.trim() && !!dateOfBirth && cidValid;

  // A failed match call is NOT "no customer found" — show the real error.
  const searchError = searchErrorObj
    ? (searchErrorObj instanceof ApiError
        ? (translateApiError(searchErrorObj, t) || searchErrorObj.code || searchErrorObj.message)
        : t('workspace.customerMatch.searchFailed', {
            detail: searchErrorObj instanceof Error ? searchErrorObj.message : String(searchErrorObj),
          }))
    : '';

  const handleSearch = async () => {
    setSelected(null); setHasSearched(true); setError('');
    await runMatch({ idType, idNumber, firstName, lastName });
  };

  // fn_customer_match has no date_of_birth — fetch it by id (optional: a
  // failed fetch still lets the customer be picked).
  const handleSelectExisting = async (m: MatchedCustomer) => {
    let dob: string | null = null;
    try {
      const rows = await apiClient.get<{ date_of_birth: string | null }[]>(
        `/v_customers?id=eq.${m.id}&select=date_of_birth&limit=1`,
      );
      dob = rows[0]?.date_of_birth ?? null;
    } catch { /* DOB optional */ }
    setSelected({
      id: m.id, id_type: m.id_type, id_number: m.id_number, prefix: m.prefix,
      first_name: m.first_name, last_name: m.last_name, full_name: m.full_name,
      tel: m.tel, tel2: m.tel2, date_of_birth: dob,
    });
    setIdType(m.id_type);
    setIdNumber(m.id_number);
    setPrefix(m.prefix ?? '');
    setFirstName(m.first_name);
    setLastName(m.last_name);
    setDateOfBirth(dob ?? '');
    setTel(m.tel ?? '');
    setTel2(m.tel2 ?? '');
    setError('');
  };

  const submitWithCustomer = async (customerId: number, fullName: string) => {
    setSubmitting(true); setError('');
    try {
      await onPick(customerId, fullName);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const tr = translateApiError(err, t);
        setError(tr || err.code || err.message);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async () => {
    if (selected) {
      await submitWithCustomer(selected.id, selected.full_name);
      return;
    }
    if (idType === 'CITIZEN_ID' && !passesThaiCidChecksum(cidDigits)) {
      setError(cidDigits.length !== 13
        ? t('workspace.citizenIdLength', { defaultValue: 'Citizen ID must be 13 digits' })
        : t('workspace.citizenIdInvalid', { defaultValue: 'Invalid citizen ID — checksum does not match' }));
      return;
    }
    if (blocked || !canRegisterAndPick) return;
    setSubmitting(true); setError('');
    // Check again right before registering, with the exact values about to be
    // saved: the register RPC keys on the ID alone and would overwrite whoever
    // owns it. A stop shows the result list (or the error) instead.
    setHasSearched(true);
    if (await checkBeforeRegister({ idType, idNumber, firstName, lastName }) === 'stop') {
      setSubmitting(false);
      return;
    }
    try {
      const res = await apiClient.rpc<CustomerRegisterResult>('fn_customer_register_or_update', {
        p_id_type: idType,
        p_id_number: idNumber.trim(),
        p_prefix: prefix || null,
        p_first_name: firstName.trim(),
        p_last_name: lastName.trim(),
        p_date_of_birth: dateOfBirth || null,
        p_tel: tel.trim(),
        p_tel2: tel2.trim() || null,
      });
      if (res.action === 'BLOCK') {
        setError(t('wizard.blacklisted', { defaultValue: 'Customer is blacklisted' }));
        setSubmitting(false);
        return;
      }
      // Persist any scanned ID card before we attach/close.
      if (pendingScanRef.current) {
        const img = pendingScanRef.current;
        pendingScanRef.current = null;
        void persistScannedIdCard(res.customer_id, img);
      }
      await submitWithCustomer(res.customer_id, res.full_name);
    } catch (err) {
      if (err instanceof ApiError) {
        const tr = translateApiError(err, t);
        setError(tr || err.code || err.message);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="36rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
        </div>
        <div className="modal-content">

          {!selected && (
            <div className="mb-3">
              <IdCardScanner
                onDetected={handleOcrDetected}
                onPersist={(img) => { pendingScanRef.current = img; }}
                disabled={submitting}
                currentFields={{ cid: idNumber, prefix, firstName, lastName, dob: dateOfBirth }}
                onCopyCid
                onCopyField={(field, value) => {
                  if (field === 'cid') { setIdType('CITIZEN_ID'); setIdNumber(value); }
                  else if (field === 'prefix') { if (KNOWN_TH_PREFIXES.has(value)) setPrefix(value); }
                  else if (field === 'firstName') setFirstName(value);
                  else if (field === 'lastName') setLastName(value);
                  else if (field === 'dob') setDateOfBirth(value);
                }}
              />
            </div>
          )}

          <div className="form-grid">
            <div className="flex gap-3">
              <div className="flex flex-col" style={{ width: '10rem' }}>
                <label className="form-label">{t('wizard.idType')}</label>
                <Select
                  options={ID_TYPE_VALUES.map(v => ({ value: v, label: t(`contract.idType_${v}`) }))}
                  value={idType}
                  onChange={(val) => setIdType(val as 'CITIZEN_ID' | 'PASSPORT')}
                  size="sm"
                  disabled={!!selected}
                />
              </div>
              <div className="flex flex-col flex-1 min-w-0">
                <label className="form-label">{t('wizard.idNumber')}</label>
                {idType === 'CITIZEN_ID' ? (
                  <MaskedInput
                    mask="#-####-#####-##-#"
                    placeholder=""
                    value={idNumber}
                    onChange={(raw) => setIdNumber(raw)}
                    size="sm"
                    className="w-full"
                    disabled={!!selected}
                    endIcon={
                      selected || cidDigits.length !== 13 ? undefined
                        : passesThaiCidChecksum(cidDigits) ? <CheckCircle size={14} className="text-success" />
                        : <XCircle size={14} className="text-warning-fg" />
                    }
                  />
                ) : (
                  <Input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} size="sm" className="w-full" disabled={!!selected} />
                )}
              </div>
            </div>
            <div className="flex gap-3">
              <div className="flex flex-col" style={{ width: '7rem' }}>
                <label className="form-label">{t('wizard.prefix')}</label>
                <Select options={PREFIX_OPTIONS} value={prefix} onChange={(v) => setPrefix(v as string)} size="sm" clearable />
              </div>
              <div className="flex flex-col flex-1 min-w-0">
                <label className="form-label">{t('wizard.firstName')}</label>
                <Input value={firstName} onChange={(e) => setFirstName(e.target.value)} size="sm" className="w-full" />
              </div>
              <div className="flex flex-col flex-1 min-w-0">
                <label className="form-label">{t('wizard.lastName')}</label>
                <Input value={lastName} onChange={(e) => setLastName(e.target.value)} size="sm" className="w-full" />
              </div>
            </div>
            <div className="flex gap-3">
              <div className="flex flex-col flex-1 min-w-0">
                <label className="form-label">{t('wizard.dateOfBirth')}</label>
                <InputDatePicker
                  value={parseLocalDate(dateOfBirth)}
                  onChange={(d) => setDateOfBirth(toLocalDateStr(d))}
                  size="sm"
                  endIcon={<Keyboard size={16} />}
                  onEndIconClick={() => setIsTypingDob(v => !v)}
                  calendar="gregorian"
                  locale={i18n.language}
                  dateFormat={makeDatePickerFormat(i18n.language)}
                  typingMode={isTypingDob}
                  onTypingModeChange={setIsTypingDob}
                  typingMask="##/##/####"
                  typingPlaceholder="DD/MM/YYYY"
                  parseTypedDate={(raw) => {
                    if (raw.length !== 8) return null;
                    const day = parseInt(raw.slice(0, 2), 10);
                    const month = parseInt(raw.slice(2, 4), 10);
                    let year = parseInt(raw.slice(4, 8), 10);
                    if (year > 2400) year -= 543;
                    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
                    const d = new Date(year, month - 1, day);
                    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
                    return d;
                  }}
                />
              </div>
              <div className="flex flex-col flex-1 min-w-0">
                <label className="form-label">{t('wizard.tel')}</label>
                <MaskedInput dynamicMask={thaiPhoneMask} value={tel} onChange={(raw) => setTel(raw)} size="sm" className="w-full" />
              </div>
            </div>
            <div className="flex gap-3">
              <div className="flex flex-col flex-1 min-w-0">
                <label className="form-label">{t('wizard.tel2', { defaultValue: 'Phone 2 (optional)' })}</label>
                <MaskedInput dynamicMask={thaiPhoneMask} value={tel2} onChange={(raw) => setTel2(raw)} size="sm" className="w-full" />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 mt-3">
            <Button
              variant="outline"
              onClick={handleSearch}
              disabled={searching || !canSearch}
              startIcon={searching ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
            >
              {t('workspace.checkCustomer', { defaultValue: 'Search' })}
            </Button>
          </div>

          {hasSearched && !searching && matchResult && (
            <CustomerMatchResults
              result={matchResult}
              selectedId={selected?.id ?? null}
              onSelect={(c) => { void handleSelectExisting(c); }}
              disabledReason={disabledReason ? (c) => disabledReason(c.id) : undefined}
            />
          )}
        </div>
        <ModalErrorBand message={error || searchError} />
        <div className="modal-footer">
          <Button onClick={handleClose}>{t('common.cancel')}</Button>
          <Button
            color="primary"
            onClick={handleConfirm}
            disabled={submitting || searching || (!isExisting && !canRegisterAndPick)}
            startIcon={submitting ? <Loader2 size={14} className="animate-spin" /> : undefined}
          >
            {submitting
              ? t('common.saving')
              : isExisting
                ? t('workspace.useThisCustomer', { defaultValue: 'Use this customer' })
                : t('wizard.registerCustomer', { defaultValue: 'Register & use' })}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
