import { useState, useEffect, useMemo, useCallback, useRef, type ReactNode } from 'react';
import { CallCustomerButton } from '../../voice-call/CustomerCall';
import { useNavigate, useLocation } from 'react-router-dom';
import { contractMenuFrom } from '../../lib/contractMenuPath';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Modal, Input, Select, TextArea, MaskedInput, Badge, Tooltip, PopOver, FormErrorMessage, useSnackbarContext, IconText } from 'tsp-form';
import type { UploadedImage } from 'tsp-form';
import { CheckCircle, XCircle, Pencil, Plus, Trash2, Loader2, ChevronsRight, ChevronDown, ExternalLink, Wrench, ArrowRight, Info, Receipt, Paperclip, MessageSquare, PenLine, AlertTriangle, PackageOpen } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { useBillSettle } from '../../hooks/useBillSettle';
import { useAllowedPaymentMethods, useBranchIsPartner } from '../../hooks/useAllowedPaymentMethods';
import { getRoleLabel } from '../../lib/roleLabel';
import { fmtCurrency } from '../../lib/format';
import { BranchPinInput } from '../../components/BranchPinInput';
import { BranchPaymentAccountField } from '../../components/BranchPaymentAccountField';
import { BankAccountSelect } from '../../components/BankAccountSelect';
import { ColorSwatch } from '../../components/ColorAutocomplete';
import { DateTime } from '../../components/DateTime';
import { SingleImageUploader } from '../../components/SingleImageUploader';
import { useAuth } from '../../contexts/AuthContext';
import { useChatDock } from '../../contexts/ChatDockContext';
import { mimeFromKey } from '../../lib/upload';
import {
  beMediaUploadFromImage,
  CONTRACT_PAYMENT_SLIP_TYPE,
  CONTRACT_PAYMENT_SLIP_SIZES,
  CONTRACT_PAYMENT_SLIP_RESIZE,
} from '../../lib/beMedia';
import { toStoragePath } from '../../lib/mediaPath';

// be-media slip upload spec (replaces the misc-go useUploadSpec hook). Shape
// matches what useUploadSpec returned so the ImageUploader props are unchanged.
const SLIP_SPEC = {
  spec: { sizes: CONTRACT_PAYMENT_SLIP_SIZES } as const,
  resize: CONTRACT_PAYMENT_SLIP_RESIZE.lg,
  sizes: CONTRACT_PAYMENT_SLIP_RESIZE,
} as const;
import { fuzzyScore } from '../../lib/fuzzy';
import { CompleteContractModal } from './CompleteContractModal';
import { LoanAssignModal, LoanReturnModal } from './LoanerModals';
import { DepositDeviceModal, ReturnDepositModal } from './DepositModals';
import { RepairRequestModal } from './RepairRequestModal';
import { AppointmentCreateModal, AppointmentCancelModal, AppointmentSetKindModal, AppointmentSetReminderModal } from './AppointmentModals';
import { TransferBranchModal } from './TransferBranchModal';
import { ActionDoneView, type ActionDoneDetailRow } from './ActionDoneView';
import { VoidStepsList } from './VoidSteps';
import { getBucketLabel } from '../inventory/inventoryUtils';
import { voidStepsOf, type VoidStep } from './voidStepData';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ErrorWayOutLink } from '../../components/ApiErrorAlert';
import { BillDayBlockedNotice } from '../../components/BillDayPreview';
import { useBillDatePreview, useBillDayConfirm } from '../../hooks/useBillDay';
import { billDayDoneRow, type BillDay } from '../../lib/billDay';
import { ContractFeeModal } from './ContractFeeModal';
import { LateFeeCollectModal } from './LateFeeCollectModal';
import { FundChargeBillModal } from './FundChargeBillModal';
import { CloseDamageSettledModal, FundPendingBillsLine, type PendingBillRef } from './CloseDamageSettledModal';
import { PartnerSlipSubmitModal } from './PartnerSlipSubmitModal';
import { RescheduleDueDayModal } from './RescheduleDueDayModal';
import { productName } from './contractUtils';
import { AmendSignedTermsModal } from './AmendSignedTermsModal';
import { PauseContractModal } from './PauseContractModal';
import { ResumeContractModal } from './ResumeContractModal';
import { useContractInvalidate } from './useContractInvalidate';
import { useCompanyFeatures } from '../../hooks/useCompanyFeatures';
import { bindDeniedReasons, blockingReasonText, translateApiError } from '../../lib/apiErrors';
import { ReturnOpenModal } from '../partner-return/ReturnOpenModal';
import { useContractOpenReturn } from '../partner-return/usePartnerReturn';
import { buildSavingSeededPayments, savingApplied, unusedSaving } from './savingAutoFill';
import { SavingRowNote, SavingUnusedWarning, SavingUnusedConfirmDialog } from './SavingAppliedNotice';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useContractPartnerCases } from '../partner-cases/usePartnerCases';
import { ShopCollectDownModal } from './ShopCollectDownModal';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { ContractOccupationRows } from '../../components/occupation/OccupationRows';
import { CounterPayoffGateModal, type CounterPayoffGate } from './CounterPayoffGateModal';

// ── Types ────────────────────────────────────────────────────────────────────

interface ContractForActions {
  id: number;
  code: string;
  code_display: string | null;
  state: string;
  commercial_model: string | null;
  branch_id: number;
  holding_id: number;
  company_id?: number | null;
  customer_id?: number | null;
  model_id: number | null;
  variant_id: number | null;
  device_id: number | null;
  /** The device the contract points at before one is bound (mig 1235). */
  target_asset_id?: number | null;
  /** What the contract was sold as — shown when binding, so staff pick that model. */
  product_display_name?: string | null;
  variant_name?: string | null;
  model_name?: string | null;
  is_used_asset?: boolean;
  target_asset_condition_grade?: string | null;
  outstanding_amount: number | null;
  /** A device deposited at the branch (mig 674); unbinding it can't be undone (mig 1724). */
  is_device_deposited?: boolean;
  late_fee_balance: number | null;
  credit_balance: number | null;
  credit_balance_company: number | null;
  insurance_balance: number | null;
  is_paused: boolean;
  saving_balance: number | null;
  transfer_to_branch_id: number | null;
  paid_installment_count: number | null;
  total_installments: number | null;
  total_paid: number | null;
  agreed_total_financed: number | null;
  installment_amount?: number | null;
  next_due_date?: string | null;
  next_due_amount?: number | null;
}

type ContractAction =
  | 'complete'
  | 'early_payoff'
  | 'terminate'
  | 'cancel'
  | 'void'
  | 'pause'
  | 'resume'
  | 'deposit_device'
  | 'return_deposit'
  | 'unbind_device'
  | 'bind_device'
  | 'loan_assign'
  | 'loan_return'
  | 'device_repair_request'
  | 'transfer_branch'
  | 'transfer_accept'
  | 'transfer_cancel'
  | 'detach_customer'
  | 'settlement_refund'
  | 'appointment_create'
  | 'appointment_cancel'
  | 'appointment_set_kind'
  | 'appointment_set_reminder'
  | 'change_draft_owner'
  | 'saving_deposit'
  | 'void_bill'
  | 'continue_pay'
  | 'pay_installment'
  | 'service_charge'
  | 'late_fee_collect'
  | 'damage_bill_open'
  | 'recovery_fee_bill_open'
  | 'close_damage_settled'
  | 'reschedule_due_day'
  | 'amend_signed_terms'
  | 'expire_draft'
  | 'partner_slip_submit';

// ── Action config ────────────────────────────────────────────────────────────

interface ActionConfig {
  rpc: string;
  color: 'primary' | 'danger' | undefined;
  needsPin: boolean;
  needsNote: boolean;
  needsReason: boolean;
  needsBranch: boolean;
  needsDevice: boolean;
  needsAmount: boolean;
  needsCloseReason: boolean;
  needsNewOwner: boolean;
  successKey: string;
}

// Partial: deposit_device / return_deposit have dedicated modals, not generic
// config (see DepositModals.tsx). Consumers already guard with `config?.`.
const ACTION_CONFIGS: Partial<Record<ContractAction, ActionConfig>> = {
  complete: {
    rpc: 'fn_contract_complete',
    color: 'primary',
    needsPin: true,
    needsNote: true,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: true,
    needsNewOwner: false,
    successKey: 'contract.action_complete_success',
  },
  terminate: {
    rpc: 'fn_contract_terminate',
    color: 'danger',
    needsPin: true,
    needsNote: true,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: true,
    needsNewOwner: false,
    successKey: 'contract.action_terminate_success',
  },
  cancel: {
    rpc: 'fn_contract_cancel',
    color: 'danger',
    needsPin: true,
    needsNote: true,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: true,
    needsNewOwner: false,
    successKey: 'contract.action_cancel_success',
  },
  void: {
    // mig 435: fn_contract_void(p_contract_id, p_reason, p_pin). Resolves the
    // CONTRACT_OPEN bill itself and delegates to fn_bill_cancel. No p_close_reason
    // / p_note anymore — the free-text reason maps to p_reason.
    rpc: 'fn_contract_void',
    color: 'danger',
    needsPin: true,
    needsNote: false,
    needsReason: true,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_void_success',
  },
  // pause / resume are NOT generic note-modals anymore (pause/resume rebuild,
  // migs 722-738). Pause = check→reason+PIN→fn_contract_pause (PauseContractModal).
  // Resume = preview→pick date→fn_contract_resume issues a 4-signature schedule
  // (ResumeContractModal). Neither has an ACTION_CONFIG entry, so the generic
  // ContractActionModal never handles them — see the isPause/isResume routing below.
  // deposit_device / return_deposit are NOT generic note-modals — they have
  // dedicated check→confirm→signing modals (DepositModals.tsx). No ACTION_CONFIG
  // entry, so the generic ContractActionModal never handles them.
  unbind_device: {
    rpc: 'fn_contract_unbind_device',
    color: 'danger',
    needsPin: true,
    needsNote: true,
    needsReason: true,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_unbind_device_success',
  },
  bind_device: {
    rpc: 'fn_contract_bind_device',
    color: 'primary',
    needsPin: false,
    needsNote: true,
    needsReason: false,
    needsBranch: false,
    needsDevice: true,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_bind_device_success',
  },
  transfer_branch: {
    rpc: 'fn_contract_transfer_branch',
    color: undefined,
    needsPin: true,
    needsNote: false,
    needsReason: true,
    needsBranch: true,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_transfer_branch_success',
  },
  detach_customer: {
    rpc: 'fn_contract_detach_customer',
    color: 'danger',
    needsPin: true,
    needsNote: true,
    needsReason: true,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_detach_customer_success',
  },
  // คืนเงินเจรจา (holding refund). Money comes from the holding budget, not the
  // branch drawer — the RPC hard-defaults p_channel=HOLDING_BUDGET, so the FE
  // sends only amount/note/pin (NO channel / bank account). Device must be
  // unbound first (mig 711); the button's is_available already reflects that.
  settlement_refund: {
    rpc: 'fn_bill_holding_refund',
    color: undefined,
    needsPin: true,
    needsNote: true,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: true,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_settlement_refund_success',
  },
  change_draft_owner: {
    rpc: 'fn_contract_change_draft_owner',
    color: undefined,
    needsPin: true,
    needsNote: true,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: true,
    successKey: 'contract.action_change_draft_owner_success',
  },
  saving_deposit: {
    rpc: '', // handled by SavingDepositModal
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_saving_deposit_success',
  },
  early_payoff: {
    rpc: '', // multi-step, handled by EarlyPayoffModal
    color: 'primary',
    needsPin: true,
    needsNote: true,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_early_payoff_success',
  },
  transfer_accept: {
    rpc: 'fn_contract_transfer_accept',
    color: 'primary',
    needsPin: true,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_transfer_accept_success',
  },
  transfer_cancel: {
    rpc: 'fn_contract_transfer_cancel',
    color: 'danger',
    needsPin: false,
    needsNote: false,
    needsReason: true,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_transfer_cancel_success',
  },
  // void_bill / continue_pay have their own windows (VoidBillModal → fn_bill_cancel,
  // PendingPaymentModal → bill settle); no generic config.
  pay_installment: {
    rpc: '', // handled by PayInstallmentModal
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_pay_installment_success',
  },
  service_charge: {
    rpc: '', // handled by ContractFeeModal (multi-step cart)
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contractFee.done',
  },
  late_fee_collect: {
    rpc: '', // handled by LateFeeCollectModal (single atomic fn_bill_late_fee_collect)
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'lateFee.done',
  },
  // mig 2004a/2005: close a fund contract by damage compensation — own 2-step window.
  close_damage_settled: {
    rpc: '', // handled by CloseDamageSettledModal (preview → blacklist → fn_contract_close_damage_settled)
    color: 'danger',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'closeDamage.doneHeadline',
  },
  partner_slip_submit: {
    rpc: '', // handled by PartnerSlipSubmitModal (upload → fn_media_attach → fn_partner_slip_submit)
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'partnerSlip.donePending',
  },
  amend_signed_terms: {
    rpc: '', // handled by AmendSignedTermsModal (preview + commit in one RPC)
    color: 'primary',
    successKey: 'amendTerms.done',
    needsPin: false, // PIN is driven by evaluator pin_required, handled inside the modal
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
  },
  reschedule_due_day: {
    rpc: '', // handled by RescheduleDueDayModal (options view + fn_contract_reschedule_due_day)
    color: 'primary',
    needsPin: false, // PIN is driven by evaluator pin_required, handled inside the modal
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'reschedule.done',
  },
  // Expire a DRAFT immediately (DRAFT → EXPIRED), so junk drafts drop off the
  // worklist without waiting for the nightly cron. PIN required (both BM + BS
  // get pin_required from the evaluator). Note optional — logged to state log.
  expire_draft: {
    rpc: 'fn_contract_expire_draft',
    color: 'danger',
    needsPin: true,
    needsNote: true,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_expire_draft_success',
  },
  loan_assign: {
    rpc: '', // handled by LoanAssignModal (check → sign → seal)
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'loaner.assign_success',
  },
  loan_return: {
    rpc: '', // handled by LoanReturnModal (check → sign → seal)
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'loaner.return_success',
  },
  device_repair_request: {
    rpc: '', // handled by RepairRequestModal
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_device_repair_request_success',
  },
  appointment_create: {
    rpc: '', // handled by AppointmentCreateModal
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_appointment_create_success',
  },
  appointment_cancel: {
    rpc: '', // handled by AppointmentCancelModal
    color: 'danger',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.action_appointment_cancel_success',
  },
  appointment_set_kind: {
    rpc: '', // handled by AppointmentSetKindModal
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'contract.appointmentKind.doneTitle',
  },
  appointment_set_reminder: {
    rpc: '', // handled by AppointmentSetReminderModal
    color: 'primary',
    needsPin: false,
    needsNote: false,
    needsReason: false,
    needsBranch: false,
    needsDevice: false,
    needsAmount: false,
    needsCloseReason: false,
    needsNewOwner: false,
    successKey: 'appointmentReminder.doneTitle',
  },
};

const CLOSE_REASON_VALUES: Record<string, string[]> = {
  complete: ['NORMAL'],
  terminate: ['TERMINATED'],
  cancel: ['CUSTOMER_CANCEL', 'STAFF_CANCEL'],
  void: ['VOIDED'],
};

const closeReasonOptions = (action: string | undefined, t: ReturnType<typeof useTranslation>['t']) =>
  (CLOSE_REASON_VALUES[action ?? ''] ?? []).map(v => ({ value: v, label: t(`contract.closeReason_${v}`) }));

const REFUND_CHANNEL_VALUES = ['CASH', 'TRANSFER'] as const;

// The error codes that mean "this shop contract ends only through a device-return
// document" (146 §0). Two of them, because a payment request that is already PAID
// / submitted / in a payout round answers its own older code first.
const RETURN_LOCK_CODES: ReadonlySet<string> = new Set([
  'PARTNER.STATE.USE_RETURN_DOCUMENT',
  'PARTNER.STATE.ALREADY_PAID_TO_BRANCH',
]);

// ── Action Buttons ───────────────────────────────────────────────────────────

interface BackendContractAction {
  action_code: string;
  category: string;
  rpc_name: string;
  is_available: boolean;
  blocking_reason: string | null;
  // Facts behind the reason. mig 1250/1254 fill it for `partner_settlement_locked`
  // with `{code, settlement_code, settlement_status, …}` — `code` is the very
  // error the RPC would answer, so the button and the failed call say the same
  // sentence. Null on every reason that ships no facts.
  blocking_params?: Record<string, unknown> | null;
  require_pin: boolean;
  // mig 600: per-user permission + per-user PIN requirement. Present on every action.
  // Legacy actions (no required_permission) always come back is_permitted=true.
  is_permitted: boolean;
  pin_required: boolean;
  sort_order: number;
  target_state: string | null;
  creates_bill: boolean;
}

interface ContractActionsResponse {
  contract_id: number;
  state: string;
  is_paused: boolean;
  device_bound: boolean;
  device_bucket: string | null;
  has_pending_transfer: boolean;
  has_loaner: boolean;
  branch_type: string;
  actions: BackendContractAction[];
}

// FE local action code → backend action_code (only those with existing FE modals/handlers)
const FE_TO_BACKEND_ACTION: Record<ContractAction, string> = {
  complete: 'COMPLETE_CONTRACT',
  early_payoff: 'EARLY_PAYOFF',
  terminate: 'TERMINATE_CONTRACT',
  cancel: 'CANCEL_CONTRACT',
  void: 'VOID_CONTRACT',
  pause: 'PAUSE_CONTRACT',
  resume: 'RESUME_CONTRACT',
  appointment_create: 'APPOINTMENT_CREATE',
  appointment_cancel: 'APPOINTMENT_CANCEL',
  appointment_set_kind: 'APPOINTMENT_SET_KIND',
  appointment_set_reminder: 'APPOINTMENT_SET_REMINDER',
  deposit_device: 'CUSTOMER_DEPOSIT_DEVICE',
  return_deposit: 'RETURN_DEPOSIT',
  unbind_device: 'UNBIND_DEVICE',
  bind_device: 'BIND_DEVICE',
  loan_assign: 'LOAN_ASSIGN',
  loan_return: 'LOAN_RETURN',
  device_repair_request: 'DEVICE_REPAIR_REQUEST',
  transfer_branch: 'TRANSFER_BRANCH',
  transfer_accept: 'TRANSFER_ACCEPT',
  transfer_cancel: 'TRANSFER_CANCEL',
  detach_customer: 'DETACH_CUSTOMER',
  settlement_refund: 'HOLDING_REFUND',
  change_draft_owner: 'CHANGE_DRAFT_OWNER',
  saving_deposit: 'SAVING_DEPOSIT',
  void_bill: '',           // no backend equivalent — keep FE-only behavior
  continue_pay: 'PAY_OPEN_BILL',
  pay_installment: 'PAY_INSTALLMENT',
  service_charge: 'SERVICE_CHARGE',
  late_fee_collect: 'LATE_FEE_COLLECT',
  // mig 1997/1998: fund contract charge bills — one window, the button fixes the charge type
  damage_bill_open: 'DAMAGE_BILL_OPEN',
  recovery_fee_bill_open: 'RECOVERY_FEE_BILL_OPEN',
  // mig 2004a: close a fund contract by damage compensation
  close_damage_settled: 'CLOSE_DAMAGE_SETTLED',
  reschedule_due_day: 'RESCHEDULE_DUE_DAY',
  amend_signed_terms: 'AMEND_SIGNED_TERMS',
  expire_draft: 'EXPIRE_DRAFT',
  partner_slip_submit: 'PARTNER_SLIP_SUBMIT',
};

const BACKEND_TO_FE_ACTION: Record<string, ContractAction> = {
  ...Object.entries(FE_TO_BACKEND_ACTION)
    .filter(([, b]) => b)
    .reduce((acc, [fe, be]) => ({ ...acc, [be]: fe as ContractAction }), {}),
  // mig 1673: the down payment is a field of the same amend window (owner: "ใช้ปุ่มเดิม +
  // ช่องเงินดาวน์"). A shop manager holds only this action, so it opens that window too.
  ADJUST_DOWN_PAYMENT: 'amend_signed_terms',
};

const CATEGORY_ORDER: string[] = [
  'PAYMENT', 'FEE', 'BILLING', 'WALLET',
  'DEVICE', 'LIFECYCLE', 'CUSTOMER',
];

// Curated set of actions that belong in the contract-detail right-panel footer.
// Excluded actions live in: wizard (draft/setup), customer panel (profile edits),
// inventory (post-terminal device handoffs), or admin pages (approvals/edge cases).
// See .claude/contract-actions-allowlist.md
const FOOTER_ACTION_ALLOWLIST: ReadonlySet<string> = new Set([
  // LIFECYCLE
  'PAUSE_CONTRACT', 'RESUME_CONTRACT',
  'COMPLETE_CONTRACT', 'TERMINATE_CONTRACT', 'VOID_CONTRACT',
  'EXPIRE_DRAFT',
  'TRANSFER_BRANCH', 'TRANSFER_ACCEPT', 'TRANSFER_CANCEL',
  'RESCHEDULE_DUE_DAY', 'AMEND_SIGNED_TERMS', 'ADJUST_DOWN_PAYMENT',
  'APPOINTMENT_CREATE', 'APPOINTMENT_CANCEL', 'APPOINTMENT_SET_KIND', 'APPOINTMENT_SET_REMINDER',
  'HOLDING_REFUND',
  'UPDATE_DELIVERY', 'ADD_NOTE',
  // PAYMENT
  'PAY_INSTALLMENT', 'EARLY_PAYOFF',
  // mig 1827: a deal-partner shop sends the customer's slip to the fund
  'PARTNER_SLIP_SUBMIT',
  // BILLING
  'ADD_ADDON',
  // WALLET
  'SAVING_DEPOSIT', 'SAVING_CASHOUT',
  'INSURANCE_TOPUP', 'INSURANCE_DEDUCT', 'INSURANCE_CASHOUT', 'APPLY_INSURANCE',
  'CREDIT_CASHOUT',
  // FEE
  'LATE_FEE_COLLECT', 'SERVICE_CHARGE', 'SAVING_DEDUCT',
  // mig 1997/1998: fund contracts only (the evaluator hides them elsewhere)
  'DAMAGE_BILL_OPEN', 'RECOVERY_FEE_BILL_OPEN',
  // mig 2004a: LIFECYCLE, fund contracts only (hidden_actions elsewhere)
  'CLOSE_DAMAGE_SETTLED',
  // DEVICE
  'BIND_DEVICE', 'UNBIND_DEVICE', 'SWAP_DEVICE', 'SWAP_DEVICE_COMPANY',
  'CUSTOMER_DEPOSIT_DEVICE', 'RETURN_DEPOSIT',
  'REPOSSESS', 'LOAN_ASSIGN', 'LOAN_RETURN', 'DEVICE_REPAIR_REQUEST',
  // CUSTOMER (contract-scoped only)
  'ADD_CO_LESSEE', 'REMOVE_CO_LESSEE', 'REMOVE_CO_LESSEE_COMPANY',
  'ATTACH_CUSTOMER', 'DETACH_CUSTOMER', 'SWAP_PRIMARY_CUSTOMER',
]);

// Per-action placement override.
//   "elsewhere" → action is implemented somewhere else in the UI; hide from footer by default,
//                  but reveal under the "Show hidden" dev toggle with a link icon + tooltip.
//   "not_wired" → no FE handler yet; keep visible (so devs see it) with a wrench icon + tooltip.
// Anything not listed renders as a normal footer action.
type ActionPlacement =
  | { kind: 'elsewhere'; where: string }
  | { kind: 'not_wired' };

// Override the backend `category` for popover grouping. Backend tags some
// wallet-flavored actions as FEE (e.g. SAVING_DEDUCT); we want them visually
// grouped with the rest of the wallet actions. ADD_NOTE is tagged CUSTOMER
// upstream but writes a contract-level note, so it sits with LIFECYCLE.
const CATEGORY_OVERRIDE: Record<string, string> = {
  SAVING_DEDUCT: 'WALLET',
  ADD_NOTE: 'LIFECYCLE',
};

// Maps `elsewhere` actions to the tab they live in, so a footer click can navigate there
const ELSEWHERE_TAB: Record<string, 'overview' | 'device' | 'notes' | 'customers' | 'money'> = {
  UPDATE_DELIVERY: 'overview',
  ADD_ADDON: 'money',
  SAVING_DEPOSIT: 'money',
  SAVING_CASHOUT: 'money',
  SAVING_DEDUCT: 'money',
  CREDIT_CASHOUT: 'money',
  INSURANCE_TOPUP: 'money',
  INSURANCE_DEDUCT: 'money',
  INSURANCE_CASHOUT: 'money',
  APPLY_INSURANCE: 'money',
  ADD_NOTE: 'notes',
  ATTACH_CUSTOMER: 'customers',
  DETACH_CUSTOMER: 'customers',
  SWAP_PRIMARY_CUSTOMER: 'customers',
  ADD_CO_LESSEE: 'customers',
  REMOVE_CO_LESSEE: 'customers',
  REMOVE_CO_LESSEE_COMPANY: 'customers',
  BIND_DEVICE: 'device',
  UNBIND_DEVICE: 'device',
  SWAP_DEVICE: 'device',
  SWAP_DEVICE_COMPANY: 'device',
  CUSTOMER_DEPOSIT_DEVICE: 'device',
  RETURN_DEPOSIT: 'device',
  LOAN_ASSIGN: 'device',
  LOAN_RETURN: 'device',
  DEVICE_REPAIR_REQUEST: 'device',
};

// Money-tab actions that live in a specific sub-section. Without this the Money
// tab opens on Installments and the user has to find the right sub-tab. Wallet
// actions are omitted deliberately — WalletsTab is the Money tab's own landing
// concern and already handled by the `where` label.
const ELSEWHERE_MONEY_SECTION: Record<string, 'installments' | 'txns' | 'wallets' | 'bills'> = {
  ADD_ADDON: 'bills',
  SAVING_DEPOSIT: 'wallets',
  SAVING_CASHOUT: 'wallets',
  SAVING_DEDUCT: 'wallets',
  CREDIT_CASHOUT: 'wallets',
  INSURANCE_TOPUP: 'wallets',
  INSURANCE_DEDUCT: 'wallets',
  INSURANCE_CASHOUT: 'wallets',
  APPLY_INSURANCE: 'wallets',
};

const ACTION_PLACEMENT: Record<string, ActionPlacement> = {
  // Wallet ops live in the Wallets tab
  SAVING_DEPOSIT:    { kind: 'elsewhere', where: 'Wallets tab → Saving' },
  SAVING_CASHOUT:    { kind: 'elsewhere', where: 'Wallets tab → Saving' },
  SAVING_DEDUCT:     { kind: 'elsewhere', where: 'Wallets tab → Saving' },
  CREDIT_CASHOUT:    { kind: 'elsewhere', where: 'Wallets tab → Credit' },
  INSURANCE_TOPUP:   { kind: 'elsewhere', where: 'Wallets tab → Insurance' },
  INSURANCE_DEDUCT:  { kind: 'elsewhere', where: 'Wallets tab → Insurance' },
  INSURANCE_CASHOUT: { kind: 'elsewhere', where: 'Wallets tab → Insurance' },
  APPLY_INSURANCE:   { kind: 'elsewhere', where: 'Wallets tab → Insurance' },
  // Add-on cart lives in the Money tab → Bills (it creates a bill, so it sits
  // with the bill list it produces)
  ADD_ADDON:         { kind: 'elsewhere', where: 'Money tab → Bills' },
  // Note composer lives in the Notes tab
  ADD_NOTE:          { kind: 'elsewhere', where: 'Notes tab' },
  // Contract-customer ops live in the Customers tab
  ATTACH_CUSTOMER:   { kind: 'elsewhere', where: 'Customers tab' },
  DETACH_CUSTOMER:   { kind: 'elsewhere', where: 'Customers tab' },
  SWAP_PRIMARY_CUSTOMER: { kind: 'elsewhere', where: 'Customers tab' },
  ADD_CO_LESSEE:     { kind: 'elsewhere', where: 'Customers tab' },
  REMOVE_CO_LESSEE:  { kind: 'elsewhere', where: 'Customers tab' },
  REMOVE_CO_LESSEE_COMPANY: { kind: 'elsewhere', where: 'Customers tab' },
  // Delivery edit lives in the Overview tab → Shipping section
  UPDATE_DELIVERY:       { kind: 'elsewhere', where: 'Overview tab → Shipping' },
  // Device ops live in the Device tab
  BIND_DEVICE:           { kind: 'elsewhere', where: 'Device tab' },
  UNBIND_DEVICE:         { kind: 'elsewhere', where: 'Device tab' },
  SWAP_DEVICE:           { kind: 'elsewhere', where: 'Device tab' },
  SWAP_DEVICE_COMPANY:   { kind: 'elsewhere', where: 'Device tab' },
  CUSTOMER_DEPOSIT_DEVICE: { kind: 'elsewhere', where: 'Device tab' },
  RETURN_DEPOSIT:        { kind: 'elsewhere', where: 'Device tab' },
  LOAN_ASSIGN:           { kind: 'elsewhere', where: 'Device tab' },
  LOAN_RETURN:           { kind: 'elsewhere', where: 'Device tab' },
  DEVICE_REPAIR_REQUEST: { kind: 'elsewhere', where: 'Device tab' },
};

// States where the wizard owns the user flow — footer just shows "Continue draft"
const WIZARD_STATES: ReadonlySet<string> = new Set(['DRAFT', 'SAVING', 'PENDING_APPROVAL']);

// States where the curated grid is shown
const ACTION_GRID_STATES: ReadonlySet<string> = new Set([
  'ACTIVE', 'WAIT_LEGAL_PROCESS', 'ON_LEGAL_PROCESS',
  'COMPLETED', 'TERMINATED', 'VOIDED', 'CANCELLED',
]);

// Up to 5 actions to surface inline as primary buttons. Picks per state are
// the ones staff click 95% of the time. Anything not in this list goes into
// the "More actions" PopOver.
function getPrimaryActionCodes(contract: ContractForActions): string[] {
  const { state, is_paused, transfer_to_branch_id } = contract;

  if (state !== 'ACTIVE' && state !== 'WAIT_LEGAL_PROCESS' && state !== 'ON_LEGAL_PROCESS') {
    return [];
  }

  const codes: string[] = [];

  if (transfer_to_branch_id) {
    codes.push('TRANSFER_ACCEPT', 'TRANSFER_CANCEL');
  }

  if (is_paused) {
    codes.push('RESUME_CONTRACT');
  }

  // Reschedule due day — only usable in the first 5 days post-activate with zero
  // payments. Hidden until the backend says available (HIDE_UNTIL_AVAILABLE_PRIMARY),
  // so it surfaces as a quick action exactly in that window and never as a
  // perpetually-disabled button on every ACTIVE contract.
  codes.push('RESCHEDULE_DUE_DAY');

  // Always offer PAY_INSTALLMENT — customer can pay any time, even before due date
  codes.push('PAY_INSTALLMENT');

  // A deal-partner shop cannot take an instalment (mig 1825) but can send the
  // customer's slip to the fund (mig 1827) — the same spot in its footer.
  codes.push('PARTNER_SLIP_SUBMIT');

  // A late fee still to bill: next to paying, not two clicks deep in "เพิ่มเติม" →
  // ค่าธรรมเนียม, where staff ending a contract could not find it (REQUEST 2026-11-09
  // late_fee_button_from_terminate_block). Hidden until the backend offers it.
  codes.push('LATE_FEE_COLLECT');

  codes.push('EARLY_PAYOFF');

  // Complete surfaces as a primary only when the backend says it's completable
  // (outstanding cleared etc.) — filtered by is_available at render, so it never
  // shows as a perpetually-disabled button on every ACTIVE contract.
  codes.push('COMPLETE_CONTRACT');

  // The cap of 5 is applied after the hidden-until-available ones drop out, so a
  // hidden code never takes a visible one's place.
  return codes;
}

// Primaries normally show even when unavailable (disabled + tooltip). These ones
// hide entirely until available, so they don't clutter the footer with a
// disabled button that only makes sense in a specific end-state.
const HIDE_UNTIL_AVAILABLE_PRIMARY: ReadonlySet<string> = new Set(['COMPLETE_CONTRACT', 'RESCHEDULE_DUE_DAY', 'LATE_FEE_COLLECT']);

const CATEGORY_LABEL_KEY: Record<string, string> = {
  LIFECYCLE: 'contract.actionCategory.lifecycle',
  PAYMENT: 'contract.actionCategory.payment',
  BILLING: 'contract.actionCategory.billing',
  WALLET: 'contract.actionCategory.wallet',
  FEE: 'contract.actionCategory.fee',
  DEVICE: 'contract.actionCategory.device',
  CUSTOMER: 'contract.actionCategory.customer',
  APPROVAL: 'contract.actionCategory.approval',
  DOCUMENT: 'contract.actionCategory.document',
};

export function ContractActionButtons({ contract, onRefresh, requestedAction, onRequestedActionConsumed, onNavigateTab }: {
  contract: ContractForActions;
  onRefresh: () => void;
  requestedAction?: ContractAction | null;
  onRequestedActionConsumed?: () => void;
  onNavigateTab?: (
    tab: 'overview' | 'device' | 'notes' | 'customers' | 'money' | 'signing',
    /** Money sub-section to open, for actions that live in one (e.g. ADD_ADDON → bills). */
    moneySection?: 'installments' | 'txns' | 'wallets' | 'bills',
  ) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { hasPermission } = useMyPermissions();
  const { openChat } = useChatDock();
  const { isDealPartner } = useAuth();
  const [activeAction, setActiveAction] = useState<ContractAction | null>(null);
  const { addSnackbar } = useSnackbarContext();

  useEffect(() => {
    if (requestedAction) {
      setActiveAction(requestedAction);
      onRequestedActionConsumed?.();
    }
  }, [requestedAction, onRequestedActionConsumed]);

  const { data: actionsResp } = useQuery({
    queryKey: ['contract-actions', contract.id],
    queryFn: () => apiClient.rpc<ContractActionsResponse>('fn_contract_available_actions', {
      p_contract_id: contract.id,
    }),
    staleTime: 30 * 1000,
  });

  // mig 1623: terminate is pressable while a "do this first" blocker remains;
  // the close flow says which one before asking for the PIN.
  const terminateAction = actionsResp?.actions?.find(a => a.action_code === 'TERMINATE_CONTRACT');
  const terminateBlocker = terminateAction?.is_available && terminateAction.blocking_reason
    ? { reason: terminateAction.blocking_reason, params: terminateAction.blocking_params ?? null }
    : null;

  // An active deal-partner contract ends only through a device-return document
  // (146 §0). The evaluator says so itself: cancel / terminate / unbind / the
  // open bill's void all come back blocked, with `blocking_params.code` naming
  // the very error the RPC would answer. So the footer reads that code rather
  // than second-guessing branch type or settlement status — a contract the
  // backend has not locked keeps its ordinary buttons.
  //
  // Two codes mean the same thing here. `USE_RETURN_DOCUMENT` is the one mig
  // 1273 added, but a payment request that is PAID / CLOSE_SUBMITTED / in a
  // payout round still answers its own older code first (measured on DEV
  // 2026-09-18, contract 96817: `ALREADY_PAID_TO_BRANCH`). Both leave the shop
  // with exactly one way out, so both raise the same button.
  //
  // The older code is not state-aware — it fires on a PAID request whatever the
  // contract is doing — while a return document can only be opened on an ACTIVE
  // contract (146 §5). So the state is checked here as well; on a contract that
  // already ended, the locked buttons simply read as locked.
  const returnLock = contract.state === 'ACTIVE'
    ? (actionsResp?.actions ?? [])
      .map(a => a.blocking_params)
      .find((p): p is Record<string, unknown> =>
        !!p && RETURN_LOCK_CODES.has((p as { code?: unknown }).code as string))
    : undefined;
  // A document already open — the button points at it instead of opening a
  // second one (the backend would answer RETURN_ALREADY_OPEN).
  //
  // The lock names it only when the newer code is the one that came back; the
  // older `ALREADY_PAID_TO_BRANCH` ships settlement facts and nothing about a
  // return (measured on DEV with PR-2609-000002-2 open against contract 96817).
  // So the document is looked up directly whenever the footer is locked — one
  // small read, and only while this contract is locked at all.
  const { openReturn } = useContractOpenReturn(contract.id, !!returnLock);
  const lockedReturnId = typeof returnLock?.return_id === 'number'
    ? returnLock.return_id
    : openReturn?.return_id ?? null;
  const lockedReturnCode = typeof returnLock?.return_code === 'string'
    ? returnLock.return_code
    : openReturn?.return_code ?? null;
  const [returnOpenModal, setReturnOpenModal] = useState(false);

  const goToReturn = (returnId: number) => navigate(
    isDealPartner ? `/admin/contracts/returns/${returnId}` : `/admin/partner-returns/${returnId}`,
  );

  const isWizardState = WIZARD_STATES.has(contract.state);
  // An approved shop contract waits for its opening bill — the down payment the
  // shop collects. The opening screen is the same one the draft was built on, so
  // the button leads there; it shows only when the backend says the bill can be
  // opened now (and stays hidden until the actions have loaded).
  const openBillAction = (actionsResp?.actions ?? []).find(a => a.action_code === 'OPEN_CONTRACT_BILL');
  // The contract stays "approved" after its approval runs out, and the backend
  // still offers the bill — so the request's own outcome is checked too. An
  // expired one has a different next step (withdraw and submit again), shown
  // on its approval card. Shop only — staff screens are left as they were.
  // TEMPORARY: the backend should refuse the bill itself once the approval has
  // expired (NOTICE 2026-10-06 partner_shop_expired_approval… §1). Remove this
  // check, the badge override in ContractDetailPanel and the hidden rows in
  // PendingPaymentPage when it does.
  const approvalCase = useContractPartnerCases(contract.id, isDealPartner && contract.state === 'APPROVED');
  const approvalExpired = isDealPartner && approvalCase.latest?.outcome === 'EXPIRED';
  // A shop collects in a dialog, on the contract; staff keep the opening screen.
  const [collectDownOpen, setCollectDownOpen] = useState(false);
  const refreshAfterCollect = useContractInvalidate(contract.id);
  const canCollectDown = contract.state === 'APPROVED'
    && !approvalCase.isLoading && !approvalExpired
    && !!openBillAction?.is_available && openBillAction.is_permitted !== false;
  // Paying the opening bill is offered by the backend (PAY_OPEN_BILL) — also on a
  // contract already awaiting signature whose bill was left part-paid.
  const payOpenBillAction = (actionsResp?.actions ?? []).find(a => a.action_code === 'PAY_OPEN_BILL');
  const isPendingPayment = contract.state === 'PENDING_PAYMENT'
    || (contract.state === 'PENDING_PAYMENT_AND_SIGN' && !!payOpenBillAction?.is_available && payOpenBillAction.is_permitted !== false);
  // Awaiting the customer signature (paid, or paid-and-awaiting). The only action
  // is to go sign, which lives in the Signing tab — surface a button so the footer
  // isn't empty here.
  const isPendingSign = contract.state === 'PENDING_SIGN' || contract.state === 'PENDING_PAYMENT_AND_SIGN';
  const showActionGrid = ACTION_GRID_STATES.has(contract.state);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);

  // Its own flag, not activeAction 'cancel' + state SAVING: the contract leaves SAVING
  // when the cancel lands, and the window must stay up to show its done step.
  const [cancelSavingOpen, setCancelSavingOpen] = useState(false);
  const isCancelSaving = cancelSavingOpen;
  const isEarlyPayoff = activeAction === 'early_payoff';
  // The discount the payoff window starts on when the pay window's payoff gate
  // sent the staff there (mig 1950); null = the window's own figure.
  const [payoffPrefill, setPayoffPrefill] = useState<number | null>(null);
  const isSavingDeposit = activeAction === 'saving_deposit';
  const isContinuePay = activeAction === 'continue_pay';
  const isVoidBill = activeAction === 'void_bill';
  const isPayInstallment = activeAction === 'pay_installment';
  const isComplete = activeAction === 'complete';
  const isTerminate = activeAction === 'terminate';
  const isLoanAssign = activeAction === 'loan_assign';
  const isLoanReturn = activeAction === 'loan_return';
  const isRepairRequest = activeAction === 'device_repair_request';
  const isAppointmentCreate = activeAction === 'appointment_create';
  const isAppointmentCancel = activeAction === 'appointment_cancel';
  const isAppointmentSetKind = activeAction === 'appointment_set_kind';
  const isAppointmentSetReminder = activeAction === 'appointment_set_reminder';
  const isTransferBranch = activeAction === 'transfer_branch';
  const isServiceCharge = activeAction === 'service_charge';
  const isLateFeeCollect = activeAction === 'late_fee_collect';
  const fundChargeType = activeAction === 'damage_bill_open' ? 'DAMAGE_COMPENSATION' as const
    : activeAction === 'recovery_fee_bill_open' ? 'ASSET_RECOVERY_FEE' as const
    : null;
  const isCloseDamage = activeAction === 'close_damage_settled';
  const isReschedule = activeAction === 'reschedule_due_day';
  const isAmendTerms = activeAction === 'amend_signed_terms';
  const isDepositDevice = activeAction === 'deposit_device';
  const isReturnDeposit = activeAction === 'return_deposit';
  const isPause = activeAction === 'pause';
  const isResume = activeAction === 'resume';
  const isPartnerSlip = activeAction === 'partner_slip_submit';

  // pin_required is per-user (BM=true, HQ=false) — read it off the evaluator
  // response for this specific action, never hard-code it.
  const reschedulePinRequired = (actionsResp?.actions ?? [])
    .find(a => a.action_code === 'RESCHEDULE_DUE_DAY')?.pin_required ?? true;
  const completePinRequired = (actionsResp?.actions ?? [])
    .find(a => a.action_code === 'COMPLETE_CONTRACT')?.pin_required ?? true;
  const terminatePinRequired = (actionsResp?.actions ?? [])
    .find(a => a.action_code === 'TERMINATE_CONTRACT')?.pin_required ?? true;
  const amendAction = (actionsResp?.actions ?? []).find(a => a.action_code === 'AMEND_SIGNED_TERMS');
  const amendPinRequired = amendAction?.pin_required ?? true;
  // The amend window's two halves (mig 1673): each opens on its own action, never on role.
  const downAction = (actionsResp?.actions ?? []).find(a => a.action_code === 'ADJUST_DOWN_PAYMENT');
  const amendTermsEditable = !!amendAction && amendAction.is_permitted !== false && amendAction.is_available;
  const downEditable = !!downAction && downAction.is_permitted !== false && downAction.is_available;
  // One entry button: when the user holds both, the down payment rides on the amend button.
  const downMerged = !!amendAction && amendAction.is_permitted !== false;

  const handleSuccess = (msgKey: string, override?: ReactNode) => {
    setActiveAction(null);
    onRefresh();
    queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
    // The Pending Pay & Sign list shows what each opening bill still owes.
    queryClient.invalidateQueries({ queryKey: ['pending-payment-open-bills'] });
    addSnackbar({
      message: override ?? (
        <div className="alert alert-success">
          <CheckCircle size={16} />
          <span>{t(msgKey)}</span>
        </div>
      ),
    });
  };

  const handleBackendAction = (action: BackendContractAction) => {
    // Routed-elsewhere actions: jump to their destination tab instead of opening a modal
    const placement = ACTION_PLACEMENT[action.action_code];
    if (placement?.kind === 'elsewhere') {
      const target = ELSEWHERE_TAB[action.action_code];
      if (target) {
        onNavigateTab?.(target, ELSEWHERE_MONEY_SECTION[action.action_code]);
        return;
      }
    }
    const feAction = BACKEND_TO_FE_ACTION[action.action_code];
    if (feAction) {
      setActiveAction(feAction);
      return;
    }
    // No FE modal yet — surface a friendly notice with the action context
    const label = t(action.action_code, { ns: 'contractActions', defaultValue: action.action_code });
    addSnackbar({
      message: (
        <div className="alert alert-info">
          <span>
            {label} — {t('contract.actionNotImplemented', { defaultValue: 'ยังไม่ได้เชื่อมในหน้านี้' })}
          </span>
        </div>
      ),
    });
  };

  // Filter to curated allowlist, hide permission-denied. mig 600: also hide any
  // action the logged-in user isn't permitted to run (is_permitted=false) — legacy
  // actions with no required_permission always report is_permitted=true, so this
  // only affects permission-bound actions like RESCHEDULE_DUE_DAY.
  const allowedActions = (actionsResp?.actions ?? [])
    .filter(a => FOOTER_ACTION_ALLOWLIST.has(a.action_code))
    .filter(a => a.blocking_reason !== 'permission_denied')
    .filter(a => a.is_permitted !== false)
    // The device swap exists only on deal-partner contracts; elsewhere the
    // backend lists it blocked as branch_type_not_match.
    .filter(a => !(a.action_code.startsWith('SWAP_DEVICE') && a.blocking_reason === 'branch_type_not_match'))
    // mig 1673: one button for the amend window — the down payment action shows on its own
    // only for someone who cannot amend the instalments (a shop manager).
    .filter(a => !(a.action_code === 'ADJUST_DOWN_PAYMENT' && downMerged))
    // mig 1827: the slip button shows only when it can be used (both flags true).
    .filter(a => a.action_code !== 'PARTNER_SLIP_SUBMIT' || a.is_available)
    // Buttons this document replaced: showing a dead "cancel contract" beside
    // "return the device" only asks the user to try the wrong one first. The
    // reason still reaches them — it is the sentence on the return button.
    .filter(a => !returnLock
      || !RETURN_LOCK_CODES.has(
        (a.blocking_params as { code?: unknown } | null | undefined)?.code as string))
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order);

  // §C1/§C2: the grey fund buttons only have a tooltip, which cannot be clicked —
  // the bills they wait on are listed under the action row as links.
  const pendingFundBills: PendingBillRef[] = (() => {
    const out = new Map<number, PendingBillRef>();
    const add = (b: unknown, kind: PendingBillRef['kind']) => {
      const r = b as { bill_id?: unknown; bill_code_display?: unknown; code?: unknown; remaining?: unknown } | null;
      if (!r || typeof r.bill_id !== 'number') return;
      const code = typeof r.bill_code_display === 'string' ? r.bill_code_display : typeof r.code === 'string' ? r.code : null;
      if (!code) return;
      if (out.get(r.bill_id)?.kind === 'DAMAGE') return;
      out.set(r.bill_id, { bill_id: r.bill_id, code, remaining: typeof r.remaining === 'number' ? r.remaining : null, kind });
    };
    for (const a of allowedActions) {
      const p = a.blocking_params ?? {};
      if (a.action_code === 'CLOSE_DAMAGE_SETTLED') {
        if (a.blocking_reason === 'damage_not_paid' && Array.isArray(p.open_damage_bills)) p.open_damage_bills.forEach(b => add(b, 'DAMAGE'));
        if (a.blocking_reason === 'open_bills_pending' && Array.isArray(p.open_bills)) p.open_bills.forEach(b => add(b, 'OPEN'));
      }
      if ((a.action_code === 'DAMAGE_BILL_OPEN' || a.action_code === 'RECOVERY_FEE_BILL_OPEN') && a.blocking_reason === 'charge_bill_already_open') {
        add(p, p.charge_type === 'DAMAGE_COMPENSATION' || a.action_code === 'DAMAGE_BILL_OPEN' ? 'DAMAGE' : 'OPEN');
      }
    }
    return [...out.values()];
  })();

  const primaryCodes = getPrimaryActionCodes(contract);
  // Preserve primaryCodes order so RESUME/PAY_INSTALLMENT etc. appear left-to-right consistently
  const primaryActions = primaryCodes
    .map(c => allowedActions.find(a => a.action_code === c))
    .filter((a): a is BackendContractAction => !!a)
    .filter(a => a.is_available || !HIDE_UNTIL_AVAILABLE_PRIMARY.has(a.action_code))
    .slice(0, 5);
  // More menu shows every action — primaries are also listed here so staff have one consistent place to find any action
  const secondaryActions = allowedActions;

  // SAVING contracts don't show the action grid (wizard state), so SERVICE_CHARGE
  // is surfaced as a standalone footer button. Respect the capability RPC:
  // only offer it when the backend says it's available for this contract/user.
  const canServiceChargeSaving = contract.state === 'SAVING'
    && allowedActions.some(a => a.action_code === 'SERVICE_CHARGE' && a.is_available);

  // Expire draft — surfaced in the wizard footer (the action grid is hidden for
  // wizard states). Backend restricts it to DRAFT; we render it whenever the
  // evaluator marks it available + permitted for this user.
  const expireDraftAction = allowedActions.find(
    a => a.action_code === 'EXPIRE_DRAFT' && a.is_available,
  );
  // Cancelling a SAVING contract: the action grid isn't shown for wizard states, so
  // the button sits in the wizard footer. It opens the fee → refund → cancel window
  // (BE RESPONSE 2026-11-29 §2); who may press it is CANCEL_CONTRACT's own answer.
  const cancelSavingAction = contract.state === 'SAVING'
    ? (actionsResp?.actions ?? []).find(a => a.action_code === 'CANCEL_CONTRACT' && a.is_available && a.is_permitted !== false)
    : undefined;

  const groupedSecondary = secondaryActions.reduce<Record<string, BackendContractAction[]>>((acc, a) => {
    const cat = CATEGORY_OVERRIDE[a.action_code] ?? a.category;
    (acc[cat] ||= []).push(a);
    return acc;
  }, {});
  const sortedCategories = Object.keys(groupedSecondary).sort((a, b) => {
    const ai = CATEGORY_ORDER.indexOf(a);
    const bi = CATEGORY_ORDER.indexOf(b);
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
  });

  const renderActionButton = (a: BackendContractAction, primary = false) => {
    const feAction = BACKEND_TO_FE_ACTION[a.action_code];
    const config = feAction ? ACTION_CONFIGS[feAction] : null;
    // The amend button also opens the down payment field when the user may change it.
    const baseLabel = a.action_code === 'AMEND_SIGNED_TERMS' && downAction && downAction.is_permitted !== false
      ? t('AMEND_SIGNED_TERMS_WITH_DOWN', { ns: 'contractActions' })
      : t(a.action_code, { ns: 'contractActions', defaultValue: a.action_code });
    // The late-fee button says how much is waiting to be billed (the contract's own figure).
    const label = a.action_code === 'LATE_FEE_COLLECT' && (contract.late_fee_balance ?? 0) > 0
      ? `${baseLabel} (${fmtCurrency(contract.late_fee_balance ?? 0)})`
      : baseLabel;
    const placement = ACTION_PLACEMENT[a.action_code];
    // An action is "wired" if it has a FE handler OR is routed elsewhere (e.g. UPDATE_DELIVERY → DeliveryModal)
    const isWired = !!feAction || placement?.kind === 'elsewhere';
    let endIcon: React.ReactNode = undefined;
    const lines: string[] = [label];
    if (placement?.kind === 'elsewhere') {
      endIcon = <ExternalLink size={12} />;
      lines.push(`${t('contract.actionElsewhere', { defaultValue: 'Use' })}: ${placement.where}`);
    } else if (placement?.kind === 'not_wired' || !feAction) {
      endIcon = <Wrench size={12} />;
      lines.push(t('contract.actionNotImplemented', { defaultValue: 'Not yet wired in this page' }));
    }
    // mig 1623: TERMINATE_CONTRACT stays pressable while something must be done
    // first, and still names it — say it here too, not only behind the PIN.
    if (a.blocking_reason) {
      // When the backend names the error it would answer (`blocking_params.code`,
      // mig 1250/1254's settlement locks), say that sentence — it explains what
      // the shop must do, where the reason label only names the category.
      const code = typeof a.blocking_params?.code === 'string' ? a.blocking_params.code : null;
      const codeLine = code
        ? t(code.toLowerCase(), { ns: 'apiErrors', defaultValue: '', ...a.blocking_params })
        : '';
      lines.push(codeLine || blockingReasonText(a, t));

      // mig 1356: a blocked terminate/complete also names the action that
      // clears the blocker. Say which button to press — the reason alone tells
      // the user they're stuck without telling them the way out.
      const hint = typeof a.blocking_params?.hint_code === 'string' ? a.blocking_params.hint_code : null;
      if (hint) {
        const via = t(`contract.hint.${hint}`, { defaultValue: '' });
        if (via) lines.push(via);
      }
    }
    const tooltipContent: React.ReactNode = lines.length === 1
      ? lines[0]
      : (
        <div className="flex flex-col gap-0.5">
          {lines.map((line, i) => (
            <div key={i} className={i === 0 ? 'font-medium' : 'text-xs opacity-90'}>{line}</div>
          ))}
        </div>
      );
    return (
      <Tooltip key={a.action_code} content={tooltipContent} placement="top">
        <Button
          variant={primary ? undefined : 'outline'}
          size="sm"
          color={primary && a.is_available && isWired ? (config?.color ?? 'primary') : config?.color}
          disabled={!a.is_available || !isWired}
          endIcon={endIcon}
          // Machine-readable footer state: the label is translated and the
          // reason lives in a hover-only tooltip portal, so a driver otherwise
          // sees a dead button with no explanation.
          // See .claude/playwright-affordances.md.
          data-action={a.action_code}
          data-blocked-reason={
            !a.is_available ? (a.blocking_reason ?? 'unavailable')
              : !isWired ? 'not_wired'
                : undefined
          }
          onClick={() => {
            handleBackendAction(a);
            setMoreOpen(false);
          }}
        >
          {label}
        </Button>
      </Tooltip>
    );
  };

  return (
    <>
      <div className="flex-none border-t border-line flex flex-col gap-2 px-4 py-3">
        {canCollectDown && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              color="primary"
              startIcon={<Receipt size={14} />}
              data-action="COLLECT_DOWN"
              onClick={() => (isDealPartner
                ? setCollectDownOpen(true)
                : navigate(`/admin/contracts/new/${contract.id}${contractMenuFrom(location.pathname)}`))}
            >
              {t('contract.collectDownPayment')}
            </Button>
          </div>
        )}
        {/* Always mounted; `open` shows it. Outside the button's own block so
            it outlives the button, which goes once the contract is paid. */}
        <ShopCollectDownModal
          open={collectDownOpen}
          contractId={contract.id}
          contractCode={contract.code_display ?? contract.code}
          onClose={() => setCollectDownOpen(false)}
          onChanged={refreshAfterCollect}
        />
        {isWizardState && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              color="primary"
              startIcon={<Pencil size={14} />}
              onClick={() => navigate(`/admin/contracts/new/${contract.id}${contractMenuFrom(location.pathname)}`)}
            >
              {t('contract.continueDraft')}
            </Button>
            {/* Charge a service fee on a SAVING contract the customer abandoned
                before opening. The action grid (which normally hosts SERVICE_CHARGE)
                isn't shown for wizard states, so surface it as a standalone button. */}
            {canServiceChargeSaving && (
              <Button
                size="sm"
                variant="outline"
                startIcon={<Receipt size={14} />}
                onClick={() => setActiveAction('service_charge')}
              >
                {t('SERVICE_CHARGE', { ns: 'contractActions' })}
              </Button>
            )}
            {expireDraftAction && (
              <Button
                size="sm"
                variant="outline"
                color="danger"
                startIcon={<Trash2 size={14} />}
                onClick={() => setActiveAction('expire_draft')}
              >
                {t('contract.action_expire_draft')}
              </Button>
            )}
            {cancelSavingAction && (
              <Button
                size="sm"
                variant="outline"
                color="danger"
                startIcon={<XCircle size={14} />}
                data-action="CANCEL_CONTRACT"
                onClick={() => setCancelSavingOpen(true)}
              >
                {t('CANCEL_CONTRACT', { ns: 'contractActions' })}
              </Button>
            )}
          </div>
        )}

        {isPendingPayment && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              color="primary"
              onClick={() => setActiveAction('continue_pay')}
            >
              {t('contract.action_continue_pay')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              color="danger"
              onClick={() => setActiveAction('void_bill')}
            >
              {t('contract.action_void_bill')}
            </Button>
          </div>
        )}

        {isPendingSign && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              color="primary"
              startIcon={<PenLine size={14} />}
              onClick={() => onNavigateTab?.('signing')}
            >
              {t('contract.action_go_to_signing')}
            </Button>
          </div>
        )}

        {showActionGrid && (
          <div className="flex flex-wrap items-center gap-2">
            {/* The one way out of an active shop contract. Opens the document,
                or jumps to the one already open. */}
            {returnLock && (
              <Tooltip
                content={t(
                  lockedReturnCode
                    ? 'partnerReturn.footerButtonHintOpen'
                    : 'partnerReturn.footerButtonHint',
                  { code: lockedReturnCode ?? '' },
                )}
                placement="top"
              >
                <Button
                  size="sm"
                  color="primary"
                  startIcon={<PackageOpen size={14} />}
                  onClick={() => {
                    if (lockedReturnId != null) goToReturn(lockedReturnId);
                    else setReturnOpenModal(true);
                  }}
                  data-action="PARTNER_RETURN_OPEN"
                >
                  {lockedReturnCode
                    ? t('partnerReturn.footerButtonOpen', { code: lockedReturnCode })
                    : t('partnerReturn.footerButton')}
                </Button>
              </Tooltip>
            )}
            {primaryActions.map(a => renderActionButton(a, true))}
            <Button
              variant="outline"
              color="primary"
              size="sm"
              startIcon={<MessageSquare size={14} />}
              // Desktop opens the floating dock so the contract stays on screen
              // while replying; mobile has no dock, so it navigates. The query
              // matches the dock's own `hidden md:block`.
              onClick={() => {
                if (window.matchMedia('(min-width: 768px)').matches) openChat(contract.id);
                else navigate(`/admin/chat?contract=${contract.id}`);
              }}
            >
              {t('nav.chat')}
            </Button>
            <CallCustomerButton contractId={contract.id} />
            {secondaryActions.length > 0 && (
              <Button
                ref={moreTriggerRef}
                variant="outline"
                size="sm"
                endIcon={<ChevronDown size={14} />}
                onClick={() => setMoreOpen(v => !v)}
              >
                {t('contract.moreActions', { defaultValue: 'More' })}
              </Button>
            )}
          </div>
        )}
        {showActionGrid && <FundPendingBillsLine bills={pendingFundBills} />}

        {showActionGrid && (
          <PopOver
            isOpen={moreOpen}
            onClose={() => setMoreOpen(false)}
            triggerRef={moreTriggerRef}
            placement="top"
            align="end"
            maxWidth="32rem"
            maxHeight="60vh"
          >
            <div className="flex flex-col gap-3 p-3">
              {sortedCategories.map(cat => {
                const actions = groupedSecondary[cat];
                if (!actions || actions.length === 0) return null;
                return (
                  <div key={cat} className="flex flex-col gap-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-subtle">
                      {t(CATEGORY_LABEL_KEY[cat] ?? cat, { defaultValue: cat })}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {actions.map(a => renderActionButton(a))}
                    </div>
                  </div>
                );
              })}
            </div>
          </PopOver>
        )}
      </div>

      <ReturnOpenModal
        open={returnOpenModal}
        contractId={contract.id}
        contractCode={contract.code_display ?? String(contract.id)}
        onClose={() => setReturnOpenModal(false)}
        onOpened={res => { onRefresh(); void res; }}
      />

      <SavingDepositModal
        open={isSavingDeposit}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={handleSuccess}
      />
      <CancelSavingModal
        open={isCancelSaving}
        contract={contract}
        onClose={() => { setCancelSavingOpen(false); onRefresh(); }}
      />
      <CompleteContractModal
        open={isEarlyPayoff}
        contract={contract}
        action={{ kind: 'complete', closeReason: 'EARLY_PAYOFF' }}
        pinRequired={completePinRequired}
        initialDiscount={payoffPrefill}
        onClose={() => { setActiveAction(null); setPayoffPrefill(null); }}
        onSuccess={handleSuccess}
        onNavigateTab={onNavigateTab}
      />
      <PendingPaymentModal
        open={isContinuePay}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={handleSuccess}
      />
      <VoidBillModal
        open={isVoidBill}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={handleSuccess}
      />
      <PayInstallmentModal
        open={isPayInstallment}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onGoPayoff={(discount) => { setPayoffPrefill(discount); setActiveAction('early_payoff'); }}
        onSuccess={handleSuccess}
      />
      <CompleteContractModal
        open={isComplete}
        contract={contract}
        action={{ kind: 'complete', closeReason: 'NORMAL' }}
        pinRequired={completePinRequired}
        onClose={() => setActiveAction(null)}
        onSuccess={handleSuccess}
        onNavigateTab={onNavigateTab}
      />
      <CompleteContractModal
        open={isTerminate}
        contract={contract}
        action={{ kind: 'terminate' }}
        pinRequired={terminatePinRequired}
        blocker={terminateBlocker}
        onClose={() => setActiveAction(null)}
        onSuccess={handleSuccess}
        onNavigateTab={onNavigateTab}
      />
      <LoanAssignModal
        open={isLoanAssign}
        contract={contract}
        branchId={contract.branch_id}
        onClose={() => setActiveAction(null)}
        onNavigateSigning={() => onNavigateTab?.('signing')}
      />
      <LoanReturnModal
        open={isLoanReturn}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onNavigateSigning={() => onNavigateTab?.('signing')}
      />
      <RepairRequestModal
        open={isRepairRequest}
        assetId={contract.device_id ?? 0}
        contractId={contract.id}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
        }}
        onNavigateRepair={(repairOrderId) => navigate(`/admin/inventory/repairs/${repairOrderId}`)}
      />
      {/* Both end on their own done step — refresh only, never close. */}
      <AppointmentCreateModal
        open={isAppointmentCreate}
        contractId={contract.id}
        contractCode={contract.code_display ?? contract.code}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
        }}
      />
      <AppointmentSetKindModal
        open={isAppointmentSetKind}
        contractId={contract.id}
        contractCode={contract.code_display ?? contract.code}
        onClose={() => setActiveAction(null)}
        onSuccess={onRefresh}
      />
      <AppointmentSetReminderModal
        open={isAppointmentSetReminder}
        contractId={contract.id}
        contractCode={contract.code_display ?? contract.code}
        onClose={() => setActiveAction(null)}
        onSuccess={onRefresh}
      />
      <AppointmentCancelModal
        open={isAppointmentCancel}
        contractId={contract.id}
        contractCode={contract.code_display ?? contract.code}
        onClose={() => setActiveAction(null)}
        onSuccess={onRefresh}
      />
      <TransferBranchModal
        open={isTransferBranch}
        contract={contract}
        onClose={() => setActiveAction(null)}
      />
      <ContractFeeModal
        open={isServiceCharge}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
        }}
      />
      <PartnerSlipSubmitModal
        open={isPartnerSlip}
        contract={contract}
        onClose={() => setActiveAction(null)}
      />
      <LateFeeCollectModal
        open={isLateFeeCollect}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
        }}
      />
      <FundChargeBillModal
        open={!!fundChargeType}
        chargeType={fundChargeType}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
          queryClient.invalidateQueries({ queryKey: ['contract-notes', contract.id] });
          queryClient.invalidateQueries({ queryKey: ['contract-bills', contract.id] });
          queryClient.invalidateQueries({ queryKey: ['contract-bills-count', contract.id] });
        }}
      />
      <CloseDamageSettledModal
        open={isCloseDamage}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
        }}
        onGoDeviceTab={() => onNavigateTab?.('device')}
      />
      <RescheduleDueDayModal
        open={isReschedule}
        contract={contract}
        pinRequired={reschedulePinRequired}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
        }}
      />
      <AmendSignedTermsModal
        open={isAmendTerms}
        contract={contract}
        pinRequired={amendPinRequired}
        termsEditable={amendTermsEditable}
        downEditable={downEditable}
        downPinRequired={downAction?.pin_required ?? true}
        canReduceHint={hasPermission('CONTRACT.DOWN_PAYMENT_REDUCE')}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
        }}
      />
      <PauseContractModal
        open={isPause}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
        }}
      />
      <ResumeContractModal
        open={isResume}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={() => {
          onRefresh();
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
        }}
        onNavigateSigning={() => onNavigateTab?.('signing')}
      />
      <DepositDeviceModal
        open={isDepositDevice}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onNavigateSigning={() => onNavigateTab?.('signing')}
      />
      <ReturnDepositModal
        open={isReturnDeposit}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onNavigateSigning={() => onNavigateTab?.('signing')}
        onNavigateMoney={() => onNavigateTab?.('money')}
      />
      <ContractActionModal
        open={!!activeAction && !isSavingDeposit && !isCancelSaving && !isEarlyPayoff && !isContinuePay && !isVoidBill && !isPayInstallment && !isComplete && !isTerminate && !isLoanAssign && !isLoanReturn && !isRepairRequest && !isAppointmentCreate && !isAppointmentCancel && !isAppointmentSetKind && !isAppointmentSetReminder && !isTransferBranch && !isServiceCharge && !isLateFeeCollect && !fundChargeType && !isCloseDamage && !isReschedule && !isAmendTerms && !isDepositDevice && !isReturnDeposit && !isPause && !isResume && !isPartnerSlip}
        action={activeAction}
        contract={contract}
        onClose={() => setActiveAction(null)}
        onSuccess={handleSuccess}
        onNavigateTab={onNavigateTab}
      />
    </>
  );
}

// ── Action Modal ─────────────────────────────────────────────────────────────

interface Branch {
  id: number;
  name: string;
}

export interface Asset {
  asset_id: number;
  asset_code: string;
  asset_code_display: string | null;
  family_name: string | null;
  model_name: string;
  variant_name: string;
  physical_color: string | null;
  master_color_hex: string | null;
  master_color_name_en: string | null;
  serial_no: string | null;
  imei: string | null;
  condition_grade: string | null;
  has_box: boolean;
  box_branch_id: number | null;
  box_branch_name: string | null;
}

export function AssetSummaryLines({ asset, dense, contractBranchId }: { asset: Asset; dense?: boolean; contractBranchId?: number | null }) {
  const { t } = useTranslation();
  const code = asset.asset_code_display ?? asset.asset_code;
  const headlineParts = [asset.family_name, asset.model_name, asset.physical_color].filter(Boolean);
  const boxAtOtherBranch = asset.has_box
    && asset.box_branch_id != null
    && contractBranchId != null
    && asset.box_branch_id !== contractBranchId;
  return (
    <div className={`flex flex-col min-w-0 ${dense ? 'gap-0.5' : 'gap-1'}`}>
      <div className="text-sm font-medium truncate flex items-center gap-1.5 min-w-0">
        {asset.physical_color && (asset.master_color_hex || asset.master_color_name_en) && (
          <ColorSwatch hex={asset.master_color_hex} title={asset.master_color_name_en ?? undefined} />
        )}
        <span className="truncate">{headlineParts.length > 0 ? headlineParts.join(' ') : asset.variant_name}</span>
      </div>
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="text-xs text-subtle font-mono truncate">{code}</span>
        {asset.condition_grade && (
          <Badge size="xs" color={asset.condition_grade.startsWith('USED') ? 'warning' : 'default'}>
            {t(`inventory.condition${asset.condition_grade}`, { defaultValue: asset.condition_grade })}
          </Badge>
        )}
      </div>
      {(asset.imei || asset.serial_no) && (
        <div className="text-[11px] text-subtle font-mono truncate flex gap-2">
          {asset.imei && <span key="imei"><span className="opacity-60">IMEI</span> {asset.imei}</span>}
          {asset.serial_no && <span key="sn"><span className="opacity-60">SN</span> {asset.serial_no}</span>}
        </div>
      )}
      <div className="text-[11px] truncate flex items-center gap-1">
        {asset.has_box ? (
          <span className={boxAtOtherBranch ? 'text-warning' : 'text-subtle'}>
            {t('contract.bindBoxAt', { defaultValue: 'Box: {{branch}}', branch: asset.box_branch_name ?? '—' })}
            {boxAtOtherBranch && ` ${t('contract.bindBoxOtherBranch', { defaultValue: '(other branch)' })}`}
          </span>
        ) : (
          <span className="text-subtler">{t('contract.bindNoBox', { defaultValue: 'No box' })}</span>
        )}
      </div>
    </div>
  );
}

interface StaffUser {
  id: number;
  username: string;
  role_code: string;
  branch_name: string | null;
}

interface VRole {
  code: string;
  name: string;
}

// Actions that present a stay-open done view instead of auto-closing + snackbar
const DONE_VIEW_ACTIONS: ReadonlySet<ContractAction> = new Set([
  'cancel',
  'void',
  'expire_draft',
  'transfer_accept',
  'transfer_cancel',
  'unbind_device',
  'bind_device',
]);

function ContractActionModal({ open, action, contract, onClose, onSuccess, onNavigateTab }: {
  open: boolean;
  action: ContractAction | null;
  contract: ContractForActions;
  onClose: () => void;
  onSuccess: (msgKey: string) => void;
  onNavigateTab?: (
    tab: 'overview' | 'device' | 'notes' | 'customers' | 'money' | 'signing',
    /** Money sub-section to open, for actions that live in one (e.g. ADD_ADDON → bills). */
    moneySection?: 'installments' | 'txns' | 'wallets' | 'bills',
  ) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const invalidate = useContractInvalidate(contract.id);

  const [view, setView] = useState<'form' | 'done'>('form');
  const [pin, setPin] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [closeReason, setCloseReason] = useState<string | null>(null);
  const [toBranchId, setToBranchId] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [newOwnerId, setNewOwnerId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  /** Backend `error.params` — carries the ids a blocked action needs to link
   *  onward (e.g. repair_id for DEVICE_IN_REPAIR). Kept beside errorCode
   *  because the translated string alone can't be turned back into a route. */
  const [errorParams, setErrorParams] = useState<Record<string, unknown> | null>(null);
  /** The failed rules behind a catch-all "cannot bind" — one line each. */
  const [errorReasons, setErrorReasons] = useState<string[]>([]);
  const [errorKey, setErrorKey] = useState(0);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  // The state the contract was in when the window opened. The page refetches
  // the contract on success, so by the time the done view draws, contract.state
  // is already the NEW state and the transition read "VOIDED → VOIDED".
  const [stateAtOpen, setStateAtOpen] = useState<string>(contract.state);
  const config = action ? ACTION_CONFIGS[action] : null;
  const hasDoneView = !!action && DONE_VIEW_ACTIONS.has(action);

  // Whether THIS user must type a PIN is the backend's per-user answer
  // (`pin_required`, mig 600) — a company admin voids without one, a branch
  // manager with one. Same query + cache as the footer. Until it answers, or
  // for an action it doesn't list, fall back to the action's own rule.
  const { data: actionsResp, refetch: refetchActions } = useQuery({
    queryKey: ['contract-actions', contract.id],
    queryFn: () => apiClient.rpc<ContractActionsResponse>('fn_contract_available_actions', {
      p_contract_id: contract.id,
    }),
    staleTime: 30 * 1000,
    enabled: open,
  });
  const backendRow = action
    ? actionsResp?.actions.find(a => a.action_code === FE_TO_BACKEND_ACTION[action])
    : undefined;
  // Which function to call: the backend's `rpc_name` for a staff session (BE
  // RESPONSE 2026-11-29 §4, every name real). A deal-partner shop keeps the
  // page's own name — the backend still returns staff endpoints there.
  const { isDealPartner } = useAuth();
  const rpcName = isDealPartner || !backendRow ? config?.rpc || null : backendRow.rpc_name || null;
  // ยกเลิกในวัน: every step still to do before the void, in order (mig 1685). Known before
  // the press from the capability; the refusal (VOID_STEPS_PENDING) carries the same list.
  const [refusedSteps, setRefusedSteps] = useState<VoidStep[] | null>(null);
  const voidSteps = action === 'void'
    ? refusedSteps ?? (backendRow?.blocking_reason === 'void_steps_pending' ? voidStepsOf(backendRow.blocking_params) : null)
    : null;
  const [pinForced, setPinForced] = useState(false);
  const pinNeeded = !!config?.needsPin && (pinForced || (backendRow?.pin_required ?? true));

  // Reset form on open
  useEffect(() => {
    if (open) {
      setView('form');
      setStateAtOpen(contract.state);
      setPinForced(false);
      setPin('');
      setNote('');
      setReason('');
      setCloseReason(action === 'complete' ? 'NORMAL' : null);
      setToBranchId(null);
      setDeviceId(null);
      setAmount('');
      setNewOwnerId(null);
      setError('');
      setErrorCode(null);
      setErrorParams(null);
      setErrorReasons([]);
      setResult(null);
      setRefusedSteps(null);
      // The step list must be today's, not the 30-second cache from before the
      // user went off to unbind / cash out.
      if (action === 'void') void refetchActions();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, action]);

  // Branches for transfer
  const { data: branches } = useQuery({
    queryKey: ['branches-active'],
    queryFn: () => apiClient.get<Branch[]>('/v_branches?is_active=is.true&order=name'),
    staleTime: 5 * 60 * 1000,
    enabled: !!config?.needsBranch,
  });

  const branchOptions = useMemo(() => {
    if (!branches) return [];
    return branches.map(b => ({ value: String(b.id), label: b.name }));
  }, [branches]);

  // Assets for bind_device — must match contract branch + model (backend enforces both).
  //
  // A deal-partner shop's contract with no device bound may only take the
  // device it pointed at (mig 1235 — CONTRACT.VALIDATION.DEVICE_NOT_TARGET), so
  // offer exactly that one rather than a list where every other row fails on
  // submit. The rule is the shop's alone: every contract keeps its pointed-at
  // device after an unbind, and locking an internal branch to it sent the old,
  // quarantined device instead of the one staff picked (CHECK 2026-10-08 Krabi).
  const { isPartnerBranch } = useBranchIsPartner(open && config?.needsDevice ? contract.branch_id : null);
  const bindLockedToTarget =
    !!config?.needsDevice && contract.device_id == null && contract.target_asset_id != null
    && isPartnerBranch === true;
  const { data: assets } = useQuery({
    queryKey: ['assets-available', contract.branch_id, contract.model_id, bindLockedToTarget ? contract.target_asset_id : null],
    queryFn: () => {
      const params = new URLSearchParams({
        select: 'asset_id,asset_code,asset_code_display,family_name,model_name,variant_name,physical_color,master_color_hex,master_color_name_en,serial_no,imei,condition_grade,has_box,box_branch_id,box_branch_name',
        current_bucket: 'eq.ON_HAND_AVAILABLE',
        branch_id: `eq.${contract.branch_id}`,
        order: 'asset_code',
        limit: '500',
      });
      if (bindLockedToTarget) params.set('asset_id', `eq.${contract.target_asset_id}`);
      else if (contract.model_id != null) params.set('model_id', `eq.${contract.model_id}`);
      return apiClient.get<Asset[]>(`/v_assets?${params.toString()}`);
    },
    staleTime: 60 * 1000,
    // Wait for the branch type: guessing either way shows the wrong list first.
    enabled: !!config?.needsDevice && isPartnerBranch !== undefined
      && (bindLockedToTarget || contract.model_id != null),
  });

  const [assetSearch, setAssetSearch] = useState('');

  // When only the pointed device may be bound there is nothing to choose, so
  // fill it in rather than making the user pick the single row on offer. Only
  // when that device is actually on offer — a choice the list doesn't show
  // would still be sent on submit.
  useEffect(() => {
    if (bindLockedToTarget && assets?.some(a => a.asset_id === contract.target_asset_id)) {
      setDeviceId(String(contract.target_asset_id));
    }
  }, [bindLockedToTarget, assets, contract.target_asset_id]);

  const assetMap = useMemo(() => {
    const m = new Map<string, Asset>();
    (assets ?? []).forEach(a => m.set(String(a.asset_id), a));
    return m;
  }, [assets]);

  const assetOptions = useMemo(() => {
    if (!assets) return [];
    const codeOf = (a: Asset) => a.asset_code_display ?? a.asset_code;
    const headlineOf = (a: Asset) =>
      [a.family_name, a.model_name, a.physical_color].filter(Boolean).join(' ');
    const labelOf = (a: Asset) => `${codeOf(a)} — ${headlineOf(a) || a.variant_name}`;
    const q = assetSearch.trim().toLowerCase();
    if (!q) return assets.map(a => ({ value: String(a.asset_id), label: labelOf(a) }));

    const tokens = q.split(/\s+/).filter(Boolean);
    const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Users type the code either dashed ("AT-2604-000101-3") or dash-free
    // ("AT26040001013"); strip dashes from both the token and the code so
    // either input matches.
    const strip = (s: string) => s.replace(/-/g, '');
    const qStripped = strip(q);

    type Scored = { asset: Asset; tier: number; fuzzy: number; index: number };
    const scored: Scored[] = [];
    const matched = new Set<number>();

    assets.forEach((a, index) => {
      const code = codeOf(a).toLowerCase();
      const codeStripped = strip(code);
      const hay = [
        code,
        codeStripped,
        a.family_name ?? '',
        a.model_name,
        a.variant_name,
        a.physical_color ?? '',
        a.serial_no ?? '',
        a.imei ?? '',
      ].join(' ').toLowerCase();
      if (!tokens.every(tok => hay.includes(tok) || hay.includes(strip(tok)))) return;

      let tier = 3;
      if (code === q || codeStripped === qStripped) tier = 0;
      else if (code.startsWith(q) || codeStripped.startsWith(qStripped)) tier = 1;
      else if (new RegExp(`\\b${escape(q)}\\b`).test(hay)) tier = 2;
      scored.push({ asset: a, tier, fuzzy: 1, index });
      matched.add(index);
    });

    if (q.length >= 2) {
      const threshold = q.length >= 3 ? 0.6 : 0.8;
      assets.forEach((a, index) => {
        if (matched.has(index)) return;
        const hay = `${headlineOf(a)} ${a.variant_name}`;
        const score = fuzzyScore(q, hay);
        if (score >= threshold) {
          scored.push({ asset: a, tier: 4, fuzzy: 1 - score, index });
        }
      });
    }

    scored.sort((x, y) =>
      x.tier - y.tier
      || (x.tier === 4 ? x.fuzzy - y.fuzzy : 0)
      || x.index - y.index
    );
    return scored.slice(0, 50).map(s => ({ value: String(s.asset.asset_id), label: labelOf(s.asset) }));
  }, [assets, assetSearch]);

  // Staff users for change_draft_owner
  const { data: staffUsers } = useQuery({
    queryKey: ['staff-users'],
    queryFn: () => apiClient.get<StaffUser[]>('/v_users?is_active=is.true&order=username'),
    staleTime: 5 * 60 * 1000,
    enabled: !!config?.needsNewOwner,
  });

  const { data: roles } = useQuery({
    queryKey: ['roles'],
    queryFn: () => apiClient.get<VRole[]>('/v_roles?order=code'),
    staleTime: 5 * 60 * 1000,
    enabled: !!config?.needsNewOwner,
  });

  const roleMap = useMemo(() => new Map((roles ?? []).map(r => [r.code, getRoleLabel(t, r.code)])), [roles, t]);

  const staffMap = useMemo(() => {
    if (!staffUsers) return new Map<string, StaffUser>();
    return new Map(staffUsers.map(u => [String(u.id), u]));
  }, [staffUsers]);

  const staffOptions = useMemo(() => {
    if (!staffUsers) return [];
    return staffUsers.map(u => ({ value: String(u.id), label: u.username }));
  }, [staffUsers]);

  const mutation = useMutation({
    mutationFn: () => {
      if (!action || !config) return Promise.reject(new Error('No action'));

      const params: Record<string, unknown> = {
        p_contract_id: contract.id,
      };

      if (pinNeeded && pin) params.p_pin = pin;
      if (config.needsNote && note.trim()) params.p_note = note.trim();
      if (config.needsReason && reason.trim()) params.p_reason = reason.trim();
      // A deposited device the customer never collected: the work order's
      // suggested reason when staff typed none (mig 1724, free text).
      if (action === 'unbind_device' && contract.is_device_deposited && !params.p_reason) params.p_reason = 'NOT_COLLECTED';
      if (config.needsCloseReason && closeReason) params.p_close_reason = closeReason;
      if (config.needsBranch && toBranchId) params.p_to_branch_id = Number(toBranchId);
      if (config.needsDevice && deviceId) params.p_device_id = Number(deviceId);
      if (config.needsAmount && amount) params.p_amount = Number(amount);
      if (config.needsNewOwner && newOwnerId) params.p_new_owner_id = Number(newOwnerId);

      if (!rpcName) return Promise.reject(new Error(`No endpoint for ${action}`));
      return apiClient.rpc<Record<string, unknown>>(rpcName, params);
    },
    onSuccess: (res) => {
      if (hasDoneView) {
        setResult(res);
        setView('done');
        invalidate();
      } else {
        onSuccess(config!.successKey);
      }
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
        setErrorCode(err.code ?? err.messageKey ?? null);
        // The list goes in the window body (it is what to do next); the band says why.
        if (err.code === 'SALE.STATE.VOID_STEPS_PENDING') setRefusedSteps(voidStepsOf(err.messageParams));
        setErrorParams(err.messageParams ?? null);
        setErrorReasons(bindDeniedReasons(err, t));
        // TEMP (BE notice pending, 2026-11-06): for a deal-partner manager the
        // capability says VOID_CONTRACT pin_required=false, yet fn_contract_void
        // answers CORE.AUTH.PIN_REQUIRED — without this the window has no PIN
        // field to fill. Drop once the capability's flag matches the RPC.
        if (err.code === 'CORE.AUTH.PIN_REQUIRED' && config?.needsPin) setPinForced(true);
      } else {
        setError(String(err));
        setErrorCode(null);
        setErrorParams(null);
        setErrorReasons([]);
      }
      setErrorKey(k => k + 1);
    },
  });

  // Validation
  const canSubmit = (() => {
    if (!config) return false;
    if (pinNeeded && !pin) return false;
    if (config.needsCloseReason && !closeReason) return false;
    if (config.needsBranch && !toBranchId) return false;
    if (config.needsDevice && !deviceId) return false;
    if (config.needsAmount && (!amount || Number(amount) <= 0)) return false;
    if (config.needsNewOwner && !newOwnerId) return false;
    // Holding refund is a negotiated payout — the reason must be recorded.
    if (action === 'settlement_refund' && !note.trim()) return false;
    // fn_contract_void(p_contract_id, p_reason, p_pin): p_reason has no default (left out =
    // PGRST202 "function not found") and the cancel refuses a blank one ("ต้องระบุเหตุผล").
    if (action === 'void' && !reason.trim()) return false;
    return true;
  })();

  // The way out of a blocked action, shown in the error band.
  const wayOutClass = 'text-sm font-medium text-primary-fg hover:underline inline-flex items-center gap-1 bg-transparent border-none p-0 cursor-pointer self-start';
  const errorWayOut: ReactNode = (() => {
    // Unbind blocked by a sealed BIND addendum → point the user at the
    // Signing tab to void it first (BM + PIN).
    if (errorCode === 'SALE.STATE.CANNOT_UNBIND_WITH_SEALED_BIND_ADDENDUM' && onNavigateTab) {
      return (
        <button type="button" onClick={() => { onClose(); onNavigateTab('signing'); }} className={wayOutClass}>
          <IconText endIcon={<ExternalLink />}>{t('contract.goToSigningTabToVoidAddendum', { defaultValue: 'Void the addendum in the Signing tab' })}</IconText>
        </button>
      );
    }
    // Unbind blocked by an open repair ticket (mig 1061). The BE answers 409 +
    // repair_id/repair_code_display, so we can send the user straight to the
    // ticket they have to close. Link keyed on repair_id — the display code
    // isn't a lookup key. Not retryable: no "try again" button.
    if (errorCode === 'SALE.STATE.DEVICE_IN_REPAIR' && errorParams?.repair_id != null) {
      return (
        <button type="button" onClick={() => { onClose(); navigate(`/admin/inventory/repairs/${errorParams.repair_id}`); }} className={wayOutClass}>
          <IconText endIcon={<ExternalLink />}>{t('contract.goToRepairTicket', { code: String(errorParams.repair_code_display ?? '') })}</IconText>
        </button>
      );
    }
    // Blocked while a device is still bound (holding refund, mig 711; void) →
    // point the user at the Device tab to unbind it first.
    if (errorCode === 'SALE.STATE.DEVICE_STILL_BOUND' && onNavigateTab) {
      return (
        <button type="button" onClick={() => { onClose(); onNavigateTab('device'); }} className={wayOutClass}>
          <IconText endIcon={<ExternalLink />}>{t('contract.goToDeviceTabToUnbind', { defaultValue: 'Unbind the device first' })}</IconText>
        </button>
      );
    }
    return null;
  })();

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      {config && (
        <div className="flex flex-col overflow-hidden">
          <div className="modal-header">
            <h2 className="modal-title">{t(`contract.action_${action}`)}</h2>
            <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
          </div>
          {view === 'done' && action && result && (
            <ContractActionDoneView
              action={action}
              result={result}
              contractCode={contract.code_display ?? contract.code}
              contractState={stateAtOpen}
              formCtx={{
                toBranchName: branches?.find(b => b.id === Number(toBranchId))?.name,
                fromBranchName: branches?.find(b => b.id === contract.branch_id)?.name,
                selectedAsset: deviceId ? assetMap.get(deviceId) ?? null : null,
              }}
              onClose={onClose}
            />
          )}
          {view === 'form' && <>
          <div className="modal-content">
            {/* Contract info summary */}
            <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line flex items-start justify-between gap-3">
              <div className="shrink-0 whitespace-nowrap">
                <div className="font-medium text-sm">{contract.code_display ?? contract.code}</div>
                <div className="text-xs text-subtle">{t(`contract.state_${contract.state}`, { defaultValue: contract.state })} · {contract.commercial_model ?? ''}</div>
              </div>
              {/* Binding: the model and condition the contract was sold as, so the
                  device picked below is checked against it at a glance. */}
              {config.needsDevice && (
                <div className="min-w-0 text-right flex flex-col items-end gap-1" data-testid="bind-contract-product">
                  <div className="text-sm font-medium">
                    {productName(contract.product_display_name) ?? contract.variant_name ?? contract.model_name ?? '—'}
                  </div>
                  <Badge size="sm" color={contract.is_used_asset ? 'warning' : 'success'}>
                    {contract.is_used_asset
                      ? (contract.target_asset_condition_grade
                        ? t(`inventory.condition${contract.target_asset_condition_grade}`, { defaultValue: t('wizard.conditionUsed') })
                        : t('wizard.conditionUsed'))
                      : t('wizard.conditionNew')}
                  </Badge>
                </div>
              )}
            </div>

            {/* What a void does — the first worry is the device (BE REQUEST
                2026-11-06 ④). The device can't still be bound here: the backend
                refuses the void until it's unbound. */}
            {/* ยกเลิกในวัน: what is still to do first, in order, each with the way there. */}
            {voidSteps && (
              <div className="mb-4 rounded-md border border-warning-border bg-warning-soft px-3 py-2.5 flex flex-col gap-2" data-testid="void-steps-box">
                <span className="text-sm font-semibold text-warning-fg">{t('contract.voidSteps.title', { n: voidSteps.length })}</span>
                <VoidStepsList
                  steps={voidSteps}
                  onGo={onNavigateTab ? (to) => { onClose(); if (to.tab === 'device') onNavigateTab('device'); else onNavigateTab('money', to.section); } : undefined}
                />
              </div>
            )}

            {action === 'void' && (
              <div className="alert alert-warning mb-4" data-testid="void-effects">
                <AlertTriangle size={16} className="shrink-0" />
                <div className="flex flex-col gap-1 min-w-0">
                  <span className="font-medium">{t('contract.voidEffects.title')}</span>
                  <ul className="list-disc pl-4 text-sm">
                    <li>{t('contract.voidEffects.bill')}</li>
                    <li>{t('contract.voidEffects.addedDown')}</li>
                    <li>{t('contract.voidEffects.signing')}</li>
                    <li>{t('contract.voidEffects.device')}</li>
                  </ul>
                </div>
              </div>
            )}

            <div className="form-grid">
              {config.needsCloseReason && (
                <div className="flex flex-col">
                  <label className="form-label">{t('contract.closeReason')} *</label>
                  <Select
                    options={closeReasonOptions(action ?? undefined, t)}
                    value={closeReason}
                    onChange={(val) => setCloseReason((val as string) || null)}
                    placeholder={t('contract.selectCloseReason')}
                    showChevron
                  />
                </div>
              )}

              {config.needsAmount && (
                <div className="flex flex-col">
                  <label className="form-label">{t('contract.amount')} *</label>
                  <Input
                    type="number"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full"
                    min="0"
                    step="0.01"
                  />
                </div>
              )}

              {config.needsBranch && (
                <div className="flex flex-col">
                  <label className="form-label">{t('contract.toBranch')} *</label>
                  <Select
                    options={branchOptions}
                    value={toBranchId}
                    onChange={(val) => setToBranchId((val as string) || null)}
                    placeholder={t('contract.selectBranch')}
                    showChevron
                  />
                </div>
              )}

              {config.needsDevice && (
                <div className="flex flex-col min-w-0">
                  <label className="form-label">{t('contract.selectDevice')} *</label>
                  <Select
                    options={assetOptions}
                    value={deviceId}
                    onChange={(val) => setDeviceId((val as string) || null)}
                    placeholder={t('contract.selectDevice')}
                    showChevron
                    searchable
                    filterOptions={false}
                    onSearchChange={setAssetSearch}
                    renderOption={(option) => {
                      const a = assetMap.get(option.value);
                      if (!a) return <span className="text-sm">{option.label}</span>;
                      return (
                        <div className="py-0.5">
                          <AssetSummaryLines asset={a} dense contractBranchId={contract.branch_id} />
                        </div>
                      );
                    }}
                  />
                  {deviceId && assetMap.get(deviceId) && (
                    <div className="mt-2 px-3 py-2 rounded-md bg-info-soft border border-info-border">
                      <AssetSummaryLines asset={assetMap.get(deviceId)!} contractBranchId={contract.branch_id} />
                    </div>
                  )}
                </div>
              )}

              {config.needsNewOwner && (
                <div className="flex flex-col">
                  <label className="form-label">{t('contract.newOwner')} *</label>
                  <Select
                    options={staffOptions}
                    value={newOwnerId}
                    onChange={(val) => setNewOwnerId((val as string) || null)}
                    placeholder={t('contract.selectNewOwner')}
                    showChevron
                    searchable
                    renderOption={(option) => {
                      const staff = staffMap.get(option.value);
                      const roleBadgeColor = staff?.role_code.startsWith('SYSTEM') ? 'danger'
                        : staff?.role_code.startsWith('HOLDING') ? 'warning'
                        : staff?.role_code.startsWith('COMPANY') ? 'info'
                        : staff?.role_code.startsWith('BRANCH') ? 'success'
                        : 'default' as const;
                      return (
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate">{option.label}</span>
                            {staff?.branch_name && staff && <Badge size="xs" color={roleBadgeColor}>{roleMap.get(staff.role_code) ?? staff.role_code}</Badge>}
                          </div>
                          {staff?.branch_name ? (
                            <div className="text-xs text-subtle truncate">{staff.branch_name}</div>
                          ) : staff && (
                            <div><Badge size="xs" color={roleBadgeColor}>{roleMap.get(staff.role_code) ?? staff.role_code}</Badge></div>
                          )}
                        </div>
                      );
                    }}
                  />
                </div>
              )}

              {action === 'unbind_device' && contract.is_device_deposited && (
                <div className="alert alert-warning">
                  <AlertTriangle size={16} />
                  <span>{t('deposit.notCollected.unbindWarning')}</span>
                </div>
              )}

              {config.needsReason && (
                <div className="flex flex-col">
                  <label className="form-label">{t('contract.reason')}{action === 'void' ? ' *' : ''}</label>
                  <Input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t('contract.reasonPlaceholder')}
                    className="w-full"
                  />
                </div>
              )}

              {config.needsNote && (
                <div className="flex flex-col">
                  <label className="form-label">
                    {t('contract.note')}{action === 'settlement_refund' ? ' *' : ''}
                  </label>
                  <TextArea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={action === 'settlement_refund'
                      ? t('contract.settlementRefund_notePlaceholder', { defaultValue: t('contract.notePlaceholder') })
                      : t('contract.notePlaceholder')}
                    rows={3}
                  />
                </div>
              )}

              {pinNeeded && (
                <BranchPinInput value={pin} onChange={setPin} required />
              )}
            </div>
          </div>
          <ModalErrorBand
            key={errorKey}
            message={error}
            action={(errorReasons.length > 0 || errorWayOut) ? (
              <div className="flex flex-col gap-1">
                {errorReasons.length > 0 && (
                  <ul className="list-disc pl-4 text-sm">
                    {errorReasons.map((r, i) => <li key={i}>{r}</li>)}
                  </ul>
                )}
                {errorWayOut}
              </div>
            ) : undefined}
          />
          <div className="modal-footer">
            <Button onClick={onClose}>{t('common.cancel')}</Button>
            <Button
              color={config.color}
              onClick={() => mutation.mutate()}
              disabled={!canSubmit || mutation.isPending}
            >
              {mutation.isPending ? t('common.loading') : t(`contract.action_${action}`)}
            </Button>
          </div>
          </>}
        </div>
      )}
    </Modal>
  );
}

// ── ContractActionDoneView: per-action done-view builder ─────────────────────

interface ContractActionFormCtx {
  toBranchName?: string;
  fromBranchName?: string;
  selectedAsset?: Asset | null;
}

interface AssetMovementForAction {
  txn_id?: number;
  inventory_txn_id?: number;
  asset_id?: number;
  asset_code?: string | null;
  asset_code_display?: string | null;
  // The unbind RPC sends bucket_from / bucket_to; older shapes used from_/to_.
  from_bucket?: string | null;
  to_bucket?: string | null;
  bucket_from?: string | null;
  bucket_to?: string | null;
  to_owner_type?: string | null;
}

function ContractActionDoneView({
  action,
  result,
  contractCode,
  contractState,
  formCtx,
  onClose,
}: {
  action: ContractAction;
  result: Record<string, unknown>;
  contractCode: string;
  contractState: string;
  formCtx: ContractActionFormCtx;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  // Per-action done-view configuration
  switch (action) {
    case 'cancel': {
      return (
        <ActionDoneView
          headline={t('contract.action_cancel_done_headline', { defaultValue: 'Contract cancelled' })}
          contractCode={contractCode}
          tone="warning"
          stateTransition={{ from: t(`contract.state_${contractState}`, { defaultValue: contractState }), to: t(`contract.state_${String(result.state ?? 'CANCELLED')}`, { defaultValue: String(result.state ?? 'CANCELLED') }), toColor: 'warning' }}
          detailRows={[
            { label: t('contract.action_cancel_done_state', { defaultValue: 'State' }), value: String(result.state ?? 'CANCELLED') },
          ]}
          onClose={onClose}
        />
      );
    }

    case 'expire_draft': {
      // fn_contract_expire_draft → { id, state: "EXPIRED" }. DRAFT → EXPIRED;
      // the draft drops off the DRAFT-filtered worklist.
      return (
        <ActionDoneView
          headline={t('contract.action_expire_draft_done_headline', { defaultValue: 'Draft closed' })}
          contractCode={contractCode}
          tone="neutral"
          stateTransition={{ from: t(`contract.state_${contractState}`, { defaultValue: contractState }), to: t(`contract.state_${String(result.state ?? 'EXPIRED')}`, { defaultValue: String(result.state ?? 'EXPIRED') }), toColor: 'default' }}
          detailRows={[
            { label: t('contract.action_expire_draft_done_state', { defaultValue: 'State' }), value: String(result.state ?? 'EXPIRED') },
          ]}
          onClose={onClose}
        />
      );
    }

    case 'void': {
      // fn_contract_void → fn_bill_cancel Case D: a CREDIT_NOTE reversing the opening bill,
      // plus (mig 1684) one per added-down-payment bill it reversed. `refund_total` is what
      // goes back to the customer now — the backend's sum, never added up here (§2.5).
      // `total_amount` is the opening bill's note only, and is short of that bill when
      // insurance was cashed out first — on purpose.
      const creditNoteCode = result.credit_note_code ? String(result.credit_note_code) : null;
      const creditNoteId = result.credit_note_id != null ? Number(result.credit_note_id) : null;
      const reversedAmount = result.total_amount != null ? Number(result.total_amount) : null;
      const refundTotal = result.refund_total != null ? Number(result.refund_total) : null;
      const insuranceOut = result.insurance_cashed_out != null ? Number(result.insurance_cashed_out) : 0;
      const downReversed = Array.isArray(result.down_add_reversed)
        ? (result.down_add_reversed as { code?: string; credit_note_code?: string; total_amount?: number }[])
        : [];
      const rows: ActionDoneDetailRow[] = [];
      if (creditNoteCode) {
        rows.push({
          label: t('contract.action_void_done_reversedBill'),
          value: refundTotal != null && reversedAmount != null ? `${creditNoteCode} · ${fmtCurrency(Math.abs(reversedAmount))}` : creditNoteCode,
        });
      }
      downReversed.forEach(d => rows.push({
        label: t('contract.action_void_done_downReversed', { code: d.code ?? '' }),
        value: [d.credit_note_code, d.total_amount != null ? fmtCurrency(Math.abs(Number(d.total_amount))) : null].filter(Boolean).join(' · '),
      }));
      if (refundTotal == null && reversedAmount != null) {
        rows.push({ label: t('contract.action_void_done_reversedAmount'), value: fmtCurrency(Math.abs(reversedAmount)), emphasis: true });
      }
      if (insuranceOut > 0) {
        rows.push({ label: t('contract.action_void_done_insuranceBefore'), value: fmtCurrency(insuranceOut) });
      }
      if (result.reason) {
        rows.push({ label: t('contract.action_void_done_closeReason'), value: String(result.reason) });
      }
      const toState = String(result.contract_state ?? 'VOIDED');
      return (
        <ActionDoneView
          headline={t('contract.action_void_done_headline')}
          contractCode={contractCode}
          tone="danger"
          stateTransition={{
            from: t(`contract.state_${contractState}`, { defaultValue: contractState }),
            to: t(`contract.state_${toState}`, { defaultValue: toState }),
            toColor: 'danger',
          }}
          detailRows={rows}
          extras={refundTotal != null ? (
            <div className="rounded-md border border-danger-border bg-danger-soft px-3 py-2.5 flex items-baseline justify-between gap-3" data-testid="void-refund-total">
              <span className="text-sm font-medium text-danger-fg">{t('contract.action_void_done_refundTotal')}</span>
              <span className="text-2xl font-bold text-danger-fg tabular-nums">{fmtCurrency(refundTotal)}</span>
            </div>
          ) : undefined}
          billId={creditNoteId}
          onClose={onClose}
        />
      );
    }

    case 'transfer_accept': {
      const fromBranchName = formCtx.fromBranchName ?? `#${result.from_branch_id ?? '?'}`;
      const toBranchName = formCtx.toBranchName ?? `#${result.to_branch_id ?? '?'}`;
      const deviceTransferred = !!result.device_transferred;
      const movements = (result.asset_movements ?? null) as AssetMovementForAction[] | null;
      const notice = result.notice ? String(result.notice) : null;
      return (
        <ActionDoneView
          headline={t('contract.action_transfer_accept_done_headline', { defaultValue: 'Transfer accepted' })}
          contractCode={contractCode}
          tone="success"
          stateTransition={{ from: fromBranchName, to: toBranchName, toColor: 'success' }}
          extras={
            <>
              {notice && (
                <div className="px-3 py-2.5 rounded-md bg-info-soft border border-info-border text-sm">{notice}</div>
              )}
              {movements && movements.length > 0 && (
                <div className="mt-3 px-3 py-2.5 rounded-md bg-info-soft border border-info-border">
                  <div className="text-xs text-subtle mb-1.5">
                    {t('contract.action_transfer_accept_done_device', { defaultValue: 'Device' })}
                  </div>
                  {movements.map((m, i) => (
                    <div key={m.txn_id ?? i} className="flex items-center gap-2 text-sm">
                      <span className="font-medium">{m.asset_code ?? `asset #${m.asset_id}`}</span>
                      {m.from_bucket && m.to_bucket && (
                        <>
                          <span className="text-xs text-subtle">{m.from_bucket}</span>
                          <ArrowRight size={12} className="text-subtle" />
                          <span className="text-xs">{m.to_bucket}</span>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {!notice && !movements && deviceTransferred && (
                <div className="px-3 py-2 rounded-md bg-info-soft border border-info-border text-sm">
                  {t('contract.action_transfer_accept_done_deviceTransferred', { defaultValue: 'Device ownership transferred to new branch.' })}
                </div>
              )}
            </>
          }
          onClose={onClose}
        />
      );
    }

    case 'transfer_cancel': {
      return (
        <ActionDoneView
          headline={t('contract.action_transfer_cancel_done_headline', { defaultValue: 'Transfer cancelled' })}
          contractCode={contractCode}
          tone="neutral"
          extras={
            <div className="alert alert-info">
              <Info size={16} />
              <span className="text-xs">
                {t('contract.action_transfer_cancel_done_hint', {
                  defaultValue: 'The pending transfer was cancelled. The contract remains at its current branch.',
                })}
              </span>
            </div>
          }
          onClose={onClose}
        />
      );
    }

    case 'unbind_device': {
      const movements = (result.asset_movements ?? null) as AssetMovementForAction[] | null;
      return (
        <ActionDoneView
          headline={t('contract.action_unbind_device_done_headline', { defaultValue: 'Device unbound' })}
          contractCode={contractCode}
          tone="neutral"
          detailRows={result.reason ? [
            {
              label: t('contract.reason', { defaultValue: 'Reason' }),
              // NOT_COLLECTED is the reason the screen itself sends for a deposit the
              // customer never collected — say it in words, never the code.
              value: result.reason === 'NOT_COLLECTED' ? t('deposit.notCollected.reasonNotCollected') : String(result.reason),
            },
          ] : undefined}
          extras={
            movements && movements.length > 0 ? (
              <div className="px-3 py-2.5 rounded-md bg-info-soft border border-info-border">
                <div className="text-xs text-subtle mb-1.5">
                  {t('contract.action_unbind_device_done_device', { defaultValue: 'Device returned to inventory' })}
                </div>
                {movements.map((m, i) => {
                  const from = m.bucket_from ?? m.from_bucket;
                  const to = m.bucket_to ?? m.to_bucket;
                  return (
                  <div key={m.inventory_txn_id ?? m.txn_id ?? i} className="flex items-center gap-2 text-sm">
                    <span className="font-medium">{m.asset_code_display ?? m.asset_code ?? `asset #${m.asset_id}`}</span>
                    {from && to && (
                      <>
                        <span className="text-xs text-subtle">{getBucketLabel(from, t)}</span>
                        <ArrowRight size={12} className="text-subtle" />
                        <span className="text-xs">{getBucketLabel(to, t)}</span>
                      </>
                    )}
                  </div>
                  );
                })}
              </div>
            ) : null
          }
          onClose={onClose}
        />
      );
    }

    case 'bind_device': {
      const movements = (result.asset_movements ?? null) as AssetMovementForAction[] | null;
      const mode = String(result.mode ?? 'BIND');
      const isRebind = mode === 'REBIND';
      const asset = formCtx.selectedAsset ?? null;
      return (
        <ActionDoneView
          headline={t(
            isRebind ? 'contract.action_bind_device_done_headline_rebind' : 'contract.action_bind_device_done_headline',
            { defaultValue: isRebind ? 'Device swapped' : 'Device bound' },
          )}
          contractCode={contractCode}
          tone="success"
          extras={
            <div className="flex flex-col gap-3">
              {asset && (
                <div className="px-3 py-2.5 rounded-md bg-success-soft border border-success-border">
                  <div className="text-xs text-subtle mb-1.5">
                    {t('contract.action_bind_device_done_device', { defaultValue: 'Device bound' })}
                  </div>
                  <AssetSummaryLines asset={asset} />
                </div>
              )}
              {movements && movements.length > 0 && (
                <div className="px-3 py-2.5 rounded-md bg-info-soft border border-info-border">
                  <div className="text-xs text-subtle mb-1.5">
                    {t('contract.action_bind_device_done_movements', { defaultValue: 'Stock movement' })}
                  </div>
                  {movements.map((m, i) => (
                    <div key={m.txn_id ?? i} className="flex items-center gap-2 text-sm">
                      <span className="font-medium">{m.asset_code ?? `asset #${m.asset_id}`}</span>
                      {m.from_bucket && m.to_bucket && (
                        <>
                          <span className="text-xs text-subtle">{m.from_bucket}</span>
                          <ArrowRight size={12} className="text-subtle" />
                          <span className="text-xs">{m.to_bucket}</span>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          }
          onClose={onClose}
        />
      );
    }

    default:
      return null;
  }
}

// ── Saving Deposit Modal ─────────────────────────────────────────────────

function SavingDepositModal({ open, contract, onClose, onSuccess }: {
  open: boolean;
  contract: ContractForActions;
  onClose: () => void;
  onSuccess: (msgKey: string) => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState('');
  const [channel, setChannel] = useState<string>('CASH');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [errorKey, setErrorKey] = useState(0);

  useEffect(() => {
    if (open) {
      setAmount('');
      setChannel('CASH');
      setNote('');
      setError('');
    }
  }, [open]);

  const setApiError = (err: unknown) => {
    if (err instanceof ApiError) {
      const translated = translateApiError(err, t);
      setError(translated || err.code || err.message);
    } else {
      setError(err instanceof Error ? err.message : String(err));
    }
    setErrorKey(k => k + 1);
  };

  const mutation = useMutation({
    mutationFn: async () => {
      await apiClient.rpc('fn_bill_wallet', {
        p_contract_id: contract.id,
        p_wallet_type: 'SAVING',
        p_action: 'DEPOSIT',
        p_amount: Number(amount),
        p_channel: channel,
        p_branch_id: contract.branch_id,
        p_note: note.trim() || undefined,
      });
    },
    onSuccess: () => onSuccess('contract.action_saving_deposit_success'),
    onError: setApiError,
  });

  const parsedAmount = Number(amount);
  const canSubmit = parsedAmount > 0 && !mutation.isPending;

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t('contract.savingDeposit_title')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="modal-content">
          {error && (
            <div key={errorKey} className="alert alert-danger mb-4 animate-pop-in">
              <XCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
            <div className="font-medium text-sm">{contract.code_display ?? contract.code}</div>
            <div className="text-xs text-subtle">{t(`contract.state_${contract.state}`, { defaultValue: contract.state })} · {t('contract.savingBalance')}: {fmtCurrency(contract.saving_balance ?? 0)}</div>
          </div>

          <div className="form-grid">
            <div className="flex flex-col">
              <label className="form-label">{t('contract.amount')}</label>
              <Input
                type="number"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                placeholder="0"
                className="w-full"
                autoFocus
              />
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('contract.savingDeposit_channel')}</label>
              <Select
                options={[
                  { value: 'CASH', label: t('contract.channel_cash') },
                  { value: 'TRANSFER', label: t('contract.channel_transfer') },
                ]}
                value={channel}
                onChange={val => setChannel(val as string)}
              />
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('contract.note')}</label>
              <Input
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder={t('contract.savingDeposit_notePlaceholder')}
                className="w-full"
              />
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            color="primary"
            onClick={() => mutation.mutate()}
            disabled={!canSubmit}
          >
            {mutation.isPending ? t('common.loading') : t('contract.action_saving_deposit')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ── Cancel Saving Modal ───────────────────────────────────────────────────

// Cancel a SAVING contract that still holds saving money (BE RESPONSE 2026-11-29 §2).
// Saving may not stay in a cancelled contract: it goes back to the customer, or part
// of it pays the company's cancellation fee. Three calls, each complete on its own:
//   1. fee  → fn_bill_contract_fee (SERVICE_CHARGE bill paid from SAVING_WALLET, no PIN)
//   2. rest → fn_bill_saving_cashout (CASH / TRANSFER, PIN)
//   3.      → fn_contract_cancel (same PIN)
// A step that fails stops the run; the ones already done are shown and the button
// runs only what is left, so a press after a failure never charges or refunds twice.
type CancelSavingStep = 'fee' | 'refund' | 'cancel';

const CANCEL_SAVING_RUNNING_KEY: Record<CancelSavingStep, string> = {
  fee: 'contract.cancelSaving_stepFee',
  refund: 'contract.cancelSaving_stepRefund',
  cancel: 'contract.cancelSaving_stepCancel',
};

interface PayoutBankAccount {
  id: number;
  bank_code: string | null;
  bank_name: string;
  branch_id: number;
  branch_name: string;
  account_number: string | null;
  account_number_display: string | null;
  account_name: string;
  is_promptpay: boolean;
  is_default: boolean;
}

function CancelSavingModal({ open, contract, onClose }: {
  open: boolean;
  contract: ContractForActions;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const invalidate = useContractInvalidate(contract.id);

  // The balance the window opened with. The contract refetches after a step, and the
  // fee + refund split must stay what the user agreed to.
  const [balanceAtOpen, setBalanceAtOpen] = useState(contract.saving_balance ?? 0);
  const [feeAmount, setFeeAmount] = useState('');
  const [refundChannel, setRefundChannel] = useState<'CASH' | 'TRANSFER'>('CASH');
  const [bankAccountId, setBankAccountId] = useState('');
  const [closeReason, setCloseReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [running, setRunning] = useState<CancelSavingStep | null>(null);
  const [doneSteps, setDoneSteps] = useState<Set<CancelSavingStep>>(new Set());
  const doneRef = useRef<Set<CancelSavingStep>>(new Set());
  const [view, setView] = useState<'form' | 'done'>('form');
  const [resultState, setResultState] = useState('CANCELLED');
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (open) {
      setBalanceAtOpen(contract.saving_balance ?? 0);
      setFeeAmount('');
      setRefundChannel('CASH');
      setBankAccountId('');
      setCloseReason(null);
      setNote('');
      setPin('');
      setError('');
      setRunning(null);
      doneRef.current = new Set();
      setDoneSteps(new Set());
      setView('form');
      setConfirmClose(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const fee = Number(feeAmount) || 0;
  const feeTooHigh = fee > balanceAtOpen;
  const refund = Math.max(0, balanceAtOpen - fee);
  const needsFee = fee > 0;
  const needsRefund = refund > 0;
  const anyDone = doneSteps.size > 0;

  const { data: bankAccounts } = useQuery({
    queryKey: ['bank-accounts', contract.holding_id],
    queryFn: () => apiClient.get<PayoutBankAccount[]>(
      `/v_bank_accounts?holding_id=eq.${contract.holding_id}&branch_id=not.is.null&is_active=eq.true&order=is_default.desc,bank_name.asc`,
    ),
    enabled: open && needsRefund && refundChannel === 'TRANSFER',
    staleTime: 5 * 60 * 1000,
  });
  useEffect(() => {
    if (refundChannel === 'TRANSFER' && bankAccounts?.length && !bankAccountId) {
      setBankAccountId(String((bankAccounts.find(b => b.is_default) ?? bankAccounts[0]).id));
    }
  }, [refundChannel, bankAccounts, bankAccountId]);

  const canSubmit = running === null
    && pin.length === 6
    && !!closeReason
    && !feeTooHigh
    && (!needsRefund || doneSteps.has('refund') || refundChannel === 'CASH' || !!bankAccountId);

  const markDone = (s: CancelSavingStep) => {
    doneRef.current = new Set(doneRef.current).add(s);
    setDoneSteps(doneRef.current);
  };

  const run = async () => {
    setError('');
    let at: CancelSavingStep = 'fee';
    try {
      if (needsFee && !doneRef.current.has('fee')) {
        at = 'fee';
        setRunning('fee');
        await apiClient.rpc('fn_bill_contract_fee', {
          p_contract_id: contract.id,
          p_amount: fee,
          p_description: t('contract.cancelSaving_feeDescription'),
          p_charge_type: 'SERVICE_CHARGE',
          p_channel: 'SAVING_WALLET',
        });
        markDone('fee');
      }
      if (needsRefund && !doneRef.current.has('refund')) {
        at = 'refund';
        setRunning('refund');
        await apiClient.rpc('fn_bill_saving_cashout', {
          p_contract_id: contract.id,
          p_amount: refund,
          p_channel: refundChannel,
          p_bank_account_id: refundChannel === 'TRANSFER' ? Number(bankAccountId) : null,
          p_note: note.trim() || null,
          p_pin: pin,
        });
        markDone('refund');
      }
      at = 'cancel';
      setRunning('cancel');
      const res = await apiClient.rpc<{ id: number; state: string }>('fn_contract_cancel', {
        p_contract_id: contract.id,
        p_close_reason: closeReason,
        p_note: note.trim() || undefined,
        p_pin: pin,
      });
      setResultState(res?.state ?? 'CANCELLED');
      setView('done');
    } catch (err) {
      const msg = err instanceof ApiError ? translateApiError(err, t) || err.message : String(err);
      setError(t('contract.cancelSaving_failedAt', { step: t(`contract.cancelSaving_name_${at}`), error: msg }));
    } finally {
      setRunning(null);
      // A step may have moved money even when a later one failed: the page must show it.
      invalidate();
    }
  };

  const isDirty = !!feeAmount || !!closeReason || !!note || !!pin;
  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (running !== null) return;
    if (view === 'done') { forceClose(); return; }
    if (isDirty && !anyDone) { setConfirmClose(true); return; }
    forceClose();
  };

  const contractCode = contract.code_display ?? contract.code;
  const channelLabel = (c: string) => t(`contract.channel_${c.toLowerCase()}`);

  const doneRows: ActionDoneDetailRow[] = [
    ...(needsFee ? [{ label: t('contract.cancelSaving_feeAmount'), value: fmtCurrency(fee) }] : []),
    ...(needsRefund ? [{ label: `${t('contract.cancelSaving_refundAmount')} (${channelLabel(refundChannel)})`, value: fmtCurrency(refund), emphasis: true }] : []),
  ];

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
        <div className="flex flex-col overflow-hidden">
          <div className="modal-header">
            <h2 className="modal-title">{t('contract.cancelSaving_title')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
          </div>
          {view === 'done' ? (
            <ActionDoneView
              headline={t('contract.action_cancel_done_headline', { defaultValue: 'Contract cancelled' })}
              contractCode={contractCode}
              tone="warning"
              stateTransition={{ from: t('contract.state_SAVING'), to: t(`contract.state_${resultState}`, { defaultValue: resultState }), toColor: 'warning' }}
              detailRows={doneRows}
              onClose={forceClose}
            />
          ) : (
            <>
              <div className="modal-content">
                <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-bold text-sm">{contractCode}</div>
                  <div className="text-xs text-subtle">
                    {t('contract.cancelSaving_balance')}: <span className="tabular-nums">{fmtCurrency(balanceAtOpen)}</span>
                  </div>
                </div>

                {anyDone && (
                  <div className="alert alert-warning mb-4">
                    <AlertTriangle size={16} />
                    <div className="flex flex-col gap-0.5">
                      <span className="font-medium">{t('contract.cancelSaving_stepsDone')}</span>
                      {doneSteps.has('fee') && <span>{t('contract.cancelSaving_feeDone', { amount: fmtCurrency(fee) })}</span>}
                      {doneSteps.has('refund') && <span>{t('contract.cancelSaving_refundDone', { amount: fmtCurrency(refund), channel: channelLabel(refundChannel) })}</span>}
                    </div>
                  </div>
                )}

                <div className="form-grid">
                  {balanceAtOpen > 0 && (
                    <div className="flex flex-col">
                      <label className="form-label">{t('contract.cancelSaving_feeAmount')}</label>
                      <MaskedInput
                        mask="number"
                        decimalScale={2}
                        value={feeAmount}
                        onChange={raw => setFeeAmount(raw)}
                        placeholder="0"
                        className="w-full"
                        disabled={anyDone}
                      />
                      <FormErrorMessage error={feeTooHigh ? { message: t('contract.cancelSaving_feeTooHigh') } : undefined} />
                      {!feeTooHigh && (
                        <div className="text-xs text-subtle mt-1">
                          {t('contract.cancelSaving_refundAmount')}: <span className="font-medium tabular-nums">{fmtCurrency(refund)}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {needsRefund && !feeTooHigh && (
                    <div className="flex flex-col">
                      <label className="form-label">{t('contract.cancelSaving_refundChannel')} *</label>
                      <Select
                        options={REFUND_CHANNEL_VALUES.map(v => ({ value: v, label: channelLabel(v) }))}
                        value={refundChannel}
                        onChange={(val) => { setRefundChannel((val as 'CASH' | 'TRANSFER') || 'CASH'); setBankAccountId(''); }}
                        searchable={false}
                        showChevron
                        disabled={doneSteps.has('refund')}
                      />
                    </div>
                  )}

                  {needsRefund && !feeTooHigh && refundChannel === 'TRANSFER' && (
                    <div className="flex flex-col min-w-0">
                      <label className="form-label">{t('wallet.bankAccount')} *</label>
                      <BankAccountSelect
                        accounts={bankAccounts ?? []}
                        valueOf={b => String(b.id)}
                        value={bankAccountId}
                        onChange={val => setBankAccountId(val ?? '')}
                      />
                    </div>
                  )}

                  <div className="flex flex-col">
                    <label className="form-label">{t('contract.closeReason')} *</label>
                    <Select
                      options={closeReasonOptions('cancel', t)}
                      value={closeReason}
                      onChange={(val) => setCloseReason((val as string) || null)}
                      placeholder={t('contract.selectCloseReason')}
                      showChevron
                    />
                  </div>

                  <div className="flex flex-col">
                    <label className="form-label">{t('contract.note')}</label>
                    <TextArea
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder={t('contract.notePlaceholder')}
                      rows={3}
                    />
                  </div>

                  {/* The split in one line before the PIN: a fee typed into the
                      wrong box (12-03, the whole 490 as fee) shows here as
                      "refund 0" before anything moves. */}
                  {balanceAtOpen > 0 && !feeTooHigh && !anyDone && (
                    refund === 0 ? (
                      <div className="alert alert-warning" data-testid="cancel-saving-summary">
                        <AlertTriangle size={16} />
                        <div className="flex flex-col gap-0.5">
                          <span className="font-medium tabular-nums">{t('contract.cancelSaving_summary', { fee: fmtCurrency(fee), refund: fmtCurrency(refund) })}</span>
                          <span>{t('contract.cancelSaving_noRefundWarning')}</span>
                        </div>
                      </div>
                    ) : (
                      <div className="px-3 py-2.5 rounded-md bg-surface border border-line text-sm font-medium tabular-nums" data-testid="cancel-saving-summary">
                        {t('contract.cancelSaving_summary', { fee: fmtCurrency(fee), refund: fmtCurrency(refund) })}
                      </div>
                    )
                  )}

                  <BranchPinInput value={pin} onChange={setPin} required />
                </div>
              </div>
              <ModalErrorBand message={error} onDismiss={() => setError('')} />
              <div className="modal-footer">
                <Button onClick={handleClose} disabled={running !== null}>{t('common.close')}</Button>
                <Button
                  color="danger"
                  onClick={() => { void run(); }}
                  disabled={!canSubmit}
                  startIcon={running ? <Loader2 size={16} className="animate-spin" /> : undefined}
                >
                  {running ? t(CANCEL_SAVING_RUNNING_KEY[running])
                    : anyDone ? t('contract.cancelSaving_continue')
                    : t('CANCEL_CONTRACT', { ns: 'contractActions' })}
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}


// ── Void Bill Modal ──────────────────────────────────────────────────────────

function VoidBillModal({ open, contract, onClose, onSuccess }: {
  open: boolean;
  contract: ContractForActions;
  onClose: () => void;
  onSuccess: (msgKey: string) => void;
}) {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) { setPin(''); setReason(''); setError(''); }
  }, [open]);

  // Fetch open bill for this contract
  const { data: bills } = useQuery({
    queryKey: ['contract-open-bills', contract.id],
    queryFn: () => apiClient.get<Array<{ id: number; code_display: string; total_amount: number }>>(
      `/v_bills?contract_id=eq.${contract.id}&status=eq.OPEN&bill_purpose=eq.CONTRACT_OPEN&select=id,code_display,total_amount&limit=1`
    ),
    enabled: open,
  });

  const bill = bills?.[0];

  const mutation = useMutation({
    mutationFn: async () => {
      if (!bill) throw new Error('No open bill found');
      await apiClient.rpc('fn_bill_cancel', {
        p_bill_id: bill.id,
        p_reason: reason,
        p_pin: pin,
      });
    },
    onSuccess: () => onSuccess('contract.action_void_bill_success'),
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  return (
    <Modal open={open} onClose={onClose} className="max-w-md">
      <div className="modal-content">
        <div className="modal-header">
          <h2 className="modal-title">{t('contract.action_void_bill')}</h2>
        </div>

        {bill && (
          <div className="alert alert-warning mb-4">
            <span>{t('contract.voidBill_warning', { code: bill.code_display, amount: fmtCurrency(bill.total_amount) })}</span>
          </div>
        )}

        {error && (
          <div className="alert alert-danger mb-4">
            <XCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        <div className="form-grid">
          <div className="flex flex-col">
            <label className="form-label">{t('contract.reason')} *</label>
            <TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
          </div>
          <BranchPinInput value={pin} onChange={setPin} required />
        </div>
      </div>
      <div className="modal-footer">
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button
          color="danger"
          onClick={() => mutation.mutate()}
          disabled={!bill || !reason || !pin || mutation.isPending}
        >
          {mutation.isPending ? t('common.loading') : t('contract.action_void_bill')}
        </Button>
      </div>
    </Modal>
  );
}

// ── Pending Payment Modal ────────────────────────────────────────────────────

type PaymentMethod = 'CASH' | 'TRANSFER' | 'SAVING_WALLET' | 'PARTNER_COLLECT';

interface PaymentLine {
  method: PaymentMethod;
  amount: number;
  bank_account_id: number | null;
}

const BASE_METHOD_VALUES = ['CASH', 'TRANSFER', 'PARTNER_COLLECT'] as const;

function PendingPaymentModal({ open, contract, onClose, onSuccess }: {
  open: boolean;
  contract: ContractForActions;
  onClose: () => void;
  onSuccess: (msgKey: string) => void;
}) {
  const { t } = useTranslation();
  const savingBalance = contract.saving_balance ?? 0;
  const { settle } = useBillSettle();

  // Fetch the opening bill — unpaid or part-paid. A part-paid one is what a
  // shop is left with when the first payment fell short; it still needs the rest.
  const { data: bills } = useQuery({
    queryKey: ['contract-open-bills', contract.id],
    queryFn: () => apiClient.get<Array<{ bill_id: number; bill_code_display: string; total_amount: number; remaining: number | null }>>(
      `/v_bill_detail?contract_id=eq.${contract.id}&status=in.(OPEN,PARTIAL)&bill_purpose=eq.CONTRACT_OPEN&select=bill_id,bill_code_display,total_amount,remaining&limit=1`
    ),
    enabled: open,
  });

  const bill = bills?.[0];
  // What is left to collect, as the bill itself says.
  const totalAmount = bill?.remaining ?? bill?.total_amount ?? 0;
  const isPartPaid = bill != null && bill.remaining != null && bill.remaining < bill.total_amount;

  // Channels the opening bill accepts. A shop takes only "collected at the
  // shop" (147 §2) — and a shop session can't read the method catalogue, so it
  // gets that one channel directly, the same rule the opening screen uses.
  // Staff read the catalogue for the contract's branch.
  const { isDealPartner } = useAuth();
  const { isPartnerBranch, isFundBranch } = useBranchIsPartner(open && !isDealPartner ? contract.branch_id : null);
  const { codes: allowedCodes, isLoading: catalogueLoading } = useAllowedPaymentMethods(
    isDealPartner ? null : 'CONTRACT_OPEN',
    isPartnerBranch,
    { enabled: open && !isDealPartner, isFundBranch },
  );
  const methodsLoading = !isDealPartner && catalogueLoading;
  // Keyed on the codes' contents: the helper hands back a fresh list each
  // render while its query is off, which would re-run the reset below forever.
  const allowedKey = allowedCodes.join(',');
  const methodAllowed = useCallback(
    (m: string) => (isDealPartner ? m === 'PARTNER_COLLECT' : !catalogueLoading && allowedKey.split(',').includes(m)),
    [isDealPartner, allowedKey, catalogueLoading],
  );
  const firstMethod = (BASE_METHOD_VALUES.find(m => methodAllowed(m)) ?? 'CASH') as PaymentMethod;

  const methodOptions = useMemo(() => {
    const opts = BASE_METHOD_VALUES
      .filter(v => methodAllowed(v))
      .map(v => ({ value: v as string, label: t(`paymentMethod.${v}`) }));
    if (savingBalance > 0 && methodAllowed('SAVING_WALLET')) {
      opts.push({ value: 'SAVING_WALLET', label: `${t('workspace.savingWallet')} (${fmtCurrency(savingBalance)})` });
    }
    return opts;
  }, [savingBalance, t, methodAllowed]);

  const [payments, setPayments] = useState<PaymentLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Saving wallet is auto-spent here too (see savingAutoFill.ts) — this modal
  // is the resume path for a contract already at PENDING_PAYMENT.
  const savingUsable = savingApplied(savingBalance, totalAmount);
  // Confirm gate when the rows leave saving unspent (no announce-on-entry).
  const [savingConfirmOpen, setSavingConfirmOpen] = useState(false);
  // Removing a payment row wipes a typed amount with no undo — confirm it.
  const [removePaymentIdx, setRemovePaymentIdx] = useState<number | null>(null);

  // Reset when opened
  useEffect(() => {
    if (open && totalAmount > 0 && !methodsLoading) {
      const usableSaving = methodAllowed('SAVING_WALLET') ? savingBalance : 0;
      setPayments((buildSavingSeededPayments(usableSaving, totalAmount) as PaymentLine[])
        .map(p => (p.method === 'SAVING_WALLET' || methodAllowed(p.method) ? p : { ...p, method: firstMethod })));
      setError('');
      setSavingConfirmOpen(false);
      setRemovePaymentIdx(null);
    }
  }, [open, totalAmount, savingBalance, methodsLoading, methodAllowed, firstMethod]);

  const totalPayment = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  const isBalanced = totalAmount > 0 && Math.abs(totalPayment - totalAmount) < 0.01;

  const savingUsed = payments
    .filter(p => p.method === 'SAVING_WALLET')
    .reduce((sum, p) => sum + (p.amount || 0), 0);
  const savingLeftUnused = unusedSaving(payments, savingBalance, totalAmount);

  const updatePayment = (idx: number, updates: Partial<PaymentLine>) => {
    setPayments(prev => prev.map((p, i) => {
      if (i !== idx) return p;
      const merged = { ...p, ...updates };
      if (merged.method === 'SAVING_WALLET') {
        merged.amount = Math.min(merged.amount, savingBalance);
      }
      return merged;
    }));
  };

  // Gate: paying while saving goes unspent needs an explicit yes.
  const onConfirmClick = () => {
    if (!isBalanced || !bill) return;
    if (savingLeftUnused > 0.01) { setSavingConfirmOpen(true); return; }
    void handleConfirm();
  };

  const handleConfirm = async () => {
    if (!isBalanced || !bill) return;
    setSavingConfirmOpen(false);
    setLoading(true);
    setError('');
    try {
      // Pressing again after a failure adds only what the bill doesn't have
      // yet, then confirms (a paid bill is only confirmed).
      await settle({
        billId: bill.bill_id,
        tenders: payments.map(p => ({ method: p.method, amount: p.amount, bank_account_id: p.bank_account_id })),
        confirm: { p_contract_id: contract.id },
      });
      onSuccess('contract.action_continue_pay_success');
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else {
        setError(String(err));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} className="max-w-lg">
      <div className="modal-content">
        <div className="modal-header">
          <h2 className="modal-title">{t('contract.action_continue_pay')}</h2>
          {bill && <span className="text-xs font-mono text-subtle">{bill.bill_code_display}</span>}
        </div>

        {error && (
          <div className="alert alert-danger mb-4">
            <XCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {!bill ? (
          <div className="text-sm text-subtle py-4">{t('common.loading')}</div>
        ) : (
          <div className="flex flex-col gap-4">
            {/* Bill total — and, on a part-paid bill, what is still owed */}
            <div className="flex flex-col gap-1 p-3 rounded-lg border border-line bg-surface">
              <div className="flex justify-between items-center">
                <span className="text-sm font-medium">{t('workspace.total')}</span>
                <span className="font-semibold tabular-nums">{fmtCurrency(bill.total_amount)}</span>
              </div>
              {isPartPaid && (
                <div className="flex justify-between items-center text-warning-fg">
                  <span className="text-sm font-medium">{t('contract.stillToCollect')}</span>
                  <span className="font-semibold tabular-nums">{fmtCurrency(totalAmount)}</span>
                </div>
              )}
            </div>

            {/* Payment lines */}
            <div className="flex flex-col gap-3">
              <label className="form-label">{t('wizard.paymentMethods')}</label>
              {payments.map((payment, idx) => (
                <div
                  key={idx}
                  className={`border rounded-lg p-3 flex flex-col gap-3 ${
                    payment.method === 'SAVING_WALLET'
                      ? 'border-info-border bg-info-soft'
                      : 'border-line'
                  }`}
                >
                  <div className="flex gap-3 items-end">
                    <div className="flex flex-col" style={{ width: '10rem' }}>
                      <label className="form-label text-xs">{t('wizard.method')}</label>
                      <Select
                        options={methodOptions}
                        value={payment.method}
                        onChange={(val) => updatePayment(idx, { method: val as PaymentMethod, bank_account_id: null })}
                        size="sm"
                      />
                    </div>
                    <div className="flex flex-col flex-1 min-w-0">
                      <label className="form-label text-xs">{t('contract.amount')}</label>
                      <MaskedInput
                        mask="number"
                        decimalScale={2}
                        value={String(payment.amount || '')}
                        onChange={(raw) => updatePayment(idx, { amount: parseFloat(raw) || 0 })}
                        size="sm"
                        className="w-full"
                        endIcon={<ChevronsRight size={14} />}
                        onEndIconClick={() => {
                          const otherTotal = payments.reduce((sum, p, i) => i === idx ? sum : sum + (p.amount || 0), 0);
                          const remaining = Math.max(0, totalAmount - otherTotal);
                          const fill = payment.method === 'SAVING_WALLET'
                            ? Math.min(savingBalance, remaining)
                            : remaining;
                          updatePayment(idx, { amount: fill });
                        }}
                      />
                    </div>
                    {payments.length > 1 && (
                      <Button
                        size="sm"
                        className="shrink-0"
                        startIcon={<Trash2 size={14} />}
                        onClick={() => setRemovePaymentIdx(idx)}
                      />
                    )}
                  </div>
                  {payment.method === 'SAVING_WALLET' && (
                    <SavingRowNote used={payment.amount || 0} available={savingUsable} />
                  )}
                  {payment.method === 'TRANSFER' && (
                    <div className="flex flex-col">
                      <label className="form-label text-xs">{t('wizard.bankAccount')}</label>
                      <BranchPaymentAccountField
                        active={payment.method === 'TRANSFER'}
                        onResolve={(id) => updatePayment(idx, { bank_account_id: id })}
                      />
                    </div>
                  )}
                </div>
              ))}
              <Button size="sm" onClick={() => {
                const remaining = totalAmount - totalPayment;
                setPayments(prev => [...prev, { method: firstMethod, amount: remaining > 0 ? remaining : 0, bank_account_id: null }]);
              }} startIcon={<Plus size={14} />}>
                {t('wizard.addPayment')}
              </Button>
            </div>

            {/* Total check */}
            <div className={`flex justify-between items-center p-3 rounded-lg border ${
              isBalanced ? 'border-success-border bg-success-soft' : 'border-warning-border bg-warning-soft'
            }`}>
              <span className="text-sm">{t('wizard.totalPayment')}</span>
              <span className={`font-semibold tabular-nums ${isBalanced ? 'text-success' : 'text-warning-fg'}`}>
                {fmtCurrency(totalPayment)}
              </span>
            </div>

            {/* Saving wallet left unspent — live band; the gate is at Confirm. */}
            <SavingUnusedWarning unused={savingLeftUnused} />
          </div>
        )}
      </div>
      <div className="modal-footer">
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button
          color="primary"
          onClick={onConfirmClick}
          disabled={loading || !isBalanced}
          startIcon={loading ? <Loader2 size={16} className="animate-spin" /> : undefined}
        >
          {loading ? t('common.loading') : t('wizard.confirmPayment')}
        </Button>
      </div>

      {/* Removing a payment row — always mounted, `open` controls it. */}
      <ConfirmDialog
        open={removePaymentIdx !== null}
        onClose={() => setRemovePaymentIdx(null)}
        onConfirm={() => {
          setPayments(prev => prev.filter((_, i) => i !== removePaymentIdx));
          setRemovePaymentIdx(null);
        }}
        title={t('wizard.removePaymentTitle')}
        message={t('wizard.removePaymentBody', {
          method: removePaymentIdx !== null && payments[removePaymentIdx]
            ? t(`paymentMethod.${payments[removePaymentIdx].method}`)
            : '',
          amount: fmtCurrency(
            removePaymentIdx !== null ? payments[removePaymentIdx]?.amount ?? 0 : 0,
          ),
        })}
        confirmLabel={t('common.remove')}
      />

      {/* Saving left unspent — confirm gate. Always mounted. */}
      <SavingUnusedConfirmDialog
        open={savingConfirmOpen}
        onClose={() => setSavingConfirmOpen(false)}
        onConfirm={() => void handleConfirm()}
        used={savingUsed}
        available={savingUsable}
      />
    </Modal>
  );
}

// ── Pay Installment Modal ────────────────────────────────────────────────────

type InstallmentChannel = 'CASH' | 'TRANSFER' | 'SAVING_WALLET' | 'CREDIT_WALLET' | 'INSURANCE_WALLET';

interface PayInstallmentResult {
  bill_payment_id: number;
  bill_id: number;
  bill_code: string;
  bill_type: 'INVOICE';
  bill_purpose: string;
  total_amount: number;
  amount: number;
  credit_used: number;
  days_early: number | null;
  /** mig 1407: the day the bill actually landed on, and why (fund day close §D2). */
  bill_date?: string;
  bill_day?: BillDay | null;
  /** mig 1950: the figures of the payoff gate this payment went through with a
   *  reason; null when the payment was not gated. */
  payoff_gate_passed?: CounterPayoffGate | null;
}

// fn_payment_slip_precheck response (staff view). Null fields are dropped by the
// backend, so everything past is_duplicate/dup_count is optional.
interface SlipPrecheck {
  is_duplicate: boolean;
  dup_count?: number;
  match_via?: 'HASH' | 'TXREF' | 'HASH+TXREF';
  own_prior_submission_id?: number;
  own_prior_status?: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  own_prior_submitted_at?: string;
  dup_first_submission_id?: number;
  dup_first_code_display?: string;
  dup_first_status?: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  dup_first_submitted_at?: string;
  dup_cross_customer?: boolean;
}

const dupStatusColor = (s: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'CANCELLED'): 'warning' | 'success' | 'danger' | 'default' => {
  switch (s) {
    case 'PENDING_REVIEW': return 'warning';
    case 'APPROVED': return 'success';
    case 'REJECTED': return 'danger';
    case 'CANCELLED': return 'default';
  }
};

interface ContractAfterPay {
  id: number;
  outstanding_amount: number | null;
  credit_balance: number | null;
  saving_balance: number | null;
  insurance_balance: number | null;
  paid_installment_count: number | null;
  total_installments: number | null;
  next_due_amount: number | null;
  next_due_date: string | null;
  state: string;
}

/** What fn_payment_submission_create answers. A duplicate image is ok:true with
 *  status REJECTED, and `duplicate_of_code` names the earlier slip. */
interface SubmissionCreated {
  submission_id: number | null;
  status?: string;
  submission_code?: string | null;
  duplicate_of_code?: string | null;
}

function PayInstallmentModal({ open, contract, onClose, onGoPayoff }: {
  open: boolean;
  contract: ContractForActions;
  onClose: () => void;
  /** ไปปิดจบ from the payoff gate (mig 1950): close this window and open the
   *  payoff window, with the discount to start it on (null = its own figure). */
  onGoPayoff: (discount: number | null) => void;
  /** Unused by this modal — success is shown in-modal. Kept for prop-shape parity with other action modals. */
  onSuccess?: (msgKey: string, override?: ReactNode) => void;
}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const invalidate = useContractInvalidate(contract.id);
  const slipSpec = SLIP_SPEC;

  const outstanding = contract.outstanding_amount ?? 0;
  const nextDue = contract.next_due_amount ?? contract.installment_amount ?? 0;
  const savingBalance = contract.saving_balance ?? 0;
  const creditBalance = contract.credit_balance ?? 0;
  const insuranceBalance = contract.insurance_balance ?? 0;
  const unpaidCount = Math.max(0, (contract.total_installments ?? 0) - (contract.paid_installment_count ?? 0));

  // Two payment paths in one modal — the divider is the slip:
  //  • 'payNow'     → cash / transfer taken at the counter, staff-verified.
  //                   fn_contract_installment_pay → bill PAID immediately. No slip.
  //  • 'slipReview' → customer sent a transfer slip. Slip REQUIRED.
  //                   fn_media_attach + fn_payment_submission_create → PENDING_REVIEW.
  //                   No money booked until a reviewer approves the queued submission.
  // Keeping them as separate modes (not two disconnected buttons) makes it
  // impossible to fire the wrong RPC: the slip upload only exists on 'slipReview'.
  const slipReviewAvailable = contract.state === 'ACTIVE'
    || contract.state === 'WAIT_LEGAL_PROCESS'
    || contract.state === 'ON_LEGAL_PROCESS';
  const navigate = useNavigate();

  const [mode, setMode] = useState<'payNow' | 'slipReview'>('payNow');
  const [view, setView] = useState<'form' | 'done'>('form');
  const [amount, setAmount] = useState('');
  const [channel, setChannel] = useState<InstallmentChannel>('CASH');
  const [bankAccountId, setBankAccountId] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  // The caught error behind `error`, kept with the message it produced so the
  // band's way-out link (the open payoff bill, mig 1736) only shows while that
  // same message is on screen.
  const [errorCause, setErrorCause] = useState<{ err: unknown; message: string } | null>(null);
  const [result, setResult] = useState<PayInstallmentResult | null>(null);
  // slipReview done-view payload (the submission that was queued for review)
  const [submissionResult, setSubmissionResult] = useState<{
    submissionId: number | null;
    amount: number;
    previewUrl: string | null;
    /** The backend turned the slip down on arrival: same image as an earlier slip (mig 1597). */
    rejected: boolean;
    submissionCode: string | null;
    duplicateOfCode: string | null;
  } | null>(null);
  /** R2 key of the slip the user uploaded in this modal session, before fn_media_attach. */
  const [slipKey, setSlipKey] = useState<string | null>(null);
  const [slipFile, setSlipFile] = useState<File | null>(null);
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string | null>(null);
  const [slipUploading, setSlipUploading] = useState(false);
  // Snapshot the contract state at submit time so the done view can show before→after deltas
  const [beforeSnapshot, setBeforeSnapshot] = useState<{
    outstanding: number;
    creditBalance: number;
    paidCount: number;
    totalInstallments: number;
  } | null>(null);
  // Duplicate-slip precheck (doc: slip_duplicate_warn_before_submit). When the
  // just-attached slip matches a prior submission, hold the media_id + precheck
  // result here and show an advisory dialog. Advisory only — the user can always
  // proceed. null = no pending warning.
  const [dupPrecheck, setDupPrecheck] = useState<{ mediaId: number; info: SlipPrecheck } | null>(null);
  // The payoff gate (mig 1950): the params of SALE.STATE.PAYMENT_COVERS_PAYOFF
  // while its box is open, and the reason the payment then went through with.
  const [payoffGate, setPayoffGate] = useState<CounterPayoffGate | null>(null);
  const [notPayoffReason, setNotPayoffReason] = useState<string | null>(null);

  // Reset ONLY on the closed→open transition. Keying this on nextDue/outstanding
  // too made it re-run after a successful payment: onSuccess invalidates the
  // contract, the refetched outstanding/nextDue change, the effect fires again
  // while still open, and setView('form') wiped the just-shown done view — the
  // "flash success then back to form" bug. A ref pins the reset to the open edge.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      const defaultAmount = nextDue > 0 ? nextDue : (outstanding > 0 ? outstanding : 0);
      setMode('payNow');
      setAmount(defaultAmount > 0 ? String(defaultAmount) : '');
      setChannel('CASH');
      setBankAccountId(null);
      setReference('');
      setNote('');
      setError('');
      setView('form');
      setResult(null);
      setSubmissionResult(null);
      setBeforeSnapshot(null);
      setSlipKey(null);
      setSlipFile(null);
      setSlipPreviewUrl(null);
      setSlipUploading(false);
      setDupPrecheck(null);
      setPayoffGate(null);
      setNotPayoffReason(null);
    }
    wasOpen.current = open;
  }, [open, nextDue, outstanding]);

  const setApiError = (err: unknown) => {
    if (err instanceof ApiError) {
      // Friendly copy for the CREDIT-off overpayment reject (server backstop for
      // the client-side overpayBlocked guard) — the raw BE message is technical.
      if (err.code?.includes('OVERPAYMENT_NOT_ALLOWED') || err.messageKey?.includes('overpayment')) {
        setError(t('contract.payInstallment_overpayBlocked', { outstanding: fmtCurrency(outstanding) }));
        return;
      }
      const translated = translateApiError(err, t);
      setError(translated || err.message);
      setErrorCause({ err, message: translated || err.message });
    } else {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // Existing slip count drives the next ALBUM idx + sort_order.
  const { data: slipCount = 0 } = useQuery({
    queryKey: ['entity-media-count', 'CONTRACT', contract.id, 'PAYMENT_SLIP'],
    queryFn: async () => {
      const rows = await apiClient.get<{ entity_media_id: number }[]>(
        `/v_entity_media?entity_type=eq.CONTRACT&entity_id=eq.${contract.id}&usage_type=eq.PAYMENT_SLIP&select=entity_media_id`,
      );
      return rows.length;
    },
    enabled: open,
    staleTime: 0,
  });

  const handleSlipUpload = async (images: UploadedImage[]) => {
    if (images.length === 0) return;
    // A replaced upload stays unused; nothing deletes it (DELETE /media retired 2026-12-01).
    if (slipPreviewUrl) {
      URL.revokeObjectURL(slipPreviewUrl);
    }
    setSlipUploading(true);
    setError('');
    try {
      const img = images[0];
      const results = await beMediaUploadFromImage({
        type: CONTRACT_PAYMENT_SLIP_TYPE,
        image: img,
        sizes: CONTRACT_PAYMENT_SLIP_SIZES,
        params: { contract_id: contract.id, idx: slipCount },
      });
      const key = results.lg?.key ?? Object.values(results)[0]?.key;
      if (!key) throw new Error('Upload returned no key');
      const file = img.file ?? img.originalFile ?? null;
      setSlipKey(key);
      setSlipFile(file);
      setSlipPreviewUrl(img.preview ?? (file ? URL.createObjectURL(file) : null));
    } catch (err) {
      setApiError(err);
      setSlipKey(null);
      setSlipFile(null);
      setSlipPreviewUrl(null);
    } finally {
      setSlipUploading(false);
    }
  };

  const handleSlipClear = () => {
    if (slipPreviewUrl) {
      URL.revokeObjectURL(slipPreviewUrl);
    }
    setSlipKey(null);
    setSlipFile(null);
    setSlipPreviewUrl(null);
  };

  const handleCloseWithCleanup = () => {
    // A slip uploaded but never submitted stays unused in storage; clients can't
    // delete stored files (DELETE /media retired 2026-12-01, 410).
    onClose();
  };

  // After success, re-fetch the contract row to show new outstanding / credit / paid count
  const { data: contractAfter } = useQuery({
    queryKey: ['contract-after-pay', contract.id, result?.bill_id],
    queryFn: () => apiClient.get<ContractAfterPay[]>(
      // All three wallet balances, not just credit: paying from a wallet now
      // takes the money as the line is entered, so every balance the screen
      // shows has moved by the time this runs.
      `/v_contracts?id=eq.${contract.id}&select=id,outstanding_amount,credit_balance,saving_balance,insurance_balance,paid_installment_count,total_installments,next_due_amount,next_due_date,state`,
    ).then(rows => rows[0] ?? null),
    enabled: view === 'done' && result != null,
    staleTime: 0,
  });

  // Which channels this contract's branch accepts for an installment (doc 144
  // §2, mig 1266/1268). A deal-partner shop does not collect instalments — the
  // customer transfers to the fund's account — so CASH disappears there and
  // TRANSFER + wallets remain; an internal branch is unchanged. The rule is
  // read from v_purpose_allowed_methods, never hardcoded, and the server
  // refuses a wrong channel with PARTNER_METHOD_REQUIRED regardless.
  const { isPartnerBranch, isFundBranch } = useBranchIsPartner(open ? contract.branch_id : null);
  const { codes: purposeMethods, isLoading: purposeMethodsLoading } = useAllowedPaymentMethods(
    'CONTRACT_PAYMENT',
    isPartnerBranch,
    { enabled: open, isFundBranch },
  );
  const channelAllowed = useCallback(
    (m: string) => purposeMethodsLoading || purposeMethods.length === 0 || purposeMethods.includes(m),
    [purposeMethods, purposeMethodsLoading],
  );

  const channelOptions = useMemo(() => {
    const opts: { value: InstallmentChannel; label: string; disabled?: boolean }[] = [];
    if (channelAllowed('CASH')) opts.push({ value: 'CASH', label: t('paymentMethod.CASH') });
    if (channelAllowed('TRANSFER')) opts.push({ value: 'TRANSFER', label: t('paymentMethod.TRANSFER') });
    if (savingBalance > 0 && channelAllowed('SAVING_WALLET')) {
      opts.push({
        value: 'SAVING_WALLET',
        label: `${t('paymentMethod.SAVING_WALLET')} (${fmtCurrency(savingBalance)})`,
      });
    }
    if (creditBalance > 0 && channelAllowed('CREDIT_WALLET')) {
      opts.push({
        value: 'CREDIT_WALLET',
        label: `${t('paymentMethod.CREDIT_WALLET')} (${fmtCurrency(creditBalance)})`,
      });
    }
    if (insuranceBalance > 0 && unpaidCount === 1 && channelAllowed('INSURANCE_WALLET')) {
      opts.push({
        value: 'INSURANCE_WALLET',
        label: `${t('paymentMethod.INSURANCE_WALLET')} (${fmtCurrency(insuranceBalance)})`,
      });
    }
    return opts;
  }, [t, savingBalance, creditBalance, insuranceBalance, unpaidCount, channelAllowed]);

  // The picker starts on CASH; at a partner branch that value is not in its own
  // option list, so move it to the first channel the branch does accept once
  // the rule has loaded.
  //
  // Only while the form is still being filled in. Paying from a wallet empties
  // it, which drops that channel from the list — and rewriting the choice then
  // would make the receipt claim the customer paid cash.
  useEffect(() => {
    if (view !== 'form') return;
    if (channelOptions.length === 0) return;
    if (channelOptions.some(o => o.value === channel)) return;
    setChannel(channelOptions[0].value);
  }, [channelOptions, channel, view]);

  const parsedAmount = Number(amount) || 0;
  const walletBalance = channel === 'SAVING_WALLET' ? savingBalance
    : channel === 'CREDIT_WALLET' ? creditBalance
    : channel === 'INSURANCE_WALLET' ? insuranceBalance
    : Infinity;
  const walletExceeded = parsedAmount > walletBalance;

  // Overpayment: a company with CREDIT disabled can't hold customer credit, so the
  // backend rejects an installment payment above the outstanding amount (whole bill
  // fails). Block it client-side with a friendly message; credit-enabled companies
  // overflow into credit as before, so no block there. (§3b, doc 123.)
  const features = useCompanyFeatures(contract.company_id ?? null);
  const overpayBlocked = !features.credit && outstanding > 0 && parsedAmount > outstanding + 0.001;

  // Auto credit applied for CASH/TRANSFER (informational)
  const autoCredit = channel === 'CASH' || channel === 'TRANSFER'
    ? Math.min(creditBalance, parsedAmount)
    : 0;
  const cashRequired = Math.max(0, parsedAmount - autoCredit);

  // The first press sends no p_not_payoff_reason; only รับเป็นค่างวดปกติ in the
  // payoff gate re-sends the same body with the reason the staff typed (mig 1950).
  const mutation = useMutation({
    mutationFn: (reason: string | null) => apiClient.rpc<PayInstallmentResult>('fn_contract_installment_pay', {
      p_contract_id: contract.id,
      p_amount: parsedAmount,
      p_channel: channel,
      p_branch_id: contract.branch_id,
      p_bank_account_id: channel === 'TRANSFER' && bankAccountId ? Number(bankAccountId) : null,
      p_reference: reference.trim() || null,
      p_note: note.trim() || null,
      ...(reason ? { p_not_payoff_reason: reason } : {}),
    }),
    onSuccess: (res, reason) => {
      setPayoffGate(null);
      setNotPayoffReason(res.payoff_gate_passed ? reason : null);
      // The gated payment writes a contract note itself ([PAYMENT_NOT_PAYOFF]).
      if (res.payoff_gate_passed) queryClient.invalidateQueries({ queryKey: ['contract-notes', contract.id] });
      setBeforeSnapshot({
        outstanding,
        creditBalance,
        paidCount: contract.paid_installment_count ?? 0,
        totalInstallments: contract.total_installments ?? 0,
      });
      setResult(res);
      setView('done');
      invalidate();
    },
    onError: (err) => {
      // The amount could pay the contract off: ask in the gate, with the
      // figures the error carries. Nothing was recorded.
      if (err instanceof ApiError && err.code === 'SALE.STATE.PAYMENT_COVERS_PAYOFF' && err.messageParams) {
        setError('');
        setPayoffGate(err.messageParams as unknown as CounterPayoffGate);
        return;
      }
      // Any other answer, also to the gate's own press: back to this window.
      setPayoffGate(null);
      setApiError(err);
    },
  });

  // slipReview path: register the slip media, then create a PENDING_REVIEW
  // submission (staff-on-behalf, submit_channel='WEB'). No money moves here —
  // a reviewer approves the queued submission, which fires the real payment.
  // Mirrors the former standalone AttachSlipModal (per UI_SUMMARY/64 §6).
  //
  // Duplicate precheck: after fn_media_attach we ask fn_payment_slip_precheck
  // whether this exact slip was already submitted. If so we STOP and show an
  // advisory dialog (proceed / cancel). Advisory only — never blocks. If the
  // precheck errors or times out, we skip the warning and create as normal
  // (per doc: precheck must never become a failure point in the payment flow).

  // Create step only — takes an already-attached media_id. Shared by the
  // straight-through path and the "proceed anyway" button on the dup dialog.
  const createSubmission = async (mediaId: number) =>
    apiClient.rpc<SubmissionCreated>(
      'fn_payment_submission_create',
      {
        p_contract_id: contract.id,
        p_amount: parsedAmount,
        p_media_id: mediaId,
        p_note: note.trim() || null,
        p_submit_channel: 'WEB',
        // PostgREST RPC overload: send all keys; null for unused fields.
        p_transfer_at: null,
        p_sender_account_name: null,
        p_sender_bank: null,
        p_sender_account_no: null,
        p_receiver_account_name: null,
        p_receiver_bank: null,
        p_receiver_account_no: null,
        p_transaction_ref: null,
        p_ocr_source: 'MANUAL',
      },
    );

  const slipMutation = useMutation({
    mutationFn: async () => {
      if (!slipKey) {
        throw new Error(t('contract.attachSlip_needSlip', { defaultValue: 'Please upload a slip image' }));
      }
      if (parsedAmount <= 0) {
        throw new Error(t('contract.attachSlip_needAmount', { defaultValue: 'Please enter the amount' }));
      }
      if (!user?.holding_id) {
        throw new Error('Missing holding context');
      }
      const mediaRes = await apiClient.rpc<{ media_id: number; entity_media_id: number }>(
        'fn_media_attach',
        {
          p_holding_id: user.holding_id,
          p_storage_path: toStoragePath(slipKey),
          p_variants_json: null,
          p_media_type: 'IMAGE',
          p_access_level: 'CONFIDENTIAL',
          p_mime_type: mimeFromKey(slipKey),
          p_file_size_bytes: slipFile?.size ?? null,
          p_original_filename: slipFile?.name ?? null,
          p_entity_type: 'CONTRACT',
          p_entity_id: contract.id,
          p_usage_type: 'PAYMENT_SLIP',
          p_sort_order: slipCount,
          p_caption: t('contract.payInstallment_slipCaption', { defaultValue: 'Slip' }),
        },
      );
      // Advisory precheck — never let it break the flow.
      let precheck: SlipPrecheck | null = null;
      try {
        precheck = await apiClient.rpc<SlipPrecheck>('fn_payment_slip_precheck', {
          p_media_id: mediaRes.media_id,
          p_contract_id: contract.id,
        });
      } catch {
        precheck = null;
      }
      if (precheck?.is_duplicate) {
        // Hold here — the dialog decides. Return a sentinel so onSuccess doesn't
        // treat this as a completed submission.
        setDupPrecheck({ mediaId: mediaRes.media_id, info: precheck });
        return { submission_id: null, held: true as const };
      }
      const submission = await createSubmission(mediaRes.media_id);
      return submission;
    },
    onSuccess: (res) => {
      if ((res as { held?: boolean }).held) return; // waiting on the dup dialog
      onSubmissionCreated(res as SubmissionCreated);
    },
    onError: setApiError,
  });

  // Shared success handler for both the straight-through slip path and the
  // "proceed anyway" button on the duplicate dialog.
  // A duplicate image still answers ok:true, so the outcome has to be read from
  // `status`: REJECTED never reached the review queue (mig 1597).
  const onSubmissionCreated = (res: SubmissionCreated) => {
    // Stash preview + amount for the done view; the media row now owns the R2
    // object, so clear the working slip copies (handleClose won't delete it).
    setSubmissionResult({
      submissionId: res.submission_id ?? null,
      amount: parsedAmount,
      previewUrl: slipPreviewUrl,
      rejected: res.status === 'REJECTED',
      submissionCode: res.submission_code ?? null,
      duplicateOfCode: res.duplicate_of_code ?? null,
    });
    setDupPrecheck(null);
    setSlipKey(null);
    setSlipFile(null);
    setSlipPreviewUrl(null);
    queryClient.invalidateQueries({ queryKey: ['entity-media', 'CONTRACT', contract.id, 'PAYMENT_SLIP'] });
    queryClient.invalidateQueries({ queryKey: ['entity-media-count', 'CONTRACT', contract.id, 'PAYMENT_SLIP'] });
    queryClient.invalidateQueries({ queryKey: ['contract-media', contract.id] });
    queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
    queryClient.invalidateQueries({ queryKey: ['payment-submissions-pending-count'] });
    queryClient.invalidateQueries({ queryKey: ['nav', 'pending-submissions-summary'] });
    setView('done');
  };

  // "Proceed anyway" from the duplicate dialog — the media is already attached,
  // so we only run the create step with the held media_id.
  const proceedMutation = useMutation({
    mutationFn: () => {
      if (!dupPrecheck) throw new Error('No pending slip');
      return createSubmission(dupPrecheck.mediaId);
    },
    onSuccess: (res) => onSubmissionCreated(res),
    onError: setApiError,
  });

  const isSubmitting = mutation.isPending || slipMutation.isPending || proceedMutation.isPending;

  // Fund day close §D1: which day will this bill land on? Asked when the box
  // opens; SHIFTED asks before pressing, BLOCKED disables the button. The slip
  // path issues no bill (a reviewer does, later), so it is not asked.
  const billDayPreview = useBillDatePreview(contract.branch_id, 'CONTRACT_PAYMENT', open && view === 'form' && mode === 'payNow');
  const billDayConfirm = useBillDayConfirm(billDayPreview);
  const billDayBlocked = mode === 'payNow' && billDayPreview.data?.state === 'BLOCKED';

  const submitMode = () => (mode === 'payNow'
    ? billDayConfirm.guard(() => mutation.mutate(null))
    : slipMutation.mutate());

  const canSubmit = (() => {
    if (mode === 'slipReview') {
      return !!slipKey && parsedAmount > 0 && !slipUploading && !isSubmitting;
    }
    if (parsedAmount <= 0) return false;
    if (walletExceeded) return false;
    if (overpayBlocked) return false;
    if (channel === 'TRANSFER' && !bankAccountId) return false;
    if (billDayBlocked) return false;
    return true;
  })();

  const titleKey = view === 'done'
    ? (submissionResult?.rejected
      ? 'contract.attachSlip_dupTitle'
      : submissionResult ? 'contract.attachSlip_doneTitle' : 'contract.payInstallment_doneTitle')
    : 'contract.payInstallment_title';

  return (
    <>
      <Modal open={open} onClose={handleCloseWithCleanup} maxWidth="30rem" width="100%">
        <div className="flex flex-col overflow-hidden">
          <div className="modal-header">
            <h2 className="modal-title">{t(titleKey, { defaultValue: view === 'done' ? 'Payment recorded' : 'Pay Installment' })}</h2>
            <button type="button" className="modal-close-btn" onClick={handleCloseWithCleanup} aria-label="Close">&times;</button>
          </div>

          {view === 'form' && (
            <div className="modal-content">
              {/* Contract info summary */}
              <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
                <div className="font-medium text-sm">{contract.code_display ?? contract.code}</div>
                <div className="text-xs text-subtle">{t(`contract.state_${contract.state}`, { defaultValue: contract.state })} · {contract.commercial_model ?? ''}</div>
                {/* What the customer says at the counter can be kept here (UI 179 §2 D). */}
                <div className="mt-2 pt-2 border-t border-line">
                  <ContractOccupationRows contractId={contract.id} />
                </div>
              </div>

              {/* Mode switch — pay now (counter) vs slip for review. The slip
                  upload lives only under 'slipReview', so the two paths can't
                  be confused. Slip-review is only offered on states that accept
                  installment slips. */}
              {slipReviewAvailable && (
                <div className="mb-4">
                  <div className="btn-group w-full">
                    {(['payNow', 'slipReview'] as const).map((m) => (
                      <Button
                        key={m}
                        size="sm"
                        variant={mode === m ? 'solid' : 'outline'}
                        color={mode === m ? 'primary' : 'default'}
                        onClick={() => { setMode(m); setError(''); }}
                        className="flex-1"
                      >
                        {t(`contract.payInstallment_mode_${m}`)}
                      </Button>
                    ))}
                  </div>
                  <div className="text-xs text-subtle mt-1.5 leading-snug">
                    {t(`contract.payInstallment_mode_${mode}_desc`)}
                  </div>
                </div>
              )}

              {/* Outstanding summary */}
              <div className="mb-4 grid grid-cols-2 gap-3">
                <div className="px-3 py-2.5 rounded-md bg-warning-soft border border-warning-border">
                  <div className="text-xs text-subtle">{t('contract.outstanding')}</div>
                  <div className="text-base font-semibold tabular-nums">{fmtCurrency(outstanding)}</div>
                  <div className="text-xs text-subtle mt-0.5">
                    {contract.paid_installment_count ?? 0}/{contract.total_installments ?? 0} {t('contract.payInstallment_paid')}
                  </div>
                </div>
                <div className="px-3 py-2.5 rounded-md bg-info-soft border border-info-border">
                  <div className="text-xs text-subtle">{t('contract.payInstallment_nextDue')}</div>
                  <div className="text-base font-semibold tabular-nums">{fmtCurrency(nextDue)}</div>
                  {contract.next_due_date && (
                    <div className="text-xs text-subtle mt-0.5">
                      <DateTime value={contract.next_due_date} showTime={false} />
                    </div>
                  )}
                </div>
              </div>

              {/* Wallet balances — pay-now only (slip-review can't use wallets) */}
              {mode === 'payNow' && (creditBalance > 0 || savingBalance > 0 || insuranceBalance > 0) && (
                <div className="mb-4">
                  <div className="text-xs text-subtle mb-1">{t('contract.payInstallment_walletsAvailable')}</div>
                  <div className="flex flex-wrap gap-2">
                    {creditBalance > 0 && (
                      <Badge color="info" size="sm">
                        {t('paymentMethod.CREDIT_WALLET')}: {fmtCurrency(creditBalance)}
                      </Badge>
                    )}
                    {savingBalance > 0 && (
                      <Badge color="info" size="sm">
                        {t('paymentMethod.SAVING_WALLET')}: {fmtCurrency(savingBalance)}
                      </Badge>
                    )}
                    {insuranceBalance > 0 && (
                      <Badge color="info" size="sm">
                        {t('paymentMethod.INSURANCE_WALLET')}: {fmtCurrency(insuranceBalance)}
                      </Badge>
                    )}
                  </div>
                </div>
              )}

              <div className="form-grid">
                {mode === 'payNow' ? (
                  <>
                    <div className="flex flex-col">
                      <label className="form-label">{t('contract.payInstallment_channel')} / {t('contract.amount')} *</label>
                      <div className="input-group">
                        <div className="w-40 shrink-0">
                          <Select
                            options={channelOptions}
                            value={channel}
                            onChange={(val) => {
                              setChannel(val as InstallmentChannel);
                              setBankAccountId(null);
                            }}
                            searchable={false}
                          />
                        </div>
                        <div className="input-group-divider" />
                        <MaskedInput
                          mask="number"
                          decimalScale={2}
                          value={amount}
                          onChange={(raw) => setAmount(raw)}
                          placeholder="0.00"
                          className="w-full"
                          autoFocus
                          endIcon={<ChevronsRight size={14} />}
                          onEndIconClick={() => {
                            const fill = nextDue > 0 ? nextDue : (outstanding > 0 ? outstanding : 0);
                            if (fill > 0) setAmount(String(fill));
                          }}
                        />
                      </div>
                      {walletExceeded && (
                        <div className="text-xs text-danger mt-1">
                          {t('contract.payInstallment_walletExceeded', {
                            balance: fmtCurrency(walletBalance),
                            defaultValue: 'Amount exceeds wallet balance ({{balance}})',
                          })}
                        </div>
                      )}
                      {overpayBlocked && (
                        <div className="text-xs text-danger mt-1">
                          {t('contract.payInstallment_overpayBlocked', {
                            outstanding: fmtCurrency(outstanding),
                            defaultValue: 'Amount exceeds the outstanding balance — this company collects at most the amount due ({{outstanding}})',
                          })}
                        </div>
                      )}
                      {(channel === 'CASH' || channel === 'TRANSFER') && autoCredit > 0 && (
                        <div className="text-xs text-subtle mt-1">
                          {t('contract.payInstallment_autoCreditHint', {
                            credit: fmtCurrency(autoCredit),
                            cash: fmtCurrency(cashRequired),
                            defaultValue: 'Credit auto-applied: {{credit}} → cash required: {{cash}}',
                          })}
                        </div>
                      )}
                      {channel === 'INSURANCE_WALLET' && unpaidCount !== 1 && (
                        <div className="text-xs text-warning-fg mt-1">
                          {t('contract.payInstallment_insuranceLastOnly', {
                            defaultValue: 'Insurance wallet can only be used for the last installment',
                          })}
                        </div>
                      )}
                    </div>

                    {channel === 'TRANSFER' && (
                      <div className="flex flex-col">
                        <label className="form-label">{t('wizard.bankAccount')} *</label>
                        <BranchPaymentAccountField
                          active={channel === 'TRANSFER'}
                          recommendChannel="INSTALLMENT"
                          onResolve={(id) => setBankAccountId(id != null ? String(id) : null)}
                        />
                      </div>
                    )}

                    <div className="flex flex-col">
                      <label className="form-label">{t('contract.payInstallment_reference')}</label>
                      <Input
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                        placeholder={t('contract.payInstallment_referencePlaceholder', {
                          defaultValue: 'Slip number / reference (optional)',
                        })}
                        className="w-full"
                      />
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col">
                    <label className="form-label">{t('contract.amount')} *</label>
                    <MaskedInput
                      mask="number"
                      decimalScale={2}
                      value={amount}
                      onChange={(raw) => setAmount(raw)}
                      placeholder="0.00"
                      className="w-full"
                      endIcon={<ChevronsRight size={14} />}
                      onEndIconClick={() => {
                        const fill = nextDue > 0 ? nextDue : (outstanding > 0 ? outstanding : 0);
                        if (fill > 0) setAmount(String(fill));
                      }}
                    />
                  </div>
                )}

                <div className="flex flex-col">
                  <label className="form-label">
                    {t('contract.note')}
                    {mode === 'slipReview' && <span className="text-xs text-subtle ml-1">({t('common.optional')})</span>}
                  </label>
                  <TextArea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={mode === 'slipReview'
                      ? t('contract.attachSlip_notePlaceholder', { defaultValue: 'e.g. customer sent via LINE, ref number, etc.' })
                      : t('contract.notePlaceholder')}
                    rows={2}
                  />
                </div>

                {mode === 'slipReview' && (
                <div className="flex flex-col">
                  <label className="form-label">
                    {t('contract.payInstallment_slip', { defaultValue: 'Payment slip' })} *
                  </label>
                  <SingleImageUploader
                    previewUrl={slipKey ? slipPreviewUrl : null}
                    onUpload={handleSlipUpload}
                    onRemove={handleSlipClear}
                    resizeOptions={slipSpec.resize}
                    sizes={slipSpec.sizes}
                    disabled={slipUploading || mutation.isPending || !slipSpec.spec}
                    busy={slipUploading}
                    onError={setError}
                    alt={t('contract.payInstallment_slip', { defaultValue: 'Payment slip' })}
                    placeholder={
                      <>
                        <Receipt size={20} className="opacity-60" />
                        <span className="text-xs">
                          {t('contract.payInstallment_slipPlaceholder', { defaultValue: 'Upload payment slip image' })}
                        </span>
                      </>
                    }
                  />
                </div>
                )}
              </div>
            </div>
          )}

          {view === 'form' && billDayBlocked && (
            <div className="border-t border-line shrink-0 px-4 py-3">
              <BillDayBlockedNotice preview={billDayPreview.data} />
            </div>
          )}

          {view === 'form' && (
            <div className="border-t border-line shrink-0 px-4 py-2.5 flex items-center gap-2 text-info-fg">
              <Info size={14} className="shrink-0" />
              <span className="text-xs">
                {mode === 'slipReview'
                  ? t('contract.attachSlip_hint', {
                      defaultValue: 'Records a slip the customer sent → enters review queue, approved before a bill is created',
                    })
                  : t('contract.payInstallment_fifoHint', {
                      defaultValue: 'Overpayment goes to credit · Underpayment is partial (FIFO oldest first)',
                    })}
              </span>
            </div>
          )}

          {view === 'done' && result && (
            <ActionDoneView
              // Through the payoff gate with a reason: said so, like the slip gate's done step.
              headline={result.payoff_gate_passed
                ? t('paymentSubmissions.gateDoneHeadline')
                : t('contract.payInstallment_doneHeadline', { defaultValue: 'Payment recorded' })}
              contractCode={contract.code_display ?? contract.code}
              billId={result.bill_id}
              detailRows={[
                ...buildPayInstallmentDetailRows(result, channel, t),
                ...(result.payoff_gate_passed ? [
                  { label: t('paymentSubmissions.gateOwesLabel'), value: fmtCurrency(result.payoff_gate_passed.residue_if_paid), emphasis: true },
                  ...(notPayoffReason ? [{ label: t('paymentSubmissions.gateReasonLabel'), value: notPayoffReason }] : []),
                ] : []),
                ...[billDayDoneRow(result.bill_day, t, i18n.language)].filter(r => r != null),
              ]}
              extras={
                <PayInstallmentAfterSummary
                  result={result}
                  before={beforeSnapshot}
                  after={contractAfter}
                />
              }
              onClose={onClose}
            />
          )}

          {view === 'done' && submissionResult?.rejected && (
            <ActionDoneView
              tone="danger"
              headline={submissionResult.duplicateOfCode
                ? t('contract.attachSlip_dupHeadline', { code: submissionResult.duplicateOfCode })
                : t('contract.attachSlip_dupHeadlineBasic')}
              contractCode={contract.code_display ?? contract.code}
              detailRows={[
                { label: t('contract.amount'), value: fmtCurrency(submissionResult.amount), emphasis: true },
                ...(submissionResult.submissionCode ? [{
                  label: t('contract.attachSlip_submissionId', { defaultValue: 'Submission #' }),
                  value: submissionResult.submissionCode,
                }] : []),
              ]}
              extras={
                <>
                  <p className="text-sm text-subtle mb-3">{t('contract.attachSlip_dupBody')}</p>
                  {submissionResult.previewUrl && (
                    <div className="rounded-md border border-line overflow-hidden bg-surface p-2 flex items-center justify-center">
                      <img
                        src={submissionResult.previewUrl}
                        alt={t('contract.payInstallment_slip', { defaultValue: 'Payment slip' })}
                        className="max-h-48 w-auto object-contain block rounded"
                      />
                    </div>
                  )}
                </>
              }
              secondaryAction={{
                label: t('contract.attachSlip_pickNew'),
                onClick: () => { setSubmissionResult(null); setView('form'); },
              }}
              onClose={handleCloseWithCleanup}
            />
          )}

          {view === 'done' && submissionResult && !submissionResult.rejected && (
            <ActionDoneView
              headline={t('contract.attachSlip_doneHeadline', { defaultValue: 'Slip sent to review queue' })}
              contractCode={contract.code_display ?? contract.code}
              detailRows={[
                { label: t('contract.amount'), value: fmtCurrency(submissionResult.amount), emphasis: true },
                ...(submissionResult.submissionId != null ? [{
                  label: t('contract.attachSlip_submissionId', { defaultValue: 'Submission #' }),
                  value: String(submissionResult.submissionId),
                }] : []),
              ]}
              extras={submissionResult.previewUrl && (
                <div className="rounded-md border border-line overflow-hidden bg-surface p-2 flex items-center justify-center">
                  <img
                    src={submissionResult.previewUrl}
                    alt={t('contract.payInstallment_slip', { defaultValue: 'Payment slip' })}
                    className="max-h-48 w-auto object-contain block rounded"
                  />
                </div>
              )}
              secondaryAction={{
                label: t('contract.attachSlip_viewQueue', { defaultValue: 'Open review queue' }),
                endIcon: <ExternalLink size={12} />,
                onClick: () => {
                  handleCloseWithCleanup();
                  navigate('/admin/payment-submissions');
                },
              }}
              onClose={handleCloseWithCleanup}
            />
          )}

          {view === 'form' && (
            <ModalErrorBand
              message={error}
              onDismiss={() => setError('')}
              action={errorCause && errorCause.message === error
                ? <ErrorWayOutLink error={errorCause.err} onNavigate={handleCloseWithCleanup} />
                : undefined}
            />
          )}

          {view === 'form' && (
            <div className="modal-footer">
              <Button onClick={handleCloseWithCleanup}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                onClick={submitMode}
                disabled={!canSubmit || isSubmitting || slipUploading}
                startIcon={mode === 'slipReview' ? <Paperclip size={14} /> : undefined}
              >
                {isSubmitting
                  ? t('common.loading')
                  : mode === 'slipReview'
                    ? t('contract.attachSlip_submit', { defaultValue: 'Submit for Review' })
                    : t('contract.action_pay_installment')}
              </Button>
            </div>
          )}
        </div>
      </Modal>

      {billDayConfirm.dialog}

      <CounterPayoffGateModal
        open={open && payoffGate != null}
        gate={payoffGate}
        contractCode={contract.code_display ?? contract.code}
        busy={mutation.isPending}
        onClose={() => setPayoffGate(null)}
        onGoPayoff={() => {
          const g = payoffGate;
          setPayoffGate(null);
          // A company-ceiling discount is what the staff agreed with the
          // customer: start the payoff window on it. A formula discount the
          // payoff window works out itself.
          onGoPayoff(g?.payoff_discount_needs_approval ? g.payoff_discount : null);
        }}
        onAcceptInstallment={(reason) => mutation.mutate(reason)}
      />

      {/* Duplicate-slip advisory — shown after precheck flags a match, before the
          submission is created. Advisory only: "Send anyway" always available.
          Always mounted; visibility via open. */}
      <Modal
        open={!!dupPrecheck}
        onClose={() => { if (!proceedMutation.isPending) setDupPrecheck(null); }}
        maxWidth="26rem"
        width="100%"
      >
        <div className="modal-header">
          <h2 className="modal-title">{t('slipDup.title')}</h2>
        </div>
        <div className="modal-content">
          {dupPrecheck && (() => {
            const info = dupPrecheck.info;
            const cross = info.dup_cross_customer === true;
            const prior = info.own_prior_status;
            // Severity: cross-customer is the loudest; APPROVED/PENDING own-prior next.
            const variant = cross || prior === 'APPROVED' ? 'danger' : 'warning';
            return (
              <div className="space-y-3">
                <div className={`alert alert-${variant}`}>
                  <AlertTriangle size={16} />
                  <div className="alert-description text-sm">
                    {cross ? (
                      t('slipDup.crossCustomer')
                    ) : prior === 'APPROVED' ? (
                      <span className="inline-flex flex-wrap items-center gap-1">
                        <span>{t('slipDup.priorApproved')}</span>
                        {info.own_prior_submitted_at && <DateTime value={info.own_prior_submitted_at} showTime={false} />}
                      </span>
                    ) : prior === 'PENDING_REVIEW' ? (
                      t('slipDup.priorPending')
                    ) : prior === 'REJECTED' || prior === 'CANCELLED' ? (
                      t('slipDup.priorRejected')
                    ) : (
                      t('slipDup.generic', { count: info.dup_count ?? 1 })
                    )}
                  </div>
                </div>

                {/* First duplicate (staff detail) */}
                {info.dup_first_code_display && (
                  <div className="text-sm flex items-center gap-1.5 flex-wrap">
                    <span className="text-subtle">{t('slipDup.firstSeen')}</span>
                    <span className="font-medium tabular-nums">{info.dup_first_code_display}</span>
                    {info.dup_first_status && (
                      <Badge size="xs" color={dupStatusColor(info.dup_first_status)}>
                        {t(`paymentSubmissions.status_${info.dup_first_status}`)}
                      </Badge>
                    )}
                    {info.match_via && (
                      <span className="text-xs text-subtle">· {t(`paymentSubmissions.dupVia_${info.match_via}`, { defaultValue: info.match_via })}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
        <div className="modal-footer">
          <Button
            onClick={() => setDupPrecheck(null)}
            disabled={proceedMutation.isPending}
          >
            {t('slipDup.cancel')}
          </Button>
          <Button
            color="warning"
            onClick={() => proceedMutation.mutate()}
            disabled={proceedMutation.isPending}
          >
            {proceedMutation.isPending ? t('common.loading') : t('slipDup.proceed')}
          </Button>
        </div>
      </Modal>
    </>
  );
}

// ── Pay Installment: detail rows + after-summary block ────────────────────────

function buildPayInstallmentDetailRows(
  result: PayInstallmentResult,
  channel: InstallmentChannel,
  t: ReturnType<typeof useTranslation>['t'],
): ActionDoneDetailRow[] {
  const rows: ActionDoneDetailRow[] = [
    { label: t('contract.payInstallment_doneBill', { defaultValue: 'Bill' }), value: result.bill_code },
    { label: t('contract.payInstallment_doneAmount', { defaultValue: 'Amount paid' }), value: fmtCurrency(result.amount), emphasis: true },
    { label: t('contract.payInstallment_doneChannel', { defaultValue: 'Channel' }), value: t(`paymentMethod.${channel}`, { defaultValue: channel }) },
  ];
  if (result.credit_used > 0) {
    rows.push({ label: t('contract.payInstallment_doneCreditUsed', { defaultValue: 'Credit auto-applied' }), value: fmtCurrency(result.credit_used) });
  }
  if (result.days_early != null && result.days_early > 0) {
    rows.push({
      label: t('contract.payInstallment_doneDaysEarly', { defaultValue: 'Paid early' }),
      value: t('contract.payInstallment_doneDaysEarlyValue', { count: result.days_early, defaultValue: '{{count}} days' }),
    });
  }
  return rows;
}

function PayInstallmentAfterSummary({
  result: _result,
  before,
  after,
}: {
  result: PayInstallmentResult;
  before: { outstanding: number; creditBalance: number; paidCount: number; totalInstallments: number } | null;
  after: ContractAfterPay | null | undefined;
}) {
  const { t } = useTranslation();

  const newOutstanding = after?.outstanding_amount ?? null;
  const newCredit = after?.credit_balance ?? null;
  const newPaidCount = after?.paid_installment_count ?? null;
  const totalInstallments = after?.total_installments ?? before?.totalInstallments ?? 0;
  const isLoadingAfter = after === undefined;
  const paidOff = newOutstanding === 0 && (newPaidCount ?? 0) >= totalInstallments && totalInstallments > 0;

  const installmentsCleared =
    before != null && newPaidCount != null ? Math.max(0, newPaidCount - before.paidCount) : null;
  const creditDelta =
    before != null && newCredit != null ? newCredit - before.creditBalance : null;

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
          <div className="text-xs text-subtle">{t('contract.outstanding')}</div>
          <div className="text-base font-semibold tabular-nums">
            {isLoadingAfter ? <span className="text-subtle">…</span> : fmtCurrency(newOutstanding ?? 0)}
          </div>
          {before != null && newOutstanding != null && (
            <div className="text-xs text-subtle mt-0.5">
              {t('contract.payInstallment_doneFrom', { defaultValue: 'from' })} {fmtCurrency(before.outstanding)}
            </div>
          )}
        </div>
        <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
          <div className="text-xs text-subtle">{t('contract.payInstallment_paid')}</div>
          <div className="text-base font-semibold tabular-nums">
            {isLoadingAfter ? <span className="text-subtle">…</span> : `${newPaidCount ?? 0}/${totalInstallments}`}
          </div>
          {installmentsCleared != null && installmentsCleared > 0 && (
            <div className="text-xs text-success mt-0.5">
              +{installmentsCleared} {t('contract.payInstallment_doneCleared', { defaultValue: 'cleared' })}
            </div>
          )}
        </div>
      </div>

      {creditDelta != null && creditDelta !== 0 && (
        <div className="mt-3 px-3 py-2.5 rounded-md bg-info-soft border border-info-border flex items-center justify-between">
          <span className="text-sm">{t('paymentMethod.CREDIT_WALLET')}</span>
          <span className="text-sm tabular-nums">
            {fmtCurrency(before?.creditBalance ?? 0)}
            {' → '}
            <span className="font-semibold">{fmtCurrency(newCredit ?? 0)}</span>
            <span className={`ml-2 text-xs ${creditDelta > 0 ? 'text-success' : 'text-subtle'}`}>
              ({creditDelta > 0 ? '+' : ''}{fmtCurrency(creditDelta)})
            </span>
          </span>
        </div>
      )}

      {paidOff && (
        <div className="alert alert-success mt-4">
          <CheckCircle size={16} />
          <span>{t('contract.payInstallment_donePaidOff', { defaultValue: 'Contract fully paid — ready to complete.' })}</span>
        </div>
      )}
    </>
  );
}
