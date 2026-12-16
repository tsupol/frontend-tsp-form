// One return document, as fund finance reads it.
//
// Two tabs: the facts (who, which device, which money, where it is now) and the
// history (the merged timeline, shared with the shop side).
//
// Buttons come from `fn_partner_return_available_actions` and nothing else. The
// document's status cannot tell whether this user is in the shop's payout pool
// or what is still blocking a close, so drawing from status would offer actions
// that die on submit. Reasons meaning "not yours / not now" hide the button;
// reasons that are a state of the document (no resolution yet, buyback unpaid,
// waiting for the warehouse) show it disabled with the reason on its tooltip,
// because those are things the user can act on.

import { OverflowTabs } from '../../components/OverflowTabs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Badge, Button, IconText, Tooltip } from 'tsp-form';
import {
  ArrowLeft, FileQuestion, Image as ImageIcon, PackageSearch, PenLine, Wrench,
  ExternalLink,
} from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { PartnerReturnTimeline } from '../../components/PartnerReturnTimeline';
import { PartnerRemitAccounts } from '../../components/PartnerRemitAccounts';
import { fmtCurrency } from '../../lib/format';
import { blockingReasonText } from '../../lib/apiErrors';
import {
  usePartnerReturnActions,
  usePartnerReturnDetail,
  usePartnerReturnLog,
  usePartnerReturnRow,
  usePartnerReturnTimeline,
  useReturnResolutionRef,
  useReturnStatusRef,
} from './usePartnerReturns';
import {
  nextStepColor,
  nextStepLabelKey,
  returnStatusColor,
  type PartnerReturnAction,
  type PartnerReturnQueueRow,
  type PartnerReturnStatus,
} from './partnerReturnTypes';
import { ReturnSetResolutionModal } from './ReturnSetResolutionModal';
import { ReturnBuybackPaidModal } from './ReturnBuybackPaidModal';
import { ReturnShipModal } from './ReturnShipModal';
import { ReturnWarehouseReceiveModal } from './ReturnWarehouseReceiveModal';
import { ReturnCloseModal } from './ReturnCloseModal';
import { ReturnVoidModal } from './ReturnVoidModal';
import { ReturnReissueModal } from './ReturnReissueModal';
import { ReturnDeviceInHandModal } from './ReturnDeviceInHandModal';
import { ReturnBuybackIssueModal, fmtAdjustment, fmtPayTo } from './ReturnBuybackIssueModal';
import { ReturnSteps, type ReturnStep } from './ReturnSteps';
import { getStateColor } from '../contracts/contractUtils';
import { DeviceIdentity } from '../../components/DeviceIdentity';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';
import {
  settlementStatusColor,
  type PartnerSettlementStatus,
} from '../partner-settlements/partnerSettlementTypes';
import { PanelHeaderCode } from '../../components/PanelHeaderCode';

/** Reasons that mean the button has no business being on screen at all.
 *  `already_in_hand`: the device-in-hand fact shows in the body instead (mig 2010). */
// already_signed (mig 2022) and receive_point_mismatch can never turn into a live button on this return.
const HIDDEN_REASONS = new Set([
  'status_not_allowed', 'permission_denied', 'already_in_hand', 'already_signed', 'receive_point_mismatch',
]);

/** Actions with a modal here. Anything else the backend adds shows as not-wired. */
const WIRED_ACTIONS = new Set([
  'SET_RESOLUTION', 'BUYBACK_PAID', 'SHIP', 'WAREHOUSE_RECEIVE', 'CLOSE', 'VOID', 'SIGNING_REISSUE',
  'DEVICE_IN_HAND', 'BUYBACK_ISSUE',
]);

type Tab = 'detail' | 'history';

type DeviceAssetRow = {
  serial_no: string | null;
  imei: string | null;
  physical_color: string | null;
  master_color_hex: string | null;
  master_color_name_en: string | null;
};

interface Props {
  returnId: number | null;
  isMobile: boolean;
  onBack: () => void;
  /** The queue row, when this return is open — it carries the warehouse and next step. */
  queueRow?: PartnerReturnQueueRow | null;
}

export function PartnerReturnDetailPanel({ returnId, isMobile, onBack, queueRow }: Props) {
  const { t, i18n } = useTranslation();

  const { detail, isLoading, isFetched } = usePartnerReturnDetail(returnId);
  const { row } = usePartnerReturnRow(returnId);
  const { actions } = usePartnerReturnActions(returnId);
  const log = usePartnerReturnLog(returnId);
  const timeline = usePartnerReturnTimeline(returnId);
  const statusRef = useReturnStatusRef();
  const resolutionRef = useReturnResolutionRef();

  const [tab, setTab] = useState<Tab>('detail');
  const [resolutionOpen, setResolutionOpen] = useState(false);
  const [buybackOpen, setBuybackOpen] = useState(false);
  const [shipOpen, setShipOpen] = useState(false);
  const [warehouseOpen, setWarehouseOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [reissueOpen, setReissueOpen] = useState(false);
  const [inHandOpen, setInHandOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);

  useEffect(() => { setTab('detail'); }, [returnId]);


  const notFound = returnId != null && isFetched && !detail;

  const statusLabel = (code: PartnerReturnStatus) => {
    const ref = statusRef.find(s => s.code === code);
    if (!ref) return t(`partnerReturn.status_${code}`, { defaultValue: code });
    return i18n.language === 'th' ? ref.name_th : ref.name_en;
  };

  const resolutionLabel = (code: string) => {
    const ref = resolutionRef.find(r => r.code === code);
    if (!ref) return t(`partnerReturn.resolution_${code}`, { defaultValue: code });
    return i18n.language === 'th' ? ref.name_th : ref.name_en;
  };

  // The queue row is the only place `warehouse_branch_*` / `transfer_shipped_at`
  // live while a return is open; `v_partner_returns` answers once it is closed.
  const extras = queueRow ?? row ?? null;
  const warehouseName = extras?.warehouse_branch_name ?? null;
  // Same story for the product name: the detail view has none (mig 1422).
  const productName = extras?.product_display_name ?? null;
  const closeBlock = actions?.close_block ?? queueRow?.close_block ?? null;

  // Serial, IMEI and colour live on the asset, not on the return views.
  const { data: deviceAsset } = useQuery({
    queryKey: ['asset-identity', detail?.device_id],
    queryFn: () => apiClient.get<DeviceAssetRow[]>(
      `/v_assets?asset_id=eq.${detail!.device_id}&select=serial_no,imei,physical_color,master_color_hex,master_color_name_en&limit=1`,
    ).then(rows => rows[0] ?? null),
    enabled: detail?.device_id != null,
    staleTime: 30 * 1000,
  });

  // The buyback the fund has issued to the shop (mig 2011/2015), if any.
  const issued = actions?.buyback_issued_at != null;
  const inHandAt = actions?.device_in_hand_at ?? null;

  const footerActions = (actions?.actions ?? [])
    .filter(a => a.is_available || !HIDDEN_REASONS.has(a.blocking_reason ?? ''))
    // Once the fund has the money, re-issuing is over; the button says nothing useful.
    .filter(a => !(a.action_code === 'BUYBACK_ISSUE' && a.blocking_reason === 'already_paid'))
    .sort((a, b) => a.sort_order - b.sort_order);

  // The receipt still waits for the customer: company staff collect the
  // signature from the contract's signing tab (QR / link, mig 2009).
  const signingId = actions?.signing_id ?? detail?.signing_id ?? null;
  const canSign = !!detail?.is_open && !detail.device_received && signingId != null
    && actions?.signing_status !== 'SEALED' && inHandAt == null;

  const runAction = (code: string) => {
    if (code === 'SET_RESOLUTION') setResolutionOpen(true);
    else if (code === 'BUYBACK_PAID') setBuybackOpen(true);
    else if (code === 'SHIP') setShipOpen(true);
    else if (code === 'WAREHOUSE_RECEIVE') setWarehouseOpen(true);
    else if (code === 'CLOSE') setCloseOpen(true);
    else if (code === 'VOID') setVoidOpen(true);
    else if (code === 'SIGNING_REISSUE') setReissueOpen(true);
    else if (code === 'DEVICE_IN_HAND') setInHandOpen(true);
    else if (code === 'BUYBACK_ISSUE') setIssueOpen(true);
  };

  const renderActionButton = (a: PartnerReturnAction) => {
    const label = a.action_code === 'BUYBACK_ISSUE' && issued
      ? t('partnerReturn.buybackReissueButton')
      : t(`partnerReturn.action_${a.action_code}`, { defaultValue: a.action_code });
    const wired = WIRED_ACTIONS.has(a.action_code);
    const lines: string[] = [label];
    let endIcon: React.ReactNode = undefined;

    if (!wired) {
      endIcon = <Wrench size={12} />;
      lines.push(t('contract.actionNotImplemented'));
    }
    if (!a.is_available && a.blocking_reason) {
      lines.push(blockingReasonText(a, t));
    }

    const tooltipContent = lines.length === 1 ? lines[0] : (
      <div className="flex flex-col gap-0.5">
        {lines.map((line, i) => (
          <div key={i} className={i === 0 ? 'font-medium' : 'text-xs opacity-90'}>{line}</div>
        ))}
      </div>
    );

    return (
      <Tooltip key={a.action_code} content={tooltipContent}>
        <Button
          size="sm"
          variant={a.action_code === 'CLOSE' ? 'solid' : 'outline'}
          color={a.action_code === 'CLOSE' ? 'primary' : a.action_code === 'VOID' ? 'danger' : undefined}
          endIcon={endIcon}
          disabled={!a.is_available || !wired}
          onClick={() => runAction(a.action_code)}
        >
          {label}
        </Button>
      </Tooltip>
    );
  };

  // The progress list (see ReturnSteps for which steps a document has).
  const steps: ReturnStep[] = [];
  if (detail) {
    const res = detail.resolution;
    const sealed = actions?.signing_status === 'SEALED';
    const received = !!(detail.received_at || inHandAt);
    const byStaff = actions?.device_in_hand_source === 'STAFF_MARKED';
    // The fund's own buyback flow: the request is issued, or it is next (same test as the queue label).
    const buybackNew = issued || (!res && detail.status === 'OPEN' && inHandAt != null);

    steps.push({
      key: 'opened', label: t('partnerReturn.step_opened'), done: true,
      at: detail.created_at, by: detail.created_by_name,
    });
    // A receipt to sign, unless the device came back without it.
    if (signingId != null && (sealed || !received)) {
      steps.push({
        key: 'signed', label: t('partnerReturn.step_signed'), done: sealed,
        extra: (
          // A label, not a record code: a plain link, without the code look.
          <Link
            to={`/admin/contracts/search/${detail.contract_id}?tab=signing`}
            className="text-primary-fg no-underline hover:underline"
          >
            <IconText endIcon={<ExternalLink />} className="align-baseline">{t('partnerReturn.signedReceiptLink')}</IconText>
          </Link>
        ),
      });
    }
    steps.push({
      key: 'received', label: t('partnerReturn.step_deviceReceived'), done: received,
      at: inHandAt ?? detail.received_at,
      by: inHandAt ? (byStaff ? actions?.device_in_hand_by_name ?? null : null) : detail.received_by_name,
      extra: inHandAt
        ? [byStaff ? null : t('partnerReturn.inHandBySigning'), actions?.device_in_hand_note]
            .filter(Boolean).join(' · ') || undefined
        : undefined,
    });

    if (res === 'TO_WAREHOUSE') {
      steps.push({
        key: 'resolution', label: t('partnerReturn.step_resolution', { name: resolutionLabel(res) }), done: true,
        extra: warehouseName ? `${t('partnerReturn.warehouse')}: ${warehouseName}` : undefined,
      });
      steps.push({
        key: 'shipped', label: t('partnerReturn.step_shipped'),
        done: !!extras?.transfer_shipped_at, at: extras?.transfer_shipped_at,
      });
      steps.push({
        key: 'warehouse', label: t('partnerReturn.step_warehouseReceived'),
        done: !!detail.warehouse_received_at, at: detail.warehouse_received_at,
      });
    } else if (buybackNew) {
      steps.push({
        key: 'issued', label: t('partnerReturn.step_buybackIssued'),
        done: issued, at: actions?.buyback_issued_at,
      });
      steps.push({
        key: 'shopPaid', label: t('partnerReturn.step_shopPaid'),
        done: !!actions?.shop_paid_at, at: actions?.shop_paid_at, by: actions?.shop_paid_by_name,
      });
      steps.push({
        key: 'confirmed', label: t('partnerReturn.step_fundConfirmed'), done: detail.buyback_bill_id != null,
      });
    } else if (res === 'BUYBACK') {
      // Documents from before mig 2011 priced the buyback the old way. The backend's
      // own figures, side by side — never added up here.
      steps.push({
        key: 'resolution', label: t('partnerReturn.step_resolution', { name: resolutionLabel(res) }), done: true,
      });
      steps.push({
        key: 'recorded', label: t('partnerReturn.step_buybackRecorded'), done: detail.buyback_bill_id != null,
        extra: detail.buyback_amount != null
          ? [
              `${t('partnerReturn.buybackAmount')} ${fmtCurrency(detail.buyback_amount)}`,
              detail.buyback_fee ? `${t('partnerReturn.buybackFee')} ${fmtCurrency(detail.buyback_fee)}` : null,
            ].filter(Boolean).join(' · ')
          : undefined,
      });
    } else if (res) {
      steps.push({
        key: 'resolution', label: t('partnerReturn.step_resolution', { name: resolutionLabel(res) }), done: true,
      });
    } else {
      steps.push({ key: 'resolution', label: t('partnerReturn.step_resolutionPending'), done: false });
    }

    if (detail.status === 'VOID') {
      steps.push({
        key: 'voided', label: t('partnerReturn.step_voided'), done: false, void: true,
        extra: detail.void_reason ?? undefined,
      });
    } else {
      steps.push({
        key: 'closed', label: t('partnerReturn.step_closed'), done: !!detail.closed_at, at: detail.closed_at,
        extra: extras?.contract_close_reason
          ? t(`partnerReturn.closeReason_${extras.contract_close_reason}`, {
              defaultValue: extras.contract_close_reason,
            })
          : undefined,
      });
    }
    // A closed document went through every step, even one whose fact an older
    // flow never wrote (a pre-2011 buyback closed without a buyback bill).
    if (detail.closed_at) for (const st of steps) st.done = true;
  }

  if (returnId == null) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 text-subtler p-8">
        <PackageSearch size={40} />
        <div className="text-center">{t('partnerReturn.pickOne')}</div>
      </div>
    );
  }

  return (
    <>
      <div className="flex-none flex items-center min-h-panel-header-h px-4 border-b border-line gap-2">
        {isMobile && (
          <button
            className="flex items-center justify-center w-nav h-nav -ml-2 cursor-pointer bg-transparent border-none text-current"
            onClick={onBack}
          >
            <ArrowLeft size={20} />
          </button>
        )}
        {detail && (
          <PanelHeaderCode code={detail.return_code} />
        )}
        {detail && (
          <Badge color={returnStatusColor(detail.status)} size="xs">
            {statusLabel(detail.status)}
          </Badge>
        )}
        {queueRow && (
          <Badge color={nextStepColor(queueRow.next_step)} size="xs">
            {t(nextStepLabelKey(queueRow), { defaultValue: queueRow.next_step })}
          </Badge>
        )}
      </div>

      <OverflowTabs
        tabs={(['detail', 'history'] as Tab[])}
        activeTab={tab}
        onTabChange={setTab}
        renderLabel={key => t(`partnerReturn.tab_${key}`)}
      />

      <div className="flex-1 overflow-auto better-scroll px-4 py-3">
        {isLoading && !detail && (
          <div className="p-8 text-center text-subtler">{t('common.loading', { defaultValue: 'Loading…' })}</div>
        )}

        {notFound && (
          <div className="p-8 flex flex-col items-center gap-3 text-center">
            <FileQuestion size={40} className="text-subtler" />
            <div className="text-subtler">{t('partnerReturn.notFound')}</div>
          </div>
        )}

        {detail && tab === 'detail' && (
          <div className="max-w-3xl mx-auto flex flex-col gap-4">
            {/* The device, the repair panel's way: colour dot + name linked to its
             *  asset, then serial and IMEI, with its state badges inside the block. */}
            <DeviceIdentity
              size="xs"
              name={productName ?? detail.device_code}
              to={detail.device_id != null ? `/admin/inventory/assets/${detail.device_id}` : null}
              colorHex={deviceAsset?.master_color_hex}
              colorName={deviceAsset
                ? [deviceAsset.physical_color, deviceAsset.master_color_name_en].filter(Boolean).join(' · ') || null
                : null}
              serial={deviceAsset?.serial_no}
              imei={deviceAsset?.imei}
            >
              {detail.device_bucket && (
                <Badge color={bucketColor(detail.device_bucket)} size="xs">
                  {t(`partnerReturn.bucket_${detail.device_bucket}`, { defaultValue: detail.device_bucket })}
                </Badge>
              )}
              {detail.device_owner_type && (
                <Badge color="default" size="xs">
                  {t(`partnerReturn.owner_${detail.device_owner_type}`, { defaultValue: detail.device_owner_type })}
                </Badge>
              )}
            </DeviceIdentity>

            {/* Who and what — the shop, the contract, the customer, the device.
             *  States are badges; a reason or other sentence stays text. */}
            <div className="rounded-md border border-line overflow-hidden">
              <div className="px-3 py-2.5 bg-surface flex items-center gap-2 flex-wrap">
                <span className="font-medium">{detail.branch_name}</span>
                <Badge color="default" size="xs">
                  {t(`partnerReturn.openedBy_${detail.opened_by_side}`, {
                    defaultValue: detail.opened_by_side ?? '—',
                  })}
                </Badge>
              </div>

              <div className="px-3 py-2.5 border-t border-line grid gap-x-4 gap-y-3 sm:grid-cols-2 text-sm">
                <Fact label={t('partnerReturn.contract')}>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <EntityCodeLink
                      to={`/admin/contracts/search/${detail.contract_id}`}
                      code={detail.contract_code}
                    />
                    {detail.contract_state && (
                      <Badge color={getStateColor(detail.contract_state)} size="xs">
                        {t(`contract.state_${detail.contract_state}`, { defaultValue: detail.contract_state })}
                      </Badge>
                    )}
                  </div>
                </Fact>
                <Fact label={t('partnerReturn.customer')}>{detail.customer_name ?? '—'}</Fact>
                <Fact label={t('partnerReturn.receivePoint')} long>
                  {t(`partnerReturn.receivePoint_${detail.receive_point}`, {
                    defaultValue: detail.receive_point,
                  })}
                </Fact>
                {/* A sentence, not a state: plain text, like the list row (Ton 2026-12-16). */}
                <Fact label={t('partnerReturn.reason')} long>
                  {t(`partnerReturn.reason_${detail.reason_code}`, { defaultValue: detail.reason_code })}
                </Fact>
              </div>

              {/* Free text someone typed: its own full-width row, not squeezed into the grid. */}
              {detail.note && (
                <div className="px-3 py-2.5 border-t border-line text-sm">
                  <Fact label={t('partnerReturn.note')} long>{detail.note}</Fact>
                </div>
              )}
            </div>

            {/* The money it hangs off — settlement and the payout that paid it. */}
            <div className="rounded-md border border-line overflow-hidden">
              <div className="px-3 py-2 bg-surface text-sm font-medium">
                {t('partnerReturn.moneySection')}
              </div>
              <div className="px-3 py-2.5 border-t border-line grid gap-x-4 gap-y-3 sm:grid-cols-2 text-sm">
                <Fact label={t('partnerReturn.settlement')}>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {detail.settlement_code ? (
                      <EntityCodeLink
                        to={`/admin/partner-settlements/${detail.settlement_id}`}
                        code={detail.settlement_code}
                      />
                    ) : '—'}
                    {detail.settlement_status && (
                      <Badge
                        color={settlementStatusColor(detail.settlement_status as PartnerSettlementStatus)}
                        size="xs"
                      >
                        {t(`partnerSettlement.status.${detail.settlement_status}`, {
                          defaultValue: detail.settlement_status,
                        })}
                      </Badge>
                    )}
                  </div>
                </Fact>
                <Fact label={t('partnerReturn.settlementNetAmount')}>
                  <span className="font-medium tabular-nums">
                    {detail.settlement_net_amount != null ? fmtCurrency(detail.settlement_net_amount) : '—'}
                  </span>
                </Fact>
                <Fact label={t('partnerReturn.paidPayout')}>
                  {detail.paid_bill_code ? (
                    <EntityCodeLink
                      to={`/admin/fund-bills/${detail.paid_bill_id}`}
                      code={detail.paid_bill_code}
                    />
                  ) : t('partnerReturn.notPaidYet')}
                </Fact>
                <Fact label={t('partnerReturn.guarantee')}>
                  {detail.guarantee_until
                    ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <DateTime value={detail.guarantee_until} showTime={false} />
                        <Badge color={detail.in_guarantee_at_open ? 'success' : 'default'} size="xs">
                          {detail.in_guarantee_at_open
                            ? t('partnerReturn.inGuarantee')
                            : t('partnerReturn.outOfGuarantee')}
                        </Badge>
                      </div>
                    )
                    : '—'}
                </Fact>
              </div>
            </div>

            {/* Where the document is: done steps with when and who, the one it waits on, what is ahead. */}
            <div className="rounded-md border border-line overflow-hidden" data-box="progress">
              <div className="px-3 py-2 bg-surface text-sm font-medium">
                {t('partnerReturn.progressSection')}
              </div>
              <div className="px-3 py-3 border-t border-line text-sm">
                <ReturnSteps steps={steps} isOpen={detail.is_open} />
              </div>

              {closeBlock?.reason && detail.is_open && (
                <div className="px-3 py-2.5 border-t border-line text-xs">
                  <span className="text-subtle">{t('partnerReturn.closeBlockLabel')}: </span>
                  {t(`partnerReturn.closeBlock_${closeBlock.reason}`, {
                    defaultValue: t('partnerReturn.closeBlockGeneric'),
                  })}
                </div>
              )}
            </div>

            {/* What the fund asked the shop to pay to take the device back
             *  (mig 2011/2015), and what the shop says it paid. */}
            {issued && actions && (
              <div className="rounded-md border border-line overflow-hidden" data-box="buyback-issued">
                <div className="px-3 py-2 bg-surface text-sm font-medium flex items-center gap-2">
                  <span className="flex-1">{t('partnerReturn.buybackBoxTitle')}</span>
                  {detail.buyback_bill_id != null ? (
                    <Badge color="success" size="xs">{t('partnerReturn.buybackConfirmedBadge')}</Badge>
                  ) : actions.shop_paid_at ? (
                    <Badge color="info" size="xs">{t('partnerReturn.buybackSubmittedBadge')}</Badge>
                  ) : (
                    <Badge color="warning" size="xs">{t('partnerReturn.buybackWaitingBadge')}</Badge>
                  )}
                </div>
                <div className="px-3 py-2.5 border-t border-line text-sm flex flex-col gap-1.5">
                  <div className="flex items-baseline gap-2">
                    <span className="text-subtle flex-1">{t('partnerReturn.buybackListAmount')}</span>
                    <span className="tabular-nums">{fmtCurrency(actions.buyback_list_amount)}</span>
                  </div>
                  {!!actions.buyback_adjustment && (
                    <div className="flex items-baseline gap-2">
                      <span className="text-subtle flex-1 min-w-0">
                        {t('partnerReturn.buybackAdjustment')}
                        {actions.buyback_adjustment_reason && <> · {actions.buyback_adjustment_reason}</>}
                      </span>
                      <span className="tabular-nums">{fmtAdjustment(actions.buyback_adjustment)}</span>
                    </div>
                  )}
                  <div className="flex items-baseline gap-2 border-t border-line pt-1.5">
                    <span className="font-medium flex-1">{t('partnerReturn.buybackShopPays')}</span>
                    <b className="tabular-nums">{fmtCurrency(actions.buyback_amount)}</b>
                  </div>
                  {actions.pay_to_account && (
                    <div className="text-xs text-subtle">
                      {t('partnerReturn.payToAccount')}: {fmtPayTo(actions.pay_to_account)}
                    </div>
                  )}
                  <div className="text-xs text-subtle">
                    {t('partnerReturn.buybackIssuedAt')} <DateTime value={actions.buyback_issued_at ?? null} showTime />
                    {actions.payout_bill_code && (
                      <> · {t('partnerReturn.buybackSoldBill')} <EntityCodeLink to={null} code={actions.payout_bill_code} /></>
                    )}
                  </div>
                </div>
                {actions.shop_paid_at && (
                  <div className="px-3 py-2.5 border-t border-line text-sm" data-box="shop-paid">
                    <div className="font-medium">{t('partnerReturn.shopPaidTitle')}</div>
                    <div className="grid gap-2 sm:grid-cols-2 mt-1.5">
                      <Fact label={t('partnerReturn.paidDate')}>
                        <DateTime value={actions.shop_paid_date ?? null} showTime={false} />
                      </Fact>
                      <Fact label={t('partnerReturn.reference')}>{actions.shop_paid_reference || '—'}</Fact>
                      {actions.shop_paid_note && <Fact label={t('partnerReturn.note')} long>{actions.shop_paid_note}</Fact>}
                      <Fact label={t('partnerReturn.shopPaidBy')} long>
                        {actions.shop_paid_by_name ?? '—'} · <DateTime value={actions.shop_paid_at} showTime />
                      </Fact>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Where to send the money, next to what is owed. The shop had to
             *  phone and ask for this before, and the obvious guess — the
             *  account customers pay into — is the wrong one. Only shown while
             *  the buyback is still unpaid; afterwards it is noise. Staff
             *  sessions get nothing back from the view, so the panel hides
             *  itself there. */}
            {detail.resolution === 'BUYBACK' && detail.buyback_bill_id == null && (
              <PartnerRemitAccounts only="PARTNER_REMIT" />
            )}

            {/* The two return photo slots — read-only here; the shop attaches them. */}
            {(detail.return_photos ?? []).length > 0 && (
              <div className="rounded-md border border-line overflow-hidden">
                <div className="px-3 py-2 bg-surface text-sm font-medium flex items-center gap-2">
                  <ImageIcon size={14} className="text-subtle" />
                  {t('partnerReturn.photos')}
                </div>
                {(detail.return_photos ?? []).map(slot => (
                  <div key={slot.slot} className="px-3 py-2 border-t border-line flex items-center gap-2 text-xs">
                    <span className="flex-1 min-w-0 truncate">
                      {t(`partnerReturn.photoSlot_${slot.slot}`, { defaultValue: slot.label_th })}
                    </span>
                    <span className="text-xs text-subtle tabular-nums">
                      {slot.count} / {slot.max_shots}
                    </span>
                  </div>
                ))}
                {!detail.allows_photo_edit && (
                  <div className="px-3 py-2 border-t border-line text-xs text-subtle">
                    {t('partnerReturn.photosLocked')}
                  </div>
                )}
              </div>
            )}

            {/* The document's own steps. The merged story is on the history tab. */}
            {log.rows.length > 0 && (
              <div className="rounded-md border border-line overflow-hidden">
                <div className="px-3 py-2 bg-surface text-sm font-medium">
                  {t('partnerReturn.logSection')}
                </div>
                {/* History, so a quiet layer: every row the same shape at text-xs —
                 *  what happened (+ the status move), then who · when, then the note. */}
                {log.rows.map(l => (
                  <div key={l.log_id} className="px-3 py-2 border-t border-line text-xs flex flex-col gap-0.5">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="font-medium">
                        {t(`partnerReturn.logAction_${l.action_code}`, { defaultValue: l.action_code })}
                      </span>
                      {l.from_status && l.to_status && l.from_status !== l.to_status && (
                        <span className="text-subtle">
                          {statusLabel(l.from_status)} → {statusLabel(l.to_status)}
                        </span>
                      )}
                    </div>
                    <div className="text-subtler">
                      {l.actor_name} · <DateTime value={l.created_at} showTime />
                    </div>
                    {l.note && <div className="text-subtle break-words">{l.note}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {detail && tab === 'history' && (
          <div className="max-w-3xl mx-auto">
            <PartnerReturnTimeline rows={timeline.rows} contractId={detail.contract_id} />
          </div>
        )}
      </div>

      {(footerActions.length > 0 || canSign) && tab === 'detail' && (
        <div className="flex-none border-t border-line px-4 py-3 flex items-center gap-2 flex-wrap">
          {canSign && detail && (
            <Link to={`/admin/contracts/search/${detail.contract_id}?tab=signing`} data-action="RETURN_CUSTOMER_SIGN">
              <Button size="sm" variant="outline" startIcon={<PenLine size={14} />}>
                {t('partnerReturn.action_CUSTOMER_SIGN')}
              </Button>
            </Link>
          )}
          {footerActions.map(renderActionButton)}
        </div>
      )}

      <ReturnSetResolutionModal
        open={resolutionOpen}
        detail={detail}
        actions={actions}
        onClose={() => setResolutionOpen(false)}
      />
      <ReturnBuybackPaidModal
        open={buybackOpen}
        detail={detail}
        actions={actions}
        onClose={() => setBuybackOpen(false)}
      />
      <ReturnShipModal
        open={shipOpen}
        detail={detail}
        warehouseName={warehouseName}
        onClose={() => setShipOpen(false)}
      />
      <ReturnWarehouseReceiveModal
        open={warehouseOpen}
        detail={detail}
        warehouseName={warehouseName}
        onClose={() => setWarehouseOpen(false)}
      />
      <ReturnCloseModal
        open={closeOpen}
        detail={detail}
        closeBlock={closeBlock}
        onClose={() => setCloseOpen(false)}
      />
      <ReturnVoidModal open={voidOpen} detail={detail} onClose={() => setVoidOpen(false)} />
      <ReturnReissueModal open={reissueOpen} detail={detail} onClose={() => setReissueOpen(false)} />
      <ReturnDeviceInHandModal open={inHandOpen} detail={detail} onClose={() => setInHandOpen(false)} />
      <ReturnBuybackIssueModal
        open={issueOpen}
        detail={detail}
        actions={actions}
        onClose={() => setIssueOpen(false)}
      />
    </>
  );
}

/** One label/value pair in a fact grid. Short key values (codes, names, amounts,
 *  dates) read at text-sm; `long` free text (a product name, a sentence, a note)
 *  drops to text-xs so it doesn't outweigh them (Ton 2026-12-16). */
function Fact({ label, long, className, children }: {
  label: string;
  long?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`min-w-0 ${className ?? ''}`}>
      <div className="text-xs text-subtle">{label}</div>
      <div className={`mt-0.5 break-words ${long ? 'text-xs' : 'text-sm'}`}>{children}</div>
    </div>
  );
}

/** Where the device sits now, by what it asks of finance. */
function bucketColor(bucket: string): 'default' | 'info' | 'success' | 'warning' {
  switch (bucket) {
    case 'IN_TRANSIT_OUTBOUND': return 'info';
    case 'ON_HAND_AVAILABLE': return 'success';
    case 'QUARANTINED': return 'warning';
    default: return 'default';
  }
}
