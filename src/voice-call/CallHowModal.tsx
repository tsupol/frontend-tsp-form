// "Call now, or from a phone?" (work order 2026-12-10 voice_call_qr_phone): every
// call button — a colleague on the team page, a lessee in the customer picker —
// opens this first. The phone choice shows a QR; once the phone has the call, the
// window closes and the call strip says it is on the phone.
// The choice is kept per computer; a computer with no microphone opens on the phone.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Monitor, Phone, Smartphone } from 'lucide-react';
import { Button, Modal, RadioGroup } from 'tsp-form';
import { ModalErrorBand } from '../components/ModalErrorBand';
import { useVoiceCall, type CustomerCallee, type UiCall } from './CallProvider';
import { callErrorText } from './voiceCall';
import { keepVia, useDefaultVia, type Via } from './phone';
import { PhoneQrPanel } from './PhoneQr';
import { usePhoneHandoff } from './usePhoneHandoff';
import type { Handoff, HandoffTarget } from './types';

export type CallHowTarget =
  | { kind: 'staff'; person: { user_id: number; calling_name: string; branch_name?: string | null } }
  | { kind: 'customer'; person: CustomerCallee };

export function CallHowModal({ target, onClose }: { target: CallHowTarget | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { startCall, startCustomerCall, phoneClaimed, inCall } = useVoiceCall();
  const open = !!target;
  // Kept while the window closes.
  const last = useRef<CallHowTarget | null>(null);
  if (target) last.current = target;
  const shown = last.current;

  const opened = useDefaultVia(open);
  const [picked, setPicked] = useState<Via | null>(null);
  useEffect(() => { if (open) setPicked(null); }, [open]);
  const via = picked ?? opened;

  const name = shown ? (shown.kind === 'staff' ? shown.person.calling_name : shown.person.name) : '';
  const sub = shown ? (shown.kind === 'staff' ? shown.person.branch_name : shown.person.sub) : null;
  const asCall: Pick<UiCall, 'peer' | 'kind' | 'contract_id'> | null = useMemo(() => {
    if (!shown) return null;
    return shown.kind === 'staff'
      ? { kind: 'INTERNAL', contract_id: null, peer: { user_id: shown.person.user_id, name, branch_name: sub ?? null } }
      : { kind: 'CUSTOMER', contract_id: shown.person.contract_id, peer: { user_id: 0, name, branch_name: sub ?? null } };
  }, [shown, name, sub]);

  const qrFor: HandoffTarget | null = open && via === 'phone' && target
    ? target.kind === 'staff'
      ? { kind: 'START_STAFF', callee_user_id: target.person.user_id }
      : { kind: 'START_CUSTOMER', contract_id: target.person.contract_id, customer_id: target.person.customer_id }
    : null;
  const hs = usePhoneHandoff(qrFor, (h: Handoff) => {
    if (asCall) phoneClaimed(h, asCall);
    onClose();
  });

  const choose = (v: Via) => { setPicked(v); keepVia(v); };
  const callNow = () => {
    if (!target) return;
    keepVia('pc');
    onClose();
    if (target.kind === 'staff') void startCall(target.person);
    else void startCustomerCall(target.person);
  };

  const options = [
    {
      value: 'pc' as Via,
      label: (
        <span className="flex flex-col" data-testid="call-how-pc">
          <span className="inline-flex items-center gap-1.5 font-medium"><Monitor size={14} />{t('voiceCall.how.pc')}</span>
          <span className="text-xs text-subtle">{t('voiceCall.how.pcHint')}</span>
        </span>
      ),
    },
    {
      value: 'phone' as Via,
      label: (
        <span className="flex flex-col" data-testid="call-how-phone">
          <span className="inline-flex items-center gap-1.5 font-medium"><Smartphone size={14} />{t('voiceCall.how.phone')}</span>
          <span className="text-xs text-subtle">{t('voiceCall.how.phoneHint')}</span>
        </span>
      ),
    },
  ];

  return (
    <Modal open={open} onClose={onClose} maxWidth="26rem" width="100%" ariaLabel={t('voiceCall.how.title')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('voiceCall.how.title')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>&times;</button>
      </div>
      <div className="modal-content flex flex-col gap-4 min-w-0" data-testid="call-how" data-via={via ?? ''}>
        <div className="rounded-md bg-surface border border-line px-3 py-2 min-w-0">
          <div className="font-semibold break-words">{name}</div>
          {sub && <div className="text-xs text-subtle break-words">{sub}</div>}
        </div>
        {via && (
          <RadioGroup<Via> name={t('voiceCall.how.title')} value={via} onChange={choose} options={options} className="flex flex-col gap-3" />
        )}
        {via === 'phone' && <PhoneQrPanel hs={hs} hint={t('voiceCall.phone.scanToCall', { name })} />}
      </div>
      <ModalErrorBand message={via === 'phone' && hs.error ? callErrorText(hs.error, t) : null} />
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        {via === 'pc' && (
          <Button color="success" startIcon={<Phone />} disabled={inCall} onClick={callNow} data-testid="call-how-now">
            {t('voiceCall.how.callNow')}
          </Button>
        )}
      </div>
    </Modal>
  );
}
