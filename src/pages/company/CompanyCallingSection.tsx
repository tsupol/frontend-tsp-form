// Calling switches (IMPLEMENT 2026-12-23, mig 2074a/b): the same ones as the ops
// console, on the company settings page. Two boxes:
//   CompanyCallingSection — per company: calling, welcome call, calling customers,
//                           overdue-notice call (mig 2082).
//   CallingRolesSection   — which of THIS company's roles may call customers (mig 2080;
//                           it was one setting per company type, shared between companies).
//
// ⛔ The word beside a switch is its state NOW, never what pressing it does. The owner
//    once read a "turn off" button as the state and switched calling off for three
//    real companies. So: no command buttons here, and every flip asks first.
// ⛔ "Working or not" is the view's `is_effective` (roles: also `switch_on`), never worked out
//    from the parent row.
// ⛔ Who may flip is `can_set`; who sees the roles box is "does the view return rows".

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Modal, Skeleton, Switch } from 'tsp-form';
import { apiClient } from '../../lib/api';
import { translateApiErrorNoRaw } from '../../lib/apiErrors';
import { DateTime } from '../../components/DateTime';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import type { CompanyFeatureCode, CompanyFeatureRow } from '../../hooks/useCompanyFeatures';
import { ActionDoneView, type BadgeColor } from '../contracts/ActionDoneView';
import { SettingsBox, SETTINGS_BOX_ROWS } from './SettingsBox';

const CALLING_CODES: CompanyFeatureCode[] = ['VOICE_CALL', 'WELCOME_CALL', 'VOICE_CALL_CUSTOMER', 'OVERDUE_CALL'];

/** `idle` = set on, but not working because the switch it depends on is off. */
type SwitchState = 'on' | 'idle' | 'off';

const STATE_TEXT: Record<SwitchState, string> = {
  on: 'text-fg',
  idle: 'text-warning-fg',
  off: 'text-subtle',
};
const STATE_BADGE: Record<SwitchState, BadgeColor> = { on: 'success', idle: 'warning', off: 'default' };

/** A switch with its current state in words beside it. */
function StateSwitch({ state, name, disabled, onPress, testId }: {
  state: SwitchState;
  name: string;
  disabled: boolean;
  onPress: () => void;
  testId: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 shrink-0" data-testid={testId} data-state={state}>
      <span className={`text-sm ${STATE_TEXT[state]}`}>{t(`settings.config.calling.state_${state}`)}</span>
      {/* tsp-form's Switch has one "on" colour; the idle state borrows the warning one. */}
      <Switch
        size="sm"
        className={state === 'idle' ? '[--color-primary:var(--color-warning)]' : undefined}
        aria-label={name}
        checked={state !== 'off'}
        disabled={disabled}
        onChange={onPress}
      />
    </div>
  );
}

interface Flip {
  /** What is being switched, e.g. "Calling · TPA". */
  subject: string;
  from: SwitchState;
  to: boolean;
  effect: string;
  save: () => Promise<unknown>;
}

/** Asks "now X, will become Y" before a flip, then shows what was saved. */
function useFlipConfirm(): { ask: (flip: Flip) => void; modal: ReactNode } {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // Not cleared on close, so the words stay while the modal animates shut.
  const [flip, setFlip] = useState<Flip | null>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'form' | 'done'>('form');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const ask = (next: Flip) => {
    setFlip(next);
    setView('form');
    setError('');
    setOpen(true);
  };
  const handleClose = () => { if (!savingRef.current) setOpen(false); };

  const confirm = async () => {
    if (!flip || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await flip.save();
      setView('done');
    } catch (err) {
      setError(translateApiErrorNoRaw(err, t));
    } finally {
      savingRef.current = false;
      setSaving(false);
      // Also after a refusal: the account may have changed under the page.
      // Both boxes: whether a role works depends on the company's switches.
      queryClient.invalidateQueries({ queryKey: ['company-features'] });
      queryClient.invalidateQueries({ queryKey: ['calling-roles'] });
    }
  };

  const stateName = (s: SwitchState) => t(`settings.config.calling.state_${s}`);
  const to: SwitchState = flip?.to ? 'on' : 'off';

  const modal = (
    <Modal open={open} onClose={handleClose} maxWidth="26rem" width="100%" ariaLabel={t('settings.config.calling.confirmTitle')}>
      {flip && view === 'done' && (
        <ActionDoneView
          headline={t('settings.config.saved')}
          contractCode={flip.subject}
          stateTransition={{ from: stateName(flip.from), to: stateName(to), fromColor: STATE_BADGE[flip.from], toColor: STATE_BADGE[to] }}
          onClose={handleClose}
        />
      )}
      {flip && view === 'form' && (
        <>
          <div className="modal-header items-start">
            <div className="min-w-0 flex flex-col gap-0.5">
              <h2 className="modal-title">{t('settings.config.calling.confirmTitle')}</h2>
              <div className="text-sm text-subtle">{flip.subject}</div>
            </div>
            <button type="button" className="modal-close-btn shrink-0" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
          </div>
          <div className="modal-content">
            <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <span className="text-subtle">{t('settings.config.calling.now')}</span>
              <span>{stateName(flip.from)}</span>
              <span className="text-subtle">{t('settings.config.calling.willBe')}</span>
              <span className="font-semibold">{stateName(to)}</span>
            </div>
            <p className="text-sm mt-3">{flip.effect}</p>
          </div>
          <ModalErrorBand message={error} />
          <div className="modal-footer">
            <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
            <Button color="primary" onClick={confirm} disabled={saving} data-testid="calling-confirm">
              {saving ? t('common.saving') : t('common.confirm')}
            </Button>
          </div>
        </>
      )}
    </Modal>
  );

  return { ask, modal };
}

export function CompanyCallingSection({ companyId, companyName }: { companyId: number; companyName: string }) {
  const { t } = useTranslation();
  const { ask, modal } = useFlipConfirm();

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['company-features', companyId],
    queryFn: () => apiClient.get<CompanyFeatureRow[]>(`/v_company_features?company_id=eq.${companyId}`),
  });

  const byCode = (code: string | null | undefined) => rows.find(r => r.feature_code === code);
  const shown = CALLING_CODES.flatMap(code => byCode(code) ?? []);
  // No row = the state is not known, so never a switch for it (it would look off or on).
  if (!isLoading && shown.length === 0) return null;

  return (
    <SettingsBox title={t('settings.config.calling.title')} hint={t('settings.config.calling.hint')} testId="calling-switches">
      {isLoading ? <Skeleton className="h-32 w-full" /> : (
        <div className="flex flex-col gap-3">
          {shown.map(row => {
            const code = row.feature_code;
            const name = t(`settings.config.feature_${code}`);
            const state: SwitchState = !row.is_enabled ? 'off' : row.is_effective === false ? 'idle' : 'on';
            const parentOff = byCode(row.requires_code)?.is_effective === false;
            return (
              // The lines under the name get the full width: beside "set on, not working yet"
              // there is only room for a few words of them.
              <div key={code}>
                <div className="flex items-center justify-between gap-3">
                  <div className="text-sm min-w-0">{name}</div>
                  <StateSwitch
                    state={state}
                    name={name}
                    disabled={!row.can_set || parentOff}
                    testId={`calling-${code}`}
                    onPress={() => ask({
                      subject: `${name} · ${companyName}`,
                      from: state,
                      to: !row.is_enabled,
                      effect: t(`settings.config.calling.effect_${code}_${row.is_enabled ? 'off' : 'on'}`),
                      save: () => apiClient.rpc('fn_company_feature_set', {
                        p_company_id: companyId,
                        p_feature_code: code,
                        p_enabled: !row.is_enabled,
                      }),
                    })}
                  />
                </div>
                <div className="text-xs text-subtle">{t(`settings.config.calling.about_${code}`)}</div>
                {parentOff && (
                  <div className="text-xs text-warning-fg">
                    {t('settings.config.calling.needsFirst', { name: t(`settings.config.feature_${row.requires_code}`) })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!isLoading && shown.every(r => !r.can_set) && (
        <p className="text-xs text-subtle mt-3">{t('settings.config.calling.systemOnly')}</p>
      )}
      {modal}
    </SettingsBox>
  );
}

interface CallingRoleRow {
  company_id: number;
  role_code: string;
  role_name: string;
  role_scope: string;
  /** What is set. Works only while `switch_on`. */
  is_enabled: boolean;
  /** Calling and calling customers are both on for this company. */
  switch_on: boolean;
  is_effective: boolean;
  staff_count: number;
  note: string | null;
  updated_at: string | null;
  updated_by_username: string | null;
  can_set: boolean;
}

/** Which roles may call customers, for the company whose page this is and no other. */
export function CallingRolesSection({ companyId, companyName, className }: {
  companyId: number;
  companyName: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const { ask, modal } = useFlipConfirm();

  const { data: rows = [] } = useQuery({
    queryKey: ['calling-roles', companyId],
    queryFn: () => apiClient.get<CallingRoleRow[]>(
      `/v_voice_call_customer_roles?company_id=eq.${companyId}&order=role_scope,role_code`,
    ),
  });
  // The view answers [] to anyone but SYSTEM_DEV: the box is not for them.
  if (rows.length === 0) return null;

  return (
    <SettingsBox
      title={t('settings.config.calling.rolesTitle')}
      hint={t('settings.config.calling.rolesHint')}
      testId="calling-roles"
      className={className}
    >
      {/* One line for the box: the switches it waits for are the company's, the same for every role. */}
      {rows.some(r => !r.switch_on) && (
        <p className="text-xs text-warning-fg mb-3" data-testid="calling-roles-waiting">
          {t('settings.config.calling.rolesNeedSwitch', {
            calling: t('settings.config.feature_VOICE_CALL'),
            customers: t('settings.config.feature_VOICE_CALL_CUSTOMER'),
          })}
        </p>
      )}
      <div className={`${SETTINGS_BOX_ROWS} -mb-4`}>
        {rows.map(row => {
          const name = t(`role.${row.role_code}`, { defaultValue: row.role_name });
          const state: SwitchState = !row.is_enabled ? 'off' : row.is_effective ? 'on' : 'idle';
          return (
            <div key={row.role_code} className="flex items-start justify-between gap-3 px-4 py-2.5" data-testid="calling-role-row">
              <div className="min-w-0">
                <div className="text-sm">{name}</div>
                <div className="text-xs text-subtle">
                  <Trans
                    i18nKey="settings.config.calling.staff"
                    values={{ n: row.staff_count }}
                    components={{ b: <span className="text-fg" /> }}
                  />
                  {' · '}
                  {t(`settings.config.calling.scope_${row.role_scope}`, { defaultValue: row.role_scope })}
                </div>
                <div className="text-xs text-subtle break-words">
                  {row.updated_at ? (
                    <>
                      {t('settings.config.calling.lastSet')} <DateTime value={row.updated_at} className="text-fg" />
                      {row.updated_by_username && <> · {row.updated_by_username}</>}
                      {row.note && <> · {row.note}</>}
                    </>
                  ) : t('settings.config.calling.neverSet')}
                </div>
              </div>
              <StateSwitch
                state={state}
                name={name}
                disabled={!row.can_set || !row.switch_on}
                testId={`calling-role-${row.role_code}`}
                onPress={() => ask({
                  subject: `${name} · ${companyName}`,
                  from: state,
                  to: !row.is_enabled,
                  effect: t(`settings.config.calling.effectRole_${row.is_enabled ? 'off' : 'on'}`, { company: companyName }),
                  save: () => apiClient.rpc('fn_voice_call_customer_role_set', {
                    p_company_id: companyId,
                    p_role_code: row.role_code,
                    p_enabled: !row.is_enabled,
                  }),
                })}
              />
            </div>
          );
        })}
      </div>
      {modal}
    </SettingsBox>
  );
}
