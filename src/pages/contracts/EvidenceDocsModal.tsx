// เอกสารประกอบแจ้งความ (UI_SUMMARY/169) — two photo documents a shop takes to
// the police besides the contract itself:
//   · RENTAL — รูปภาพหลักฐานประกอบการเช่า (photos taken at signing / handover)
//   · ASSET  — รูปภาพหลักฐานลักษณะของทรัพย์ (photos of the device + IMEI table)
//
// The photo pile comes from fn_contract_evidence_media only — never filtered or
// sorted into documents here. Each document starts with the photos the DB
// suggests for it (suggested_kind matches, not a duplicate); general
// attachments (suggested_kind null) start unticked and the staff ticks them.
// The choice is never remembered: every open starts from the defaults again.
// be-media renders the PDF; the order of media_ids is the order in the PDF, and
// we send them in the list's own order.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Modal, Button, Checkbox, Badge } from 'tsp-form';
import { Loader2, ImageOff, ZoomIn, FileText, ArrowLeft, Download, XCircle, Images } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { beMediaEvidencePdf, openPdfInNewTab, BeMediaError, type EvidenceKind } from '../../lib/beMedia';
import { useMediaUrl } from '../../hooks/useMediaUrl';
import { DateTime } from '../../components/DateTime';
import { OverflowTabs } from '../../components/OverflowTabs';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { MediaLightboxKeyGallery } from '../../components/MediaLightbox';
import { PdfCanvasViewer } from '../../components/PdfCanvasViewer';
import { middleClick } from '../../lib/middleClick';

interface EvidenceItem {
  media_id: number;
  entity_type: string;
  usage_type: string;
  suggested_kind: EvidenceKind | null;
  recorded_at: string | null;
  recorded_by: number | null;
  storage_path: string | null;
  variants: { sm?: string; md?: string; lg?: string } | null;
  duplicate_of: number | null;
}

interface EvidenceMedia {
  contract_id: number;
  contract_code_display: string | null;
  asset_id: number | null;
  max_per_document: number;
  items: EvidenceItem[];
}

const KINDS: readonly EvidenceKind[] = ['RENTAL', 'ASSET'];

function thumbKey(m: EvidenceItem): string | null {
  return m.variants?.sm ?? m.storage_path ?? null;
}
function fullKey(m: EvidenceItem): string | null {
  return m.variants?.lg ?? m.variants?.md ?? m.storage_path ?? m.variants?.sm ?? null;
}

function defaultSelection(items: EvidenceItem[]): Record<EvidenceKind, Set<number>> {
  const pick = (kind: EvidenceKind) =>
    new Set(items.filter(i => i.suggested_kind === kind && i.duplicate_of == null).map(i => i.media_id));
  return { RENTAL: pick('RENTAL'), ASSET: pick('ASSET') };
}

export function EvidenceDocsModal({
  open,
  onClose,
  contractId,
  contractCode,
}: {
  open: boolean;
  onClose: () => void;
  contractId: number;
  contractCode: string | null;
}) {
  const { t } = useTranslation();
  // A new number per open: the list is fetched fresh and the ticks start over.
  const [session, setSession] = useState(0);
  const [kind, setKind] = useState<EvidenceKind>('RENTAL');
  const [selected, setSelected] = useState<Record<EvidenceKind, Set<number>> | null>(null);
  const [view, setView] = useState<'pick' | 'pdf'>('pick');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfKind, setPdfKind] = useState<EvidenceKind>('RENTAL');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomIndex, setZoomIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setSession(s => s + 1);
    setKind('RENTAL');
    setSelected(null);
    setView('pick');
    setError(null);
    setZoomIndex(null);
  }, [open]);

  // The PDF's object URL lives until it is replaced or the window closes.
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  useEffect(() => { if (!open) setPdfUrl(null); }, [open]);

  const mediaQuery = useQuery({
    queryKey: ['contract-evidence-media', contractId, session],
    queryFn: () => apiClient.rpc<EvidenceMedia>('fn_contract_evidence_media', { p_contract_id: contractId }),
    enabled: open && session > 0,
    staleTime: 0,
    gcTime: 0,
  });
  const data = mediaQuery.data;
  const items = useMemo(() => data?.items ?? [], [data]);
  const max = data?.max_per_document ?? 40;

  // Seed the ticks once per fetched list (a refetch after a deleted photo seeds again).
  useEffect(() => {
    if (data && selected == null) setSelected(defaultSelection(data.items));
  }, [data, selected]);

  const current = selected?.[kind] ?? new Set<number>();
  const count = (k: EvidenceKind) => selected?.[k].size ?? 0;

  const toggle = (id: number) => {
    setError(null);
    setSelected(prev => {
      if (!prev) return prev;
      const next = new Set(prev[kind]);
      if (next.has(id)) next.delete(id); else next.add(id);
      return { ...prev, [kind]: next };
    });
  };
  const setMany = (ids: number[], on: boolean) => {
    setError(null);
    setSelected(prev => {
      if (!prev) return prev;
      const next = new Set(prev[kind]);
      for (const id of ids) { if (on) next.add(id); else next.delete(id); }
      return { ...prev, [kind]: next };
    });
  };

  // Three blocks on each tab, by what the DB says the photo is: this
  // document's photos, general attachments, the other document's photos.
  // Every photo stays pickable for either document.
  const sections = useMemo(() => {
    const other: EvidenceKind = kind === 'RENTAL' ? 'ASSET' : 'RENTAL';
    return [
      { id: 'own', title: t(`evidenceDocs.section_own_${kind}`), rows: items.filter(i => i.suggested_kind === kind) },
      { id: 'attachment', title: t('evidenceDocs.section_attachment'), hint: t('evidenceDocs.section_attachment_hint'), rows: items.filter(i => i.suggested_kind == null) },
      { id: 'other', title: t(`evidenceDocs.section_other_${other}`), rows: items.filter(i => i.suggested_kind === other) },
    ].filter(s => s.rows.length > 0);
  }, [items, kind, t]);

  const zoomKeys = useMemo(() => items.map(fullKey).filter((k): k is string => !!k), [items]);
  const zoomAt = (m: EvidenceItem) => {
    const key = fullKey(m);
    const idx = key ? zoomKeys.indexOf(key) : -1;
    if (idx >= 0) setZoomIndex(idx);
  };

  const tooMany = current.size > max;
  const canCreate = !!selected && current.size > 0 && !tooMany && !generating;

  const create = async (newTab: boolean) => {
    if (!canCreate) return;
    // Sent in the list's own order — that is the order in the PDF.
    const mediaIds = items.filter(i => current.has(i.media_id)).map(i => i.media_id);
    // ctrl/cmd or middle click → a new tab; blocked or failed → in place, where
    // the error can be shown.
    if (newTab && await openPdfInNewTab(() => beMediaEvidencePdf(contractId, kind, mediaIds))) return;
    setGenerating(true);
    setError(null);
    try {
      const blob = await beMediaEvidencePdf(contractId, kind, mediaIds);
      setPdfUrl(URL.createObjectURL(blob));
      setPdfKind(kind);
      setView('pdf');
    } catch (err) {
      if (err instanceof BeMediaError) {
        if (err.code === 'SALE.VALIDATION.EVIDENCE_MEDIA_NOT_IN_CONTRACT') {
          // A photo was deleted while the window was open: load the list again.
          setSelected(null);
          setSession(s => s + 1);
        }
        setError(t(err.code, {
          ns: 'apiErrors',
          defaultValue: t('evidenceDocs.createFailed'),
          max: err.params?.max ?? max,
        }));
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setGenerating(false);
    }
  };

  const download = () => {
    if (!pdfUrl) return;
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = `${data?.contract_code_display ?? contractCode ?? 'contract'}-evidence-${pdfKind.toLowerCase()}.pdf`;
    a.click();
  };

  const listError = mediaQuery.error
    ? (mediaQuery.error instanceof ApiError ? translateApiError(mediaQuery.error, t) : '') || String(mediaQuery.error)
    : null;
  const code = data?.contract_code_display ?? contractCode;
  const isPdf = view === 'pdf' && !!pdfUrl;

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="100%"
      maxWidth={isPdf ? '100vw' : '60rem'}
      height={isPdf ? '100dvh' : undefined}
      maxHeight={isPdf ? '100dvh' : '92dvh'}
      ariaLabel={t('evidenceDocs.title')}
    >
      <div className="modal-header">
        <h2 className="modal-title">
          {isPdf ? t(`evidenceDocs.kind_${pdfKind}`) : t('evidenceDocs.title')}
          {code && <span className="ml-2 text-sm font-normal text-subtle">{code}</span>}
        </h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>&times;</button>
      </div>

      {isPdf ? (
        <>
          <div className="modal-content" style={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
            <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
              <PdfCanvasViewer src={pdfUrl!} loadingText={t('common.loading')} />
            </div>
          </div>
          <div className="modal-footer">
            <Button variant="ghost" startIcon={<ArrowLeft size={16} />} onClick={() => setView('pick')} className="mr-auto">
              {t('evidenceDocs.backToPick')}
            </Button>
            <Button variant="outline" startIcon={<Download size={16} />} onClick={download}>
              {t('evidenceDocs.download')}
            </Button>
            <Button onClick={onClose}>{t('common.close')}</Button>
          </div>
        </>
      ) : (
        <>
          <OverflowTabs
            tabs={KINDS}
            activeTab={kind}
            onTabChange={(k) => { setKind(k); setError(null); }}
            renderLabel={(k) => (
              <span className="inline-flex items-center gap-1.5">
                {t(`evidenceDocs.kind_${k}`)}
                <Badge size="xs" color={count(k) > 0 ? 'primary' : 'secondary'} variant="outline">{count(k)}</Badge>
              </span>
            )}
          />

          <div className="modal-content flex flex-col gap-5">
            {(mediaQuery.isLoading || (data && !selected)) && (
              <div className="flex items-center justify-center py-10 text-subtle">
                <Loader2 size={18} className="animate-spin mr-2" />
                {t('common.loading')}
              </div>
            )}
            {listError && (
              <div className="alert alert-danger">
                <XCircle size={16} />
                <div className="alert-description">{listError}</div>
              </div>
            )}
            {data && selected && items.length === 0 && (
              <div className="py-10 flex flex-col items-center gap-2 text-subtle">
                <Images size={28} />
                <div>{t('evidenceDocs.noPhotos')}</div>
              </div>
            )}
            {data && selected && items.length > 0 && (
              <>
                <p className="text-sm text-subtle">{t(`evidenceDocs.hint_${kind}`)}</p>
                {sections.map(sec => {
                  const ids = sec.rows.map(r => r.media_id);
                  const allOn = ids.every(id => current.has(id));
                  return (
                    <section key={sec.id} className="flex flex-col gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-fg">{sec.title}</h3>
                        <span className="text-xs text-subtle">{t('evidenceDocs.photoCount', { count: sec.rows.length })}</span>
                        <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setMany(ids, !allOn)}>
                          {allOn ? t('evidenceDocs.untickAll') : t('evidenceDocs.tickAll')}
                        </Button>
                      </div>
                      {sec.hint && <p className="text-xs text-subtle -mt-1">{sec.hint}</p>}
                      <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]">
                        {sec.rows.map(m => (
                          <EvidenceTile
                            key={m.media_id}
                            item={m}
                            checked={current.has(m.media_id)}
                            onToggle={() => toggle(m.media_id)}
                            onZoom={() => zoomAt(m)}
                          />
                        ))}
                      </div>
                    </section>
                  );
                })}
              </>
            )}
          </div>

          <ModalErrorBand
            message={error ?? (tooMany ? t('evidenceDocs.tooMany', { max }) : null)}
            onDismiss={error ? () => setError(null) : undefined}
          />

          <div className="modal-footer">
            <span className="mr-auto text-sm text-subtle">
              {t('evidenceDocs.selectedCount', { count: current.size, max })}
            </span>
            <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
            <Button
              color="primary"
              startIcon={generating ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
              {...middleClick(() => create(true))}
              onClick={(e) => create(e.ctrlKey || e.metaKey)}
              disabled={!canCreate}
            >
              {generating ? t('evidenceDocs.creating') : t('evidenceDocs.create')}
            </Button>
          </div>
        </>
      )}

      <MediaLightboxKeyGallery
        open={zoomIndex != null}
        onClose={() => setZoomIndex(null)}
        mediaKeys={zoomKeys}
        index={zoomIndex ?? 0}
        onIndexChange={setZoomIndex}
      />
    </Modal>
  );
}

function EvidenceTile({ item, checked, onToggle, onZoom }: {
  item: EvidenceItem;
  checked: boolean;
  onToggle: () => void;
  onZoom: () => void;
}) {
  const { t } = useTranslation();
  const { url, loading } = useMediaUrl(thumbKey(item));
  return (
    <div className={`relative rounded-md overflow-hidden border bg-surface ${checked ? 'border-primary-fg ring-1 ring-primary' : 'border-line'}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={checked}
        className="block w-full aspect-square bg-surface-hover cursor-pointer"
      >
        {url ? (
          <img src={url} alt="" className={`w-full h-full object-cover ${checked ? '' : 'opacity-70'}`} loading="lazy" />
        ) : (
          <span className="w-full h-full flex items-center justify-center text-subtle">
            {loading ? <Loader2 size={18} className="animate-spin" /> : <ImageOff size={18} />}
          </span>
        )}
      </button>
      {/* tsp-form makes a checkbox's direct parent position:relative, so the
          corner placement sits one level up. */}
      <div className="absolute top-1.5 left-1.5">
        <div className="rounded bg-surface p-0.5 leading-none">
          <Checkbox checked={checked} onChange={onToggle} aria-label={t(`evidenceDocs.usage.${item.usage_type}`, { defaultValue: item.usage_type })} />
        </div>
      </div>
      <Button
        size="xs"
        variant="ghost"
        className="btn-icon-xs absolute top-1.5 right-1.5 bg-surface"
        startIcon={<ZoomIn size={14} />}
        onClick={onZoom}
        aria-label={t('evidenceDocs.zoom')}
      />
      <button type="button" onClick={onToggle} className="w-full text-left px-2 py-1.5 flex flex-col gap-0.5 cursor-pointer">
        <span className="text-xs font-medium text-fg leading-snug">
          {t(`evidenceDocs.usage.${item.usage_type}`, { defaultValue: item.usage_type })}
        </span>
        <span className="text-[11px] text-subtle"><DateTime value={item.recorded_at} /></span>
        {item.duplicate_of != null && (
          <span><Badge size="xs" color="warning">{t('evidenceDocs.duplicate')}</Badge></span>
        )}
      </button>
    </div>
  );
}
