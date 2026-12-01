// ============================================================================
// On-device pictures (IMPLEMENT 2026-12-01 wallpaper_fund_promise_config_528,
// nnf-mdm 528/529; older ground: 131 §10).
//
// ONE page for every kind of owner, drawn from v_mdm_wallpaper_slots (one row per
// owner × picture type, present even with no picture). owner_level decides who
// owns the pictures and which RPC adds one:
//   BRANCH  — operating companies (TPA, SBY): each branch its own set
//   COMPANY — a fund (MNT): one set used by every shop, new shops included
//   HOLDING — the system's pictures: SYSTEM_DEV replaces the file, nothing else
// Tabs, their order, the quota and every button come from the rows. Nothing here
// decides operating vs fund, or a button, from the role or the company type.
//
// The per-company "ภาพรอชำระ" switch (fn_company_promise_wallpaper_get/_set)
// always uses the signed-in user's company, never the owner picked on the page.
//
// The FE still owns the image work: crop to 1170×2532, optional text/phone burned
// in, JPEG ≤ 500 KB, raw base64 (see wallpaperImage.ts).
// ============================================================================

import { useState, useMemo, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge, Button, Select, Modal, Input, TextArea, Slider, Switch, ImageCropper, type ImageCropperRef,
} from 'tsp-form';
import { Image as ImageIcon, Star, Trash2, RefreshCw, Plus, Upload, Loader2, Info } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import {
  fetchWallpaperSlots, fetchWallpaperLibrary, createBranchWallpaper, createCompanyWallpaper,
  replaceBranchWallpaperImage, setBranchWallpaperDefault, retireBranchWallpaper,
  getCompanyPromiseWallpaper, setCompanyPromiseWallpaper, parseMdmError,
  type MdmWallpaperSlot, type MdmWallpaperLibraryRow,
} from '../inventory/mdm/mdmApi';
import {
  isAcceptedImage, renderCroppedWallpaper, loadImageFromBlob,
  WALLPAPER_ASPECT, TARGET_W, type ProcessedWallpaper,
} from '../inventory/mdm/wallpaperImage';
import { canOpenWallpaperPage } from './settingsNavItems';
import { OverflowTabs } from '../../components/OverflowTabs';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { DateTime } from '../../components/DateTime';
import { ActionDoneView } from '../contracts/ActionDoneView';

type TFn = ReturnType<typeof useTranslation>['t'];

/** Owner identity = owner_level + company_id + branch_id (WO §3.2 step 1). */
const ownerKey = (s: Pick<MdmWallpaperSlot, 'owner_level' | 'company_id' | 'branch_id'>) =>
  `${s.owner_level}:${s.company_id ?? ''}:${s.branch_id ?? ''}`;

interface Owner {
  key: string;
  first: MdmWallpaperSlot;
  slots: MdmWallpaperSlot[];
}

function ownerName(s: MdmWallpaperSlot, t: TFn): string {
  if (s.owner_level === 'BRANCH') return s.branch_name ?? `#${s.branch_id}`;
  if (s.owner_level === 'COMPANY') return t('branchWallpaper.ownerFund', { name: s.company_name ?? '' });
  return t('branchWallpaper.ownerSystem');
}
function ownerHeading(s: MdmWallpaperSlot, t: TFn): string {
  if (s.owner_level === 'BRANCH') return t('branchWallpaper.headingBranch', { name: s.branch_name ?? '' });
  if (s.owner_level === 'COMPANY') return t('branchWallpaper.headingFund', { name: s.company_name ?? '' });
  return t('branchWallpaper.ownerSystem');
}
const purposeLabel = (p: string, t: TFn) => t(`branchWallpaper.purpose.${p}`, { defaultValue: p });
const categoryLabel = (c: string, t: TFn) => t(`branchWallpaper.category.${c}`, { defaultValue: c });

/** "No picture yet" sentence, worded for the owner (WO §3.2 step 6). */
function emptyText(slot: MdmWallpaperSlot, t: TFn): string {
  const who = slot.owner_level === 'COMPANY' ? 'COMPANY' : 'BRANCH';
  const what = slot.purpose === 'DUNNING' || slot.purpose === 'PROMISE' ? slot.purpose : 'OTHER';
  return t(`branchWallpaper.empty.${who}_${what}`);
}

const slotsKey = (userId: number | undefined, holdingId: number | null | undefined) =>
  ['mdm-wallpaper-slots', userId ?? null, holdingId ?? null];
const libraryKey = (userId: number | undefined, s: MdmWallpaperSlot) =>
  ['mdm-wallpaper-library', userId ?? null, s.holding_id, s.owner_level, s.company_id, s.branch_id, s.purpose];

type SelectOption = { value: string; label: string } | { type: 'group'; label: string };

export function BranchWallpaperPage() {
  const { t } = useTranslation();
  const { user, can, isDealPartner } = useAuth();
  const canOpen = canOpenWallpaperPage(can, isDealPartner);
  const holdingMissing = user?.role_code === 'SYSTEM_DEV' && user.holding_id == null;

  const { data: slots = [], isLoading, isError, error: slotsError } = useQuery({
    queryKey: slotsKey(user?.user_id, user?.holding_id),
    queryFn: fetchWallpaperSlots,
    enabled: canOpen && !holdingMissing,
  });

  const owners = useMemo<Owner[]>(() => {
    const map = new Map<string, Owner>();
    for (const s of slots) {
      const k = ownerKey(s);
      const o = map.get(k);
      if (o) o.slots.push(s); else map.set(k, { key: k, first: s, slots: [s] });
    }
    for (const o of map.values()) {
      o.slots.sort((a, b) => a.category_sort - b.category_sort || a.purpose_sort - b.purpose_sort);
    }
    return [...map.values()];
  }, [slots]);

  const [picked, setPicked] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<string | null>(null);
  // One owner → no picker; it opens straight away. Several → nothing chosen yet.
  const selectedKey = owners.length === 1 ? owners[0].key : (owners.some(o => o.key === picked) ? picked : null);
  const owner = owners.find(o => o.key === selectedKey) ?? null;
  const activeSlot = owner ? (owner.slots.find(s => s.purpose === purpose) ?? owner.slots[0]) : null;

  // Owners grouped by company when there are several companies (SYSTEM_DEV).
  const ownerOptions = useMemo<SelectOption[]>(() => {
    const companies = new Set(owners.filter(o => o.first.owner_level === 'BRANCH').map(o => o.first.company_id));
    if (companies.size <= 1) return owners.map(o => ({ value: o.key, label: ownerName(o.first, t) }));
    const out: SelectOption[] = [];
    let lastGroup: string | null = null;
    for (const o of owners) {
      const group = o.first.owner_level === 'BRANCH' ? (o.first.company_name ?? '') : '';
      if (group && group !== lastGroup) out.push({ type: 'group', label: group });
      lastGroup = group || lastGroup;
      out.push({ value: o.key, label: ownerName(o.first, t) });
    }
    return out;
  }, [owners, t]);

  // The switch is the signed-in user's company, whatever owner or tab is open. It
  // sits at the top and is ALWAYS shown (Ton 12-01): it says what the company still
  // lacks (branches with no ภาพรอชำระ), which matters on every tab. Never toggled
  // per tab — appearing on one tab only pushed the tab row down on every switch.
  const switchCard = user?.company_id != null ? (
    <PromiseSwitchCard
      companyId={user.company_id}
      slots={slots}
      onAddFor={(slot) => { setPicked(ownerKey(slot)); setPurpose(slot.purpose); }}
    />
  ) : null;

  if (!canOpen) {
    return (
      <div className="page-content max-w-3xl">
        <h1 className="heading-2 mb-4">{t('branchWallpaper.title')}</h1>
        <div className="alert alert-warning"><span>{t('branchWallpaper.noAccess')}</span></div>
      </div>
    );
  }

  return (
    <div className="page-content max-w-3xl">
      <h1 className="heading-2 mb-2">{t('branchWallpaper.title')}</h1>
      <p className="text-sm text-subtle mb-4">{t('branchWallpaper.intro')}</p>

      {holdingMissing ? (
        <div className="text-sm text-subtler py-8 text-center">{t('branchWallpaper.pickHolding')}</div>
      ) : isLoading ? (
        <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-subtler" /></div>
      ) : isError ? (
        <div className="alert alert-danger"><span>{parseMdmError(slotsError, t).message}</span></div>
      ) : owners.length === 0 ? (
        <div className="text-sm text-subtler py-8 text-center">{t('branchWallpaper.noOwners')}</div>
      ) : (
        <>
          {switchCard && <div className="mb-4">{switchCard}</div>}

          {owners.length > 1 && (
            <div className="mb-4" style={{ maxWidth: '22rem' }}>
              <label className="form-label">{t('branchWallpaper.owner')}</label>
              <Select
                value={selectedKey}
                onChange={(v) => { setPicked((v as string) ?? null); setPurpose(null); }}
                options={ownerOptions}
                placeholder={t('branchWallpaper.ownerPlaceholder')}
                size="sm"
                showChevron
              />
            </div>
          )}

          {!owner ? (
            <div className="text-sm text-subtler py-8 text-center">{t('branchWallpaper.pickOwner')}</div>
          ) : activeSlot && (
            <OwnerPanel owner={owner} active={activeSlot} onPurpose={setPurpose} />
          )}
        </>
      )}
    </div>
  );
}

// ── One owner: heading, category, tabs, the open tab ─────────────────────────

function OwnerPanel({ owner, active, onPurpose }: {
  owner: Owner;
  active: MdmWallpaperSlot;
  onPurpose: (p: string) => void;
}) {
  const { t } = useTranslation();
  const purposes = owner.slots.map(s => s.purpose);
  const heading = ownerHeading(owner.first, t);
  const category = categoryLabel(active.category, t);
  return (
    <div className="flex flex-col gap-3" data-testid="wallpaper-owner">
      <div>
        <h2 className="text-base font-semibold">{heading}</h2>
        {/* The system's category reads the same as its heading — say it once. */}
        {category !== heading && <div className="text-xs text-subtle mt-0.5">{category}</div>}
      </div>
      <OverflowTabs
        tabs={purposes}
        activeTab={active.purpose}
        onTabChange={onPurpose}
        renderLabel={(p) => {
          const s = owner.slots.find(x => x.purpose === p)!;
          return <span>{purposeLabel(p, t)} <span className="text-subtle tabular-nums">{s.used_images}/{s.max_images}</span></span>;
        }}
      />
      <SlotBody slot={active} />
    </div>
  );
}

function SlotBody({ slot }: { slot: MdmWallpaperSlot }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isSystem = slot.owner_level === 'HOLDING';

  const { data: images = [], isLoading } = useQuery({
    queryKey: libraryKey(user?.user_id, slot),
    queryFn: () => fetchWallpaperLibrary(slot),
  });

  const [uploadOpen, setUploadOpen] = useState(false);
  const [replaceTarget, setReplaceTarget] = useState<MdmWallpaperLibraryRow | null>(null);
  const [retireTarget, setRetireTarget] = useState<MdmWallpaperLibraryRow | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');

  /** After any change: the slots (counts, defaults), this tab's pictures, the
   *  switch card, and every device page's picture list (WO §3.5). */
  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['mdm-wallpaper-slots'] });
    queryClient.invalidateQueries({ queryKey: ['mdm-wallpaper-library'] });
    queryClient.invalidateQueries({ queryKey: ['company-promise-wallpaper'] });
    queryClient.invalidateQueries({ queryKey: ['mdm-usable-wallpapers'] });
  };
  const onActionError = (e: unknown) => {
    const p = parseMdmError(e, t);
    setError(p.message);
    const up = p.code.toUpperCase();
    if (up === 'MDM.WALLPAPER.NOT_FOUND' || up === 'MDM.WALLPAPER.BRANCH_LIMIT_REACHED') refreshAll();
  };

  const run = async (id: number, fn: () => Promise<unknown>) => {
    setBusyId(id); setError('');
    try { await fn(); refreshAll(); } catch (e) { onActionError(e); } finally { setBusyId(null); }
  };

  // Add button (WO §3.2 step 3): none for the system or without rights; enabled
  // with room left; otherwise shown, disabled, with the quota sentence.
  const showAdd = !isSystem && slot.can_manage;

  return (
    <div className="flex flex-col gap-3" data-testid="wallpaper-slot" data-purpose={slot.purpose}>
      {!slot.engine_live && (
        <div className="alert alert-warning" data-testid="wallpaper-engine-off"><Info size={16} /><span>{t('branchWallpaper.engineNotLive')}</span></div>
      )}
      {error && <div className="alert alert-danger" role="alert"><span>{error}</span></div>}

      {isLoading ? (
        <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-subtler" /></div>
      ) : images.length === 0 ? (
        <div className="text-sm text-subtle py-2" data-testid="wallpaper-empty">{emptyText(slot, t)}</div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          {images.map(w => (
            <WallpaperCard
              key={w.id}
              wallpaper={w}
              isSystem={isSystem}
              busy={busyId === w.id}
              onSetDefault={() => run(w.id, () => setBranchWallpaperDefault(w.id))}
              onReplace={() => { setReplaceTarget(w); setError(''); }}
              onRetire={() => setRetireTarget(w)}
            />
          ))}
        </div>
      )}

      {showAdd && (
        <div className="flex items-center gap-3 flex-wrap">
          <Button size="sm" variant="outline" startIcon={<Plus />} disabled={!slot.can_add}
            onClick={() => { setUploadOpen(true); setError(''); }} data-testid="wallpaper-add">
            {t('branchWallpaper.addImage')}
          </Button>
          <span className="text-xs text-subtler">
            {slot.can_add
              ? t('branchWallpaper.slotHint', { used: slot.used_images, max: slot.max_images })
              : t('branchWallpaper.atLimit', { max: slot.max_images })}
          </span>
        </div>
      )}

      <ConfirmDialog
        open={retireTarget != null}
        onClose={() => setRetireTarget(null)}
        onConfirm={() => {
          const w = retireTarget;
          setRetireTarget(null);
          if (w) void run(w.id, () => retireBranchWallpaper(w.id));
        }}
        message={t('branchWallpaper.retireConfirm', { label: retireTarget?.label ?? '' })}
        confirmLabel={t('branchWallpaper.retire')}
      />

      <WallpaperUploadModal
        open={uploadOpen}
        mode="create"
        title={t('branchWallpaper.addTitle', { purpose: purposeLabel(slot.purpose, t) })}
        onClose={() => setUploadOpen(false)}
        onDone={refreshAll}
        onFailed={onActionError}
        onSubmit={async ({ label, where, processed }) => {
          const base = { p_label: label, p_image_b64: processed.imageB64, p_thumb_b64: processed.thumbB64, p_where: where, p_purpose: slot.purpose };
          if (slot.owner_level === 'COMPANY') await createCompanyWallpaper({ ...base, p_company_id: slot.company_id! });
          else await createBranchWallpaper({ ...base, p_branch_id: slot.branch_id! });
        }}
      />

      <WallpaperUploadModal
        open={replaceTarget != null}
        mode="replace"
        title={t('branchWallpaper.replaceTitle')}
        existing={replaceTarget}
        systemNote={isSystem ? t('branchWallpaper.systemReplaceNote', { holding: user?.holding_name ?? '' }) : null}
        onClose={() => setReplaceTarget(null)}
        onDone={refreshAll}
        onFailed={onActionError}
        onSubmit={async ({ processed }) => {
          await replaceBranchWallpaperImage({
            p_wallpaper_asset_id: replaceTarget!.id,
            p_image_b64: processed.imageB64,
            p_thumb_b64: processed.thumbB64,
          });
        }}
      />
    </div>
  );
}

function WallpaperCard({ wallpaper, isSystem, busy, onSetDefault, onReplace, onRetire }: {
  wallpaper: MdmWallpaperLibraryRow;
  isSystem: boolean;
  busy: boolean;
  onSetDefault: () => void;
  onReplace: () => void;
  onRetire: () => void;
}) {
  const { t } = useTranslation();
  const manage = wallpaper.can_manage;
  return (
    <div className={`relative rounded-md border overflow-hidden flex flex-col ${wallpaper.is_default ? 'border-primary' : 'border-line'}`}
      data-testid="wallpaper-card">
      <div className="relative aspect-[9/16] bg-surface">
        {wallpaper.thumb_b64 ? (
          <img src={`data:image/jpeg;base64,${wallpaper.thumb_b64}`} alt={wallpaper.label} className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center"><ImageIcon size={26} className="text-subtler" /></div>
        )}
        {wallpaper.is_default && !isSystem && (
          <Badge size="xs" color="primary" startIcon={<Star className="fill-current" />} className="absolute top-1.5 left-1.5">
            {t('branchWallpaper.default')}
          </Badge>
        )}
        {busy && <div className="absolute inset-0 bg-black/40 flex items-center justify-center"><Loader2 size={18} className="animate-spin text-white" /></div>}
      </div>
      <div className="p-2 flex flex-col gap-1.5">
        <div className="text-xs font-medium truncate">{wallpaper.label}</div>
        {manage && (
          <div className="flex items-center gap-1">
            {!isSystem && !wallpaper.is_default && (
              <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<Star size={14} />} onClick={onSetDefault} disabled={busy} aria-label={t('branchWallpaper.setDefault')} />
            )}
            <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<RefreshCw size={14} />} onClick={onReplace} disabled={busy} aria-label={t('branchWallpaper.replace')} />
            {!isSystem && (
              <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<Trash2 size={14} className="text-danger-fg" />} onClick={onRetire} disabled={busy} aria-label={t('branchWallpaper.retire')} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── The company's "ภาพรอชำระ" switch (WO §4) ─────────────────────────────────

function PromiseSwitchCard({ companyId, slots, onAddFor }: {
  companyId: number;
  slots: MdmWallpaperSlot[];
  onAddFor: (slot: MdmWallpaperSlot) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const key = ['company-promise-wallpaper', companyId];
  const { data, isLoading, isError, error: loadError } = useQuery({
    queryKey: key,
    queryFn: () => getCompanyPromiseWallpaper(companyId),
  });
  const [confirm, setConfirm] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);

  if (isLoading) return <div className="rounded-md border border-line p-4 flex justify-center"><Loader2 size={18} className="animate-spin text-subtler" /></div>;
  if (isError || !data) {
    return <div className="alert alert-danger"><span>{parseMdmError(loadError, t).message}</span></div>;
  }

  const missing = data.shops.filter(s => !s.has_image);
  const promiseSlot = (pred: (s: MdmWallpaperSlot) => boolean) =>
    slots.find(s => s.purpose === 'PROMISE' && s.can_add && pred(s)) ?? null;
  const fundSlot = data.image_owner_level === 'COMPANY' ? promiseSlot(s => s.owner_level === 'COMPANY' && s.company_id === companyId) : null;

  const apply = async (enabled: boolean) => {
    setSaving(true); setError('');
    try {
      await setCompanyPromiseWallpaper(companyId, enabled);
      setConfirm(null);
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (e) {
      setConfirm(null);
      setError(parseMdmError(e, t).message);
    } finally {
      setSaving(false);
    }
  };

  const warning = missing.length === 0 ? null
    : data.image_owner_level === 'COMPANY' ? t('branchWallpaper.switch.missingFund')
    : t('branchWallpaper.switch.missingBranches');

  return (
    <div className="rounded-md border border-line p-4 flex flex-col gap-3" data-testid="promise-switch-card">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{data.company_name}</div>
          <div className="text-sm text-subtle">{t('branchWallpaper.switch.title')}</div>
        </div>
        <Switch
          checked={data.enabled}
          disabled={!data.can_change || saving}
          onChange={(e) => setConfirm(e.target.checked)}
          aria-label={t('branchWallpaper.switch.title')}
          data-testid="promise-switch"
        />
      </div>

      <div className="text-sm">
        {data.enabled ? t('branchWallpaper.switch.on') : t('branchWallpaper.switch.off')}
        {!data.can_change && <span className="text-subtle"> · {t('branchWallpaper.switch.readOnly')}</span>}
      </div>

      {!data.engine_live && (
        <div className="alert alert-warning" data-testid="promise-engine-off"><Info size={16} /><span>{t('branchWallpaper.switch.engineNotLive')}</span></div>
      )}

      {warning && (
        <div className="alert alert-warning flex-col items-start" data-testid="promise-missing">
          <span>{warning}</span>
          {data.image_owner_level === 'BRANCH' ? (
            <ul className="mt-1 flex flex-col gap-1 w-full">
              {missing.map(s => {
                const slot = promiseSlot(x => x.owner_level === 'BRANCH' && x.branch_id === s.branch_id);
                return (
                  <li key={s.branch_id} className="flex items-center gap-2 flex-wrap">
                    <span>{s.branch_name}</span>
                    {slot && (
                      <Button size="xs" variant="outline" onClick={() => onAddFor(slot)}>{t('branchWallpaper.switch.addHere')}</Button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : fundSlot && (
            <Button size="xs" variant="outline" className="mt-1" onClick={() => onAddFor(fundSlot)}>{t('branchWallpaper.switch.addHere')}</Button>
          )}
        </div>
      )}
      {data.shops.length === 0 && <div className="text-sm text-subtle">{t('branchWallpaper.switch.noShops')}</div>}

      {error && <div className="alert alert-danger" role="alert"><span>{error}</span></div>}

      {data.history.length > 0 && (
        <div className="text-xs">
          <button type="button" className="text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer"
            onClick={() => setHistoryOpen(o => !o)}>
            {t('branchWallpaper.switch.history', { count: data.history.length })}
          </button>
          {historyOpen && (
            <ul className="mt-2 flex flex-col gap-1 text-subtle">
              {data.history.map((h, i) => (
                <li key={i}>
                  {h.enabled ? t('branchWallpaper.switch.turnedOn') : t('branchWallpaper.switch.turnedOff')}
                  {' · '}<DateTime value={h.changed_at} showTime />
                  {h.changed_by?.username && <> · {h.changed_by.username}</>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => { if (!saving) setConfirm(null); }}
        onConfirm={() => { if (confirm !== null) void apply(confirm); }}
        title={confirm ? t('branchWallpaper.switch.confirmOnTitle') : t('branchWallpaper.switch.confirmOffTitle')}
        message={[
          t('branchWallpaper.switch.confirmCompany', { name: data.company_name ?? '' }),
          confirm && !data.engine_live ? t('branchWallpaper.switch.engineNotLive') : null,
          confirm && warning ? warning : null,
        ].filter(Boolean).join(' ')}
        confirmLabel={confirm ? t('branchWallpaper.switch.turnOn') : t('branchWallpaper.switch.turnOff')}
        color="primary"
        pending={saving}
      />
    </div>
  );
}

// ── Add / replace window ─────────────────────────────────────────────────────

const CROP_VIEWPORT_W = 220; // px on-screen; keeps the 19.5:9 frame a sane height

function WallpaperUploadModal({ open, mode, title, existing, systemNote, onClose, onSubmit, onDone, onFailed }: {
  open: boolean;
  mode: 'create' | 'replace';
  title: string;
  existing?: MdmWallpaperLibraryRow | null;
  /** The system picture's warning (who it reaches, from when). */
  systemNote?: string | null;
  onClose: () => void;
  onSubmit: (v: { label: string; where: number; processed: ProcessedWallpaper }) => Promise<void>;
  /** Refresh after a save — the window stays on its done step. */
  onDone: () => void;
  /** The page-level reaction to a refusal (reload on NOT_FOUND / quota). */
  onFailed: (e: unknown) => void;
}) {
  const { t } = useTranslation();
  const cropperRef = useRef<ImageCropperRef>(null);
  const [view, setView] = useState<'form' | 'done'>('form');
  const [label, setLabel] = useState('');
  const [message, setMessage] = useState('');
  const [phone, setPhone] = useState('');
  const [where, setWhere] = useState('3'); // both screens by default
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState('');
  const [zoom, setZoom] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // The picture being replaced outlives `open` (the parent clears it on close).
  const shown = useRef(existing ?? null);
  if (existing) shown.current = existing;

  // Reset on open. Text and phone start empty: owner pictures usually carry them.
  useEffect(() => {
    if (open) {
      setView('form'); setLabel(''); setMessage(''); setPhone(''); setWhere('3');
      setFile(null); setFileName(''); setZoom(1); setSaving(false); setError(''); setConfirmDiscard(false);
    }
  }, [open]);

  const dirty = view === 'form' && (!!file || label.trim() !== '' || message.trim() !== '' || phone.trim() !== '');
  const handleClose = () => {
    if (saving) return;
    if (dirty) setConfirmDiscard(true); else onClose();
  };

  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (!isAcceptedImage(f)) { setError(t('branchWallpaper.err.image_not_png_or_jpeg')); return; }
    setError('');
    setFileName(f.name);
    setFile(f);
  };

  const minZoomPct = Math.round((cropperRef.current?.minZoom ?? 1) * 100);
  const maxZoomPct = Math.round((cropperRef.current?.maxZoom ?? 4) * 100);
  const canSubmit = !saving && !!file && (mode === 'replace' || label.trim().length > 0);

  // Crop → decode the cropped JPEG → burn overlay + size-cap → submit. The file
  // and the name stay on a failure, ready to try again.
  const submit = () => {
    if (!file || !cropperRef.current) return;
    setSaving(true); setError('');
    cropperRef.current.crop(async (blob) => {
      try {
        const cropped = await loadImageFromBlob(blob);
        const processed = renderCroppedWallpaper(cropped, { message, phone });
        await onSubmit({ label: label.trim(), where: Number(where), processed });
        setView('done');
        onDone();
      } catch (e) {
        if (e instanceof ApiError) { setError(parseMdmError(e, t).message); onFailed(e); }
        else setError(t(`branchWallpaper.err.${(e as Error).message}`, { defaultValue: t('branchWallpaper.err.generic') }));
      } finally {
        setSaving(false);
      }
    });
  };

  const note = systemNote ?? t('branchWallpaper.replaceNote');

  return (
    <Modal open={open} onClose={handleClose} maxWidth="40rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{view === 'done' ? (mode === 'create' ? t('branchWallpaper.added') : t('branchWallpaper.replaced')) : title}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>

        {view === 'form' && (
          <>
            <div className="modal-content min-w-0">
              {mode === 'replace' && shown.current && (
                <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line text-sm flex items-center gap-3">
                  {shown.current.thumb_b64 && (
                    <img src={`data:image/jpeg;base64,${shown.current.thumb_b64}`} alt="" className="w-10 h-20 object-cover rounded" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{shown.current.label}</div>
                    <div className="text-xs text-subtle">{note}</div>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-3">
                  {mode === 'create' && (
                    <div className="flex flex-col">
                      <label className="form-label">{t('branchWallpaper.label')} *</label>
                      <Input value={label} onChange={(e) => setLabel(e.target.value)} size="sm" className="w-full" placeholder={t('branchWallpaper.labelPlaceholder')} />
                    </div>
                  )}
                  <div className="flex flex-col">
                    <label className="form-label">{t('branchWallpaper.file')} *</label>
                    <label className="flex items-center gap-2 px-3 py-2 rounded-md border border-line cursor-pointer hover:bg-surface-hover text-sm">
                      <Upload size={15} className="text-subtle" />
                      <span className="truncate">{fileName || t('branchWallpaper.choose')}</span>
                      <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
                    </label>
                    <span className="text-xs text-subtler mt-1">{t('branchWallpaper.fileHint')}</span>
                  </div>
                  <div className="flex flex-col">
                    <label className="form-label">{t('branchWallpaper.overlayMessage')}</label>
                    <TextArea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} className="w-full" placeholder={t('branchWallpaper.overlayMessagePlaceholder')} />
                  </div>
                  <div className="flex flex-col">
                    <label className="form-label">{t('branchWallpaper.overlayPhone')}</label>
                    <Input value={phone} onChange={(e) => setPhone(e.target.value)} size="sm" className="w-full" placeholder={t('branchWallpaper.overlayPhonePlaceholder')} />
                    <span className="text-xs text-subtler mt-1">{t('branchWallpaper.overlayHint')}</span>
                  </div>
                  {mode === 'create' && (
                    <div className="flex flex-col">
                      <label className="form-label">{t('branchWallpaper.where')}</label>
                      <Select
                        value={where}
                        onChange={(v) => setWhere(v as string)}
                        options={[
                          { value: '1', label: t('branchWallpaper.whereLock') },
                          { value: '2', label: t('branchWallpaper.whereHome') },
                          { value: '3', label: t('branchWallpaper.whereBoth') },
                        ]}
                        size="sm"
                        searchable={false}
                        showChevron
                      />
                    </div>
                  )}
                </div>

                {/* 19.5:9 crop frame + a preview of the text layer (burned in on save). */}
                <div className="flex flex-col items-center">
                  <label className="form-label self-start">{t('branchWallpaper.crop')}</label>
                  {file ? (
                    <>
                      <div className="relative" style={{ width: CROP_VIEWPORT_W }}>
                        <ImageCropper
                          ref={cropperRef}
                          src={file}
                          aspectRatio={WALLPAPER_ASPECT}
                          outputType="image/jpeg"
                          outputWidth={TARGET_W}
                          viewportWidth={CROP_VIEWPORT_W}
                          onZoomChange={(z) => setZoom(z)}
                        />
                        {(message.trim() || phone.trim()) && (
                          <div className="absolute inset-x-0 bottom-0 pointer-events-none p-2 text-center"
                            style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.72), rgba(0,0,0,0))' }}>
                            {message.trim() && <div className="text-white text-[11px] leading-snug font-medium break-words">{message}</div>}
                            {phone.trim() && <div className="text-white text-xs font-bold mt-0.5">{phone}</div>}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 w-full mt-2" style={{ maxWidth: CROP_VIEWPORT_W }}>
                        <span className="text-xs text-subtle">{t('branchWallpaper.zoom')}</span>
                        <Slider min={minZoomPct} max={maxZoomPct} step={1} value={Math.round(zoom * 100)}
                          onChange={(v) => cropperRef.current?.setZoom(v / 100)} />
                      </div>
                      <span className="text-xs text-subtler mt-1 text-center">{t('branchWallpaper.cropHint')}</span>
                    </>
                  ) : (
                    <div className="rounded-md border border-line bg-surface flex items-center justify-center text-xs text-subtler text-center px-4"
                      style={{ width: CROP_VIEWPORT_W, aspectRatio: `${WALLPAPER_ASPECT}` }}>
                      {t('branchWallpaper.previewEmpty')}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button color="primary" onClick={submit} disabled={!canSubmit}>
                {saving ? t('common.saving') : mode === 'create' ? t('branchWallpaper.save') : t('branchWallpaper.replaceSave')}
              </Button>
            </div>
          </>
        )}

        {view === 'done' && (
          <ActionDoneView
            headline={mode === 'create' ? t('branchWallpaper.added') : t('branchWallpaper.replaced')}
            contractCode={mode === 'create' ? label.trim() : (shown.current?.label ?? '')}
            extras={mode === 'replace' ? <div className="text-sm text-subtle">{note}</div> : undefined}
            onClose={onClose}
          />
        )}
      </div>

      <Modal open={confirmDiscard} onClose={() => setConfirmDiscard(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmDiscard(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={() => { setConfirmDiscard(false); onClose(); }}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </Modal>
  );
}
