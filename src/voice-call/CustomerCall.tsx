// "โทรหาลูกค้า" — staff call a lessee's NNF app from a contract (BE IMPLEMENT
// 2026-12-05 call_customer_button). Three pieces, all read from one
// fn_voice_call_options answer per contract (useCallOptions):
//   - CallCustomerButton: the contract page header, the chat header and the chat
//     dock. Hidden for FEATURE_OFF / NO_PERMISSION, disabled with the reason
//     otherwise. Never gated on can(): the permission is granted per person.
//   - the picker it opens: every lessee, even when there is only one (owner Q3).
//   - CallReadyLine: "ready to take calls (n phones)" in a lessee's login section.
// The call itself is CallProvider's: the same strip as a colleague call.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Badge, Button, Modal, Tooltip } from 'tsp-form';
import { Loader2, Phone } from 'lucide-react';
import { useVoiceCall, type CustomerCallee } from './CallProvider';
import { CallHowModal } from './CallHowModal';
import { personName, useCallOptions } from './voiceCall';
import type { CallOptions, CallOptionsPerson, PersonCallBlock } from './types';

/** The reasons a lessee's phone can't take a call: the ready line names these. */
const PHONE_REASONS: ReadonlySet<PersonCallBlock> = new Set(['NO_APP', 'APP_UPDATE_NEEDED', 'ANDROID_ONLY']);

const reasonText = (t: TFunction, r: PersonCallBlock) =>
  t(`voiceCall.customer.reason.${r}`, { defaultValue: t('voiceCall.customer.reason.UNKNOWN') });

const roleText = (t: TFunction, role: string) => t(`lesseeRole.${role}`, { defaultValue: role });

export function CallCustomerButton({ contractId, iconOnly = false }: {
  contractId: number;
  /** Icon + tooltip, for the contract page header and the chat dock. */
  iconOnly?: boolean;
}) {
  const { t } = useTranslation();
  const q = useCallOptions(contractId);
  const { inCall } = useVoiceCall();
  const [open, setOpen] = useState(false);
  // The lessee picked: call now, or from a phone through a QR (work order 2026-12-10 voice_call_qr_phone).
  const [how, setHow] = useState<CustomerCallee | null>(null);

  // Another contract opened under the window: never call onto it.
  useEffect(() => { setOpen(false); setHow(null); }, [contractId]);

  const o = q.data;
  // Not asked yet, refused (not this person's contract), or a shop account: no button.
  const hidden = !o || o.reason === 'FEATURE_OFF' || o.reason === 'NO_PERMISSION';
  const block = o?.reason ?? (inCall ? 'STAFF_BUSY' : null);
  const label = t('voiceCall.customer.button');
  const press = () => { void q.refetch(); setOpen(true); };

  const button = iconOnly ? (
    <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<Phone />} onClick={press}
      disabled={!!block} aria-label={label} data-testid="call-customer-button" />
  ) : (
    <Button size="sm" variant="outline" startIcon={<Phone />} onClick={press}
      disabled={!!block} data-testid="call-customer-button">{label}</Button>
  );

  return (
    <>
      {!hidden && (
        <Tooltip content={block ? <TipLines lines={[label, reasonText(t, block)]} /> : label} placement="bottom">
          {/* A disabled button gets no pointer events: the span keeps the tooltip. */}
          <span className="inline-flex">{button}</span>
        </Tooltip>
      )}
      <CallCustomerPicker open={open && !!o} options={o ?? null} fetching={q.isFetching} onClose={() => setOpen(false)} onPick={setHow} />
      <CallHowModal target={how ? { kind: 'customer', person: how } : null} onClose={() => setHow(null)} />
    </>
  );
}

function TipLines({ lines }: { lines: string[] }) {
  return (
    <div className="flex flex-col gap-0.5">
      {lines.map((l, i) => <div key={i} className={i === 0 ? 'font-medium' : 'text-xs'}>{l}</div>)}
    </div>
  );
}

// Who to call. Rows wait for the fresh answer the button asked for, so a call
// is never started on a stale list.
function CallCustomerPicker({ open, options, fetching, onClose, onPick }: {
  open: boolean;
  options: CallOptions | null;
  fetching: boolean;
  onClose: () => void;
  /** Who to call; how (this computer or a phone) is asked next. */
  onPick: (person: CustomerCallee) => void;
}) {
  const { t } = useTranslation();
  const o = options;

  const call = (p: CallOptionsPerson) => {
    if (!o) return;
    onClose();
    onPick({
      contract_id: o.contract_id,
      customer_id: p.customer_id,
      name: personName(p),
      sub: `${roleText(t, p.role)} · ${o.contract_code_display}`,
    });
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%" ariaLabel={t('voiceCall.customer.pickTitle')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('voiceCall.customer.pickTitle')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>&times;</button>
      </div>
      <div className="modal-content flex flex-col gap-3 min-w-0">
        <div className="rounded-md bg-surface border border-line px-3 py-2 min-w-0">
          <div className="font-semibold tabular-nums">{o?.contract_code_display ?? '—'}</div>
        </div>
        <div className="flex items-center gap-2 text-sm text-subtle">
          <span>{t('voiceCall.customer.pickHint')}</span>
          {fetching && <Loader2 size={14} className="animate-spin" />}
        </div>
        <div className="flex flex-col divide-y divide-line border border-line rounded-md" data-testid="call-customer-people">
          {(o?.people ?? []).map(p => (
            <div key={p.customer_id} className="flex items-center justify-between gap-3 px-3 py-2.5 min-w-0" data-testid="call-customer-person">
              <div className="min-w-0 flex flex-col gap-0.5">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <span className="text-sm font-medium break-words">{personName(p)}</span>
                  <Badge size="xs" color={p.role === 'PRIMARY' ? 'default' : 'info'}>{roleText(t, p.role)}</Badge>
                </div>
                <span className={`text-xs ${p.can_call ? 'text-success-fg' : 'text-subtle'}`}>
                  {p.can_call
                    ? t('voiceCall.customer.ready', { count: p.callable_devices })
                    : reasonText(t, p.reason ?? 'NO_APP')}
                </span>
              </div>
              <Button
                size="sm"
                color="primary"
                startIcon={<Phone />}
                disabled={!p.can_call || fetching}
                onClick={() => call(p)}
              >
                {t('voiceCall.customer.call')}
              </Button>
            </div>
          ))}
        </div>
      </div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
      </div>
    </Modal>
  );
}

/**
 * "Ready to take calls" for the lessees of a contract, for its login sections
 * (§3): read from callable_devices, shown even without permission to call.
 * null when calling is off for the company or the answer isn't here.
 */
export function useCallReadiness(contractId: number | null | undefined) {
  const q = useCallOptions(contractId);
  const o = q.data;
  if (!o || o.reason === 'FEATURE_OFF') return null;
  return (customerId: number) => o.people.find(p => p.customer_id === customerId) ?? null;
}

export function CallReadyLine({ person }: { person: CallOptionsPerson }) {
  const { t } = useTranslation();
  if (person.callable_devices >= 1) {
    return (
      <Badge size="xs" color="success" data-testid="call-ready">
        {t('voiceCall.customer.ready', { count: person.callable_devices })}
      </Badge>
    );
  }
  const why = person.reason && PHONE_REASONS.has(person.reason) ? reasonText(t, person.reason) : null;
  return (
    <span className="text-xs text-subtle" data-testid="call-ready">
      {t('voiceCall.customer.notReady')}{why ? ` · ${why}` : ''}
    </span>
  );
}
