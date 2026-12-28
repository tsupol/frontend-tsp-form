import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ContractAppDeviceLastContact } from '../../components/appDevice/ContractAppDeviceLastContact';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Modal, Input, FormErrorMessage, Tooltip, useSnackbarContext } from 'tsp-form';
import { Smartphone, ShieldCheck, Wrench, ArrowDownToLine, ArrowUpFromLine, Link2, Link2Off, Cloud, CloudOff, CheckCircle, Check, X, Loader2, Archive, Undo2, Repeat } from 'lucide-react';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { EditIconButton } from '../../components/EditIconButton';
import { ConditionBadge } from '../../components/ConditionBadge';
import { SUB_STATE_COLOR, RESULT_COLOR, type RepairSubState, type RepairResult } from '../inventory/repairTypes';
import { apiClient, ApiError } from '../../lib/api';
import { BranchPinInput } from '../../components/BranchPinInput';
import { DateTime } from '../../components/DateTime';
import { getBucketLabel, getBucketColor, codeDisplay } from '../inventory/inventoryUtils';
import { productName } from './contractUtils';
import { AssignIcloudModal, ReleaseIcloudModal, IcloudPasswordRow } from './IcloudModals';
import { AssetScreenTimeSection } from '../../components/AssetScreenTimeSection';
import { DeviceSignalsPanel } from '../../components/DeviceSignalsPanel';
import { NnfAppProtectionLines } from '../inventory/mdm/NnfAppProtection';
import { ContractDeviceTimeline } from '../../components/AssetContractTimeline';
import { ColorSwatch } from '../../components/ColorAutocomplete';
import { ImeiInput } from '../../components/ImeiInput';
import { identifierFormatReason, isAppleBrand } from '../../lib/validators';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { IdentifierResyncNotice, resyncPrintAction, type ResyncedSigning } from '../../components/IdentifierResyncNotice';
import { ActionDoneView } from './ActionDoneView';
import { SerialInput } from '../../components/SerialInput';
import { translateApiError } from '../../lib/apiErrors';
import { useAuth } from '../../contexts/AuthContext';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { useContractPartnerCases } from '../partner-cases/usePartnerCases';
import { MdmCheckBody, MdmCheckToggle } from '../inventory/MdmCheck';
import { DeviceLocationButton } from '../../components/deviceLocation/DeviceLocationDialog';
import { useLocationViewCan } from '../../components/deviceLocation/deviceLocationApi';
import { IcloudLockBox, type ContractIcloudLockFields } from './IcloudLockBox';
import { DeviceMdmStoryBoxes } from '../inventory/mdm/ContractMdmStory';
import { DepositNotCollectedSteps } from './DepositNotCollectedSteps';
import { SwapDeviceModal, type SwapAction } from './SwapDeviceModal';
import { SwapProblemBox } from './swapDeviceMessages';
import { blockingReasonText } from '../../lib/apiErrors';
import { StoreHandoverBox, storeHandoverKey } from './StoreHandover';

type IdentifierType = 'IMEI' | 'SERIAL_NO';

interface ContractForDevice extends ContractIcloudLockFields {
  id: number;
  state: string;
  branch_id: number;
  device_id: number | null;
  device_identifier: string | null;
  device_current_bucket: string | null;
  device_condition_grade: string | null;
  loaner_device_id: number | null;
  model_name: string | null;
  product_display_name: string | null;
  variant_name: string | null;
  // Deposit state (v_contract_detail +6, mig 674+). All null when not deposited.
  is_device_deposited?: boolean;
  deposited_at?: string | null;
  deposit_max_days?: number | null;
  deposit_deadline?: string | null;
  deposit_days_left?: number | null;
  deposit_sub_state?: 'DEPOSITED' | 'NEAR_DEADLINE' | 'PICKUP_OVERDUE' | null;
  // What the contract was sold as — the swap list must match both (mig 1699).
  model_id?: number | null;
  is_used_asset?: boolean;
  // For the not-collected deposit steps (balances tick the steps off).
  code?: string;
  code_display?: string | null;
  holding_id?: number;
  company_id?: number | null;
  customer_id?: number | null;
  late_fee_balance?: number | null;
  insurance_balance?: number | null;
  saving_balance?: number | null;
  credit_balance?: number | null;
}

interface AssetSummary {
  asset_id: number;
  asset_code: string;
  asset_code_display: string | null;
  current_bucket: string;
  condition_grade: string | null;
  serial_no: string | null;
  imei: string | null;
  external_ref: string | null;
  model_name: string;
  variant_name: string;
  product_display_name: string | null;
  physical_color: string | null;
  master_color_hex: string | null;
  master_color_name_en: string | null;
  brand_name: string;
  branch_id: number;
  branch_name: string;
  icloud_account_id: number | null;
  icloud_apple_id: string | null;
}

interface RepairOrder {
  repair_order_id: number;
  repair_no: string;
  code_display: string | null;
  status: string;
  // The screen driver (repairTypes.ts): what the Repairs page shows as the status.
  sub_state: RepairSubState;
  result: RepairResult | null;
  route_decision: string | null;
  asset_code: string;
  asset_code_display: string | null;
  loaner_asset_code: string | null;
  loaner_asset_code_display: string | null;
  repair_note: string | null;
  created_at: string;
  completed_at: string | null;
}

type DeviceAction =
  | 'bind_device'
  | 'unbind_device'
  | 'late_fee_collect'
  | 'terminate'
  | 'deposit_device'
  | 'return_deposit'
  | 'loan_assign'
  | 'loan_return'
  | 'device_repair_request';

interface DeviceTabProps {
  contract: ContractForDevice;
  onRequestAction: (action: DeviceAction) => void;
}

export function DeviceTab({ contract, onRequestAction }: DeviceTabProps) {
  const { t } = useTranslation();
  const { addSnackbar } = useSnackbarContext();
  const queryClient = useQueryClient();
  const [icloudAssignOpen, setIcloudAssignOpen] = useState(false);
  const [icloudReleaseOpen, setIcloudReleaseOpen] = useState(false);
  // Identifier (IMEI / SN) correction target for the primary device.
  const [fixIdentifier, setFixIdentifier] = useState<{ type: IdentifierType; oldValue: string } | null>(null);

  // The contract carries the phone's MDM card (Ohm #11, 2026-10-24) so MDM is
  // done here rather than on a device page the branch has to know to visit;
  // what the open card offers is the backend's per-user MDM rights, as on the
  // device page. Every branch gets it for the bound phone. A shop also gets it
  // before binding, for the phone picked on the credit request: the shop
  // enrols its own phones, enrolment wipes the phone partway through so it
  // has to happen before handover, and the phone is only bound on activation.
  const { isDealPartner } = useAuth();
  // A company without MDM: no MDM card, no story box, no "can they delete the NNF app"
  // line and no iCloud menu box (that menu is locked through MDM, nothing else).
  const mdmEnabled = useMdmEnabled();
  const partnerCase = useContractPartnerCases(contract.id, isDealPartner && contract.device_id == null);
  const mdmAssetId = contract.device_id
    ?? (isDealPartner ? partnerCase.latest?.target_asset_id ?? null : null);
  const mdmIsTarget = mdmAssetId != null && contract.device_id == null;
  const [mdmOpen, setMdmOpen] = useState(false);

  // Loaner asset lookup (only when bound)
  const { data: loanerAsset } = useQuery({
    queryKey: ['asset-summary', contract.loaner_device_id],
    queryFn: () => apiClient.get<AssetSummary[]>(
      `/v_assets?asset_id=eq.${contract.loaner_device_id}&select=asset_id,asset_code,asset_code_display,current_bucket,condition_grade,serial_no,imei,external_ref,model_name,variant_name,product_display_name,physical_color,master_color_hex,master_color_name_en,brand_name,branch_id,branch_name,icloud_account_id,icloud_apple_id&limit=1`,
    ).then(rows => rows[0] ?? null),
    enabled: contract.loaner_device_id != null,
    staleTime: 30 * 1000,
  });

  // Primary asset full details (for asset_code link, identifiers)
  const { data: primaryAsset } = useQuery({
    queryKey: ['asset-summary', contract.device_id],
    queryFn: () => apiClient.get<AssetSummary[]>(
      `/v_assets?asset_id=eq.${contract.device_id}&select=asset_id,asset_code,asset_code_display,current_bucket,condition_grade,serial_no,imei,external_ref,model_name,variant_name,product_display_name,physical_color,master_color_hex,master_color_name_en,brand_name,branch_id,branch_name,icloud_account_id,icloud_apple_id&limit=1`,
    ).then(rows => rows[0] ?? null),
    enabled: contract.device_id != null,
    staleTime: 30 * 1000,
  });

  // Password of the bound iCloud account — masked-by-permission column on
  // v_icloud_accounts (ICLOUD.ACCOUNT_REVEAL_PASSWORD). v_assets exposes only the
  // apple_id, so fetch the account by id to get the inline password. Non-null
  // only for callers who may reveal (BM own-branch / COMPANY/HOLDING admin);
  // null for BRANCH_STAFF, in which case IcloudPasswordRow isn't rendered.
  const boundIcloudId = primaryAsset?.icloud_account_id ?? null;
  const { data: icloudPassword = null } = useQuery({
    queryKey: ['contract-asset-icloud-password', boundIcloudId],
    queryFn: () => apiClient.get<{ password: string | null }[]>(
      `/v_icloud_accounts?id=eq.${boundIcloudId}&select=password&limit=1`,
    ).then(rows => rows[0]?.password ?? null),
    enabled: boundIcloudId != null,
    staleTime: 30 * 1000,
  });

  // Recent repair orders for this contract
  const { data: repairOrders = [] } = useQuery({
    queryKey: ['contract-repair-orders', contract.id],
    queryFn: () => apiClient.get<RepairOrder[]>(
      `/v_repair_orders?contract_id=eq.${contract.id}&order=created_at.desc&limit=5`,
    ),
    staleTime: 30 * 1000,
  });

  // Drive device-action visibility from the backend capability RPC, not the
  // contract status. A device can be bound before ACTIVE (mig 353) and unbind /
  // repair availability is per-state — status-only gating hid these buttons in
  // pre-ACTIVE bound states, leaving the More menu (which just points back here)
  // as the only path. Shares the query cache with ContractActionButtons.
  const { data: actionsResp } = useQuery({
    queryKey: ['contract-actions', contract.id],
    queryFn: () => apiClient.rpc<{ actions: {
      action_code: string;
      is_available: boolean;
      is_permitted?: boolean;
      required_permission?: string | null;
      blocking_reason?: string | null;
      blocking_params?: Record<string, unknown> | null;
    }[] }>(
      'fn_contract_available_actions',
      { p_contract_id: contract.id },
    ),
    staleTime: 30 * 1000,
  });
  // is_permitted=false (e.g. repair request for a company admin, mig 1814) hides
  // the button; legacy actions always answer true.
  const canDo = (code: string): boolean => {
    const a = actionsResp?.actions?.find(x => x.action_code === code);
    return !!a && a.is_available && a.is_permitted !== false;
  };

  // Undo-unbind readiness — separate from the action engine (UNBIND_UNDO isn't
  // an available_action). Only meaningful once the primary device is gone, so
  // fetch only then. `allowed` gates the button; the RPC still re-checks + needs
  // PIN. See fn_contract_check_unbind_undo / fn_contract_unbind_undo (mig 748).
  const [undoUnbindOpen, setUndoUnbindOpen] = useState(false);
  const { data: undoCheck } = useQuery({
    queryKey: ['contract-unbind-undo-check', contract.id],
    queryFn: () => apiClient.rpc<{ allowed: boolean; reason: string | null; device_id: string | null; unbound_at: string | null }>(
      'fn_contract_check_unbind_undo', { p_contract_id: contract.id },
    ),
    enabled: contract.device_id == null,
    staleTime: 30 * 1000,
  });

  // A deposited device past its pickup deadline can be unbound only from the
  // day after (mig 1724). Before that the button stays visible, greyed, with
  // the deadline — never hidden (work order: "ห้ามซ่อนปุ่มถอดเครื่องเฉยๆ ตอนเทา").
  const unbindRow = actionsResp?.actions?.find(a => a.action_code === 'UNBIND_DEVICE');
  const unbindWaitsForDeadline = !!unbindRow && !unbindRow.is_available
    && unbindRow.blocking_reason === 'deposit_not_yet_due';
  // Not-collected deposit: the steps show while overdue, and keep showing after
  // the unbind — the backend then names it through the undo check
  // (UNDO_NOT_ALLOWED_AFTER_DEPOSIT), which is the only trace once the deposit
  // is closed — until the contract is terminated.
  const depositNotCollected = contract.state === 'ACTIVE' && (
    contract.deposit_sub_state === 'PICKUP_OVERDUE'
    || (contract.device_id == null && undoCheck?.reason === 'UNDO_NOT_ALLOWED_AFTER_DEPOSIT')
  );

  // "สลับเครื่อง" (mig 1697/1701): two rows, one per who presses — the shop's
  // SWAP_DEVICE and the office's SWAP_DEVICE_COMPANY. Each user is permitted on
  // their own one; that is the one shown. A shop user who may not swap at all
  // still sees the shop's button, greyed, saying who can (§5c) — never a silent gap.
  // Only on a deal-partner contract: elsewhere the backend still lists both rows,
  // blocked as branch_type_not_match — not a reason to show a greyed button.
  const swapRows = (actionsResp?.actions ?? []).filter(a =>
    (a.action_code === 'SWAP_DEVICE' || a.action_code === 'SWAP_DEVICE_COMPANY')
    && a.blocking_reason !== 'branch_type_not_match');
  const swapRow = swapRows.find(a => a.is_permitted !== false) ?? null;
  const swapNeedsManager = !swapRow && isDealPartner && swapRows.some(a => a.action_code === 'SWAP_DEVICE');
  const swapBlockCode = swapRow && !swapRow.is_available && typeof swapRow.blocking_params?.code === 'string'
    ? swapRow.blocking_params.code as string : null;
  const [swapOpen, setSwapOpen] = useState(false);
  // Held from the moment the window opens: the done view still names the old device
  // after the contract refetches with the new one.
  const [swapOldCode, setSwapOldCode] = useState<string | null>(null);

  const hasPrimary = contract.device_id != null;
  const hasLoaner = contract.loaner_device_id != null;
  const primaryBucket = contract.device_current_bucket;
  const primaryWithCustomer = primaryBucket === 'WITH_CUSTOMER_ACTIVE';
  const canViewLocation = useLocationViewCan().data?.can_view === true;
  // iCloud menu box: Apple phones only, and never for a shop, which about MDM knows
  // only enrolment (IMPLEMENT 2026-12-28); its contract view still sends the fields.
  const showIcloudLock = mdmEnabled && !isDealPartner && contract.icloud_lock_source !== undefined
    && (!hasPrimary || (primaryAsset != null && isAppleBrand(primaryAsset.brand_name)));

  return (
    <div className="p-4 flex flex-col gap-4">
      {/* Deposit state — shown when the customer has deposited this device at the
          branch (v_contract_detail +6). sub_state drives the accent: DEPOSITED
          normal, NEAR_DEADLINE amber, PICKUP_OVERDUE red. The return action lives
          on the primary card's footer (RETURN_DEPOSIT, driven by the action RPC). */}
      {contract.is_device_deposited && (
        <DepositStateBand
          subState={contract.deposit_sub_state ?? 'DEPOSITED'}
          depositedAt={contract.deposited_at ?? null}
          deadline={contract.deposit_deadline ?? null}
          daysLeft={contract.deposit_days_left ?? null}
        />
      )}

      {depositNotCollected && (
        <DepositNotCollectedSteps
          contract={contract}
          actions={actionsResp?.actions}
          onRequestAction={onRequestAction}
        />
      )}

      {/* Primary device card */}
      <section className="border border-line rounded-md">
        <header className="flex items-center justify-between px-4 py-2.5 border-b border-line">
          <div className="flex items-center gap-2">
            <Smartphone size={16} className="text-subtle" />
            <h3 className="text-sm font-semibold">{t('contract.device_primary')}</h3>
          </div>
          {primaryBucket && (
            <Badge size="xs" color={getBucketColor(primaryBucket)}>
              {getBucketLabel(primaryBucket, t)}
            </Badge>
          )}
        </header>

        <div className="px-4 py-3">
          {hasPrimary ? (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-3">
                {/* Full row, as on the Overview tab: the product name is long and must not be cut. */}
                <DeviceField label={t('contract.deviceModel')} className="col-span-2">
                  <DeviceName
                    name={productName(contract.product_display_name) ?? contract.variant_name ?? contract.model_name ?? '—'}
                    asset={primaryAsset}
                  />
                </DeviceField>
                <DeviceField label={t('contract.assetCode')}>
                  <EntityCodeLink
                    to={`/admin/inventory/assets/${contract.device_id}`}
                    code={primaryAsset ? codeDisplay(primaryAsset.asset_code_display, primaryAsset.asset_code) : null}
                    fallback={`#${contract.device_id}`}
                    className="text-sm"
                  />
                </DeviceField>
                {primaryAsset && (
                  <DeviceField label={t('asset.externalRef', { defaultValue: 'TPA Reference' })}>
                    <ExternalRefField
                      assetId={primaryAsset.asset_id}
                      externalRef={primaryAsset.external_ref}
                      onSaved={() => queryClient.invalidateQueries({ queryKey: ['asset-summary', contract.device_id] })}
                    />
                  </DeviceField>
                )}
                {primaryAsset?.imei && (
                  <DeviceField label="IMEI">
                    <span className="font-mono">{primaryAsset.imei}</span>
                    <EditIconButton
                      label={t('contract.identifierCorrectImei', { defaultValue: 'Correct IMEI' })}
                      onClick={() => setFixIdentifier({ type: 'IMEI', oldValue: primaryAsset.imei! })}
                    />
                  </DeviceField>
                )}
                {primaryAsset?.serial_no && (
                  <DeviceField label={t('contract.serialNumber', { defaultValue: 'Serial number' })}>
                    <span className="font-mono">{primaryAsset.serial_no}</span>
                    <EditIconButton
                      label={t('contract.identifierCorrectSerial', { defaultValue: 'Correct serial number' })}
                      onClick={() => setFixIdentifier({ type: 'SERIAL_NO', oldValue: primaryAsset.serial_no! })}
                    />
                  </DeviceField>
                )}
                {!primaryAsset && contract.device_identifier && (
                  <DeviceField label="IMEI / SN">
                    <span className="font-mono">{contract.device_identifier}</span>
                  </DeviceField>
                )}
                {contract.device_condition_grade && (
                  <DeviceField label={t('contract.deviceCondition')}>
                    <ConditionBadge code={contract.device_condition_grade} />
                  </DeviceField>
                )}
                {/* WO 2053 §2: draws nothing while the company's switch is off. */}
                <ContractAppDeviceLastContact contractId={contract.id} className="col-span-2" />
              </div>

              {/* iCloud — Apple-only */}
              {primaryAsset && isAppleBrand(primaryAsset.brand_name) && (
                <div className="pt-3 border-t border-line mt-2">
                {/* A field like the ones above (label over value, no row icon), so its
                    label and value line up with the grid; the buttons sit at its right. */}
                <div className="flex items-center gap-3">
                  <DeviceField label="iCloud" className="flex-1">
                    {primaryAsset.icloud_account_id ? (
                      <span className="font-mono truncate">{primaryAsset.icloud_apple_id ?? '—'}</span>
                    ) : (
                      <span className="text-subtle">{t('contract.icloud_notAssigned')}</span>
                    )}
                  </DeviceField>
                  {/* Gate by device presence, not contract status: iCloud
                      assign/change/release only needs a bound device +
                      permission + branch match (fn_icloud_device_assign has no
                      ACTIVE guard). We're already inside the hasPrimary branch,
                      so a device exists — show the actions in PENDING_PAYMENT /
                      PENDING_SIGN too, matching the inventory Assets page. */}
                  <div className="flex gap-2 shrink-0">
                    {primaryAsset.icloud_account_id == null ? (
                      <Button
                        size="sm"
                        color="primary"
                        startIcon={<Cloud size={14} />}
                        onClick={() => setIcloudAssignOpen(true)}
                      >
                        {t('contract.icloud_assign')}
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          startIcon={<Cloud size={14} />}
                          onClick={() => setIcloudAssignOpen(true)}
                        >
                          {t('contract.icloud_change')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          color="danger"
                          startIcon={<CloudOff size={14} />}
                          onClick={() => setIcloudReleaseOpen(true)}
                        >
                          {t('contract.icloud_release')}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {/* Bound account's password, inline — only when the view returned
                    a non-null value (caller holds ICLOUD.ACCOUNT_REVEAL_PASSWORD). */}
                {primaryAsset.icloud_account_id && icloudPassword && (
                  <IcloudPasswordRow password={icloudPassword} />
                )}
                </div>
              )}

              {/* Screen Time passcode + recovery email — renders only if the
                  permission-scoped view returns a row (BM / company roles). */}
              {contract.device_id != null && (
                <AssetScreenTimeSection assetId={contract.device_id} className="mt-2" />
              )}

              {/* "What is happening now" — the box of the device's MDM tab, above the
                  lock line, so a staffer answering "why can't I use my phone / will
                  paying unlock it" has it here (work order 2026-11-28
                  contract_device_tab_mdm_story_box). Adds; replaces nothing below. */}
              {mdmEnabled && <DeviceMdmStoryBoxes
                className="mt-2"
                devices={[
                  { assetId: contract.device_id },
                  { assetId: contract.loaner_device_id, isLoaner: true },
                ]}
              />}

              {/* When MDM last saw the device the customer holds, and when they
                  last opened the NNF app. Renders only for users the view
                  answers (collectors, the repo team while the job is theirs). */}
              <DeviceSignalsPanel contractId={contract.id} showDeviceCode={false} className="mt-2" />

              {/* Can the customer delete the NNF app (mdm 555): the same line as MDM tab 1.
                  Same gate as the iCloud box (Apple phones, not the shop's view): MDM
                  manages nothing else, and it shares that box's v_asset_mdm_status read. */}
              {showIcloudLock && <NnfAppProtectionLines
                className="mt-2"
                deviceId={contract.device_id ?? null}
                loanerId={contract.loaner_device_id ?? null}
              />}

              {(canViewLocation || canDo('DEVICE_REPAIR_REQUEST') || canDo('UNBIND_DEVICE') || unbindWaitsForDeadline || canDo('CUSTOMER_DEPOSIT_DEVICE') || canDo('RETURN_DEPOSIT') || swapRow || swapNeedsManager) && (
                <>
                <div className="flex flex-wrap gap-2 pt-2 border-t border-line mt-2">
                  <DeviceLocationButton contractId={contract.id} />
                  {canDo('DEVICE_REPAIR_REQUEST') && (
                    <Button
                      size="sm"
                      variant="outline"
                      color="primary"
                      startIcon={<Wrench size={14} />}
                      disabled={!primaryWithCustomer}
                      onClick={() => onRequestAction('device_repair_request')}
                    >
                      {t('contract.action_device_repair_request')}
                    </Button>
                  )}
                  {canDo('UNBIND_DEVICE') && (
                    <Button
                      size="sm"
                      variant="outline"
                      color="danger"
                      startIcon={<Link2Off size={14} />}
                      data-action="UNBIND_DEVICE"
                      onClick={() => onRequestAction('unbind_device')}
                    >
                      {t('contract.action_unbind_device')}
                    </Button>
                  )}
                  {(swapRow || swapNeedsManager) && (
                    <Tooltip
                      content={swapNeedsManager
                        ? t('swapDevice.needsManager')
                        : swapRow && !swapRow.is_available && !swapBlockCode && swapRow.blocking_reason
                          ? blockingReasonText({ blocking_reason: swapRow.blocking_reason, blocking_params: swapRow.blocking_params }, t)
                          : t(swapRow?.action_code === 'SWAP_DEVICE_COMPANY' ? 'swapDevice.titleCompany' : 'swapDevice.title')}
                    >
                      <span className="inline-flex">
                        <Button
                          size="sm"
                          variant="outline"
                          startIcon={<Repeat size={14} />}
                          data-action={swapRow?.action_code ?? 'SWAP_DEVICE'}
                          data-blocked-reason={swapRow && !swapRow.is_available ? (swapBlockCode ?? swapRow.blocking_reason ?? undefined) : swapNeedsManager ? 'not_permitted' : undefined}
                          disabled={!swapRow?.is_available}
                          onClick={() => {
                            setSwapOldCode(primaryAsset ? (primaryAsset.asset_code_display ?? primaryAsset.asset_code) : null);
                            setSwapOpen(true);
                          }}
                        >
                          {t(swapRow?.action_code === 'SWAP_DEVICE_COMPANY' ? 'swapDevice.buttonCompany' : 'swapDevice.button')}
                        </Button>
                      </span>
                    </Tooltip>
                  )}
                  {unbindWaitsForDeadline && (
                    <Tooltip content={blockingReasonText({ blocking_reason: unbindRow!.blocking_reason ?? null, blocking_params: unbindRow!.blocking_params }, t)}>
                      <span className="inline-flex">
                        <Button
                          size="sm"
                          variant="outline"
                          color="danger"
                          startIcon={<Link2Off size={14} />}
                          data-action="UNBIND_DEVICE"
                          data-blocked-reason={unbindRow!.blocking_reason ?? undefined}
                          disabled
                        >
                          {t('contract.action_unbind_device')}
                        </Button>
                      </span>
                    </Tooltip>
                  )}
                  {canDo('CUSTOMER_DEPOSIT_DEVICE') && (
                    <Button
                      size="sm"
                      variant="outline"
                      startIcon={<ArrowDownToLine size={14} />}
                      onClick={() => onRequestAction('deposit_device')}
                    >
                      {t('contract.action_deposit_device')}
                    </Button>
                  )}
                  {canDo('RETURN_DEPOSIT') && (
                    <Button
                      size="sm"
                      variant="outline"
                      startIcon={<ArrowUpFromLine size={14} />}
                      onClick={() => onRequestAction('return_deposit')}
                    >
                      {t('contract.action_return_deposit')}
                    </Button>
                  )}
                </div>
                {/* Why the swap can't be pressed, said before anyone presses it — and when
                    the shop already submitted its close-out, the withdraw button right here (§5b). */}
                {swapBlockCode && (
                  <div className="mt-2">
                    <SwapProblemBox
                      problem={{ code: swapBlockCode, params: swapRow?.blocking_params ?? {} }}
                      contractId={contract.id}
                      tone="warning"
                    />
                  </div>
                )}
                </>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="text-sm text-subtle">{t('contract.device_noPrimary')}</div>
              <div className="flex items-center gap-2">
                {/* No phone, yet where the customer signed may be known (nnf-mdm 539). */}
                <DeviceLocationButton contractId={contract.id} />
                {/* Undo an accidental unbind — brings the just-removed device back
                    through the real inventory path. Only offered while the undo
                    window is open (backend readiness check). PIN required. */}
                {/* After a not-collected deposit was unbound the undo stays greyed
                    (mig 1724): the device was at the branch, not with the customer,
                    so a customer turning up later is the office's call. */}
                {undoCheck?.reason === 'UNDO_NOT_ALLOWED_AFTER_DEPOSIT' && (
                  <Tooltip content={t('deposit.notCollected.undoBlocked')}>
                    <span className="inline-flex">
                      <Button size="sm" variant="outline" startIcon={<Undo2 size={14} />} disabled>
                        {t('contract.action_unbind_undo')}
                      </Button>
                    </span>
                  </Tooltip>
                )}
                {undoCheck?.allowed && (
                  <Button
                    size="sm"
                    variant="outline"
                    startIcon={<Undo2 size={14} />}
                    onClick={() => setUndoUnbindOpen(true)}
                  >
                    {t('contract.action_unbind_undo')}
                  </Button>
                )}
                {/* Binding does not require ACTIVE — fn_contract_bind_device only
                    checks permission + that no device is bound, so allow binding
                    the primary device before signing/activation too. (The inv
                    issue-to-customer txn still only fires once ACTIVE.) */}
                <Button
                  size="sm"
                  color="primary"
                  startIcon={<Link2 size={14} />}
                  onClick={() => onRequestAction('bind_device')}
                >
                  {t('contract.action_bind_device')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ใบคืนเครื่องที่ร้าน (183): the step before unbind / cancel. Its own box,
          not inside the device card, so the sheets still show after unbind. */}
      <StoreHandoverBox contractId={contract.id} contractCode={contract.code_display ?? contract.code ?? null} />

      {showIcloudLock && <IcloudLockBox contract={contract} />}

      {mdmEnabled && mdmAssetId != null && (
        <section className="border border-line rounded-md">
          <header className="flex items-center justify-between gap-2 px-4 py-1.5 border-b border-line">
            <div className="flex items-center gap-2">
              <ShieldCheck size={16} className="text-subtle" />
              <h3 className="text-sm font-semibold">{t('contract.device_mdm')}</h3>
            </div>
            <MdmCheckToggle open={mdmOpen} onToggle={() => setMdmOpen(o => !o)} />
          </header>
          <div className="px-4 py-3 flex flex-col gap-2">
            {mdmIsTarget && (
              <div className="text-xs text-subtle">
                {t('contract.device_mdmTargetNote', { code: partnerCase.latest?.asset_code_display ?? '' })}
              </div>
            )}
            <MdmCheckBody assetId={mdmAssetId} open={mdmOpen} allowAddSerial />
          </div>
        </section>
      )}

      {/* Loaner device card */}
      <section className="border border-line rounded-md">
        <header className="flex items-center justify-between px-4 py-2.5 border-b border-line">
          <div className="flex items-center gap-2">
            <Smartphone size={16} className="text-subtle" />
            <h3 className="text-sm font-semibold">{t('contract.device_loaner')}</h3>
          </div>
          {hasLoaner && loanerAsset && (
            <Badge size="xs" color={getBucketColor(loanerAsset.current_bucket)}>
              {getBucketLabel(loanerAsset.current_bucket, t)}
            </Badge>
          )}
        </header>

        <div className="px-4 py-3">
          {hasLoaner ? (
            <div className="flex flex-col gap-2">
              {/* The same fields, in the same places, as the primary device above. */}
              <div className="grid grid-cols-2 gap-3">
                {loanerAsset && (
                  <DeviceField label={t('contract.deviceModel')} className="col-span-2">
                    <DeviceName
                      name={productName(loanerAsset.product_display_name) ?? loanerAsset.variant_name ?? loanerAsset.model_name ?? '—'}
                      asset={loanerAsset}
                    />
                  </DeviceField>
                )}
                <DeviceField label={t('contract.assetCode')}>
                  <EntityCodeLink
                    to={`/admin/inventory/assets/${contract.loaner_device_id}`}
                    code={loanerAsset ? codeDisplay(loanerAsset.asset_code_display, loanerAsset.asset_code) : null}
                    fallback={`#${contract.loaner_device_id}`}
                    className="text-sm"
                  />
                </DeviceField>
                {loanerAsset && (
                  <DeviceField label={t('asset.externalRef', { defaultValue: 'TPA Reference' })}>
                    <ExternalRefField
                      assetId={loanerAsset.asset_id}
                      externalRef={loanerAsset.external_ref}
                      onSaved={() => queryClient.invalidateQueries({ queryKey: ['asset-summary', contract.loaner_device_id] })}
                    />
                  </DeviceField>
                )}
                {loanerAsset?.imei && (
                  <DeviceField label="IMEI">
                    <span className="font-mono">{loanerAsset.imei}</span>
                  </DeviceField>
                )}
                {loanerAsset?.serial_no && (
                  <DeviceField label={t('contract.serialNumber', { defaultValue: 'Serial number' })}>
                    <span className="font-mono">{loanerAsset.serial_no}</span>
                  </DeviceField>
                )}
              </div>

              {canDo('LOAN_RETURN') && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-line mt-2">
                  <Button
                    size="sm"
                    variant="outline"
                    startIcon={<Link2Off size={14} />}
                    onClick={() => onRequestAction('loan_return')}
                  >
                    {t('loaner.action_return')}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm text-subtle">{t('contract.device_noLoaner')}</div>
              {canDo('LOAN_ASSIGN') && (
                <Button
                  size="sm"
                  variant="outline"
                  startIcon={<Link2 size={14} />}
                  onClick={() => onRequestAction('loan_assign')}
                >
                  {t('loaner.action_assign')}
                </Button>
              )}
            </div>
          )}

          {!hasLoaner && primaryWithCustomer && !canDo('LOAN_ASSIGN') && (
            <div className="text-xs text-subtle mt-2">
              {t('contract.device_loanerHint')}
            </div>
          )}
        </div>
      </section>

      {/* Repair history */}
      {repairOrders.length > 0 && (
        <section className="border border-line rounded-md">
          <header className="flex items-center gap-2 px-4 py-2.5 border-b border-line">
            <Wrench size={16} className="text-subtle" />
            <h3 className="text-sm font-semibold">{t('contract.device_recentRepairs')}</h3>
          </header>
          <div className="divide-y divide-line">
            {repairOrders.map(ro => (
              <div key={ro.repair_order_id} className="px-4 py-2.5 flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  {/* As a row of the Repairs list: the code, then the sub_state badge and the result. */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <EntityCodeLink
                      to={`/admin/inventory/repairs/${ro.repair_order_id}`}
                      code={ro.code_display ?? ro.repair_no}
                      className="text-small"
                    />
                    <Badge size="xs" color={SUB_STATE_COLOR[ro.sub_state] ?? 'default'}>
                      {t(`repair.subState_${ro.sub_state}`, { defaultValue: ro.sub_state })}
                    </Badge>
                    {ro.result && (
                      <Badge size="xs" color={RESULT_COLOR[ro.result] ?? 'default'}>
                        {t(`repair.result_${ro.result}`, { defaultValue: ro.result })}
                      </Badge>
                    )}
                  </div>
                  <div className="text-xs text-subtle mt-0.5">
                    {codeDisplay(ro.asset_code_display, ro.asset_code)}
                    {ro.loaner_asset_code && <> · {t('contract.device_loaner')}: {codeDisplay(ro.loaner_asset_code_display, ro.loaner_asset_code)}</>}
                  </div>
                  {ro.repair_note && (
                    <div className="text-xs text-subtle italic mt-1 truncate">{ro.repair_note}</div>
                  )}
                </div>
                <div className="text-xs text-subtle shrink-0 text-right">
                  <DateTime value={ro.created_at} showTime={false} />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Every device this contract has had — binds, swaps, loaners, removals.
          Answers "which phone was on this contract in March" without digging
          through the audit log. */}
      <ContractDeviceTimeline contractId={contract.id} />

      {/* iCloud assign/release modals */}
      {primaryAsset && (
        <>
          <AssignIcloudModal
            open={icloudAssignOpen}
            onClose={() => setIcloudAssignOpen(false)}
            onSuccess={() => {
              setIcloudAssignOpen(false);
              addSnackbar({
                message: (
                  <div className="alert alert-success">
                    <CheckCircle size={16} />
                    <span>{t('contract.icloud_assignSuccess')}</span>
                  </div>
                ),
                type: 'success',
              });
            }}
            assetId={primaryAsset.asset_id}
            branchId={primaryAsset.branch_id}
            currentAccountId={primaryAsset.icloud_account_id}
          />
          <ReleaseIcloudModal
            open={icloudReleaseOpen}
            onClose={() => setIcloudReleaseOpen(false)}
            onSuccess={() => {
              setIcloudReleaseOpen(false);
              addSnackbar({
                message: (
                  <div className="alert alert-success">
                    <CheckCircle size={16} />
                    <span>{t('contract.icloud_releaseSuccess')}</span>
                  </div>
                ),
                type: 'success',
              });
            }}
            assetId={primaryAsset.asset_id}
          />
          <CorrectIdentifierModal
            open={fixIdentifier !== null}
            onClose={() => setFixIdentifier(null)}
            assetId={primaryAsset.asset_id}
            branchId={primaryAsset.branch_id}
            type={fixIdentifier?.type ?? 'IMEI'}
            oldValue={fixIdentifier?.oldValue ?? ''}
            isApple={isAppleBrand(primaryAsset.brand_name)}
            onSuccess={() => {
              // The modal stays open on its done view; refresh what shows the number.
              queryClient.invalidateQueries({ queryKey: ['asset-summary', contract.device_id] });
              queryClient.invalidateQueries({ queryKey: ['contract-detail', contract.id] });
            }}
          />
        </>
      )}

      {/* Outside the bound-device block: after the swap the device changes and that
          block re-renders, while this window stays on its done view. */}
      <SwapDeviceModal
        open={swapOpen}
        onClose={() => setSwapOpen(false)}
        contract={contract}
        action={(swapRow?.action_code as SwapAction | undefined) ?? 'SWAP_DEVICE'}
        oldDeviceCode={swapOldCode}
      />

      <UndoUnbindModal
        open={undoUnbindOpen}
        contractId={contract.id}
        unboundAt={undoCheck?.unbound_at ?? null}
        onClose={() => setUndoUnbindOpen(false)}
        onSuccess={() => {
          setUndoUnbindOpen(false);
          queryClient.invalidateQueries({ queryKey: ['contract-detail', contract.id] });
          queryClient.invalidateQueries({ queryKey: ['contract-unbind-undo-check', contract.id] });
          queryClient.invalidateQueries({ queryKey: storeHandoverKey(contract.id) });
          queryClient.invalidateQueries({ queryKey: ['contract-actions', contract.id] });
          addSnackbar({
            message: (
              <div className="alert alert-success">
                <CheckCircle size={16} />
                <span>{t('contract.unbindUndoSuccess')}</span>
              </div>
            ),
            type: 'success',
          });
        }}
      />
    </div>
  );
}

// ── Undo-unbind modal — reverse an accidental device removal (PIN) ────────────

function UndoUnbindModal({ open, contractId, unboundAt, onClose, onSuccess }: {
  open: boolean;
  contractId: number;
  unboundAt: string | null;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) { setPin(''); setReason(''); setError(''); setSubmitting(false); }
  }, [open]);

  const handleConfirm = async () => {
    setSubmitting(true); setError('');
    try {
      await apiClient.rpc('fn_contract_unbind_undo', {
        p_contract_id: contractId,
        p_reason: reason.trim() || null,
        p_pin: pin,
      });
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        const tr = translateApiError(err, t);
        setError(tr || err.code || err.message);
      } else setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{t('contract.unbindUndoTitle')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
      </div>
      <div className="modal-content">
        <p className="text-sm text-subtle mb-3">
          {t('contract.unbindUndoHint')}
          {unboundAt && (
            <> (<DateTime value={unboundAt} />)</>
          )}
        </p>
        <div className="form-grid">
          <div className="flex flex-col">
            <label className="form-label">{t('contract.reason')}</label>
            <Input value={reason} onChange={e => setReason(e.target.value)} className="w-full" />
          </div>
          <BranchPinInput value={pin} onChange={setPin} required />
        </div>
      </div>
      <ModalErrorBand message={error} onDismiss={() => setError('')} />
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button
          color="primary"
          onClick={handleConfirm}
          disabled={submitting || pin.length !== 6}
          startIcon={submitting ? <Loader2 size={14} className="animate-spin" /> : <Undo2 size={14} />}
        >
          {t('contract.unbindUndoConfirm')}
        </Button>
      </div>
    </Modal>
  );
}

// Deposit state band — the customer has deposited this device at the branch.
// sub_state (backend-computed, never in the UI) drives the accent + a days-left
// / overdue line. Deadline is the date the customer signed for; PICKUP_OVERDUE
// means staff may act (nothing auto-fires).
function DepositStateBand({
  subState, depositedAt, deadline, daysLeft,
}: {
  subState: 'DEPOSITED' | 'NEAR_DEADLINE' | 'PICKUP_OVERDUE';
  depositedAt: string | null;
  deadline: string | null;
  daysLeft: number | null;
}) {
  const { t } = useTranslation();
  const tone = subState === 'PICKUP_OVERDUE' ? 'danger' : subState === 'NEAR_DEADLINE' ? 'warning' : 'default';
  const accent = tone === 'danger'
    ? 'border-danger-border bg-danger-soft'
    : tone === 'warning'
      ? 'border-warning-border bg-warning-soft'
      : 'border-line bg-surface';
  const overdue = daysLeft != null && daysLeft < 0;
  return (
    <section className={`border rounded-md px-4 py-3 ${accent}`}>
      <div className="flex items-center gap-2">
        <Archive size={16} className="text-subtle shrink-0" />
        <h3 className="text-sm font-semibold">{t('deposit.bandTitle')}</h3>
        <Badge size="xs" color={tone === 'default' ? 'default' : tone}>
          {t(`deposit.subState_${subState}`)}
        </Badge>
      </div>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-xs mt-2">
        <dt className="text-subtler">{t('deposit.depositedSince')}</dt>
        <dd className="text-subtle"><DateTime value={depositedAt} showTime={false} /></dd>
        <dt className="text-subtler">{t('deposit.deadline')}</dt>
        <dd className={overdue ? 'text-danger font-medium' : subState === 'NEAR_DEADLINE' ? 'text-warning-fg' : 'text-subtle'}>
          <DateTime value={deadline} showTime={false} />
          {daysLeft != null && (
            <span> · {overdue ? t('deposit.overdueDays', { days: -daysLeft }) : t('deposit.daysLeft', { days: daysLeft })}</span>
          )}
        </dd>
      </dl>
    </section>
  );
}

// ── The device cards' pieces ───────────────────────────────────────────────

// One field of a device card: a small label over its value, as on the contract's
// Overview tab. The value line is 14px (the size of a field value in a panel body,
// tsp-form-guide-here.md "Record IDs"); an edit button sits after the value on it.
function DeviceField({ label, className = '', children }: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="text-xs text-subtle">{label}</div>
      <div className="text-sm flex items-center gap-1 min-w-0">{children}</div>
    </div>
  );
}

// The product name with its colour dot inside the text (ColorSwatch `cap`), as
// ContractDeviceName on the Overview tab: wraps instead of being cut.
function DeviceName({ name, asset }: { name: string; asset: AssetSummary | null | undefined }) {
  const hasColor = !!asset?.physical_color && !!(asset.master_color_hex || asset.master_color_name_en);
  return (
    <div className="min-w-0 break-words">
      {hasColor && (
        <ColorSwatch
          size="cap"
          hex={asset!.master_color_hex}
          title={`${asset!.physical_color}${asset!.master_color_name_en ? ` · ${asset!.master_color_name_en}` : ''}`}
        />
      )}
      {name}
    </div>
  );
}

// External ref (TPA reference) — its own field beside the asset code, as on the asset
// page: the value in mono (— when empty) and a pencil that swaps it for an input.
// Writes via fn_inv_asset_update_external_ref (the RPC the asset page uses) and
// refetches the asset summary on success.
function ExternalRefField({
  assetId, externalRef, onSaved,
}: {
  assetId: number;
  externalRef: string | null;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(externalRef ?? '');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      apiClient.rpc<{ asset_id: number; external_ref: string | null; changed: boolean }>(
        'fn_inv_asset_update_external_ref',
        { p_asset_id: assetId, p_external_ref: value.trim() || null, p_note: null },
      ),
    onSuccess: () => { setEditing(false); setError(''); onSaved(); },
    onError: (err) => {
      if (err instanceof ApiError) {
        setError(translateApiError(err, t) || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  const label = t('asset.externalRef', { defaultValue: 'TPA Reference' });
  const startEdit = () => { setValue(externalRef ?? ''); setError(''); setEditing(true); };
  const cancelEdit = () => { setEditing(false); setError(''); setValue(externalRef ?? ''); };

  if (editing) {
    return (
      <div className="flex flex-col gap-1 min-w-0 w-full">
        <div className="flex items-center gap-1 min-w-0">
          <Input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            size="sm"
            placeholder={t('asset.externalRef_placeholder', { defaultValue: 'TPA ticket ID' })}
            className="w-full min-w-0"
            autoFocus
            error={!!error}
            onKeyDown={(e) => {
              if (e.key === 'Enter') mutation.mutate();
              if (e.key === 'Escape') cancelEdit();
            }}
          />
          <Tooltip content={t('common.save')}>
            <Button
              size="sm"
              variant="ghost"
              color="primary"
              className="shrink-0"
              startIcon={mutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              onClick={() => mutation.mutate()}
              disabled={mutation.isPending}
              aria-label={t('common.save')}
            />
          </Tooltip>
          <Tooltip content={t('common.cancel')}>
            <Button
              size="sm"
              variant="ghost"
              className="shrink-0"
              startIcon={<X size={14} />}
              onClick={cancelEdit}
              disabled={mutation.isPending}
              aria-label={t('common.cancel')}
            />
          </Tooltip>
        </div>
        <FormErrorMessage error={error ? { message: error } : undefined} />
      </div>
    );
  }

  return (
    <>
      {externalRef
        ? <span className="font-mono truncate">{externalRef}</span>
        : <span className="text-subtler">—</span>}
      <EditIconButton label={label} onClick={startEdit} />
    </>
  );
}

// Correct a primary device's IMEI / serial number (typo fix) via
// fn_inv_identifier_correct. The backend enforces permission
// (INVENTORY.IDENTIFIER_CORRECT), branch custody, and uniqueness — we just
// collect the new value and surface any error.
function CorrectIdentifierModal({
  open, onClose, assetId, branchId, type, oldValue, isApple, onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  assetId: number;
  branchId: number;
  type: IdentifierType;
  oldValue: string;
  // Apple serials are 10 or 12 characters; other brands 6-20 (mig 1357).
  isApple: boolean;
  /** Refresh the host's data; the modal stays open on its done view. */
  onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [newValue, setNewValue] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ newValue: string; resynced: ResyncedSigning[] } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  // Reset fields each time the modal opens for a fresh target. Keyed on `open`
  // (not on the old value) so the done view survives the host refetching the
  // asset with its new number.
  const [seenOpen, setSeenOpen] = useState(false);
  if (open && !seenOpen) {
    setSeenOpen(true);
    setNewValue('');
    setNote('');
    setError('');
    setDone(null);
    setConfirmClose(false);
  }
  if (!open && seenOpen) setSeenOpen(false);

  const isDirty = newValue.trim() !== '' || note.trim() !== '';
  const handleClose = () => {
    if (saving) return;
    if (!done && isDirty) { setConfirmClose(true); return; }
    onClose();
  };

  const isImei = type === 'IMEI';
  const trimmed = newValue.trim();

  // Same rule the backend enforces (mig 1357); don't nag on empty.
  const formatReason = trimmed.length > 0 ? identifierFormatReason(type, trimmed, isApple) : null;
  const formatError = formatReason ? t(`identifierFormat.${formatReason}`) : null;

  const canSave = trimmed.length > 0 && trimmed !== oldValue && !saving && formatError == null;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setError('');
    try {
      const res = await apiClient.rpc<{ resynced_signings?: ResyncedSigning[] | null }>('fn_inv_identifier_correct', {
        p_asset_id: assetId,
        p_identifier_type: type,
        p_old_value: oldValue,
        p_new_value: trimmed,
        p_note: note.trim() || null,
        p_branch_id: branchId,
      });
      setDone({ newValue: trimmed, resynced: res?.resynced_signings ?? [] });
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const label = isImei ? 'IMEI' : t('contract.serialNumber', { defaultValue: 'Serial number' });

  return (
    <>
    <Modal open={open} onClose={handleClose} maxWidth="26rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">
          {t('contract.identifierCorrectTitle', { defaultValue: 'Correct {{label}}', label })}
        </h2>
        <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
      </div>
      {done ? (
        <ActionDoneView
          headline={t('contract.identifierCorrectSuccess')}
          contractCode={label}
          detailRows={[
            { label: t('contract.identifierCorrectOld'), value: <span className="font-mono">{oldValue}</span> },
            { label: t('contract.identifierCorrectNewValue'), value: <span className="font-mono">{done.newValue}</span>, emphasis: true },
          ]}
          extras={<IdentifierResyncNotice signings={done.resynced} onNavigate={onClose} />}
          secondaryAction={resyncPrintAction(done.resynced, t, (to) => { onClose(); navigate(to); })}
          onClose={onClose}
        />
      ) : (
      <>
      <div className="modal-content">
        <div className="form-grid">
          <div className="flex flex-col">
            <label className="form-label">{t('contract.identifierCorrectExisting', { defaultValue: 'Current value' })}</label>
            <div className="text-sm font-mono px-3 py-2 rounded-md border border-line bg-surface text-subtle">{oldValue}</div>
          </div>
          <div className="flex flex-col">
            <label className="form-label">{t('contract.identifierCorrectNew', { defaultValue: 'New {{label}}', label })}</label>
            {isImei ? (
              <ImeiInput value={newValue} onChange={setNewValue} className="w-full" placeholder="000000000000000" error={!!formatError} />
            ) : (
              <SerialInput value={newValue} onChange={setNewValue} className="w-full" error={!!formatError} />
            )}
            <FormErrorMessage error={formatError ? { message: formatError } : undefined} />
          </div>
          <div className="flex flex-col">
            <label className="form-label">{t('contract.identifierCorrectNote', { defaultValue: 'Note (optional)' })}</label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} className="w-full" />
          </div>
        </div>
      </div>
      <ModalErrorBand message={error} onDismiss={() => setError('')} />
      <div className="modal-footer">
        <Button onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
        <Button
          color="primary"
          onClick={handleSave}
          disabled={!canSave}
          startIcon={saving ? <Loader2 size={14} className="animate-spin" /> : undefined}
        >
          {saving ? t('common.loading') : t('common.save')}
        </Button>
      </div>
      </>
      )}
    </Modal>
    <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={() => { setConfirmClose(false); onClose(); }}>{t('common.discard')}</Button>
      </div>
    </Modal>
    </>
  );
}
