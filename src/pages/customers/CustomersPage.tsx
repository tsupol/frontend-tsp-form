import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { PageNav, PageNavPanel, MobileHeader, DataTable, Input, Select, Button, Badge, Modal, LabeledCheckbox, FormErrorMessage, Tooltip, useSnackbarContext } from 'tsp-form';
import { ArrowRightFromLine, ArrowLeft, Users, User, ImageOff, Award, Phone, MapPin, History, CheckCircle, XCircle, Trash2, Star, Plus, Pencil, UserPlus, ShieldAlert, ShieldOff, Briefcase } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { toLocalDateStr, parseLocalDate, formatTel, formatCid } from '../../lib/format';
import { SEARCH_MIN_CHARS_NAME_TABLE, isSearchable } from '../../lib/searchKeyword';
import { DateTime } from '../../components/DateTime';
import { DatePicker } from '../../components/DatePicker';
import { PhoneInput } from '../../components/PhoneInput';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { CustomerLoginCard, useInvalidateLoginInfo } from '../../components/CustomerLoginCard';
import { EditIdentityModal } from '../../components/EditIdentityModal';
import { OverflowTabs } from '../../components/OverflowTabs';
import { DetailSection } from '../../components/DetailLine';
import { TelLink, ValidMark } from '../../components/TelLink';
import { ContactValue } from '../../components/ContactValue';
import { PaymentRecordList } from '../../components/PaymentRecord';
import { usePaymentRecord } from '../../hooks/usePaymentRecord';
import { useCustomerPoints } from '../../hooks/useCustomerPoints';
import { MediaLightboxKeyGallery, MediaThumbButton } from '../../components/MediaLightbox';
import { normalizeKey } from '../../lib/mediaPath';
import { passesThaiCidChecksum } from '../../lib/ocr/extractIdCard';
import { ageFrom, useCustomerRisk } from '../partner-cases/customerRisk';
import { CustomerRiskBadge } from '../../components/CustomerRiskBadge';
import { useAuth } from '../../contexts/AuthContext';
import { SearchInput } from '../../components/SearchInput';
import { AddToBlacklistModal, LiftBlacklistModal } from './BlacklistModals';
import { OccupationRows } from '../../components/occupation/OccupationRows';
import { CustomerIdCardButton } from '../../components/CustomerIdCard';
import { useCustomerIdCard } from '../../hooks/useCustomerIdCard';
import { ModalErrorBand } from '../../components/ModalErrorBand';

// ── Types ────────────────────────────────────────────────────────────────────

interface Customer {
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
  address: string | null;
  company_id: number;
  branch_id: number;
  google_map: string | null;
  facebook: string | null;
  line_id: string | null;
  is_active: boolean;
  source: string | null;
  created_at: string;
  holding_id: number;
  username: string | null;
  has_login: boolean;
  last_login_at: string | null;
  failed_login_count: number;
  locked_until: string | null;
  is_currently_locked: boolean;
  is_blacklisted: boolean;
  /** Row id to lift — null unless is_blacklisted. */
  active_blacklist_id: number | null;
}

// Row shape from fn_customer_search — a subset of the view columns the list
// renders, plus a per-row total_count for pagination and a masked id_number.
interface CustomerSearchRow {
  id: number;
  full_name: string;
  first_name: string;
  last_name: string;
  prefix: string | null;
  tel: string | null;
  tel2: string | null;
  id_type: string;
  id_number: string; // masked, e.g. 1-****-****1-52-7
  username: string | null; // masked
  branch_id: number;
  is_active: boolean;
  match_field: string;
  relevance: number;
  total_count: number;
  contracts: { count: number; active_count: number; overdue_count: number; outstanding_total: number };
}

interface CustomerSearchResponse {
  customers: CustomerSearchRow[];
  count: number;
  query: string;
  limit: number;
  offset: number;
}

// The list renders either full view rows (browse) or masked search rows.
type CustomerListRow = Customer | CustomerSearchRow;

// A search row lacks the detail-panel fields (address, dob, raw id_number),
// so it must never be used as the detail source — guard on a browse-only field.
const isFullCustomer = (c: CustomerListRow): c is Customer => 'date_of_birth' in c;

interface CustomerAddress {
  id: number;
  customer_id: number;
  address_type: string;
  address_line1: string;
  address_line2: string | null;
  soi: string | null;
  road: string | null;
  sub_district: string;
  district: string;
  province: string;
  postal_code: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
  recipient_name?: string | null;
  recipient_tel?: string | null;
  note?: string | null;
}

interface CustomerContact {
  id: number;
  customer_id: number;
  contact_type: string;
  value: string;
  label: string | null;
  is_primary: boolean;
  note: string | null;
  created_at: string;
}

interface CustomerReference {
  id: number;
  customer_id: number;
  name: string;
  last_name: string | null;
  tel: string | null;
  relation: string | null;
  facebook: string | null;
  line_id: string | null;
  is_active: boolean;
  created_at: string;
}

/** `v_customer_documents` — the image lives in `file_url`, a storage key. */
interface CustomerDocument {
  id: number;
  doc_type: string;
  file_url: string | null;
}

/** `v_blacklist` — the active entry, for its reason and date. */
interface BlacklistEntry {
  id: number;
  reason: string | null;
  created_at: string;
}

interface PostalLookup {
  postal_code: string;
  sub_district: string;
  district: string;
  province: string;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const CONTACT_TYPES = ['MOBILE', 'HOME', 'WORK', 'LINE', 'FACEBOOK', 'OTHER'];
/** Contact types that are a number to call. */
const PHONE_TYPES = ['MOBILE', 'HOME', 'WORK'];

const PREFIX_OPTIONS = [
  { value: '', label: '-' },
  { value: 'นาย', label: 'นาย' },
  { value: 'นาง', label: 'นาง' },
  { value: 'นางสาว', label: 'นางสาว' },
  { value: 'Mr.', label: 'Mr.' },
  { value: 'Mrs.', label: 'Mrs.' },
  { value: 'Ms.', label: 'Ms.' },
];

const formatAddress = (a: CustomerAddress): string => {
  const parts = [a.address_line1];
  if (a.address_line2) parts.push(a.address_line2);
  if (a.soi) parts.push(`ซ.${a.soi}`);
  if (a.road) parts.push(`ถ.${a.road}`);
  parts.push(`${a.sub_district}, ${a.district}, ${a.province} ${a.postal_code}`);
  return parts.join(', ');
};

// ── Main Page ────────────────────────────────────────────────────────────────

export function CustomersPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { customerId: customerIdParam } = useParams<{ customerId?: string }>();
  const selectedId = customerIdParam ? Number(customerIdParam) : null;

  // Picking another customer keeps the detail tab that is open.
  const [searchParams] = useSearchParams();
  const setSelectedId = (id: number | null) => {
    const search = searchParams.toString();
    if (id) navigate({ pathname: `/admin/customers/${id}`, search: search ? `?${search}` : '' }, { replace: true });
    else navigate('/admin/customers', { replace: true });
  };

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(15);

  // Debounce + the floor both live in SearchInput below. This is the one screen
  // that raises its floor to 3: two characters of a name is not a search here —
  // on live data "ปร" matches 933 of 17,176 customers and "so" matches 49, so
  // the user is reading a list either way. (The RPC's own floor is 2, below
  // which it returns empty rather than browsing, so this is a UI-quality choice,
  // not a guard against bad data.)

  // ── List query ──
  // No keyword → browse the raw view (full rows, ordered). With a keyword →
  // fn_customer_search (trigram-fuzzy on names, LIKE on id/tel). The RPC masks
  // id_number in results; the detail panel re-fetches the full row by id from
  // v_customers, so the unmasked value is never lost.
  const isSearching = isSearchable(debouncedSearch, SEARCH_MIN_CHARS_NAME_TABLE);
  const { data: customersData, isFetching } = useQuery({
    queryKey: ['customers', debouncedSearch, pageIndex, pageSize],
    queryFn: async (): Promise<{ data: CustomerListRow[]; totalCount: number }> => {
      if (isSearching) {
        const res = await apiClient.rpc<CustomerSearchResponse>('fn_customer_search', {
          p_query: debouncedSearch,
          p_limit: pageSize,
          p_offset: pageIndex * pageSize,
        });
        return { data: res.customers, totalCount: res.customers[0]?.total_count ?? res.count };
      }
      const page = await apiClient.getPaginated<Customer>(
        '/v_customers?order=full_name.asc',
        { page: pageIndex + 1, pageSize },
      );
      return { data: page.data, totalCount: page.totalCount };
    },
    placeholderData: keepPreviousData,
  });
  const customers = customersData?.data ?? [];
  const totalCount = customersData?.totalCount ?? 0;
  // The worst word about each customer on this page (blacklisted / owing /
  // paid late), read for the whole page at once.
  const { data: risk } = useCustomerRisk(customers.map(c => c.id));

  // Fallback fetch when deep-linked customer isn't in the current list page
  // Only a FULL row counts as "in list" — a masked search row still needs the
  // raw re-fetch for the detail panel.
  const inList = selectedId ? customers.some(c => c.id === selectedId && isFullCustomer(c)) : false;
  const { data: selectedFromApi } = useQuery({
    queryKey: ['customer', selectedId],
    queryFn: async () => {
      const rows = await apiClient.get<Customer[]>(`/v_customers?id=eq.${selectedId}`);
      return rows[0] ?? null;
    },
    enabled: !!selectedId && !inList,
  });

  return (
    <PageNav panels={['list', 'detail']} defaultPanel={selectedId ? 'detail' : 'list'} className="h-dvh overflow-hidden">
      {({ isMobile, isRoot, goTo, goBack }) => {
        // Only a full view row can drive the detail panel. A search row (masked,
        // partial) falls through to selectedFromApi, which re-fetches the raw row.
        const fromList = selectedId ? customers.find(c => c.id === selectedId) : null;
        const selected = (fromList && isFullCustomer(fromList) ? fromList : null) ?? selectedFromApi ?? null;
        const detailTitle = selected?.full_name ?? t('customer.title');

        const handleSelect = (c: CustomerListRow) => {
          if (c.id === selectedId) return;
          setSelectedId(c.id);
          if (isMobile) goTo('detail');
        };

        return (
          <>
            {/* ── Mobile Header ── */}
            {isMobile && (
              <MobileHeader className="mobile-header-bordered">
                <div className="mobile-header-start">
                  {isRoot ? (
                    <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}>
                      <ArrowRightFromLine size={18} />
                    </button>
                  ) : (
                    <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" onClick={() => { setSelectedId(null); goBack(); }}>
                      <ArrowLeft size={20} />
                    </button>
                  )}
                </div>
                <div className="mobile-header-title mobile-header-title-truncate">
                  {isRoot ? t('customer.title') : detailTitle}
                </div>
                <div className="mobile-header-end w-12" />
              </MobileHeader>
            )}

            {/* ── Desktop Header ── */}
            {!isMobile && (
              <div className="flex-none px-4 py-2.5 border-b border-line">
                <h1 className="heading-2">{t('customer.title')}</h1>
              </div>
            )}

            {/* ── Panels ── */}
            <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
              {/* ── List Panel ── */}
              <PageNavPanel id="list" className={isMobile ? '' : 'w-5/12 xl:w-4/12 border-r border-line flex flex-col'}>
                <div className="flex-none p-2 border-b border-line">
                  <SearchInput
                    value={search}
                    onChange={setSearch}
                    onDebouncedChange={(next) => { setDebouncedSearch(next); setPageIndex(0); }}
                    placeholder={t('customer.search')}
                    size="sm"
                    minChars={SEARCH_MIN_CHARS_NAME_TABLE}
                    className="w-full"
                  />
                </div>
                <DataTable<CustomerListRow>
                  data={customers}
                  getRowProps={row => ({ 'data-state': row.original.id === selectedId ? 'selected' : undefined })}
                  enableKeyboardNav={!isMobile}
                  keyboardActivateMode="manual"
                  onRowActivate={row => setSelectedId(row.original.id)}
                  renderRow={row => {
                    const c = row.original;
                    return (
                      <button
                        type="button"
                        className="w-full text-left px-4 py-2.5 transition-colors cursor-pointer"
                        onClick={() => handleSelect(c)}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-medium text-sm truncate">{c.full_name}</span>
                            {!c.is_active && <Badge size="xs" color="default">{t('customer.inactive')}</Badge>}
                            <span className="flex-1" />
                            <CustomerRiskBadge risk={risk?.get(c.id)} />
                          </div>
                          <div className="text-xs text-subtle tabular-nums truncate mt-0.5">
                            {/* search results return a pre-masked id_number
                                (1-****-****1-52-7); only run formatCid on the
                                raw 13-digit form from the browse view. */}
                            {c.id_number?.includes('*') ? c.id_number : formatCid(c.id_number)}
                            {c.tel && <> · {formatTel(c.tel)}</>}
                          </div>
                        </div>
                      </button>
                    );
                  }}
                  enablePagination
                  pageIndex={pageIndex}
                  pageSize={pageSize}
                  pageSizeOptions={[15, 25, 50]}
                  rowCount={totalCount}
                  onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                  className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60' : ''} transition-opacity`}
                  noResults={<div className="p-8 text-center text-subtler">{t('customer.noCustomers')}</div>}
                />
              </PageNavPanel>

              {/* ── Detail Panel ── */}
              <PageNavPanel id="detail" className={isMobile ? '' : 'flex-1 min-w-0 flex flex-col'}>
                {selectedId ? (
                  <CustomerDetail customerId={selectedId} customer={selected} />
                ) : (
                  <div className="flex-1 h-full flex items-center justify-center text-subtler">
                    <div className="text-center">
                      <Users size={32} className="mx-auto mb-2 opacity-40" />
                      <div>{t('customer.selectToView')}</div>
                    </div>
                  </div>
                )}
              </PageNavPanel>
            </div>
          </>
        );
      }}
    </PageNav>
  );
}

// ── Customer Detail ─────────────────────────────────────────────────────────
// Built around who opens it. At the counter (branch staff and managers) the
// question is "who is this, can we sell to them, what is going on with their
// contracts"; a collector wants to reach them; an accountant or a fund's
// credit approver only reads. So:
//   - the header answers who they are and how to call them, and a blacklist
//     shows there in red — it is the one thing everyone must see;
//   - the first tab is the customer's own details (phones, addresses,
//     reference people) — this is the customer's page, not a contract list;
//   - the contracts tab shows how each was paid and the points each instalment
//     earned (points are earned per paid instalment, so they belong with the
//     contract, not in a list of their own);
//   - the app account has its own tab.
// Edit buttons show only to roles that may change a customer (CUSTOMER.UPDATE);
// the blacklist and app-account buttons follow their own permissions.

type DetailTab = 'contact' | 'contracts' | 'app';
const DETAIL_TABS: readonly DetailTab[] = ['contact', 'contracts', 'app'];

function CustomerDetail({ customerId, customer }: { customerId: number; customer: Customer | null }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const { user, can } = useAuth();
  const canEdit = can('CUSTOMER.UPDATE');
  const canEditIdentity = can('CUSTOMER.UPDATE');

  // The tab lives in the address, so back/forward and a copied link keep it.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab') as DetailTab | null;
  const tab: DetailTab = tabParam && DETAIL_TABS.includes(tabParam) ? tabParam : 'contact';
  const setTab = (next: DetailTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'contact') params.delete('tab');
    else params.set('tab', next);
    setSearchParams(params);
  };

  // Sub-queries
  const { data: addresses = [] } = useQuery({
    queryKey: ['customer-addresses', customerId],
    queryFn: () => apiClient.get<CustomerAddress[]>(`/v_customer_addresses?customer_id=eq.${customerId}&order=address_type`),
    enabled: !!customerId,
  });

  const { data: contacts = [] } = useQuery({
    queryKey: ['customer-contacts', customerId],
    queryFn: () => apiClient.get<CustomerContact[]>(`/v_customer_contacts?customer_id=eq.${customerId}&order=is_primary.desc,contact_type`),
    enabled: !!customerId,
  });

  const { data: references = [] } = useQuery({
    queryKey: ['customer-references', customerId],
    queryFn: () => apiClient.get<CustomerReference[]>(`/v_customer_references?customer_id=eq.${customerId}&is_active=is.true`),
    enabled: !!customerId,
  });

  const { data: documents = [] } = useQuery({
    queryKey: ['customer-documents', customerId],
    queryFn: () => apiClient.get<CustomerDocument[]>(
      `/v_customer_documents?customer_id=eq.${customerId}&is_active=eq.true&order=uploaded_at.desc`,
    ),
    enabled: !!customerId,
  });

  // The ID card itself, asked fresh (UI 181 B3): the header shows it small,
  // flags its absence, and offers add / replace.
  const { card: idCard, isFetched: idCardFetched } = useCustomerIdCard(customerId);
  const canUploadIdCard = can('CUSTOMER.DOCUMENT_UPLOAD');
  const [idCardError, setIdCardError] = useState('');
  // A replaced card keeps its storage key: bump so the thumbnail re-asks.
  const [idCardVersion, setIdCardVersion] = useState(0);
  useEffect(() => { setIdCardError(''); }, [customerId]);

  const { data: blacklist = [] } = useQuery({
    queryKey: ['customer-blacklist-entry', customerId],
    queryFn: () => apiClient.get<BlacklistEntry[]>(
      `/v_blacklist?customer_id=eq.${customerId}&is_active=eq.true&select=id,reason,created_at&order=created_at.desc`,
    ),
    enabled: customer?.is_blacklisted === true,
  });

  // Every contract of theirs this user may see, how each was paid, and the
  // points each instalment earned.
  const record = usePaymentRecord(customerId);
  const points = useCustomerPoints(customerId);

  const homeAddress = addresses.find(a => a.address_type === 'HOME');
  const workAddress = addresses.find(a => a.address_type === 'WORK');
  const shippingAddress = addresses.find(a => a.address_type === 'SHIPPING');

  // Modal states
  const [editInfoOpen, setEditInfoOpen] = useState(false);
  const [editAddressType, setEditAddressType] = useState<string | null>(null);
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [addReferenceOpen, setAddReferenceOpen] = useState(false);
  const [editReference, setEditReference] = useState<CustomerReference | null>(null);
  const [editIdentityOpen, setEditIdentityOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [liftOpen, setLiftOpen] = useState(false);
  const [photoIndex, setPhotoIndex] = useState<number | null>(null);

  // Reset modals when customer changes
  useEffect(() => {
    setEditInfoOpen(false);
    setEditAddressType(null);
    setAddContactOpen(false);
    setAddReferenceOpen(false);
    setEditReference(null);
    setEditIdentityOpen(false);
    setAddOpen(false);
    setLiftOpen(false);
    setPhotoIndex(null);
  }, [customerId]);

  const invalidateLogin = useInvalidateLoginInfo();

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['customers'] });
    queryClient.invalidateQueries({ queryKey: ['customer', customerId] });
    queryClient.invalidateQueries({ queryKey: ['customer-addresses', customerId] });
    queryClient.invalidateQueries({ queryKey: ['customer-contacts', customerId] });
    queryClient.invalidateQueries({ queryKey: ['customer-references', customerId] });
  };

  const showSuccess = (msg: string) => {
    addSnackbar({ message: <div className="alert alert-success"><CheckCircle size={16} /><span>{msg}</span></div> });
  };

  if (!customer) return null;

  // Only a citizen ID has a check digit to test — and only when this user is
  // shown the whole number (a holding-level user gets it masked).
  const idDigits = (customer.id_number ?? '').replace(/\D/g, '');
  const cidValid = customer.id_type === 'CITIZEN_ID' && idDigits.length === 13
    ? passesThaiCidChecksum(idDigits)
    : null;
  const age = ageFrom(customer.date_of_birth);
  // The ID card first (the thumbnail opens it), then the customer's other documents.
  const idCardKey = idCard?.file_url ? normalizeKey(idCard.file_url) : null;
  const idPhotoKeys = [
    ...(idCardKey ? [idCardKey] : []),
    ...documents.filter(d => d.file_url).map(d => normalizeKey(d.file_url!)).filter(k => k !== idCardKey),
  ];

  const phoneContacts = contacts.filter(c => PHONE_TYPES.includes(c.contact_type));
  const otherContacts = contacts.filter(c => !PHONE_TYPES.includes(c.contact_type));
  const contactLabel = (c: CustomerContact) =>
    [t(`partnerCase.contactType_${c.contact_type}`, { defaultValue: c.contact_type }), c.label].filter(Boolean).join(' · ');
  const hasAnyContact = !!customer.tel || !!customer.tel2 || contacts.length > 0 || !!customer.line_id || !!customer.facebook;

  const { ran, unopened, totalOverdue, totalLate, worstLate, totalPaid } = record;
  const contractCount = ran.length + unopened.length;
  const recordTone = totalOverdue > 0 ? 'text-danger-fg' : totalLate > 0 ? 'text-warning-fg' : 'text-subtle';
  const recordSummary = ran.length === 0 ? null : [
    totalOverdue > 0 ? t('partnerCase.chkRecordOverdue', { count: totalOverdue }) : null,
    totalLate > 0 ? t('partnerCase.chkRecordLate', { count: totalLate, days: worstLate }) : null,
    totalOverdue === 0 && totalLate === 0
      ? (totalPaid > 0 ? t('partnerCase.chkRecordOnTime', { count: ran.length }) : t('partnerCase.chkRecordNotDue'))
      : null,
  ].filter(Boolean).join(' · ');
  const fmtPoints = (n: number) =>
    n.toLocaleString(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* ── Header: who they are and how to call them ── */}
      <div className="flex-none px-4 md:px-6 pt-4 pb-3 flex flex-col gap-3 border-b border-line">
        {/* Who they are on the left, the actions on the right. When the pane is
            too narrow for both, the actions drop to their own row: the name is
            never cut short to make room for buttons. */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <div className="flex items-start gap-3 min-w-0 flex-1 basis-96">
            {idCardKey ? (
              <MediaThumbButton
                mediaKey={idCardKey}
                cacheBust={idCardVersion}
                alt={t('partnerCase.idCardPhoto')}
                onClick={() => setPhotoIndex(0)}
                className="w-16 h-12 shrink-0 rounded border border-line overflow-hidden cursor-zoom-in hover:opacity-80 transition-opacity bg-surface-shallow"
              />
            ) : (
              <Tooltip content={t('customer.noIdPhoto')} placement="top">
                <span className="w-16 h-12 shrink-0 rounded border border-dashed border-line flex items-center justify-center text-subtler">
                  <ImageOff size={16} />
                </span>
              </Tooltip>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                <h2 className="text-lg font-semibold break-words min-w-0">{customer.full_name}</h2>
                {!customer.is_active && <Badge size="xs" color="default">{t('customer.inactive')}</Badge>}
                {idCardFetched && !idCard && <Badge size="xs" color="warning">{t('customer.noIdPhoto')}</Badge>}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-subtle">
                <span>{t(`contract.idType_${customer.id_type}`, { defaultValue: customer.id_type })}</span>
                <span className="tabular-nums text-fg">{customer.id_type === 'CITIZEN_ID' ? formatCid(customer.id_number) : customer.id_number}</span>
                {cidValid !== null && (
                  <ValidMark ok={cidValid} tip={cidValid ? t('partnerCase.cidValid') : t('partnerCase.cidInvalid')} />
                )}
                {canEditIdentity && (
                  <Tooltip content={t('customer.editIdentity.title')} placement="top">
                    <Button
                      variant="ghost"
                      size="sm"
                      startIcon={<Pencil size={14} />}
                      onClick={() => setEditIdentityOpen(true)}
                      aria-label={t('customer.editIdentity.title')}
                    />
                  </Tooltip>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-subtle mt-0.5">
                {customer.tel && <TelLink tel={customer.tel} />}
                {age != null && <span>{t('partnerCase.ageYears', { age })}</span>}
                <span>{t('customer.registeredAt')} <DateTime value={customer.created_at} showTime={false} /></span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Blacklist: add when clean, lift when flagged. LIFT is
                COMPANY_ADMIN-only, so a BM sees a flagged customer with no lift
                button rather than one that fails on submit. */}
            {customer.is_blacklisted
              ? can('BLACKLIST.LIFT') && (
                <Button
                  variant="outline"
                  size="sm"
                  startIcon={<ShieldOff size={14} className="text-success" />}
                  onClick={() => setLiftOpen(true)}
                >
                  {t('blacklist.lift.action')}
                </Button>
              )
              : can('BLACKLIST.ADD') && (
                <Button
                  variant="outline"
                  size="sm"
                  startIcon={<ShieldAlert size={14} className="text-danger" />}
                  onClick={() => setAddOpen(true)}
                >
                  {t('blacklist.add.action')}
                </Button>
              )}
            {canUploadIdCard && idCardFetched && (
              <CustomerIdCardButton
                customerId={customerId}
                hasCard={!!idCard}
                onError={setIdCardError}
                onUploaded={() => { setIdCardVersion(v => v + 1); showSuccess(t('customerIdCard.saved')); }}
              />
            )}
            {canEdit && (
              <Button variant="outline" size="sm" startIcon={<Pencil size={14} />} onClick={() => setEditInfoOpen(true)}>
                {t('common.edit')}
              </Button>
            )}
          </div>
        </div>

        {idCardError && (
          <div className="alert alert-danger">
            <XCircle size={16} className="shrink-0" />
            <span>{idCardError}</span>
          </div>
        )}

        {/* A blacklisted customer can't open a new contract — every role
            must see it first, with why. */}
        {customer.is_blacklisted && (
          <div className="alert alert-danger">
            <ShieldAlert size={16} className="shrink-0" />
            <div className="min-w-0">
              <div className="font-medium">{t('blacklist.badge')}</div>
              {blacklist[0] && (
                <div className="text-sm">
                  {blacklist[0].reason && <>{blacklist[0].reason} · </>}
                  {t('customer.blacklistedOn')} <DateTime value={blacklist[0].created_at} showTime={false} />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <OverflowTabs
        tabs={DETAIL_TABS}
        activeTab={tab}
        onTabChange={setTab}
        renderLabel={(k) => k === 'contracts' && contractCount > 0
          ? `${t(`customer.tab_${k}`)} (${contractCount})`
          : t(`customer.tab_${k}`)}
      />

      <div className="flex-1 min-h-0 overflow-auto better-scroll">
        <div className="px-4 md:px-6 py-4 max-w-2xl flex flex-col gap-5">
          {tab === 'contracts' && (
            <DetailSection
              icon={<History size={14} />}
              title={t('customer.paymentRecordTitle')}
              action={points.balances.length > 0 && (
                <span className="text-sm text-subtle inline-flex flex-wrap items-center gap-x-2">
                  <Award size={14} />
                  {points.balances.map(b => (
                    <span key={b.company_id}>
                      <span className="text-fg font-medium tabular-nums">{t('customer.reward.points', { value: fmtPoints(b.points) })}</span>
                      {points.balances.length > 1 && <> · {b.company_name}</>}
                    </span>
                  ))}
                </span>
              )}
            >
              {/* How they pay, in one line. */}
              {recordSummary && <div className={`text-sm font-medium ${recordTone}`}>{recordSummary}</div>}
              {/* A company user sees only their own company's contracts; one
                  that owes elsewhere in the group looks clean here. */}
              {user?.company_name && contractCount > 0 && (
                <div className="text-xs text-subtle">{t('customer.contractsScope', { company: user.company_name })}</div>
              )}
              <PaymentRecordList
                key={customerId}
                record={record}
                points={points}
                byStage
                showBranch
                emptyText={t('customer.noContracts')}
              />
            </DetailSection>
          )}

          {tab === 'contact' && (
            <>
              <DetailSection
                icon={<Phone size={14} />}
                title={t('customer.contacts')}
                action={canEdit && <Button variant="ghost" size="sm" startIcon={<Plus size={14} />} onClick={() => setAddContactOpen(true)}>{t('customer.addContact')}</Button>}
              >
                {hasAnyContact ? (
                  <div className="rounded-md border border-line divide-y divide-line">
                    {/* The record's own numbers are edited with the customer's
                        details; the extra ones are rows of their own. */}
                    {customer.tel && (
                      <ContactLine label={t('partnerCase.mainPhone')} value={customer.tel} isPhone>
                        {canEdit && <EditIconButton label={t('customer.editCustomerInfo')} onClick={() => setEditInfoOpen(true)} />}
                      </ContactLine>
                    )}
                    {customer.tel2 && (
                      <ContactLine label={t('customer.phone2')} value={customer.tel2} isPhone>
                        {canEdit && <EditIconButton label={t('customer.editCustomerInfo')} onClick={() => setEditInfoOpen(true)} />}
                      </ContactLine>
                    )}
                    {[...phoneContacts, ...otherContacts].map(c => (
                      <ContactLine key={c.id} label={contactLabel(c)} value={c.value} isPhone={PHONE_TYPES.includes(c.contact_type)} primary={c.is_primary}>
                        {canEdit && <DeleteContactButton contact={c} onDeleted={() => { refreshAll(); showSuccess(t('customer.contactDeleted')); }} />}
                      </ContactLine>
                    ))}
                    {customer.line_id && <ContactLine label="LINE" value={customer.line_id} />}
                    {customer.facebook && <ContactLine label="Facebook" value={customer.facebook} />}
                  </div>
                ) : (
                  <div className="text-sm text-subtler">{t('customer.noContacts')}</div>
                )}
              </DetailSection>

              {/* 💼📞 two lines; the work contacts are added, edited and removed
                  in the window the buttons open (UI 179 §2 C). */}
              <DetailSection icon={<Briefcase size={14} />} title={t('occupation.title')}>
                <OccupationRows people={[{ customerId, name: customer.full_name ?? null }]} />
              </DetailSection>

              <DetailSection icon={<MapPin size={14} />} title={t('customer.addresses')}>
                <div className="flex flex-col gap-3">
                  <AddressLine label={t('customer.addressHome')} address={homeAddress} onEdit={canEdit ? () => setEditAddressType('HOME') : undefined} />
                  <AddressLine label={t('customer.addressWork')} address={workAddress} onEdit={canEdit ? () => setEditAddressType('WORK') : undefined} />
                  <AddressLine label={t('customer.addressShipping')} address={shippingAddress} onEdit={canEdit ? () => setEditAddressType('SHIPPING') : undefined} />
                </div>
              </DetailSection>

              <DetailSection
                icon={<Users size={14} />}
                title={`${t('customer.references')} (${references.length})`}
                action={canEdit && <Button variant="ghost" size="sm" startIcon={<UserPlus size={14} />} onClick={() => setAddReferenceOpen(true)}>{t('customer.addReference')}</Button>}
              >
                {references.length === 0 ? (
                  <div className="text-sm text-subtler">{t('customer.noReferences')}</div>
                ) : (
                  <div className="rounded-md border border-line divide-y divide-line">
                    {references.map(r => (
                      <ReferenceRow
                        key={r.id}
                        reference={r}
                        onEdit={canEdit ? () => setEditReference(r) : undefined}
                        onDeleted={canEdit ? () => { refreshAll(); showSuccess(t('customer.referenceDeleted')); } : undefined}
                      />
                    ))}
                  </div>
                )}
              </DetailSection>
            </>
          )}

          {tab === 'app' && (
            <section className="rounded-md border border-line px-3 py-3">
            <CustomerLoginCard
              noCard
              customer={{
                id: customer.id,
                full_name: customer.full_name,
                id_number: customer.id_number,
                tel: customer.tel,
                username: customer.username,
                has_login: customer.has_login,
                last_login_at: customer.last_login_at,
                failed_login_count: customer.failed_login_count,
                locked_until: customer.locked_until,
                is_currently_locked: customer.is_currently_locked,
              }}
              onChanged={() => { invalidateLogin(customer.id); refreshAll(); }}
            />
            </section>
          )}
        </div>
      </div>

      {/* ── Modals ── */}
      <EditInfoModal
        open={editInfoOpen}
        onClose={() => setEditInfoOpen(false)}
        customer={customer}
        onSuccess={() => { setEditInfoOpen(false); refreshAll(); showSuccess(t('customer.saveSuccess')); }}
      />

      <AddToBlacklistModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        customer={{ id: customer.id, full_name: customer.full_name }}
      />

      <LiftBlacklistModal
        open={liftOpen}
        onClose={() => setLiftOpen(false)}
        entry={customer.active_blacklist_id
          ? { blacklistId: customer.active_blacklist_id, customerName: customer.full_name }
          : null}
      />

      <EditIdentityModal
        open={editIdentityOpen}
        customerId={customer.id}
        currentIdType={customer.id_type}
        currentIdNumber={customer.id_number}
        onClose={() => setEditIdentityOpen(false)}
        onSuccess={() => { setEditIdentityOpen(false); refreshAll(); showSuccess(t('customer.editIdentity.success')); }}
      />

      <EditAddressModal
        open={!!editAddressType}
        onClose={() => setEditAddressType(null)}
        customerId={customerId}
        addressType={editAddressType ?? 'HOME'}
        existing={
          editAddressType === 'HOME' ? homeAddress
            : editAddressType === 'WORK' ? workAddress
            : editAddressType === 'SHIPPING' ? shippingAddress
            : undefined
        }
        onSuccess={() => { setEditAddressType(null); refreshAll(); showSuccess(t('customer.addressSaved')); }}
      />

      <AddContactModal
        open={addContactOpen}
        onClose={() => setAddContactOpen(false)}
        customerId={customerId}
        onSuccess={() => { setAddContactOpen(false); refreshAll(); showSuccess(t('customer.contactSaved')); }}
      />

      <AddReferenceModal
        open={addReferenceOpen}
        onClose={() => setAddReferenceOpen(false)}
        customerId={customerId}
        onSuccess={() => { setAddReferenceOpen(false); refreshAll(); showSuccess(t('customer.referenceSaved')); }}
      />

      <EditReferenceModal
        open={!!editReference}
        reference={editReference}
        onClose={() => setEditReference(null)}
        onSuccess={() => { setEditReference(null); refreshAll(); showSuccess(t('customer.referenceUpdated')); }}
      />

      <MediaLightboxKeyGallery
        open={photoIndex !== null}
        onClose={() => setPhotoIndex(null)}
        mediaKeys={idPhotoKeys}
        index={photoIndex ?? 0}
        onIndexChange={setPhotoIndex}
        alt={customer.full_name}
      />
    </div>
  );
}

// ── Address line (read-only, edit/add on the right) ────────────────────────

function AddressLine({ label, address, onEdit }: {
  label: string;
  address: CustomerAddress | undefined;
  /** Left out for a user who may not change the customer. */
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const recipient = [address?.recipient_name, address?.recipient_tel ? formatTel(address.recipient_tel) : null].filter(Boolean).join(' · ');
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <div className="text-xs text-subtle">{label}</div>
        {address ? (
          <>
            <div className="text-sm mt-0.5 leading-relaxed">{formatAddress(address)}</div>
            {recipient && <div className="text-xs text-subtle mt-0.5">{t('customer.recipientName')}: {recipient}</div>}
          </>
        ) : (
          <div className="text-sm mt-0.5 text-subtler">—</div>
        )}
      </div>
      {onEdit && (
        <Tooltip content={address ? t('customer.editAddress') : t('common.add')} placement="top">
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0"
            onClick={onEdit}
            startIcon={address ? <Pencil size={14} /> : <Plus size={14} />}
            aria-label={address ? t('customer.editAddress') : t('common.add')}
          />
        </Tooltip>
      )}
    </div>
  );
}

// ── Contact line: label, the number or handle, one action ──────────────────

function ContactLine({ label, value, isPhone, primary, children }: {
  label: string;
  value: string;
  isPhone?: boolean;
  primary?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 pl-3 pr-2 py-1.5 text-sm min-h-11">
      <span className="text-subtle flex-1 min-w-0 truncate inline-flex items-center gap-1.5">
        {primary && <Star size={12} className="text-warning-fg fill-warning shrink-0" />}
        {label}
      </span>
      {isPhone ? <TelLink tel={value} /> : <ContactValue value={value} />}
      {/* As wide as the icon button, so it never spills onto the number. */}
      <span className="w-7 shrink-0 flex justify-center">{children}</span>
    </div>
  );
}

function EditIconButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip content={label} placement="top">
      <Button variant="ghost" size="sm" onClick={onClick} startIcon={<Pencil size={14} />} aria-label={label} />
    </Tooltip>
  );
}

// ── Delete a contact (asks first) ───────────────────────────────────────────

function DeleteContactButton({ contact, onDeleted }: { contact: CustomerContact; onDeleted: () => void }) {
  const { t } = useTranslation();
  const { addSnackbar } = useSnackbarContext();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await apiClient.rpc('fn_customer_contact_delete', { p_id: contact.id });
      setConfirming(false);
      onDeleted();
    } catch (err) {
      // A delete that silently does nothing reads as success — surface it.
      const msg = err instanceof ApiError ? translateApiError(err, t) : (err instanceof Error ? err.message : String(err));
      addSnackbar({ message: <div className="alert alert-danger"><XCircle size={18} /><div><div className="alert-description">{msg}</div></div></div> });
    } finally { setDeleting(false); }
  };

  return (
    <>
      <Tooltip content={t('common.delete')} placement="top">
        <Button
          variant="ghost"
          size="sm"
          className="text-subtle hover:text-danger"
          onClick={() => setConfirming(true)}
          startIcon={<Trash2 size={14} />}
          aria-label={t('common.delete')}
        />
      </Tooltip>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={handleDelete}
        message={t('customer.confirmDeleteContact', { value: contact.value })}
        confirmLabel={t('common.delete')}
        pending={deleting}
      />
    </>
  );
}

// ── Edit Info Modal ─────────────────────────────────────────────────────────

function EditInfoModal({ open, onClose, customer, onSuccess }: {
  open: boolean; onClose: () => void; customer: Customer; onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    prefix: customer.prefix ?? '',
    first_name: customer.first_name,
    last_name: customer.last_name,
    tel: customer.tel ?? '',
    tel2: customer.tel2 ?? '',
    date_of_birth: customer.date_of_birth ?? '',
    facebook: customer.facebook ?? '',
    line_id: customer.line_id ?? '',
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Re-sync form when customer changes or modal opens
  useEffect(() => {
    if (open) {
      setForm({
        prefix: customer.prefix ?? '',
        first_name: customer.first_name,
        last_name: customer.last_name,
        tel: customer.tel ?? '',
        tel2: customer.tel2 ?? '',
        date_of_birth: customer.date_of_birth ?? '',
        facebook: customer.facebook ?? '',
        line_id: customer.line_id ?? '',
      });
      setError('');
    }
  }, [open, customer]);

  const set = (key: string, value: string) => setForm(prev => ({ ...prev, [key]: value }));

  const handleSave = async () => {
    if (!form.first_name.trim() || !form.last_name.trim()) return;
    setSaving(true);
    setError('');
    try {
      // Edit path is keyed by customer_id, NOT id_number — the displayed id is
      // masked, so sending it as p_id_number to fn_customer_register_or_update
      // fails citizen-id validation. fn_customer_update_contact never touches
      // the citizen id and updates only the contact fields below.
      await apiClient.rpc('fn_customer_update_contact', {
        p_customer_id: customer.id,
        p_prefix: form.prefix || null,
        p_first_name: form.first_name.trim(),
        p_last_name: form.last_name.trim(),
        p_tel: form.tel.trim() || null,
        p_tel2: form.tel2.trim() || null,
        p_date_of_birth: form.date_of_birth || null,
        p_facebook: form.facebook.trim() || null,
        p_line_id: form.line_id.trim() || null,
      });
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else setError(String(err));
    } finally { setSaving(false); }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="32rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{t('customer.editCustomerInfo')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose}>&times;</button>
      </div>
      <div className="modal-content">
        <div className="form-grid">
          <div className="flex flex-col">
            <label className="form-label">{t('customer.prefix')}</label>
            <Select options={PREFIX_OPTIONS} value={form.prefix} onChange={v => set('prefix', (v as string) ?? '')} showChevron clearable />
          </div>
          <div className="flex gap-3">
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.firstName')} *</label>
              <Input value={form.first_name} onChange={e => set('first_name', e.target.value)} className="w-full" />
            </div>
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.lastName')} *</label>
              <Input value={form.last_name} onChange={e => set('last_name', e.target.value)} className="w-full" />
            </div>
          </div>
          <div className="flex gap-3">
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.phone')}</label>
              <PhoneInput value={form.tel} onChange={(raw) => set('tel', raw)} className="w-full" />
            </div>
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.phone')} 2</label>
              <PhoneInput value={form.tel2} onChange={(raw) => set('tel2', raw)} className="w-full" />
            </div>
          </div>
          <div className="flex flex-col">
            <label className="form-label">{t('customer.dateOfBirth')}</label>
            <DatePicker
              value={parseLocalDate(form.date_of_birth)}
              onChange={v => set('date_of_birth', toLocalDateStr(v))}
            />
          </div>
          <div className="flex gap-3">
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.facebook')}</label>
              <Input value={form.facebook} onChange={e => set('facebook', e.target.value)} className="w-full" />
            </div>
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.lineId')}</label>
              <Input value={form.line_id} onChange={e => set('line_id', e.target.value)} className="w-full" />
            </div>
          </div>
        </div>
      </div>
      <ModalErrorBand message={error} />
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button color="primary" onClick={handleSave} disabled={saving || !form.first_name.trim() || !form.last_name.trim()}>
          {saving ? t('common.loading') : t('common.save')}
        </Button>
      </div>
    </Modal>
  );
}

// ── Edit Address Modal ──────────────────────────────────────────────────────

function EditAddressModal({ open, onClose, customerId, addressType, existing, onSuccess }: {
  open: boolean; onClose: () => void; customerId: number; addressType: string;
  existing?: CustomerAddress; onSuccess: () => void;
}) {
  const { t } = useTranslation();

  const { register, handleSubmit, formState: { errors }, watch, setValue, reset } = useForm({
    defaultValues: {
      address_line1: '', address_line2: '', soi: '', road: '',
      postal_code: '', sub_district: '', district: '', province: '',
    },
  });

  // Re-sync form when modal opens
  useEffect(() => {
    if (open) {
      reset({
        address_line1: existing?.address_line1 ?? '',
        address_line2: existing?.address_line2 ?? '',
        soi: existing?.soi ?? '',
        road: existing?.road ?? '',
        postal_code: existing?.postal_code ?? '',
        sub_district: existing?.sub_district ?? '',
        district: existing?.district ?? '',
        province: existing?.province ?? '',
      });
      setApiError('');
    }
  }, [open, existing, reset]);

  register('sub_district', { required: t('common.required') });
  register('district', { required: t('common.required') });
  register('province', { required: t('common.required') });

  const postalCode = watch('postal_code');
  const [postalResults, setPostalResults] = useState<PostalLookup[]>([]);
  const [apiError, setApiError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (postalCode.length === 5) {
      apiClient.get<PostalLookup[]>(`/v_postal_lookup?postal_code=eq.${postalCode}`)
        .then(setPostalResults)
        .catch(() => setPostalResults([]));
    } else {
      setPostalResults([]);
    }
  }, [postalCode]);

  const subDistrictOptions = useMemo(
    () => postalResults.map(p => ({ value: p.sub_district, label: p.sub_district })),
    [postalResults],
  );

  const handleSubDistrictSelect = (val: string | string[] | null) => {
    const sub = val as string;
    const match = postalResults.find(p => p.sub_district === sub);
    if (match) {
      setValue('sub_district', match.sub_district, { shouldDirty: true });
      setValue('district', match.district, { shouldDirty: true });
      setValue('province', match.province, { shouldDirty: true });
    }
  };

  const onSubmit = async (data: Record<string, string>) => {
    setSaving(true);
    setApiError('');
    try {
      await apiClient.rpc('fn_customer_address_upsert', {
        p_customer_id: customerId,
        p_address_type: addressType,
        p_address_line1: data.address_line1.trim(),
        p_address_line2: data.address_line2.trim() || null,
        p_soi: data.soi.trim() || null,
        p_road: data.road.trim() || null,
        p_sub_district: data.sub_district.trim(),
        p_district: data.district.trim(),
        p_province: data.province.trim(),
        p_postal_code: data.postal_code.trim(),
      });
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setApiError(translated || err.message);
      } else setApiError(String(err));
    } finally { setSaving(false); }
  };

  const addressLabel = addressType === 'HOME' ? t('customer.addressHome') : t('customer.addressWork');

  return (
    <Modal open={open} onClose={onClose} maxWidth="32rem" width="100%">
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="modal-header">
          <h2 className="modal-title">{addressLabel}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-content">
          {apiError && <div className="alert alert-danger mb-3"><XCircle size={14} /><span>{apiError}</span></div>}
          <div className="form-grid">
            <div className="flex flex-col">
              <label className="form-label">{t('customer.addressLine1')} *</label>
              <Input className="w-full" {...register('address_line1', { required: t('common.required') })} />
              <FormErrorMessage error={errors.address_line1} />
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('customer.addressLine2')}</label>
              <Input className="w-full" {...register('address_line2')} />
            </div>
            <div className="flex gap-3">
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('customer.soi')}</label>
                <Input className="w-full" {...register('soi')} />
              </div>
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('customer.road')}</label>
                <Input className="w-full" {...register('road')} />
              </div>
            </div>
            <div className="flex gap-3">
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('customer.postalCode')} *</label>
                <Input className="w-full" maxLength={5} placeholder={t('customer.postalCodeHint')} {...register('postal_code', { required: t('common.required') })} />
                <FormErrorMessage error={errors.postal_code} />
              </div>
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('customer.subDistrict')} *</label>
                {postalResults.length > 0 ? (
                  <Select
                    options={subDistrictOptions}
                    value={watch('sub_district')}
                    onChange={handleSubDistrictSelect}
                    placeholder={t('customer.selectSubDistrict')}
                    showChevron
                  />
                ) : (
                  <Input className="w-full" value={watch('sub_district')} onChange={e => setValue('sub_district', e.target.value, { shouldValidate: true })} />
                )}
                <FormErrorMessage error={errors.sub_district} />
              </div>
            </div>
            <div className="flex gap-3">
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('customer.district')} *</label>
                <Input className="w-full" disabled={postalResults.length > 0} value={watch('district')} onChange={e => setValue('district', e.target.value, { shouldValidate: true })} />
                <FormErrorMessage error={errors.district} />
              </div>
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('customer.province')} *</label>
                <Input className="w-full" disabled={postalResults.length > 0} value={watch('province')} onChange={e => setValue('province', e.target.value, { shouldValidate: true })} />
                <FormErrorMessage error={errors.province} />
              </div>
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button color="primary" type="submit" disabled={saving}>
            {saving ? t('common.loading') : t('common.save')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ── Add Contact Modal ───────────────────────────────────────────────────────

function AddContactModal({ open, onClose, customerId, onSuccess }: {
  open: boolean; onClose: () => void; customerId: number; onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const [contactType, setContactType] = useState('MOBILE');
  const [value, setValue] = useState('');
  const [label, setLabel] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) { setValue(''); setLabel(''); setIsPrimary(false); setContactType('MOBILE'); setError(''); }
  }, [open]);

  const typeOptions = CONTACT_TYPES.map(ct => ({ value: ct, label: ct }));

  const handleSave = async () => {
    if (!value.trim()) return;
    setSaving(true);
    setError('');
    try {
      await apiClient.rpc('fn_customer_contact_upsert', {
        p_customer_id: customerId,
        p_contact_type: contactType,
        p_value: value.trim(),
        p_label: label.trim() || null,
        p_is_primary: isPrimary,
        p_note: null,
      });
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else setError(String(err));
    } finally { setSaving(false); }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{t('customer.addContact')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose}>&times;</button>
      </div>
      <div className="modal-content">
        {error && <div className="alert alert-danger mb-3"><XCircle size={14} /><span>{error}</span></div>}
        <div className="form-grid">
          <div className="flex gap-3">
            <div className="flex flex-col" style={{ width: '8rem' }}>
              <label className="form-label">{t('customer.contactType')}</label>
              <Select options={typeOptions} value={contactType} onChange={v => setContactType(v as string)} showChevron searchable={false} />
            </div>
            <div className="flex flex-col flex-1 min-w-0">
              <label className="form-label">{t('customer.contactValue')} *</label>
              {['MOBILE', 'HOME', 'WORK'].includes(contactType) ? (
                <PhoneInput value={value} onChange={(raw) => setValue(raw)} className="w-full" />
              ) : (
                <Input value={value} onChange={e => setValue(e.target.value)} className="w-full" />
              )}
            </div>
          </div>
          <div className="flex flex-col">
            <label className="form-label">{t('customer.contactLabel')}</label>
            <Input value={label} onChange={e => setLabel(e.target.value)} className="w-full" />
          </div>
          <LabeledCheckbox label={t('customer.contactPrimary')} checked={isPrimary} onChange={e => setIsPrimary(e.target.checked)} />
        </div>
      </div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button color="primary" onClick={handleSave} disabled={saving || !value.trim()}>
          {saving ? t('common.loading') : t('common.save')}
        </Button>
      </div>
    </Modal>
  );
}

// ── Add Reference Modal ─────────────────────────────────────────────────────

function AddReferenceModal({ open, onClose, customerId, onSuccess }: {
  open: boolean; onClose: () => void; customerId: number; onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [lastName, setLastName] = useState('');
  const [tel, setTel] = useState('');
  const [relation, setRelation] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) { setName(''); setLastName(''); setTel(''); setRelation(''); setError(''); }
  }, [open]);

  const handleSave = async () => {
    // tel + relation are NOT NULL at the DB level (verified live) despite the
    // delivery doc marking them optional — require them so add never 500s.
    if (!name.trim() || !tel.trim() || !relation.trim()) return;
    setSaving(true);
    setError('');
    try {
      await apiClient.rpc('fn_customer_reference_add', {
        p_customer_id: customerId,
        p_name: name.trim(),
        p_last_name: lastName.trim() || null,
        p_tel: tel.trim(),
        p_relation: relation.trim(),
        p_facebook: null,
        p_line_id: null,
      });
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else setError(String(err));
    } finally { setSaving(false); }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{t('customer.addReference')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose}>&times;</button>
      </div>
      <div className="modal-content">
        {error && <div className="alert alert-danger mb-3"><XCircle size={14} /><span>{error}</span></div>}
        <div className="form-grid">
          <div className="flex gap-3">
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.refName')} *</label>
              <Input value={name} onChange={e => setName(e.target.value)} className="w-full" />
            </div>
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.refLastName')}</label>
              <Input value={lastName} onChange={e => setLastName(e.target.value)} className="w-full" />
            </div>
          </div>
          <div className="flex gap-3">
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.refTel')} *</label>
              <PhoneInput value={tel} onChange={(raw) => setTel(raw)} className="w-full" />
            </div>
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.refRelation')} *</label>
              <Input value={relation} onChange={e => setRelation(e.target.value)} className="w-full" />
            </div>
          </div>
        </div>
      </div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button color="primary" onClick={handleSave} disabled={saving || !name.trim() || !tel.trim() || !relation.trim()}>
          {saving ? t('common.loading') : t('common.save')}
        </Button>
      </div>
    </Modal>
  );
}

// ── Reference Row (edit + soft-delete) ──────────────────────────────────────
// Writes go through RPCs — v_customer_references is read-only (mig 441).

function ReferenceRow({ reference, onEdit, onDeleted }: {
  reference: CustomerReference;
  /** Both left out for a user who may not change the customer. */
  onEdit?: () => void;
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const { addSnackbar } = useSnackbarContext();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await apiClient.rpc('fn_customer_reference_delete', { p_reference_id: reference.id });
      setConfirming(false);
      onDeleted?.();
    } catch (err) {
      // A delete that silently does nothing reads as success — surface it.
      const msg = err instanceof ApiError ? translateApiError(err, t) : (err instanceof Error ? err.message : String(err));
      addSnackbar({ message: <div className="alert alert-danger"><XCircle size={18} /><div><div className="alert-description">{msg}</div></div></div> });
    } finally { setDeleting(false); }
  };

  const name = [reference.name, reference.last_name].filter(Boolean).join(' ') || '—';

  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <span className="w-8 h-8 rounded-full bg-surface-soft border border-line flex items-center justify-center shrink-0 text-subtle">
        <User size={14} />
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium truncate">{name}</div>
        {reference.relation && <div className="text-xs text-subtle truncate">{reference.relation}</div>}
      </div>
      {reference.tel && <TelLink tel={reference.tel} />}
      {onEdit && onDeleted && <div className="flex items-center gap-1 shrink-0">
        <Tooltip content={t('customer.editReference')} placement="top">
          <Button variant="ghost" size="sm" onClick={onEdit} startIcon={<Pencil size={14} />} aria-label={t('customer.editReference')} />
        </Tooltip>
        <Tooltip content={t('common.delete')} placement="top">
          <Button variant="ghost" size="sm"
          className="text-subtle hover:text-danger" onClick={() => setConfirming(true)} startIcon={<Trash2 size={14} />} aria-label={t('common.delete')} />
        </Tooltip>
      </div>}
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={handleDelete}
        message={t('customer.confirmDeleteReference', { name: `${reference.name} ${reference.last_name ?? ''}`.trim() })}
        confirmLabel={t('common.delete')}
        pending={deleting}
      />
    </div>
  );
}

// ── Edit Reference Modal ────────────────────────────────────────────────────

function EditReferenceModal({ open, reference, onClose, onSuccess }: {
  open: boolean; reference: CustomerReference | null; onClose: () => void; onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [lastName, setLastName] = useState('');
  const [tel, setTel] = useState('');
  const [relation, setRelation] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && reference) {
      setName(reference.name);
      setLastName(reference.last_name ?? '');
      setTel(reference.tel ?? '');
      setRelation(reference.relation ?? '');
      setError('');
    }
  }, [open, reference]);

  const handleSave = async () => {
    // tel + relation are NOT NULL at the DB level (verified live) despite the
    // delivery doc marking them optional — require them so we never save blanks.
    if (!reference || !name.trim() || !tel.trim() || !relation.trim()) return;
    setSaving(true);
    setError('');
    try {
      // Send the whole visible object (doc recommends this for clear patch results).
      await apiClient.rpc('fn_customer_reference_update', {
        p_reference_id: reference.id,
        p_name: name.trim(),
        p_last_name: lastName.trim(),
        p_tel: tel.trim(),
        p_relation: relation.trim(),
      });
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else setError(String(err));
    } finally { setSaving(false); }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{t('customer.editReference')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose}>&times;</button>
      </div>
      <div className="modal-content">
        {error && <div className="alert alert-danger mb-3"><XCircle size={14} /><span>{error}</span></div>}
        <div className="form-grid">
          <div className="flex gap-3">
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.refName')} *</label>
              <Input value={name} onChange={e => setName(e.target.value)} className="w-full" />
            </div>
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.refLastName')}</label>
              <Input value={lastName} onChange={e => setLastName(e.target.value)} className="w-full" />
            </div>
          </div>
          <div className="flex gap-3">
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.refTel')} *</label>
              <PhoneInput value={tel} onChange={(raw) => setTel(raw)} className="w-full" />
            </div>
            <div className="flex flex-col flex-1">
              <label className="form-label">{t('customer.refRelation')} *</label>
              <Input value={relation} onChange={e => setRelation(e.target.value)} className="w-full" />
            </div>
          </div>
        </div>
      </div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button color="primary" onClick={handleSave} disabled={saving || !name.trim() || !tel.trim() || !relation.trim()}>
          {saving ? t('common.loading') : t('common.save')}
        </Button>
      </div>
    </Modal>
  );
}
