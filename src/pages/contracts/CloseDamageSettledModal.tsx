import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, IconText, LabeledCheckbox, Modal, TextArea } from 'tsp-form';
import { AlertTriangle, ArrowLeft, ArrowRight, ExternalLink, Info, Loader2, Smartphone, XCircle, XOctagon } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { fmtCurrency } from '../../lib/format';
import { blockingHintText, blockingReasonText, translateApiErrorNoRaw } from '../../lib/apiErrors';
import { getBucketLabel } from '../inventory/inventoryUtils';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ModalSubjectTitle } from '../../components/ModalSubjectTitle';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { DateTime } from '../../components/DateTime';
import { Baht } from '../../components/Baht';
import { ActionDoneView, type ActionDoneDetailRow } from './ActionDoneView';
import { TerminateBlacklistQuestion, type TerminateOptions, type BlacklistDecision } from './TerminateBlacklistQuestion';
import { useBlacklistInvalidation } from '../customers/BlacklistModals';
import { useContractInvalidate } from './useContractInvalidate';

/* ─────────────────────────────────────────────────────────────────────────────
   CLOSE_DAMAGE_SETTLED (mig 2004a/2005a/2005b/2006a) — close a fund contract
   once the customer has paid the damage compensation instead of returning the
   device. UI_FEEDBACK/2026-12-14_IMPLEMENT_slip_split_and_fund_damage_close_2002_2005 §C.
     step 1  what happens — every figure from fn_contract_close_damage_settled_preview
             (`summary`); ready=false shows the step still to do instead of Next
     step 2  the blacklist question (the terminate window's own box, fed with
             `blacklist_options`, no answer picked in advance) + an optional note
     done    the RPC's own answer, with what MDM will do (lost mode above all)
   Irreversible: the contract ends TERMINATED, the remaining installments are
   cancelled and the device is written off.
   ──────────────────────────────────────────────────────────────────────────── */

interface ContractForClose {
  id: number;
  code: string;
  code_display: string | null;
  state: string;
}

interface ClosePreview {
  ready: boolean;
  block: { kind: string; reason: string; code: string | null; params: Record<string, unknown> | null } | null;
  summary: {
    contract_id: number;
    contract_code: string;
    state: string;
    company_type: string;
    damage_paid_total: number;
    damage_bills: { bill_id: number; bill_code_display: string; bill_status: string; total_amount: number; bill_date: string | null }[];
    recovery_fee_paid_total: number;
    capital_out: number;
    capital_recovered: number;
    capital_unrecovered: number;
    outstanding_to_cancel: number;
    installments_to_terminate: number;
    device: { asset_id: number; asset_code_display: string; current_bucket: string; to_bucket: string; cost_basis: number } | null;
    lost_mode_active: boolean;
  } | null;
  blacklist_options: TerminateOptions | null;
}

interface CloseResult {
  id: number;
  contract_code: string;
  state: string;
  close_reason: string;
  installments_terminated: number;
  outstanding_cancelled: number;
  damage_paid_total: number;
  recovery_fee_paid_total: number;
  capital_out: number;
  capital_recovered: number;
  capital_unrecovered: number;
  device: { asset_id: number; asset_code_display: string; from_bucket: string; to_bucket: string } | null;
  mdm_release: {
    disposition: string | null;
    lost_mode: { needed: boolean; status?: 'SENT' | 'FAILED' | string; intent_id?: number | null; hint_code?: string | null } | null;
  } | null;
  blacklist_result: 'ADDED' | 'SKIPPED' | 'ALREADY' | null;
  blacklist_id: number | null;
}

// Step blockers: the preview is out of date — read it again and go back to step 1.
const STEP_CODES = new Set([
  'SALE.STATE.DAMAGE_NOT_PAID', 'PARTNER.STATE.SETTLEMENT_NOT_PAID', 'INV.STATE.BRANCH_OWNED_ASSET',
  'SALE.STATE.DEVICE_NOT_WITH_CUSTOMER', 'SALE.STATE.SAVING_BALANCE_NOT_CLEARED', 'SALE.STATE.CREDIT_BALANCE_NOT_CLEARED',
  'SALE.STATE.INSURANCE_BALANCE_NOT_CLEARED', 'SALE.STATE.LATE_FEE_NOT_CLEARED', 'SALE.STATE.BILLS_PENDING_RESOLVE_FIRST',
]);
const BLACKLIST_CODES = new Set([
  'CONTRACT.VALIDATION.BLACKLIST_DECISION_INVALID', 'BLACKLIST.VALIDATION.REASON_CODE_INVALID', 'BLACKLIST.VALIDATION.NOTE_TOO_SHORT',
]);

export function CloseDamageSettledModal({ open, contract, onClose, onSuccess, onGoDeviceTab }: {
  open: boolean;
  contract: ContractForClose;
  onClose: () => void;
  /** The contract changed (closed, or found no longer active): refresh it. Called
   *  when the window closes, not at success — the done view must outlive it. */
  onSuccess: () => void;
  /** Lost Mode release failed — the Device tab has the manual release. */
  onGoDeviceTab: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const invalidateBlacklist = useBlacklistInvalidation();
  const invalidateContract = useContractInvalidate(contract.id);
  const mdmEnabled = useMdmEnabled();
  // Set when the contract changed while the window was open; the parent refresh
  // runs on close, so the done view isn't torn down under the user (terminate does the same).
  const [changed, setChanged] = useState(false);

  const [view, setView] = useState<'what' | 'blacklist' | 'done'>('what');
  const [blDecision, setBlDecision] = useState<BlacklistDecision | null>(null);
  const [blReason, setBlReason] = useState<string | null>(null);
  const [blNote, setBlNote] = useState('');
  const [blBad, setBlBad] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CloseResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  // "The customer has paid all that was agreed, no next round" (damage-close last-round
  // warning, 2026-12-18): closing ends the contract, after which no further damage
  // bill can be issued. Never ticked when the window opens.
  const [noNextRound, setNoNextRound] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('what'); setBlDecision(null); setBlReason(null); setBlNote(''); setBlBad(false);
    setNote(''); setBusy(false); setError(null); setResult(null); setConfirmClose(false); setChanged(false);
    setNoNextRound(false);
  }, [open]);

  const previewQuery = useQuery({
    queryKey: ['close-damage-preview', contract.id],
    queryFn: () => apiClient.rpc<ClosePreview>('fn_contract_close_damage_settled_preview', { p_contract_id: contract.id }),
    enabled: open && view !== 'done',
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const preview = previewQuery.data;
  const summary = preview?.summary ?? null;
  const options = preview?.blacklist_options ?? null;
  const closeReason = options?.reasons?.[0] ?? null;
  // "already" when the customer is on the blacklist; "ask" when the reason asks.
  const blMode: 'ask' | 'already' | null = options?.is_blacklisted ? 'already' : closeReason?.asks_blacklist ? 'ask' : null;
  const blAnswered = blMode !== 'ask' || blDecision === 'SKIP'
    || (blDecision === 'ADD' && !!blReason && blNote.trim().length >= (options?.blacklist_note_min_length ?? 0));

  const code = summary?.contract_code ?? contract.code_display ?? contract.code;
  const dirty = view === 'blacklist' && (blDecision != null || note.trim() !== '');

  const forceClose = () => { setConfirmClose(false); onClose(); if (changed) onSuccess(); };
  const handleClose = () => {
    if (busy) return;
    if (view === 'done') { forceClose(); return; }
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const chooseBl = (d: BlacklistDecision) => {
    setBlDecision(d);
    setBlBad(false);
    if (d === 'ADD' && !blReason) setBlReason(closeReason?.default_blacklist_reason ?? options?.default_blacklist_reason ?? null);
  };

  const submit = async () => {
    if (!preview?.ready || !blAnswered || !noNextRound) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.rpc<CloseResult>('fn_contract_close_damage_settled', {
        p_contract_id: contract.id,
        p_note: note.trim() || null,
        ...(blMode === 'ask' ? {
          p_blacklist_decision: blDecision,
          p_blacklist_reason_code: blDecision === 'ADD' ? blReason : null,
          p_blacklist_note: blDecision === 'ADD' ? blNote.trim() : null,
        } : {}),
      });
      setResult(res);
      setView('done');
      setChanged(true);
      if (res.blacklist_result === 'ADDED') invalidateBlacklist();
      invalidateContract();
      void queryClient.invalidateQueries({ queryKey: ['contract-bills', contract.id] });
      void queryClient.invalidateQueries({ queryKey: ['contract-notes', contract.id] });
    } catch (err) {
      let text = translateApiErrorNoRaw(err, t);
      if (err instanceof ApiError) {
        // §C5: failed midway, nothing written — its own sentence + the trace id to quote.
        if (err.code === 'SYSTEM.INTERNAL.UNEXPECTED') text = t('closeDamage.unexpected') + (err.traceId ? ` (${err.traceId})` : '');
        if (BLACKLIST_CODES.has(err.code)) setBlBad(true);
        // The figures may have moved: the tick no longer answers what is now on screen.
        else if (STEP_CODES.has(err.code)) { setView('what'); setNoNextRound(false); void previewQuery.refetch(); }
        else if (err.code === 'SALE.STATE.NOT_ACTIVE') { void previewQuery.refetch(); setChanged(true); invalidateContract(); }
      }
      setError(text);
    } finally {
      setBusy(false);
    }
  };

  const billLink = (id: number, label: string) => (
    <Link to={`/admin/accounting/bills/${id}`} target="_blank" className="text-primary-fg no-underline hover:underline tabular-nums">
      <IconText endIcon={<ExternalLink />}>{label}</IconText>
    </Link>
  );

  // The step still to do (ready=false): the reason's own sentence + where to do it.
  const blockLines = preview?.block ? (() => {
    const lines = [blockingReasonText({ blocking_reason: preview.block.reason, blocking_params: preview.block.params }, t)];
    const via = blockingHintText(preview.block.params?.hint_code, t, mdmEnabled);
    if (via) lines.push(via);
    return lines;
  })() : [];

  // The rounds of damage compensation received so far: closing ends the contract, so
  // a round not yet billed can never be billed after it. Every figure is the
  // preview's own (capital_unrecovered — never worked out here).
  const paidBills = summary?.damage_bills.filter(b => b.bill_status === 'PAID') ?? [];
  const stillShort = (summary?.capital_unrecovered ?? 0) > 0;
  // One block that owns the fund's money once the contract can close: where the fund
  // stands, the rounds behind it, then the decision. The decision row is the block's
  // last row, so the tick sits with the sentence it answers (the bordered-row tick of
  // IssueTerminationNoticeModal: soft primary once ticked).
  const roundsBox = summary && preview?.ready ? (
    <div className="mt-2 rounded-md border border-line overflow-hidden" data-testid="close-damage-rounds" data-still-short={stillShort}>
      <div className="px-4 py-3 flex flex-col gap-1">
        <div className={`text-lg font-semibold ${stillShort ? 'text-danger-fg' : ''}`}>
          {stillShort
            ? <>{t('closeDamage.roundsShort')} <Baht value={summary.capital_unrecovered} /></>
            : t('closeDamage.roundsRecovered')}
        </div>
        <div className="text-sm text-subtle">
          {/* Grey label, figure in the text colour — a figure is never grey (Ton 2026-12-18). */}
          {t('closeDamage.capitalOutShort')} <span className="text-fg"><Baht value={summary.capital_out} /></span>
          {' · '}
          {t('closeDamage.capitalBackShort')} <span className="text-fg"><Baht value={summary.capital_recovered} /></span>
        </div>
      </div>
      <div className="px-4 py-3 border-t border-line flex flex-col gap-1.5" data-testid="close-damage-round-bills">
        <div className="text-sm font-medium">{t('closeDamage.roundsCount', { count: paidBills.length })}</div>
        {paidBills.map((b, i) => (
          <div key={b.bill_id} className="grid grid-cols-[auto_auto_1fr_auto] items-baseline gap-x-3 text-sm">
            <span className="text-subtle">{t('closeDamage.roundNo', { n: i + 1 })}</span>
            <EntityCodeLink to={`/admin/accounting/bills/${b.bill_id}`} code={b.bill_code_display} />
            <span className="text-subtle"><DateTime value={b.bill_date} showTime={false} /></span>
            <Baht value={b.total_amount} className="tabular-nums text-right" />
          </div>
        ))}
      </div>
      <div className={`px-4 py-3 border-t border-line flex flex-col gap-2.5 ${noNextRound ? 'bg-primary-soft' : 'bg-warning-soft'}`}>
        <div className="text-sm font-semibold text-warning-fg">{t('closeDamage.noMoreRounds')}</div>
        <LabeledCheckbox
          label={<span className="font-medium">{t('closeDamage.noNextRound')}</span>}
          checked={noNextRound}
          onChange={(e) => setNoNextRound(e.target.checked)}
          data-testid="close-damage-no-next-round"
        />
      </div>
    </div>
  ) : null;

  // ── Done ──
  const mdm = result?.mdm_release ?? null;
  const lost = mdm?.lost_mode ?? null;
  const doneRows: ActionDoneDetailRow[] = result ? [
    { label: t('closeDamage.closeReason'), value: t('contract.closeReason_DAMAGE_SETTLED') },
    { label: t('closeDamage.doneInstallments'), value: t('closeDamage.doneInstallmentsValue', { n: result.installments_terminated, amount: fmtCurrency(result.outstanding_cancelled) }) },
    { label: t('closeDamage.damagePaid'), value: fmtCurrency(result.damage_paid_total), emphasis: true },
    ...(result.recovery_fee_paid_total > 0 ? [{ label: t('closeDamage.recoveryFeePaid'), value: fmtCurrency(result.recovery_fee_paid_total) }] : []),
    { label: t('closeDamage.capitalOut'), value: fmtCurrency(result.capital_out) },
    { label: t('closeDamage.capitalRecovered'), value: fmtCurrency(result.capital_recovered) },
    { label: t('closeDamage.capitalUnrecovered'), value: fmtCurrency(result.capital_unrecovered), emphasis: result.capital_unrecovered > 0 },
    ...(result.device ? [{
      label: t('closeDamage.device'),
      value: `${result.device.asset_code_display} · ${getBucketLabel(result.device.from_bucket, t)} → ${getBucketLabel(result.device.to_bucket, t)}`,
    }] : []),
    ...(result.blacklist_result ? [{
      label: t('contract.terminateBlacklist.doneLabel'),
      value: t(`contract.terminateBlacklist.result_${result.blacklist_result}`),
      emphasis: result.blacklist_result === 'ADDED',
    }] : []),
  ] : [];
  const mdmText = !mdm || !mdmEnabled ? null
    : mdm.disposition === 'RELEASE_TO_STOCK' ? t('closeDamage.mdmRelease')
      : mdm.disposition == null ? t('closeDamage.mdmNotInMdm')
        : t('closeDamage.mdmUnexpected');

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="34rem" width="100%" ariaLabel={t('closeDamage.title')}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }} data-testid="close-damage-settled">
          <div className="modal-header items-start">
            <ModalSubjectTitle title={t('closeDamage.title')} code={code} to={`/admin/contracts/search/${contract.id}`}>
              {options?.customer && <span>{options.customer.customer_name}</span>}
            </ModalSubjectTitle>
            <button type="button" className="modal-close-btn shrink-0" onClick={handleClose} aria-label="Close">×</button>
          </div>

          {view === 'done' && result ? (
            <ActionDoneView
              headline={t('closeDamage.doneHeadline')}
              contractCode={result.contract_code}
              contractLink={{ to: `/admin/contracts/search/${result.id}`, onNavigate: forceClose }}
              stateTransition={{
                from: t(`contract.state_${summary?.state ?? contract.state}`, { defaultValue: summary?.state ?? contract.state }),
                to: t(`contract.state_${result.state}`, { defaultValue: result.state }),
                fromColor: 'info',
                toColor: 'danger',
              }}
              detailRows={doneRows}
              extras={(mdmText || lost?.status === 'SENT' || lost?.status === 'FAILED') && (
                <div className="flex flex-col gap-2" data-testid="close-damage-mdm">
                  {mdmText && (
                    <IconText className="text-sm text-subtle" startIcon={<Smartphone />}>{mdmText}</IconText>
                  )}
                  {lost?.status === 'SENT' && (
                    <div className="alert alert-info">
                      <Info size={16} />
                      <div className="alert-description text-sm">{t('closeDamage.lostModeSent')}</div>
                    </div>
                  )}
                  {/* lost_mode.error is the system's own English text — never shown. */}
                  {lost?.status === 'FAILED' && (
                    <Alert
                      color="danger"
                      data-testid="close-damage-lost-mode-failed"
                      icon={<XOctagon />}
                      title={t(mdmEnabled ? 'closeDamage.lostModeFailed' : 'closeDamage.lostModeFailedNoMdm')}
                      actions={mdmEnabled && (
                        <Button size="sm" color="danger" onClick={() => { forceClose(); onGoDeviceTab(); }}>
                          {t('closeDamage.goDeviceTab')}
                        </Button>
                      )}
                    />
                  )}
                </div>
              )}
              onClose={forceClose}
            />
          ) : (
            <>
              <div className="modal-content min-w-0 flex flex-col gap-3">
                {!preview ? (
                  previewQuery.isError ? (
                    <div className="alert alert-danger">
                      <XCircle size={16} />
                      <div className="alert-description text-sm">{translateApiErrorNoRaw(previewQuery.error, t)}</div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-sm text-subtle py-6 justify-center">
                      <Loader2 size={16} className="animate-spin" />{t('common.loading')}
                    </div>
                  )
                ) : view === 'what' ? (
                  <>
                    {summary && (
                      <div className="flex flex-col gap-2 text-sm" data-testid="close-damage-what">
                        <div className="font-medium">{t('closeDamage.whatLead')}</div>
                        <ul className="m-0 pl-5 list-disc flex flex-col gap-1.5">
                          {/* ready: the money paid and the capital are roundsBox's, below — said once. */}
                          {!preview.ready && (
                            <li>
                              {t('closeDamage.damagePaidLine', { amount: fmtCurrency(summary.damage_paid_total) })}{' '}
                              {paidBills.map((b, i) => (
                                <span key={b.bill_id}>{i > 0 && ', '}{billLink(b.bill_id, b.bill_code_display)}</span>
                              ))}
                            </li>
                          )}
                          {summary.recovery_fee_paid_total > 0 && (
                            <li>{t('closeDamage.recoveryFeeLine', { amount: fmtCurrency(summary.recovery_fee_paid_total) })}</li>
                          )}
                          <li>
                            <span className="font-medium text-danger-fg">
                              {t('closeDamage.cancelLine', { n: summary.installments_to_terminate, amount: fmtCurrency(summary.outstanding_to_cancel) })}
                            </span>
                          </li>
                          {!preview.ready && (
                            <li>
                              {t('closeDamage.capitalLine', {
                                out: fmtCurrency(summary.capital_out),
                                back: fmtCurrency(summary.capital_recovered),
                                lost: fmtCurrency(summary.capital_unrecovered),
                              })}
                            </li>
                          )}
                          {summary.device && (
                            <li>{t('closeDamage.deviceLine', { code: summary.device.asset_code_display })}</li>
                          )}
                          {mdmEnabled && <li>{t('closeDamage.mdmLine')}</li>}
                          {summary.lost_mode_active && (
                            <li className="font-medium text-warning-fg">{t('closeDamage.lostModeActive')}</li>
                          )}
                          <li><span className="font-medium">{t('closeDamage.endLine')}</span></li>
                        </ul>
                      </div>
                    )}
                    {!preview.ready && blockLines.length > 0 && (
                      <div className="alert alert-warning" data-testid="close-damage-block" data-block-reason={preview.block?.reason}>
                        <AlertTriangle size={16} />
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="alert-title text-sm">{t('closeDamage.blockTitle')}</div>
                          {blockLines.map((l, i) => <div key={i} className="alert-description text-sm">{l}</div>)}
                        </div>
                      </div>
                    )}
                    {roundsBox}
                  </>
                ) : (
                  <>
                    {options && blMode && (
                      <div className={blBad ? 'rounded-md ring-2 ring-danger' : undefined}>
                        <TerminateBlacklistQuestion
                          options={options}
                          mode={blMode}
                          decision={blDecision}
                          onDecision={chooseBl}
                          reasonCode={blReason}
                          onReasonCode={(c) => { setBlReason(c); setBlBad(false); }}
                          note={blNote}
                          onNote={(v) => { setBlNote(v); setBlBad(false); }}
                          disabled={busy}
                        />
                      </div>
                    )}
                    <div className="flex flex-col">
                      <label className="form-label">{t('closeDamage.noteLabel')}</label>
                      <TextArea
                        rows={2}
                        className="w-full"
                        value={note}
                        disabled={busy}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder={t('closeDamage.notePlaceholder')}
                      />
                    </div>
                    <div className="alert alert-danger">
                      <AlertTriangle size={16} />
                      <div className="alert-description text-sm">{t('closeDamage.irreversible')}</div>
                    </div>
                  </>
                )}
              </div>
              <ModalErrorBand message={error} onDismiss={() => setError(null)} />
              <div className="modal-footer">
                {view === 'what' ? (
                  <>
                    {/* Ready to close: the way out says why one would leave — another round is coming. */}
                    {preview?.ready ? (
                      <Button variant="outline" size="sm" onClick={handleClose} data-action="CLOSE_DAMAGE_NEXT_ROUND">
                        {t('closeDamage.hasNextRound')}
                      </Button>
                    ) : (
                      <Button variant="ghost" size="sm" onClick={handleClose}>{t('common.cancel')}</Button>
                    )}
                    <Button
                      color="danger" size="sm" endIcon={<ArrowRight size={14} />}
                      disabled={!preview?.ready || !noNextRound}
                      onClick={() => { setError(null); setView('blacklist'); }}
                      data-action="CLOSE_DAMAGE_NEXT"
                      data-blocked-reason={!preview ? 'loading' : !preview.ready ? (preview.block?.reason ?? 'unavailable') : !noNextRound ? 'next_round_unconfirmed' : undefined}
                    >
                      {t('closeDamage.next')}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="outline" size="sm" startIcon={<ArrowLeft size={14} />} disabled={busy} onClick={() => { setError(null); setView('what'); }}>
                      {t('common.back')}
                    </Button>
                    <Button
                      color="danger" size="sm"
                      disabled={busy || !preview?.ready || !blAnswered || !noNextRound}
                      startIcon={busy ? <Loader2 size={14} className="animate-spin" /> : undefined}
                      onClick={() => { void submit(); }}
                      data-action="CLOSE_DAMAGE_CONFIRM"
                      data-blocked-reason={busy ? 'in_flight' : !blAnswered ? 'blacklist_required' : undefined}
                    >
                      {busy ? t('common.loading') : t('closeDamage.confirm')}
                    </Button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" size="sm" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" size="sm" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}

/** The bills behind the grey fund buttons (§C1/§C2 "info line under the action
 *  row"): the tooltip cannot be clicked, so the codes are links here. */
export interface PendingBillRef { bill_id: number; code: string; remaining: number | null; kind: 'DAMAGE' | 'OPEN' }

export function FundPendingBillsLine({ bills }: { bills: PendingBillRef[] }) {
  const { t } = useTranslation();
  if (bills.length === 0) return null;
  const damage = bills.filter(b => b.kind === 'DAMAGE');
  const open = bills.filter(b => b.kind === 'OPEN');
  const item = (b: PendingBillRef) => (
    <span key={b.bill_id} className="inline-flex items-center gap-1">
      <Link to={`/admin/accounting/bills/${b.bill_id}`} className="text-primary-fg no-underline hover:underline tabular-nums">
        <IconText endIcon={<ExternalLink />}>{b.code}</IconText>
      </Link>
      {b.remaining != null && <span className="tabular-nums">{fmtCurrency(b.remaining)}</span>}
    </span>
  );
  return (
    <div className="flex flex-col gap-0.5 text-xs text-subtle" data-testid="fund-pending-bills">
      {damage.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <Badge size="xs" color="warning">{t('closeDamage.waitingDamageLabel')}</Badge>
          {damage.map(item)}
        </div>
      )}
      {open.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <Badge size="xs" color="default">{t('closeDamage.openBillsLabel')}</Badge>
          {open.map(item)}
        </div>
      )}
    </div>
  );
}
