// The system's one location viewer (UI_SUMMARY 159): contract page, device page,
// the collector's device panel, the repo job and the customer map all open it.
//   left  = the groups of fixes (clusters) and every fix, newest first
//   right = the map with every fix, the groups as rings, a pin on the chosen fix,
//           and under it when that fix was taken (weekday, date, time, days ago)
// Above both, the backend's verdict on where the customer lives (159 §1b) and a
// one-line summary. Every figure, day and group comes from the RPC (mig 434).
// Contract page (nnf-mdm 473): fixes of every phone the contract has used —
// primary, loaner, former — each row naming its phone, and a fix taken while the
// phone was away from the customer (e.g. in repair) labelled, never hidden.
// Contract page (nnf-mdm 539): where each signer was when they signed a document,
// in a box of its own above the fixes and as slate squares on the map — the
// phone that opened the signing page, never shown as the leased phone.
// Contract page (nnf-mdm 594): where the customer's app was when each slip was sent,
// behind a toggle in the header that shows or hides both its box and its teal
// squares. It starts as the RPC says (slip_fixes_default_visible) every time the
// window opens; pressing it reads nothing.

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { Link } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import { Badge, Button, CollapsiblePanel, DataTable, IconText, Modal, Skeleton, Switch, Tooltip } from 'tsp-form';
import { AlertTriangle, ExternalLink, Home, Loader2, MapPin, MapPinOff, PenLine, ReceiptText, RefreshCw, Smartphone, Sunrise, Wrench } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { DateTime } from '../DateTime';
import { Baht } from '../Baht';
import { EntityCodeLink } from '../EntityCodeLink';
import {
  useBucketName, useDeviceLocations, useLocationViewCan,
  type DeviceLocations, type LocationCluster, type LocationPhone, type LocationRow, type LocationRowPhone,
  type LocationTarget, type PhoneRole, type ResidenceVerdict, type SigningFix, type SlipFix,
} from './deviceLocationApi';
import { useLocationWhen } from './locationWhen';
import { AWAY_COLOR, SIGN_COLOR, SLIP_COLOR, clusterColor } from './mapColors';
import type { MapFocus } from './LocationMap';
import { HomePinIcon } from '../homePin/HomePinIcon';

const LocationMap = lazy(() => import('./LocationMap'));

const ROW_GRID = 'grid grid-cols-[0.75rem_minmax(0,1fr)_minmax(0,0.8fr)_3.5rem] gap-2 items-center';

// A left-half section: runs to the edges like the map, opens and closes. The
// header line is the panel's own; the content draws the line under itself, so
// a closed section leaves one line, not two. Title tokens sized to the dialog:
// --spacing-title-h is worked out on :root, so it is set here too, or the
// chevron box keeps the page-size height. Rows inside have no lines between
// them, only space, so the lines left are the ones between sections. The header
// sits on a darker band (the panel has no prop for it) so it reads apart from
// its rows.
const SECTION = 'shrink-0 border-0 rounded-none [--text-title:0.875rem] [--spacing-title-y:0.375rem] [--spacing-title-h:2rem] [&>.cpanel-header]:bg-surface-shallow';
const SECTION_BODY = 'border-b border-line py-1.5';
const SECTION_CHEVRON = { size: 16 };

function errorText(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError) {
    if (err.code === 'MDM.AUTH.LOCATION_VIEW_NOT_GRANTED') return t('deviceLocation.error.notGranted');
    if (err.code === 'MDM.AUTH.LOCATION_VIEW_NOT_VISIBLE') return t('deviceLocation.error.notVisible');
  }
  return translateApiError(err, t);
}

function ClusterDot({ no, away }: { no: number | null; away?: boolean }) {
  if (away) {
    return <span className="inline-block w-2.5 h-2.5 rounded-full shrink-0 border-2 border-dashed bg-transparent" style={{ borderColor: AWAY_COLOR }} aria-hidden />;
  }
  return <span className="inline-block w-2.5 h-2.5 rounded-full shrink-0" style={{ background: clusterColor(no) }} aria-hidden />;
}

/** The signing square of the map, small, beside text. */
function SignMark() {
  return (
    <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-[4px] shrink-0 text-white ring-1 ring-white" style={{ background: SIGN_COLOR }} aria-hidden>
      <PenLine size={9} strokeWidth={2.6} />
    </span>
  );
}

/** The slip square of the map, small, beside text. */
function SlipMark() {
  return (
    <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-[4px] shrink-0 text-white ring-1 ring-white" style={{ background: SLIP_COLOR }} aria-hidden>
      <ReceiptText size={9} strokeWidth={2.6} />
    </span>
  );
}

/** A slip point the backend marks as rough: the pin may be off by kilometres (594 §4.6). */
const isRoughSlip = (s: SlipFix) => !s.precise || (s.accuracy_m ?? 0) > 1000;

/** A rejected or cancelled slip still shows, its status faded (594 §4.9). */
const SLIP_STATUS_COLOR: Record<string, 'warning' | 'success' | 'default'> = {
  PENDING_REVIEW: 'warning', APPROVED: 'success', REJECTED: 'default', CANCELLED: 'default',
};

// A slip point's id on the map: fixes are positive, signing points negative party ids.
const slipMapId = (submissionId: number) => -(1_000_000_000 + submissionId);

const ROLE_COLOR: Record<PhoneRole, 'default' | 'info' | 'secondary'> = { PRIMARY: 'default', LOANER: 'info', FORMER: 'secondary' };

/** Which phone gave a fix: "เครื่องสำรอง · NQ0XWNNWN3". */
function PhoneTag({ phone }: { phone: LocationRowPhone }) {
  const { t } = useTranslation();
  return (
    <Badge size="xs" color={ROLE_COLOR[phone.role] ?? 'default'} data-phone-role={phone.role}>
      {t(`deviceLocation.phone.role.${phone.role}`, { defaultValue: phone.role })}
      {phone.serial_number ? ` · ${phone.serial_number}` : null}
    </Badge>
  );
}

/** Where the phone was when a fix was taken, shown only when it was not with the customer. */
function AwayTag({ bucket }: { bucket: string | null | undefined }) {
  const bucketName = useBucketName();
  return (
    <Badge size="xs" color="warning" data-away-bucket={bucket ?? ''}>
      <span className="inline-flex items-center gap-0.5"><Wrench size={10} />{bucketName(bucket) || '—'}</span>
    </Badge>
  );
}

export function DeviceLocationDialog({ open, target, lastFixAt, onClose }: {
  open: boolean;
  target: LocationTarget;
  /** The newest fix the host knows of, from a free read: when it moves while
   *  this window is open the list is read again, once. */
  lastFixAt?: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const mdmEnabled = useMdmEnabled();
  const when = useLocationWhen();
  const bucketName = useBucketName();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  /** One phone picked from the phone list; null = every phone. */
  const [phoneId, setPhoneId] = useState<number | null>(null);
  /** A signing point picked (its party_id); it takes the pin from the fixes. */
  const [signId, setSignId] = useState<number | null>(null);
  /** A slip point picked (its submission_id); it takes the pin like a signing point. */
  const [slipId, setSlipId] = useState<number | null>(null);
  /** What the toggle was set to in this opening; null = as the RPC says. */
  const [slipOn, setSlipOn] = useState<boolean | null>(null);

  useEffect(() => {
    if (open) { setSelectedId(null); setFocus(null); setPhoneId(null); setSignId(null); setSlipId(null); setSlipOn(null); }
  }, [open]);

  const { data, error, isLoading, isFetching, refetch } = useDeviceLocations(target, open);

  // A newer fix landed while the window is open → read it once.
  const seenFix = useRef<string | null>(null);
  useEffect(() => {
    if (!open) { seenFix.current = null; return; }
    if (!lastFixAt) return;
    if (seenFix.current && lastFixAt > seenFix.current) void refetch();
    seenFix.current = lastFixAt;
  }, [open, lastFixAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const phones = data?.phones ?? [];
  const multiPhone = phones.length > 1;
  // Picking a phone only narrows what is listed and drawn; groups and the home
  // verdict stay the contract's, as the backend worked them out.
  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    return phoneId == null ? all : all.filter((r) => r.phone?.asset_id === phoneId);
  }, [data?.rows, phoneId]);
  const clusters = data?.clusters ?? [];
  const signs = data?.signing_fixes ?? [];
  // The toggle exists only when the contract has a slip with a location; the count is
  // the backend's total (the list stops at 50).
  const slipTotal = data?.slip_fixes_total ?? 0;
  const slipShown = slipTotal > 0 && (slipOn ?? data?.slip_fixes_default_visible === true);
  const slips = slipShown ? data?.slip_fixes ?? [] : [];
  const pickedSlip: SlipFix | null = slips.find((s) => s.submission_id === slipId) ?? null;
  // With no fix of the phone, the newest signing point is the one shown, else the newest slip point.
  const selectedSign: SigningFix | null = pickedSlip ? null
    : signs.find((s) => s.party_id === signId) ?? (rows.length === 0 ? signs[0] ?? null : null);
  const selectedSlip: SlipFix | null = pickedSlip ?? (!selectedSign && rows.length === 0 ? slips[0] ?? null : null);
  // Opens on the newest; a fix that is gone after a refresh falls back to it.
  const selected: LocationRow | null = selectedSign || selectedSlip ? null : rows.find((r) => r.id === selectedId) ?? rows[0] ?? null;
  const pickFix = (id: number) => { setSelectedId(id); setSignId(null); setSlipId(null); };
  const pickSign = (id: number) => { setSignId(id); setSlipId(null); };
  const pickSlip = (id: number) => { setSlipId(id); setSignId(null); };
  const residence = data?.residence ?? null;
  const home = residence?.status === 'RESIDENT' && residence.lat != null && residence.lon != null
    ? { lat: residence.lat, lon: residence.lon, radiusM: residence.radius_m }
    : null;

  const mapFixes = useMemo(() => rows.map((r) => ({
    id: r.id, lat: r.lat, lon: r.lon, clusterNo: r.cluster_no,
    away: r.with_customer === false,
    label: [
      `${when.at(r.when)} · ${when.ago(r.when)}`,
      multiPhone && r.phone
        ? `${t(`deviceLocation.phone.role.${r.phone.role}`, { defaultValue: r.phone.role })}${r.phone.serial_number ? ` ${r.phone.serial_number}` : ''}`
        : null,
      r.with_customer === false ? bucketName(r.asset_bucket) : null,
    ].filter(Boolean).join(' · '),
  })), [rows, multiPhone, bucketName]); // eslint-disable-line react-hooks/exhaustive-deps
  const docName = (s: SigningFix) => (s.change_reason
    ? t(`signing.reason_${s.change_reason}`, { defaultValue: s.change_reason })
    : t(`deviceLocation.signing.type.${s.signing_type}`, { defaultValue: s.signing_type }));
  const mapSigns = useMemo(() => signs.map((s) => ({
    id: s.party_id, lat: s.lat, lon: s.lon,
    label: [t('deviceLocation.signing.source'), docName(s), s.signer_name, `${when.at(s.when)} · ${when.ago(s.when)}`].filter(Boolean).join(' · '),
  })), [signs]); // eslint-disable-line react-hooks/exhaustive-deps
  const mapSlips = useMemo(() => slips.map((s) => ({
    id: s.submission_id, lat: s.lat, lon: s.lon,
    label: [
      t('deviceLocation.slip.source'),
      t(`paymentSubmissions.status_${s.submission_status}`, { defaultValue: s.submission_status }),
      `${when.at(s.when)} · ${when.ago(s.when)}`,
    ].join(' · '),
  })), [slips]); // eslint-disable-line react-hooks/exhaustive-deps
  const mapClusters = useMemo(() => clusters.map((c) => ({
    clusterNo: c.cluster_no, lat: c.lat, lon: c.lon, radiusM: c.radius_m, fixes: c.fixes,
    label: t('deviceLocation.cluster.mapLabel', { no: c.cluster_no, fixes: c.fixes, days: c.days }),
  })), [clusters]); // eslint-disable-line react-hooks/exhaustive-deps

  const focusOn = (lat: number, lon: number, radiusM?: number | null) =>
    setFocus((f) => ({ tick: (f?.tick ?? 0) + 1, lat, lon, radiusM }));

  const ready = !error && !isLoading && !!data;
  // A contract with no fix of its phone still opens the map when someone signed somewhere
  // or a slip was sent from somewhere — by the count, so turning the toggle off keeps the layout.
  const showSplit = ready && (!data.reason_code || signs.length > 0 || slipTotal > 0);
  const summary = data?.summary && data.summary.first_when && data.summary.last_when ? data.summary : null;

  return (
    <Modal open={open} onClose={onClose} maxWidth="72rem" width="100%" ariaLabel={t('deviceLocation.title')}>
      {/* A fixed height on wider screens, so each half scrolls on its own. */}
      <div className={`flex flex-col overflow-hidden ${showSplit ? 'md:h-[88dvh]' : ''}`} style={{ maxHeight: '92dvh' }}>
        {/* The action as the title; the phone and its contract in a box at the top of the body
            (UBI "A modal about one record"). They used to be a grey line under the title. */}
        {/* The slip toggle sits beside the buttons; on a phone the title has no room for
            it (measured at 390: they overlapped), so it takes a line of its own under the title. */}
        <div className="modal-header flex-wrap gap-y-1">
          <h2 className="modal-title min-w-0 flex-1"><IconText startIcon={<MapPin />}>{t('deviceLocation.title')}</IconText></h2>
          {slipTotal > 0 && (
            <label className="inline-flex items-center gap-1.5 text-sm cursor-pointer md:mr-3 max-md:order-last max-md:basis-full" data-testid="location-slip-toggle">
              <Switch size="sm" checked={slipShown} onChange={(e) => { setSlipOn(e.target.checked); if (!e.target.checked) setSlipId(null); }} />
              <IconText startIcon={<SlipMark />}>{t('deviceLocation.slip.toggle', { count: slipTotal })}</IconText>
            </label>
          )}
          <div className="flex items-center gap-1 shrink-0">
            <Tooltip content={t('deviceLocation.refresh')} placement="bottom">
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('deviceLocation.refresh')}
                startIcon={<RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />}
                disabled={isFetching}
                onClick={() => void refetch()}
              />
            </Tooltip>
            <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>×</button>
          </div>
        </div>

        {(data || !error) && (
          <div className="shrink-0 px-4 py-3 border-b border-line">
            {data ? <DeviceBox data={data} /> : <DeviceBoxSkeleton />}
          </div>
        )}

        {!showSplit ? (
          <div className="modal-content min-w-0 flex flex-col gap-3">
            {error ? (
              <div className="alert alert-danger"><AlertTriangle size={16} /><span>{errorText(error, t)}</span></div>
            ) : !ready ? (
              <div className="py-10 flex justify-center text-subtler"><Loader2 size={20} className="animate-spin" /></div>
            ) : (
              <div className="py-8 flex flex-col items-center gap-2 text-subtle text-sm">
                <MapPinOff size={24} className="text-subtler" />
                {t(`deviceLocation.reason.${data.reason_code === 'NO_BINDING' && !mdmEnabled ? 'NO_BINDING_NO_MDM' : data.reason_code}`, { defaultValue: data.reason_code })}
              </div>
            )}
          </div>
        ) : (
          // Phone: one column that scrolls as a whole, map first. Wider: two halves.
          <div className="flex-1 min-h-0 flex flex-col md:flex-row better-scroll md:overflow-y-visible">
            {/* Right half: the map runs to its edges, a divider, then the chosen fix. */}
            <div className="md:order-2 md:w-1/2 min-w-0 md:min-h-0 flex flex-col better-scroll max-md:overflow-y-visible max-md:border-b border-line">
              <Suspense fallback={<div className="h-64 md:h-auto md:flex-1" />}>
                <LocationMap
                  className="h-64 md:h-auto md:flex-1 md:min-h-64 overflow-hidden"
                  fixes={mapFixes}
                  clusters={mapClusters}
                  signs={mapSigns}
                  slips={mapSlips}
                  selected={selectedSign
                    // Negative: a signing point and a fix never share an id.
                    ? { id: -selectedSign.party_id, lat: selectedSign.lat, lon: selectedSign.lon }
                    : selectedSlip
                      ? { id: slipMapId(selectedSlip.submission_id), lat: selectedSlip.lat, lon: selectedSlip.lon, radiusM: selectedSlip.accuracy_m }
                      : selected ? { id: selected.id, lat: selected.lat, lon: selected.lon, radiusM: selected.accuracy_m } : null}
                  home={home}
                  focus={focus}
                  onSelectFix={pickFix}
                  onSelectSign={pickSign}
                  onSelectSlip={pickSlip}
                  showAllLabel={t('deviceLocation.showAll')}
                />
              </Suspense>
              {selectedSign
                ? <div className="shrink-0 border-t border-line"><SignCard fix={selectedSign} docName={docName(selectedSign)} /></div>
                : selectedSlip ? <div className="shrink-0 border-t border-line"><SlipCard fix={selectedSlip} /></div>
                : selected && <div className="shrink-0 border-t border-line"><FixCard row={selected} multiPhone={multiPhone} /></div>}
            </div>

            {/* Left half: the answer stays on top, groups and fixes scroll under it. */}
            <div className="md:order-1 md:w-1/2 min-w-0 md:min-h-0 flex flex-col md:border-r border-line">
              {(residence || summary) && (
                <div className="shrink-0 px-4 pt-4 md:pt-3 pb-3 flex flex-col gap-2 border-b border-line" data-testid="location-pinned">
                  {residence && (
                    <ResidenceBand residence={residence} canFocus={home != null} onFocus={() => home && focusOn(home.lat, home.lon, home.radiusM)} />
                  )}
                  {summary && summary.first_when && summary.last_when && (
                    <div className="text-sm text-subtle flex flex-wrap gap-x-3 gap-y-0.5" data-testid="location-summary">
                      <span><span className="font-medium text-fg">{summary.fixes}</span> {t('deviceLocation.summary.fixes')}</span>
                      <span><span className="font-medium text-fg">{summary.days}</span> {t('deviceLocation.summary.days')}</span>
                      <span>{when.day(summary.first_when)} – {when.day(summary.last_when)}</span>
                      <span><span className="font-medium text-fg">{summary.clusters}</span> {t('deviceLocation.summary.clusters')}</span>
                      {multiPhone && (
                        <span><span className="font-medium text-fg">{phones.length}</span> {t('deviceLocation.summary.phones')}</span>
                      )}
                      {(summary.away_fixes ?? 0) > 0 && (
                        <span className="text-warning-fg">{t('deviceLocation.summary.away', { n: summary.away_fixes })}</span>
                      )}
                    </div>
                  )}
                </div>
              )}
              <div className="md:flex-1 md:min-h-0 md:overflow-y-auto better-scroll flex flex-col" data-testid="location-left-scroll">
                {signs.length > 0 && (
                  <SigningList signs={signs} pickedId={selectedSign?.party_id ?? null} docName={docName} onPick={pickSign} />
                )}
                {slips.length > 0 && (
                  <SlipList slips={slips} total={slipTotal} pickedId={selectedSlip?.submission_id ?? null} onPick={pickSlip} />
                )}
                {multiPhone && (
                  <PhoneList
                    phones={phones}
                    pickedId={phoneId}
                    onPick={(id) => { setPhoneId((cur) => (cur === id ? null : id)); setSelectedId(null); }}
                  />
                )}
                {clusters.length > 0 && (
                  <ClusterList clusters={clusters} onPick={(c) => focusOn(c.lat, c.lon, c.radius_m)} />
                )}
                {/* The table does not scroll by itself: this half scrolls, and its
                    header sticks to the top of it. */}
                {data.reason_code ? (
                  // No fix of the phone (only signing points): the reason, as before this box existed.
                  <div className="py-6 flex flex-col items-center gap-2 text-subtle text-sm shrink-0" data-testid="location-no-fixes">
                    <MapPinOff size={22} className="text-subtler" />
                    {t(`deviceLocation.reason.${data.reason_code === 'NO_BINDING' && !mdmEnabled ? 'NO_BINDING_NO_MDM' : data.reason_code}`, { defaultValue: data.reason_code })}
                  </div>
                ) : (
                <div className="shrink-0">
                  <DataTable<LocationRow>
                    data={rows}
                    renderHeader={() => (
                      <div className={`${ROW_GRID} px-4 py-2 text-xs font-medium text-subtle`}>
                        <span />
                        <span>{t('deviceLocation.col.time')}</span>
                        <span>{t('deviceLocation.col.source')}</span>
                        <span className="text-right">{t('deviceLocation.col.accuracy')}</span>
                      </div>
                    )}
                    renderRow={(row) => {
                      const r = row.original;
                      return (
                        <button
                          type="button"
                          className={`${ROW_GRID} w-full text-left px-4 py-1.5 text-sm cursor-pointer bg-transparent border-none`}
                          onClick={() => pickFix(r.id)}
                        >
                          <ClusterDot no={r.cluster_no} away={r.with_customer === false} />
                          <span className="min-w-0 flex flex-col gap-0.5">
                            <span className="truncate">{when.at(r.when)}</span>
                            <span className="text-xs leading-5 text-subtle inline-flex items-center gap-1">
                              {when.ago(r.when)}
                              {r.when.is_morning && <Sunrise size={12} className="text-warning-fg -translate-y-0.5" aria-label={t('deviceLocation.morning')} />}
                            </span>
                          </span>
                          <span className="min-w-0 text-xs text-subtle flex flex-col items-start gap-0.5">
                            <span>{t(`deviceLocation.source.${r.source_code}`, { defaultValue: r.source_code })}</span>
                            {(multiPhone && r.phone) || r.with_customer === false ? (
                              <span className="flex flex-wrap gap-1">
                                {multiPhone && r.phone && <PhoneTag phone={r.phone} />}
                                {r.with_customer === false && <AwayTag bucket={r.asset_bucket} />}
                              </span>
                            ) : null}
                          </span>
                          <span className="text-right text-xs tabular-nums text-subtle">
                            {r.accuracy_m != null ? t('deviceLocation.accuracyValue', { m: Math.round(r.accuracy_m) }) : '—'}
                          </span>
                        </button>
                      );
                    }}
                    getRowProps={(row) => ({ 'data-state': row.original.id === selected?.id ? 'selected' : undefined })}
                    enableKeyboardNav
                    onRowActivate={(row) => pickFix(row.original.id)}
                    className={`h-auto! [&_.data-table-content]:overflow-visible! [&_.data-table-content]:pb-0! [--color-table-header-bg:var(--color-surface-shallow)] ${isFetching ? 'opacity-60' : ''} transition-opacity`}
                  />
                </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** When the chosen fix was taken, where it came from and how sure it is. */
function FixCard({ row, multiPhone }: { row: LocationRow; multiPhone: boolean }) {
  const { t } = useTranslation();
  const when = useLocationWhen();
  const away = row.with_customer === false;
  return (
    <div className="px-4 py-3 flex flex-col gap-1" data-testid="location-fix-card">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold">{when.at(row.when)}</span>
        <Badge size="xs" color={row.when.days_ago <= 1 ? 'success' : 'default'}>{when.ago(row.when)}</Badge>
        {row.when.is_morning && (
          <span className="inline-flex items-center gap-1 text-xs text-warning-fg"><Sunrise size={13} />{t('deviceLocation.morning')}</span>
        )}
      </div>
      <div className="text-xs text-subtle flex items-center gap-x-3 gap-y-0.5 flex-wrap">
        <span>{t(`deviceLocation.source.${row.source_code}`, { defaultValue: row.source_code })}</span>
        {row.accuracy_m != null && <span>{t('deviceLocation.accuracyValue', { m: Math.round(row.accuracy_m) })}</span>}
        <span className="inline-flex items-center gap-1">
          <ClusterDot no={row.cluster_no} away={away} />
          {away ? t('deviceLocation.cluster.away')
            : row.cluster_no != null ? t('deviceLocation.cluster.name', { no: row.cluster_no }) : t('deviceLocation.cluster.none')}
        </span>
      </div>
      {((multiPhone && row.phone) || away) && (
        <div className="flex items-center gap-1.5 flex-wrap text-xs text-subtle" data-testid="location-fix-phone">
          {multiPhone && row.phone && <PhoneTag phone={row.phone} />}
          {multiPhone && row.phone && <span>{row.phone.asset_code}</span>}
          {away && <AwayTag bucket={row.asset_bucket} />}
        </div>
      )}
      <div className="flex items-center justify-between gap-3 text-xs text-subtle flex-wrap">
        <span className="font-mono">{row.lat}, {row.lon}</span>
        <a href={row.map_url} target="_blank" rel="noreferrer" className="text-primary-fg no-underline hover:underline shrink-0">
          <IconText endIcon={<ExternalLink />}>{t('deviceLocation.openGoogleMaps')}</IconText>
        </a>
      </div>
    </div>
  );
}

/** Where each signer was when they signed, newest first (nnf-mdm 539). */
function SigningList({ signs, pickedId, docName, onPick }: {
  signs: SigningFix[];
  pickedId: number | null;
  docName: (s: SigningFix) => string;
  onPick: (partyId: number) => void;
}) {
  const { t } = useTranslation();
  const when = useLocationWhen();
  return (
    <CollapsiblePanel title={t('deviceLocation.signing.title', { count: signs.length })} className={SECTION} chevronProps={SECTION_CHEVRON}>
      <div className={SECTION_BODY} data-testid="location-signing">
      <div className="px-4 pb-1 text-xs text-subtler">{t('deviceLocation.signing.hint')}</div>
      <div className="flex flex-col">
        {signs.map((s) => {
          const faded = s.signing_status === 'VOIDED' || s.signing_status === 'SUPERSEDED';
          return (
            <button
              key={s.party_id}
              type="button"
              data-party-id={s.party_id}
              data-state={s.party_id === pickedId ? 'selected' : undefined}
              className={`w-full text-left px-4 py-2 flex items-start gap-2 border-none cursor-pointer ${
                s.party_id === pickedId ? 'bg-table-row-selected' : 'bg-transparent hover:bg-surface-hover'
              }`}
              onClick={() => onPick(s.party_id)}
            >
              <span className="mt-1"><SignMark /></span>
              <span className="min-w-0 flex-1 flex flex-col gap-0.5">
                <span className="text-sm flex items-center gap-1.5 flex-wrap">
                  <span className="text-subtle">{t('deviceLocation.signing.source')}</span>
                  <span className="font-medium">{docName(s)}</span>
                  {faded && (
                    <Badge size="xs" color="default" data-signing-status={s.signing_status}>
                      {t(`signing.status_${s.signing_status}`, { defaultValue: s.signing_status })}
                    </Badge>
                  )}
                  {s.cluster_no != null && (
                    <Badge size="xs" color="default" startIcon={<ClusterDot no={s.cluster_no} />} data-cluster-no={s.cluster_no}>
                      {t('deviceLocation.signing.inCluster', { no: s.cluster_no })}
                    </Badge>
                  )}
                </span>
                <span className="text-xs text-subtle">
                  {[s.signer_name, t(`signing.role_${s.party_role}`, { defaultValue: s.party_role })].filter(Boolean).join(' · ')}
                </span>
                <span className="text-xs text-subtle">{when.at(s.when)} · {when.ago(s.when)}</span>
              </span>
            </button>
          );
        })}
      </div>
      </div>
    </CollapsiblePanel>
  );
}

/** The chosen signing point, under the map. */
function SignCard({ fix, docName }: { fix: SigningFix; docName: string }) {
  const { t } = useTranslation();
  const when = useLocationWhen();
  return (
    <div className="px-4 py-3 flex flex-col gap-1" data-testid="location-sign-card">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold">{when.at(fix.when)}</span>
        <Badge size="xs" color="default">{when.ago(fix.when)}</Badge>
      </div>
      <div className="text-xs text-subtle flex items-center gap-x-3 gap-y-0.5 flex-wrap">
        <span className="inline-flex items-center gap-1"><SignMark />{t('deviceLocation.signing.source')} · {docName}</span>
        <span>{[fix.signer_name, t(`signing.role_${fix.party_role}`, { defaultValue: fix.party_role })].filter(Boolean).join(' · ')}</span>
        {fix.cluster_no != null && (
          <span className="inline-flex items-center gap-1"><ClusterDot no={fix.cluster_no} />{t('deviceLocation.signing.inCluster', { no: fix.cluster_no })}</span>
        )}
      </div>
      <div className="text-xs text-subtler">{t('deviceLocation.signing.hint')}</div>
      <div className="flex items-center justify-between gap-3 text-xs text-subtle flex-wrap">
        <span className="font-mono">{fix.lat}, {fix.lon}</span>
        <a href={fix.map_url} target="_blank" rel="noreferrer" className="text-primary-fg no-underline hover:underline shrink-0">
          <IconText endIcon={<ExternalLink />}>{t('deviceLocation.openGoogleMaps')}</IconText>
        </a>
      </div>
    </div>
  );
}

/** Where the customer's app was when each slip was sent, newest first (nnf-mdm 594). */
function SlipList({ slips, total, pickedId, onPick }: {
  slips: SlipFix[];
  total: number;
  pickedId: number | null;
  onPick: (submissionId: number) => void;
}) {
  const { t } = useTranslation();
  const when = useLocationWhen();
  return (
    <CollapsiblePanel title={t('deviceLocation.slip.title', { count: slips.length })} className={SECTION} chevronProps={SECTION_CHEVRON}>
      <div className={SECTION_BODY} data-testid="location-slips">
      <div className="px-4 pb-1 text-xs text-subtler">
        {t('deviceLocation.slip.hint')}
        {total > slips.length && (
          <> · <Trans i18nKey="deviceLocation.slip.newestOf" values={{ shown: slips.length, total }} components={{ n: <span className="font-medium text-fg" /> }} /></>
        )}
      </div>
      <div className="flex flex-col">
        {slips.map((s) => (
          <button
            key={s.submission_id}
            type="button"
            data-submission-id={s.submission_id}
            data-state={s.submission_id === pickedId ? 'selected' : undefined}
            className={`w-full text-left px-4 py-2 flex items-start gap-2 border-none cursor-pointer ${
              s.submission_id === pickedId ? 'bg-table-row-selected' : 'bg-transparent hover:bg-surface-hover'
            }`}
            onClick={() => onPick(s.submission_id)}
          >
            <span className="mt-1"><SlipMark /></span>
            <span className="min-w-0 flex-1 flex flex-col gap-0.5">
              <span className="text-sm flex items-center gap-1.5 flex-wrap">
                <span className="text-subtle">{t('deviceLocation.slip.source')}</span>
                <span className="font-medium"><Baht value={s.amount} /></span>
                <Badge size="xs" color={SLIP_STATUS_COLOR[s.submission_status] ?? 'default'} data-submission-status={s.submission_status}>
                  {t(`paymentSubmissions.status_${s.submission_status}`, { defaultValue: s.submission_status })}
                </Badge>
                {s.cluster_no != null && (
                  <Badge size="xs" color="default" startIcon={<ClusterDot no={s.cluster_no} />} data-cluster-no={s.cluster_no}>
                    {t('deviceLocation.slip.inCluster', { no: s.cluster_no })}
                  </Badge>
                )}
                {isRoughSlip(s) && (
                  <Badge size="xs" color="warning" data-slip-rough>{t('deviceLocation.slip.rough')}</Badge>
                )}
              </span>
              <span className="text-xs text-subtle">
                {[
                  `${when.at(s.when)} · ${when.ago(s.when)}`,
                  s.accuracy_m != null ? t('deviceLocation.accuracyValue', { m: Math.round(s.accuracy_m) }) : null,
                ].filter(Boolean).join(' · ')}
              </span>
            </span>
          </button>
        ))}
      </div>
      </div>
    </CollapsiblePanel>
  );
}

/** The chosen slip point, under the map. */
function SlipCard({ fix }: { fix: SlipFix }) {
  const { t } = useTranslation();
  const when = useLocationWhen();
  return (
    <div className="px-4 py-3 flex flex-col gap-1" data-testid="location-slip-card">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold">{when.at(fix.when)}</span>
        <Badge size="xs" color="default">{when.ago(fix.when)}</Badge>
      </div>
      <div className="text-xs text-subtle flex items-center gap-x-3 gap-y-0.5 flex-wrap">
        <span className="inline-flex items-center gap-1">
          <SlipMark />{t('deviceLocation.slip.source')}
          {/* Not a link: the slip page opens a slip only when it is on the list page it
              shows, so an older slip (e.g. SS-2607-000007-5) opened to an empty pane. */}
          <EntityCodeLink to={null} code={fix.submission_code} className="text-xs" />
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Baht value={fix.amount} />
          <Badge size="xs" color={SLIP_STATUS_COLOR[fix.submission_status] ?? 'default'}>
            {t(`paymentSubmissions.status_${fix.submission_status}`, { defaultValue: fix.submission_status })}
          </Badge>
        </span>
        {fix.accuracy_m != null && <span>{t('deviceLocation.accuracyValue', { m: Math.round(fix.accuracy_m) })}</span>}
        {fix.cluster_no != null && (
          <span className="inline-flex items-center gap-1"><ClusterDot no={fix.cluster_no} />{t('deviceLocation.slip.inCluster', { no: fix.cluster_no })}</span>
        )}
        {isRoughSlip(fix) && <Badge size="xs" color="warning">{t('deviceLocation.slip.rough')}</Badge>}
      </div>
      <div className="text-xs text-subtler">{t('deviceLocation.slip.hint')}</div>
      <div className="flex items-center justify-between gap-3 text-xs text-subtle flex-wrap">
        <span className="font-mono">{fix.lat}, {fix.lon}</span>
        <a href={fix.map_url} target="_blank" rel="noreferrer" className="text-primary-fg no-underline hover:underline shrink-0">
          <IconText endIcon={<ExternalLink />}>{t('deviceLocation.openGoogleMaps')}</IconText>
        </a>
      </div>
    </div>
  );
}

/** Places the phone keeps coming back to; group 1 has the most fixes. */
function ClusterList({ clusters, onPick }: { clusters: LocationCluster[]; onPick: (c: LocationCluster) => void }) {
  const { t } = useTranslation();
  const when = useLocationWhen();
  return (
    <CollapsiblePanel title={t('deviceLocation.cluster.title', { count: clusters.length })} className={SECTION} chevronProps={SECTION_CHEVRON}>
      <div className={SECTION_BODY} data-testid="location-clusters">
      <div className="flex flex-col">
        {clusters.map((c) => (
          <button
            key={c.cluster_no}
            type="button"
            className="w-full text-left px-4 py-2 flex items-start gap-2 bg-transparent border-none cursor-pointer hover:bg-surface-hover"
            onClick={() => onPick(c)}
          >
            <span className="mt-1.5"><ClusterDot no={c.cluster_no} /></span>
            <span className="min-w-0 flex flex-col">
              <span className="text-sm">
                <span className="font-medium">{t('deviceLocation.cluster.name', { no: c.cluster_no })}</span>
                {' · '}{t('deviceLocation.cluster.stats', { fixes: c.fixes, days: c.days, mornings: c.mornings, m: c.radius_m })}
              </span>
              <span className="text-xs text-subtle">
                {t('deviceLocation.cluster.span', {
                  first: when.day(c.first_when),
                  last: when.day(c.last_when),
                  ago: when.ago(c.last_when),
                })}
              </span>
            </span>
          </button>
        ))}
      </div>
      </div>
    </CollapsiblePanel>
  );
}

/** Every phone the contract has used, the one held now first. Picking one shows
 *  only its fixes; picking it again shows every phone. */
function PhoneList({ phones, pickedId, onPick }: {
  phones: LocationPhone[];
  pickedId: number | null;
  onPick: (assetId: number) => void;
}) {
  const { t } = useTranslation();
  const bucketName = useBucketName();
  return (
    <CollapsiblePanel title={t('deviceLocation.phone.title', { count: phones.length })} className={SECTION} chevronProps={SECTION_CHEVRON}>
      <div className={SECTION_BODY} data-testid="location-phones">
      <div className="px-4 pb-1 text-xs flex items-center gap-2">
        {pickedId == null ? (
          <span className="text-subtler">{t('deviceLocation.phone.pickHint')}</span>
        ) : (
          <button
            type="button"
            className="ml-auto text-xs font-normal text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer"
            onClick={() => onPick(pickedId)}
          >
            {t('deviceLocation.phone.showEvery')}
          </button>
        )}
      </div>
      <div className="flex flex-col">
        {phones.map((p) => (
          <button
            key={p.asset_id}
            type="button"
            data-asset-id={p.asset_id}
            data-state={p.asset_id === pickedId ? 'selected' : undefined}
            className={`w-full text-left px-4 py-2 flex items-start gap-2 border-none cursor-pointer ${
              p.asset_id === pickedId ? 'bg-table-row-selected' : 'bg-transparent hover:bg-surface-hover'
            }`}
            onClick={() => onPick(p.asset_id)}
          >
            <Smartphone size={14} className="mt-0.5 shrink-0 text-subtle" />
            <span className="min-w-0 flex flex-col gap-0.5">
              <span className="text-sm flex items-center gap-1.5 flex-wrap">
                <span className="font-medium">{t(`deviceLocation.phone.role.${p.role}`, { defaultValue: p.role })}</span>
                {p.serial_number && <span className="font-mono text-xs">SN {p.serial_number}</span>}
                {p.held_now && <Badge size="xs" color="success">{t('deviceLocation.phone.heldNow')}</Badge>}
              </span>
              <span className="text-xs text-subtle">
                {[
                  p.product_display_name,
                  t('deviceLocation.phone.fixes', { n: p.fixes }),
                  !p.held_now && p.current_bucket ? t('deviceLocation.phone.nowAt', { bucket: bucketName(p.current_bucket) }) : null,
                ].filter(Boolean).join(' · ')}
              </span>
            </span>
          </button>
        ))}
      </div>
      </div>
    </CollapsiblePanel>
  );
}

/** The phone and its contract: the record box at the top of the window's body.
 *  Line 1 = the phone (its code links to the device page), line 2 = the facts beside it. */
function DeviceBox({ data }: { data: DeviceLocations }) {
  const { t } = useTranslation();
  const mdmEnabled = useMdmEnabled();
  const { device, contract } = data;
  // An unbound phone answers no serial on `device`; the phone list still has it.
  const serial = device?.serial_number ?? data.phones?.find((p) => p.asset_id === device?.asset_id)?.serial_number ?? null;
  const unbound = !!device && !device.is_bound && data.phones != null && data.total > 0;
  return (
    <div className="px-3 py-2.5 rounded-md bg-surface border border-line flex flex-col gap-0.5 min-w-0" data-testid="location-device-line">
      <div className="flex items-baseline gap-x-2 flex-wrap text-sm min-w-0">
        {device && (
          // A new tab: this window sits on a page the person is working on.
          <Link to={`/admin/inventory/assets/${device.asset_id}`} target="_blank" className="font-semibold text-primary-fg no-underline hover:underline">
            <IconText endIcon={<ExternalLink />}>{device.asset_code}</IconText>
          </Link>
        )}
        {device?.product_display_name && <span>{device.product_display_name}</span>}
        {mdmEnabled && unbound && <Badge size="xs" color="default" data-testid="location-unbound">{t('deviceLocation.unbound')}</Badge>}
      </div>
      <div className="text-xs text-subtle flex items-baseline gap-x-3 gap-y-0.5 flex-wrap">
        {serial && <span className="font-mono">SN {serial}</span>}
        {contract && <span>{t('deviceLocation.contract')} {contract.code}</span>}
        {device?.last_seen_at && <span>{t('deviceLocation.lastSeen')} <DateTime value={device.last_seen_at} /></span>}
      </div>
    </div>
  );
}

/** Same box, same height, while the window reads. */
function DeviceBoxSkeleton() {
  return (
    <div className="px-3 py-2.5 rounded-md bg-surface border border-line flex flex-col gap-1.5">
      <Skeleton className="h-4 w-64 max-w-full" />
      <Skeleton className="h-3 w-80 max-w-full" />
    </div>
  );
}

function ResidenceBand({ residence, canFocus, onFocus }: {
  residence: ResidenceVerdict;
  canFocus: boolean;
  onFocus: () => void;
}) {
  const { t } = useTranslation();
  const { status, mornings, mornings_in_cluster: inCluster } = residence;
  const isResident = status === 'RESIDENT';
  // The app's notice (alert), not a hand-made tinted box: the old one was its own green
  // (8% tint + 35% border + green words) and stood apart from every other notice
  // (Ton 2026-12-16). Resident = the home pin, the same mark the contract and chat show.
  // Every piece is an IconText, the pin inside the verdict's, so all words get the theme's
  // --text-shift-y and the pin centres on the words (Ton 2026-12-16). Measured before: the
  // pin as the alert's own icon sat 1.6px below the words; the Google Maps link (IconText)
  // sat 1 device px below the plain-text pieces beside it. The <a> / <button> are inline-flex:
  // as plain inline boxes they put their IconText on a line of their own, 0.8px lower again.
  return (
    <div className={`alert ${isResident ? 'alert-success' : ''}`} data-testid="location-residence">
      <div className="flex-1 min-w-0 flex items-baseline flex-wrap gap-x-3 gap-y-1">
        <IconText
          startIcon={isResident ? <HomePinIcon size={20} className="text-success-fg" /> : <Home className="text-subtle" />}
          className={`font-medium [--icon-text-icon-size:20px] [--icon-text-gap:0.5rem] ${isResident ? '' : 'text-subtle'}`}
        >
          {t(`deviceLocation.residence.${status}`, { inCluster, mornings })}
        </IconText>
        {isResident && residence.radius_m != null && (
          <IconText className="text-xs text-subtle">{t('deviceLocation.residence.radius', { m: residence.radius_m })}</IconText>
        )}
        {isResident && (
          <span className="ml-auto inline-flex items-baseline gap-3 shrink-0">
            {canFocus && (
              <button type="button" className="inline-flex text-xs text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer" onClick={onFocus}>
                <IconText>{t('deviceLocation.residence.showOnMap')}</IconText>
              </button>
            )}
            {residence.map_url && (
              <a href={residence.map_url} target="_blank" rel="noreferrer" className="inline-flex text-xs text-primary-fg no-underline hover:underline">
                <IconText endIcon={<ExternalLink />}>{t('deviceLocation.openGoogleMaps')}</IconText>
              </a>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

/** The "ดูตำแหน่ง" button + its window. Drawn from `can_view` asked at login, or
 *  from `allowed` where the host holds a per-device answer (may_location). */
export function DeviceLocationButton({ contractId, assetId, allowed, lastFixAt }: LocationTarget & {
  allowed?: boolean;
  lastFixAt?: string | null;
}) {
  const { t } = useTranslation();
  const { data: can } = useLocationViewCan();
  const [open, setOpen] = useState(false);
  if (!(allowed ?? can?.can_view === true)) return null;
  return (
    <>
      <Button variant="outline" size="sm" startIcon={<MapPin size={14} />} onClick={() => setOpen(true)} data-action="DEVICE_LOCATION_VIEW">
        {t('deviceLocation.button')}
      </Button>
      <DeviceLocationDialog open={open} target={{ contractId, assetId }} lastFixAt={lastFixAt} onClose={() => setOpen(false)} />
    </>
  );
}
