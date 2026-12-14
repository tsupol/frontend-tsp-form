// The shop's "ซื้อเครื่องคืน" menu (mig 2016–2017; work order 2017).
//
// Two tabs on `v_partner_my_buybacks`, told apart by the view's own `tab`:
//   รอจ่าย  (WAITING) — the fund issued the request, the shop hasn't recorded paying
//   จ่ายแล้ว (PAID)    — the shop recorded it (SUBMITTED) or the fund confirmed (CONFIRMED)
//
// Picking a row opens it on the right: what is owed, the account to pay into,
// what the shop recorded, its slips, and the one button its `pay_state` allows.
// A row that changes tab (the shop records paying, the fund re-issues) takes the
// page with it, so the open row and its done step stay on screen.
//
// Money the shop pays OUT: nothing here is added to, or netted against, what the
// shop receives. No down payment, commission, insurance or fund spread — the
// view doesn't send them and nothing fetches them.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PageNav, PageNavPanel, DataTable, MobileHeader, Badge, Button } from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, CheckCircle2, ExternalLink, HandCoins, Pencil, Wallet } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { CopyButton } from '../../components/CopyButton';
import { OverflowTabs } from '../../components/OverflowTabs';
import { fmtCurrency, formatEntityCode } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { ContractDetailSlot } from '../contracts/ContractDetailSlot';
import { fmtAdjustment } from '../partner-returns/ReturnBuybackIssueModal';
import { BuybackPaySubmitModal } from './BuybackPaySubmitModal';
import { BuybackSlips } from './BuybackSlips';
import { PayToBox } from './PayToBox';
import {
  payStateColor, tabFromParam, useShopBuyback, useShopBuybacks, useShopBuybacksInvalidate,
  type BuybackTab, type ShopBuyback,
} from './useShopBuybacks';

const TABS: BuybackTab[] = ['WAITING', 'PAID'];
const BASE_PATH = '/admin/contracts/buybacks';

export function ShopBuybacksPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { isDealPartner } = useAuth();
  const { returnId: returnIdParam } = useParams<{ returnId?: string }>();
  const selectedId = returnIdParam ? Number(returnIdParam) : null;

  const [searchParams] = useSearchParams();
  const { row: selectedRow } = useShopBuyback(selectedId);
  // A link that names a row but no tab opens on the row's own tab.
  const tab: BuybackTab = tabFromParam(searchParams.get('tab')) ?? selectedRow?.tab ?? 'WAITING';
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(15);
  const [payRow, setPayRow] = useState<ShopBuyback | null>(null);

  useEffect(() => { setPageIndex(0); }, [tab]);

  // The open row moved tab (paid, or re-issued by the fund): follow it.
  useEffect(() => {
    if (selectedRow && selectedRow.tab !== tab) {
      navigate(`${BASE_PATH}/${selectedRow.return_id}?tab=${selectedRow.tab}`, { replace: true });
    }
  }, [selectedRow, tab, navigate]);

  const { rows, totalCount, isFetching } = useShopBuybacks(tab, pageIndex, pageSize);

  const setTab = (next: BuybackTab) => {
    const keep = selectedRow != null && selectedRow.tab === next;
    navigate(`${keep ? `${BASE_PATH}/${selectedId}` : BASE_PATH}?tab=${next}`);
  };
  const select = (id: number) => navigate(`${BASE_PATH}/${id}?tab=${tab}`, { replace: true });

  // Shop-only views; staff work the fund side on the return page.
  if (!isDealPartner) return <Navigate to="/admin/partner-returns" replace />;

  return (
    <PageNav panels={['list', 'detail']} defaultPanel={selectedId ? 'detail' : undefined} className="h-dvh overflow-hidden">
      {({ isMobile, isRoot, goTo, goBack }) => {
        const pick = (r: ShopBuyback) => {
          select(r.return_id);
          if (isMobile) goTo('detail');
        };

        return (
          <>
            {isMobile && (
              <MobileHeader className="mobile-header-bordered">
                <div className="mobile-header-start">
                  {isRoot ? (
                    <button
                      className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                      aria-label={t('nav.openMenu', { defaultValue: 'Open menu' })}
                      onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
                    >
                      <ArrowRightFromLine size={18} />
                    </button>
                  ) : (
                    <button
                      className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                      onClick={goBack}
                    >
                      <ArrowLeft size={20} />
                    </button>
                  )}
                </div>
                <div className="mobile-header-title mobile-header-title-truncate">{t('shopBuyback.title')}</div>
                <div className="mobile-header-end w-nav" />
              </MobileHeader>
            )}

            {!isMobile && (
              <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
                <h1 className="heading-2 shrink-0">{t('shopBuyback.title')}</h1>
                <span className="text-sm text-subtle">{t('shopBuyback.foundCount', { count: totalCount })}</span>
              </div>
            )}

            <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
              <PageNavPanel id="list" className={isMobile ? '' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}>
                <OverflowTabs tabs={TABS} activeTab={tab} onTabChange={setTab} renderLabel={x => t(`shopBuyback.tab_${x}`)} />

                <DataTable<ShopBuyback>
                  data={rows}
                  getRowProps={row => ({ 'data-state': row.original.return_id === selectedId ? 'selected' : undefined })}
                  enableKeyboardNav={!isMobile}
                  keyboardActivateMode="manual"
                  onRowActivate={row => select(row.original.return_id)}
                  renderRow={row => <BuybackRow r={row.original} tab={tab} onPick={pick} />}
                  enablePagination
                  pageIndex={pageIndex}
                  pageSize={pageSize}
                  pageSizeOptions={[15, 25, 50]}
                  rowCount={totalCount}
                  onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                  className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60' : ''} transition-opacity`}
                  noResults={<div className="p-8 text-center text-subtler">{t(`shopBuyback.empty_${tab}`)}</div>}
                />
              </PageNavPanel>

              <ContractDetailSlot
                isMobile={isMobile}
                hasSelection={selectedId != null}
                emptyIcon={HandCoins}
                emptyMessage={t('shopBuyback.selectToView')}
              >
                {selectedRow && (
                  <BuybackDetail row={selectedRow} isMobile={isMobile} onBack={goBack} onPay={setPayRow} />
                )}
              </ContractDetailSlot>
            </div>

            {/* At page level: paying moves the row to the other tab, and the
             *  done step must outlive the panel it was opened from. */}
            <BuybackPaySubmitModal open={payRow != null} row={payRow} onClose={() => setPayRow(null)} />
          </>
        );
      }}
    </PageNav>
  );
}

function BuybackRow({ r, tab, onPick }: { r: ShopBuyback; tab: BuybackTab; onPick: (r: ShopBuyback) => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" className="w-full text-left px-4 py-2.5 transition-colors cursor-pointer" onClick={() => onPick(r)}>
      <div className="flex items-center gap-2">
        <span className="font-medium text-sm truncate">{r.return_code}</span>
        <span className="flex-1" />
        <Badge color={payStateColor(r.pay_state)} size="sm">{t(`shopBuyback.payState_${r.pay_state}`)}</Badge>
      </div>
      <div className="flex items-baseline gap-2 mt-0.5">
        <span className="text-sm truncate flex-1 min-w-0">{r.customer_name ?? '—'}</span>
        <b className="text-sm tabular-nums shrink-0">{fmtCurrency(r.buyback_amount)}</b>
      </div>
      <div className="text-xs text-subtle mt-0.5 flex items-baseline gap-2">
        <span className="truncate flex-1 min-w-0">
          {r.device_code ?? '—'}{r.product_display_name && <> · {r.product_display_name}</>}
        </span>
        {!!r.buyback_adjustment && (
          <span className="shrink-0 tabular-nums">{t('shopBuyback.adjustment')} {fmtAdjustment(r.buyback_adjustment)}</span>
        )}
      </div>
      <div className="text-xs text-subtle mt-0.5 flex items-center gap-2">
        <span className="truncate">{r.contract_code_display ? formatEntityCode(r.contract_code_display) : '—'}</span>
        <span className="flex-1" />
        {tab === 'PAID' ? (
          <span className="shrink-0">
            {t('shopBuyback.paidOn')} <DateTime value={r.paid_date} showTime={false} />
            {r.shop_paid_reference && <> · {r.shop_paid_reference}</>}
          </span>
        ) : (
          <span className="shrink-0">{t('shopBuyback.issuedOn')} <DateTime value={r.buyback_issued_at} showTime={false} /></span>
        )}
      </div>
    </button>
  );
}

function BuybackDetail({ row, isMobile, onBack, onPay }: {
  row: ShopBuyback;
  isMobile: boolean;
  onBack: () => void;
  onPay: (row: ShopBuyback) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { hasPermission, isLoading: permsLoading } = useMyPermissions();
  const invalidate = useShopBuybacksInvalidate();

  const mayRecord = !permsLoading && hasPermission('PARTNER.CASE_SUBMIT');
  const button = row.pay_state === 'WAITING_PAY'
    ? { label: t('shopBuyback.recordPaid'), icon: <Wallet size={14} /> }
    : row.pay_state === 'SUBMITTED' && row.can_submit
      ? { label: t('shopBuyback.editRecord'), icon: <Pencil size={14} /> }
      : null;

  return (
    <>
      <div className="flex-none flex items-center h-panel-header-h px-4 border-b border-line gap-2">
        {isMobile && (
          <button
            type="button"
            onClick={onBack}
            aria-label={t('common.back')}
            className="flex items-center justify-center w-7 h-7 bg-transparent border-none cursor-pointer text-current"
          >
            <ArrowLeft size={18} />
          </button>
        )}
        <span className="font-medium text-sm truncate">{row.return_code}</span>
        <CopyButton value={row.return_code} size={14} className="shrink-0" />
        <Badge color={payStateColor(row.pay_state)} size="sm">{t(`shopBuyback.payState_${row.pay_state}`)}</Badge>
      </div>

      <div className="flex-1 overflow-auto better-scroll px-4 py-3">
        <div className="flex flex-col gap-4">
          {row.pay_state === 'CONFIRMED' ? (
            <div className="alert alert-success">
              <CheckCircle2 size={16} className="shrink-0" />
              <span>{t('shopBuyback.confirmedHint', { code: row.buyback_bill_code ?? '—' })}</span>
            </div>
          ) : row.pay_state === 'SUBMITTED' ? (
            <div className="alert alert-info">
              <CheckCircle2 size={16} className="shrink-0" />
              <span>{t('shopBuyback.submittedHint')}</span>
            </div>
          ) : (
            <div className="alert alert-warning">
              <Wallet size={16} className="shrink-0" />
              <span>{t('shopBuyback.waitingHint')}</span>
            </div>
          )}

          {/* What is owed: price, adjustment and its reason, the total. */}
          <div className="rounded-md border border-line overflow-hidden">
            <div className="px-3 py-2 bg-surface text-sm font-medium">{t('shopBuyback.requestBox')}</div>
            <div className="px-3 py-2.5 border-t border-line text-sm flex flex-col gap-1.5">
              <div className="flex items-baseline gap-2">
                <span className="text-subtle flex-1">{t('shopBuyback.listAmount')}</span>
                <span className="tabular-nums">{fmtCurrency(row.buyback_list_amount)}</span>
              </div>
              {!!row.buyback_adjustment && (
                <div className="flex items-baseline gap-2">
                  <span className="text-subtle flex-1 min-w-0">
                    {t('shopBuyback.adjustment')}
                    {row.buyback_adjustment_reason && <> · {row.buyback_adjustment_reason}</>}
                  </span>
                  <span className="tabular-nums">{fmtAdjustment(row.buyback_adjustment)}</span>
                </div>
              )}
              <div className="flex items-baseline gap-2 border-t border-line pt-1.5">
                <span className="font-medium flex-1">{t('shopBuyback.amountToPay')}</span>
                <b className="tabular-nums">{fmtCurrency(row.buyback_amount)}</b>
              </div>
              <div className="text-xs text-subtle">
                {t('shopBuyback.issuedOn')} <DateTime value={row.buyback_issued_at} showTime />
              </div>
            </div>
            <div className="px-3 py-2.5 border-t border-line grid gap-2 sm:grid-cols-2 text-sm">
              <Fact label={t('shopBuyback.device')}>
                {row.product_display_name ?? '—'}
                <span className="block text-xs text-subtle">{row.device_code ?? '—'}</span>
              </Fact>
              <Fact label={t('shopBuyback.customer')}>{row.customer_name ?? '—'}</Fact>
              <Fact label={t('shopBuyback.contract')}>
                {row.contract_id ? (
                  <Link to={`/admin/contracts/search/${row.contract_id}`} className="text-primary-fg hover:underline inline-flex items-center gap-1">
                    {row.contract_code_display ? formatEntityCode(row.contract_code_display) : '—'}
                    <ExternalLink size={12} />
                  </Link>
                ) : '—'}
              </Fact>
              <Fact label={t('shopBuyback.soldBill')}>{row.sold_bill_code ?? '—'}</Fact>
              <Fact label={t('shopBuyback.returnDoc')}>
                <Link to={`/admin/contracts/returns/${row.return_id}`} className="text-primary-fg hover:underline inline-flex items-center gap-1">
                  {row.return_code}
                  <ExternalLink size={12} />
                </Link>
              </Fact>
            </div>
          </div>

          {row.pay_state !== 'CONFIRMED' && <PayToBox row={row} />}

          {row.shop_paid_at && (
            <div className="rounded-md border border-line overflow-hidden">
              <div className="px-3 py-2 bg-surface text-sm font-medium">{t('shopBuyback.yourRecord')}</div>
              <div className="px-3 py-2.5 border-t border-line grid gap-2 sm:grid-cols-2 text-sm">
                <Fact label={t('shopBuyback.paidDate')}><DateTime value={row.shop_paid_date} showTime={false} /></Fact>
                <Fact label={t('shopBuyback.reference')}>{row.shop_paid_reference || '—'}</Fact>
                {row.shop_paid_note && <Fact label={t('shopBuyback.note')}>{row.shop_paid_note}</Fact>}
                <Fact label={t('shopBuyback.recordedBy')}>
                  {row.shop_paid_by_name ?? '—'} · <DateTime value={row.shop_paid_at} showTime />
                </Fact>
              </div>
            </div>
          )}

          {row.pay_state === 'CONFIRMED' && (
            <div className="rounded-md border border-line overflow-hidden">
              <div className="px-3 py-2 bg-surface text-sm font-medium">{t('shopBuyback.fundConfirmed')}</div>
              <div className="px-3 py-2.5 border-t border-line grid gap-2 sm:grid-cols-2 text-sm">
                <Fact label={t('shopBuyback.paidDate')}><DateTime value={row.confirmed_paid_date ?? row.paid_date} showTime={false} /></Fact>
                <Fact label={t('shopBuyback.buybackBill')}>{row.buyback_bill_code ?? '—'}</Fact>
              </div>
            </div>
          )}

          <div>
            <div className="text-sm font-medium mb-1.5">{t('partnerReturn.shopSlips')}</div>
            <BuybackSlips
              returnId={row.return_id}
              code={row.return_code}
              slips={row.slip_photos ?? []}
              canEdit={row.can_attach_slip && mayRecord}
              holdingId={user?.holding_id ?? null}
              onChanged={invalidate}
            />
          </div>
        </div>
      </div>

      {button && mayRecord && (
        <div className="flex-none border-t border-line px-4 py-3 flex items-center gap-2 flex-wrap">
          <Button
            size="sm"
            color={row.pay_state === 'WAITING_PAY' ? 'primary' : undefined}
            variant={row.pay_state === 'WAITING_PAY' ? 'solid' : 'outline'}
            startIcon={button.icon}
            onClick={() => onPay(row)}
            data-action="BUYBACK_PAY_SUBMIT"
          >
            {button.label}
          </Button>
        </div>
      )}
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-subtle">{label}</div>
      <div className="mt-0.5 break-words">{children}</div>
    </div>
  );
}
