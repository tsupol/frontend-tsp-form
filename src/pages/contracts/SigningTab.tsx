// Read-only signing tab for the contract detail panel.
//
// Data sources (per UI_SUMMARY/42b §3, UI_TEAM_NOTICE_SNAPSHOT_EVENT_DRIVEN_2026_06_12.md):
//   - api.v_contract_signing_visible  → UI default. Same columns as
//     v_contract_signing_history, with system auto-voids (voided_by=0 — emitted
//     by fn_bill_cancel / fn_contract_unbind_device / etc.) hidden.
//   - api.v_contract_signing_history  → full audit, including system auto-voids.
//     Surfaced via the "Show system events" toggle for audit/debug.
//   - api.v_contract_signing_party    → one row per party (LESSOR / LESSEE /
//     CO_LESSEE / WITNESS), with frozen identity + signed_at.
//
// Rendering model:
//   - One collapsible card per snapshot. Default expanded: newest COLLECTING.
//   - Collapsed view = single header line (status dot, version, reason, counts).
//   - Per-status action surface:
//       COLLECTING        → Void + per-party Sign
//       SEALED/SUPERSEDED → Print contract PDF
//       VOIDED            → no actions, void reason inline
//   - System-voided rows (voided_by=0) show a Bot icon for disambiguation.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Switch, Tooltip } from 'tsp-form';
import {
  Bot, CheckCircle2, ChevronDown, ChevronRight, Circle, Eraser, Eye, FileSignature, Info, PenLine,
  Printer, Smartphone, Trash2, XCircle, FileImage,
} from 'lucide-react';
import { EvidenceDocsModal } from './EvidenceDocsModal';
import { TerminationNotices } from './TerminationNotices';
import { AssetStatements } from './AssetStatements';
import { ContractSignQrModal } from './workspace/ContractSignQrModal';
import { useAuth } from '../../contexts/AuthContext';
import { WitnessSlotPicker } from './WitnessSlotPicker';
import type { BeMediaContractDoc } from '../../lib/beMedia';
import { apiClient } from '../../lib/api';
import { formatCid, formatTel } from '../../lib/format';
import { DateTime } from '../../components/DateTime';
import { InfoHint } from '../../components/InfoHint';
import { SigningVoidModal } from './SigningVoidModal';
import { SigningSignModal } from './SigningSignModal';
import { SigningDetailModal } from './SigningDetailModal';
import { ContractAttachments } from './ContractAttachments';
import { SigningClearLesseeModal, type ClearLesseePreview } from './SigningClearLesseeModal';

interface ClearTarget { preview: ClearLesseePreview; docLabel: string }

type SigningStatus = 'COLLECTING' | 'SEALED' | 'SUPERSEDED' | 'VOIDED';
type SigningCategory = 'CONTRACT' | 'AMENDMENT' | 'RECEIPT' | null;
type PartyRole = 'LESSOR' | 'LESSEE' | 'OUTGOING_LESSEE' | 'CO_LESSEE' | 'WITNESS';
const CUSTOMER_ROLES: ReadonlySet<string> = new Set(['LESSEE', 'OUTGOING_LESSEE', 'CO_LESSEE']);
// The only two documents whose customer signature a branch manager can clear (mig 1726).
const CLEARABLE_REASONS: ReadonlySet<string> = new Set(['CONTRACT_OPEN', 'BIND']);

interface SigningHistoryRow {
  signing_id: number;
  contract_id: number;
  version: number | null;
  type: 'FULL_CONTRACT' | 'ADDENDUM' | string;
  category: SigningCategory;
  required_witnesses: number | null;
  status: SigningStatus;
  is_current_full_contract: boolean;
  change_reason: string | null;
  change_reason_fk: string | null;
  change_note: string | null;
  is_forced: boolean;
  supersedes_id: number | null;
  superseded_by: number | null;
  created_at: string;
  sealed_at: string | null;
  voided_at: string | null;
  voided_by: number | null;
  void_reason: string | null;
  expires_at: string | null;
  ttl_remaining: string | null;
  signed_count: number;
  total_parties: number;
  pdf_available: boolean;
}

interface SigningPartyRow {
  id: number;
  signing_id: number;
  contract_id: number;
  party_role: PartyRole;
  party_index: number;
  customer_id: number | null;
  staff_id: number | null;
  frozen_full_name: string | null;
  frozen_id_number: string | null;
  frozen_phone: string | null;
  signature_media_id: number | null;
  signed_at: string | null;
  has_signed: boolean;
}

function statusBadgeColor(s: SigningStatus): 'success' | 'warning' | 'default' | 'danger' {
  switch (s) {
    case 'COLLECTING': return 'warning';
    case 'SEALED':     return 'success';
    case 'SUPERSEDED': return 'default';
    case 'VOIDED':     return 'danger';
    default:           return 'default';
  }
}

function statusDotClass(s: SigningStatus): string {
  switch (s) {
    case 'COLLECTING': return 'bg-warning';
    case 'SEALED':     return 'bg-success';
    case 'SUPERSEDED': return 'bg-fg/30';
    case 'VOIDED':     return 'bg-danger/70';
    default:           return 'bg-fg/30';
  }
}

function cardBorderClass(s: SigningStatus): string {
  switch (s) {
    case 'COLLECTING': return 'border-warning-border';
    case 'SEALED':     return 'border-success-border';
    case 'SUPERSEDED':
    case 'VOIDED':     return 'border-line-subtle';
    default:           return 'border-line';
  }
}

function roleColor(r: PartyRole): 'primary' | 'info' | 'secondary' | 'warning' | 'default' {
  switch (r) {
    case 'LESSOR':          return 'secondary';  // company/staff side — distinct from the customer
    case 'LESSEE':          return 'primary';
    case 'OUTGOING_LESSEE': return 'warning';    // the party being released — visually distinct from the incoming lessee
    case 'CO_LESSEE':       return 'info';
    case 'WITNESS':         return 'default';
    default:                return 'default';
  }
}

// Format a Postgres `interval` string like "01:23:45" or "1 day 02:00:00" into
// a compact "Xh Ym" hint. Returns null when the input is null or unparseable.
function formatTtl(raw: string | null): string | null {
  if (!raw) return null;
  const dayMatch = raw.match(/^(\d+)\s+days?\s+(.*)$/);
  const days = dayMatch ? parseInt(dayMatch[1], 10) : 0;
  const time = dayMatch ? dayMatch[2] : raw;
  const parts = time.split(':');
  if (parts.length < 2) return null;
  const hours = parseInt(parts[0], 10) + days * 24;
  const minutes = parseInt(parts[1], 10);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return null;
  if (hours <= 0 && minutes <= 0) return null;
  if (hours >= 1) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function isSystemVoided(row: SigningHistoryRow): boolean {
  return row.status === 'VOIDED' && row.voided_by === 0;
}

// Map a signing's change_reason to the pre-signing preview doc kind. Used for
// the COLLECTING "Preview" button, which renders from live data (no snapshot)
// via the `doc=` path — pointing at an in-progress signing_id falls back to the
// plain contract, so we resolve the right doc here.
function previewDocFor(row: SigningHistoryRow): BeMediaContractDoc {
  switch (row.change_reason) {
    case 'ADD_CO_LESSEE': return 'addendum_colessee';
    case 'BIND':          return 'addendum_device';
    default:              return 'contract';
  }
}

// What a signing card's PDF buttons request from the renderer.
export interface SigningPdfTarget {
  signingId?: number;
  doc?: BeMediaContractDoc;
}

type SignTarget = {
  signing_id: number;
  party_role: PartyRole;
  party_index: number;
  customer_id: number | null;
  staff_id: number | null;
  frozen_full_name: string | null;
  // Snapshot-level context so the modal can pick the right consent body
  // without re-querying the history view.
  signing_type: string;
  change_reason: string | null;
};

export function SigningTab({
  contractId,
  contractCode,
  contractState,
  branchId,
  onRenderPdf,
  topSlot,
}: {
  contractId: number;
  contractCode: string | null;
  branchId?: number | null;
  /** Before approval the handover photos aren't due yet — the photo box
   *  stays neutral instead of saying groups are missing. */
  contractState?: string | null;
  onRenderPdf?: (target: SigningPdfTarget) => void;
  /** Leads the tab, above the photo album (e.g. the pre-start void row). */
  topSlot?: ReactNode;
}) {
  const { t } = useTranslation();
  // A shop can't sign for the customer inside the app (it can't read the
  // signing preview); its customers sign on the signing page — so a customer's
  // Sign button opens that page's dialog instead of a dead end.
  const { isDealPartner, can } = useAuth();
  const canClearLessee = can('CONTRACT.SIGNING.CLEAR_LESSEE');
  const [clearTarget, setClearTarget] = useState<ClearTarget | null>(null);
  const [voidTarget, setVoidTarget] = useState<{ signingId: number; isSealedAddendum: boolean } | null>(null);
  const [signTarget, setSignTarget] = useState<SignTarget | null>(null);
  const [signQrOpen, setSignQrOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<{
    signing_id: number;
    signing_type: string;
    change_reason: string | null;
  } | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [defaultedFor, setDefaultedFor] = useState<number | null>(null);

  // While any signing is COLLECTING, parties may be signing on the bridge
  // (iPad / phone web) right now. The QR modal only refreshes while it's open,
  // and the staff usually close it after handing over the device — so poll the
  // signing views on an interval so the cards live-sync without a manual reload.
  // Stop polling once nothing is COLLECTING (all sealed/voided).
  const hasCollecting = (historyData?: SigningHistoryRow[]) =>
    (historyData ?? []).some(s => s.status === 'COLLECTING');

  const sourceView = showAudit ? 'v_contract_signing_history' : 'v_contract_signing_visible';
  const historyQuery = useQuery({
    queryKey: ['contract-signings', contractId, sourceView],
    queryFn: () => apiClient.get<SigningHistoryRow[]>(
      `/${sourceView}?contract_id=eq.${contractId}&order=version.desc,created_at.desc`,
    ),
    staleTime: 5_000,
    refetchInterval: (query) => (hasCollecting(query.state.data) ? 5_000 : false),
    refetchIntervalInBackground: false,
  });

  const partyQuery = useQuery({
    queryKey: ['contract-signing-parties', contractId],
    queryFn: () => apiClient.get<SigningPartyRow[]>(
      `/v_contract_signing_party?contract_id=eq.${contractId}&order=signing_id.desc,party_index.asc`,
    ),
    staleTime: 5_000,
    // Mirror the history poll while a signing is COLLECTING so per-party
    // signed state stays in sync with the bridge.
    refetchInterval: () => (hasCollecting(historyQuery.data) ? 5_000 : false),
    refetchIntervalInBackground: false,
  });

  // When the parties finish signing on the bridge, the polls above see that
  // document seal — and that is when the contract flips (e.g. PENDING_SIGN →
  // ACTIVE), so refresh the contract detail/lists too, or the state chip and
  // action footer stay stale until a manual reload. Watch for a NEWLY sealed
  // document, not for "nothing left collecting": a shop's contract opens its
  // device-receipt document the moment the first one seals, so something is
  // always collecting right after the flip.
  const qc = useQueryClient();
  const sealedSeen = useRef<{ contractId: number; ids: Set<number> } | null>(null);
  useEffect(() => {
    if (!historyQuery.data) return;
    const sealed = new Set(historyQuery.data.filter(s => s.status === 'SEALED').map(s => s.signing_id));
    // Only compare within one contract — picking another contract isn't a signing.
    const prev = sealedSeen.current?.contractId === contractId ? sealedSeen.current.ids : null;
    sealedSeen.current = { contractId, ids: sealed };
    if (prev && [...sealed].some(id => !prev.has(id))) {
      qc.invalidateQueries({ queryKey: ['contract-detail', contractId] });
      qc.invalidateQueries({ queryKey: ['contract-actions', contractId] });
      qc.invalidateQueries({ queryKey: ['contract-search'] });
      qc.invalidateQueries({ queryKey: ['contract-installments', contractId] });
      qc.invalidateQueries({ queryKey: ['nav', 'counters'] });
    }
  }, [historyQuery.data, qc, contractId]);

  const partiesBySigning = useMemo(() => {
    const map = new Map<number, SigningPartyRow[]>();
    for (const p of partyQuery.data ?? []) {
      const arr = map.get(p.signing_id);
      if (arr) arr.push(p);
      else map.set(p.signing_id, [p]);
    }
    return map;
  }, [partyQuery.data]);

  const signings: SigningHistoryRow[] = historyQuery.data ?? [];
  const isLoading = historyQuery.isLoading || partyQuery.isLoading;
  const error = historyQuery.error ?? partyQuery.error;

  // Stale = a COLLECTING signing that's been re-opened by a NEWER COLLECTING
  // signing of the SAME ceremony (same change_reason). Only then is the older
  // one obsolete and shouldn't be signed.
  //
  // Crucially this is PER change_reason — a contract can have multiple distinct
  // COLLECTING signings at once (e.g. CONTRACT_OPEN full contract + an
  // ADD_CO_LESSEE addendum, both auto-created when the draft has a co-lessee).
  // Those are different documents; neither supersedes the other, so both stay
  // signable. The old "only the single newest signing is live" rule wrongly
  // locked the full contract whenever a co-lessee addendum existed.
  const staleSigningIds: Set<number> = useMemo(() => {
    const newestByReason = new Map<string, number>();
    for (const s of signings) {
      if (s.status !== 'COLLECTING') continue;
      const key = s.change_reason ?? s.type;
      // signings are ordered version desc, so the first COLLECTING per reason
      // is the newest.
      if (!newestByReason.has(key)) newestByReason.set(key, s.signing_id);
    }
    const stale = new Set<number>();
    for (const s of signings) {
      if (s.status !== 'COLLECTING') continue;
      const key = s.change_reason ?? s.type;
      if (newestByReason.get(key) !== s.signing_id) stale.add(s.signing_id);
    }
    return stale;
  }, [signings]);

  // Auto-expand the newest COLLECTING row once per contract load. Falling back
  // to the first row if no COLLECTING is present. User's manual expand/collapse
  // overrides this — we only seed `defaultedFor` once per contractId.
  useEffect(() => {
    if (defaultedFor === contractId || signings.length === 0) return;
    const seed = signings.find(s => s.status === 'COLLECTING') ?? signings[0];
    if (seed) {
      setExpanded(prev => {
        const next = new Set(prev);
        next.add(seed.signing_id);
        return next;
      });
    }
    setDefaultedFor(contractId);
  }, [contractId, defaultedFor, signings]);

  const toggleExpanded = (signingId: number) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(signingId)) next.delete(signingId);
      else next.add(signingId);
      return next;
    });
  };

  if (isLoading && signings.length === 0) {
    return <div className="p-8 text-center text-subtler">{t('common.loading')}</div>;
  }
  if (error) {
    return (
      <div className="p-4">
        <div className="alert alert-danger">
          <XCircle size={16} />
          <div className="alert-description">{error instanceof Error ? error.message : String(error)}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 flex flex-col gap-3">
      {topSlot}
      {/* เอกสารประกอบแจ้งความ (doc 169) — the two photo documents taken to the
          police with the contract. Offered on every contract state; the PDF
          refuses by itself while nothing is signed yet. */}
      <div className="border border-line rounded-md px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-fg">{t('evidenceDocs.title')}</h3>
          <p className="text-xs text-subtle mt-0.5">{t('evidenceDocs.boxHint')}</p>
        </div>
        <Button size="sm" variant="outline" startIcon={<FileImage size={14} />} onClick={() => setEvidenceOpen(true)}>
          {t('evidenceDocs.open')}
        </Button>
      </div>
      <EvidenceDocsModal
        open={evidenceOpen}
        onClose={() => setEvidenceOpen(false)}
        contractId={contractId}
        contractCode={contractCode}
      />
      {/* หนังสือบอกเลิกสัญญา (doc 170) — used together with the box above. */}
      <TerminationNotices contractId={contractId} contractCode={contractCode} />
      {/* บันทึกยืนยันข้อเท็จจริง (doc 182) — the renter cannot present the device. */}
      <AssetStatements contractId={contractId} contractCode={contractCode} />
      {/* Contract photo album (delivery/handover evidence) — contract-scoped,
          works before and after signing. */}
      <ContractAttachments
        contractId={contractId}
        contractCode={contractCode}
        branchId={branchId}
        stage={contractState === 'DRAFT' || contractState === 'PENDING_APPROVAL' ? 'draft' : 'signing'}
      />

      {/* A shop has no copy of the full history — only the list without the
          system's own cancellations — so the switch would only fail for it. */}
      {!isDealPartner && (
        <Tooltip content={t('signing.auditToggleHint')}>
          <label className="self-end flex items-center gap-2 text-xs text-subtle cursor-pointer">
            <span>{t('signing.auditToggle')}</span>
            <Switch size="sm" checked={showAudit} onChange={e => setShowAudit(e.target.checked)} />
          </label>
        </Tooltip>
      )}

      {signings.length === 0 ? (
        <div className="p-8 text-center text-subtler flex flex-col items-center gap-2">
          <FileSignature size={28} className="text-subtle" />
          <div>{t('signing.empty')}</div>
        </div>
      ) : (
        signings.map(s => (
          <SigningCard
            key={s.signing_id}
            signing={s}
            isStale={staleSigningIds.has(s.signing_id)}
            parties={partiesBySigning.get(s.signing_id) ?? []}
            expanded={expanded.has(s.signing_id)}
            onToggleExpand={() => toggleExpanded(s.signing_id)}
            canClearLessee={canClearLessee}
            onRequestClearLessee={setClearTarget}
            onRequestVoid={() => setVoidTarget({
              signingId: s.signing_id,
              isSealedAddendum: s.status === 'SEALED' && s.type === 'ADDENDUM',
            })}
            contractId={contractId}
            onRequestPreview={onRenderPdf ? () => onRenderPdf({ doc: previewDocFor(s) }) : undefined}
            onRequestPrint={onRenderPdf ? () => onRenderPdf({ signingId: s.signing_id }) : undefined}
            onRequestSignQr={() => setSignQrOpen(true)}
            onWitnessAssigned={() => { historyQuery.refetch(); partyQuery.refetch(); }}
            onRequestSign={(party) => (isDealPartner && CUSTOMER_ROLES.has(party.party_role)) ? setSignQrOpen(true) : setSignTarget({
              signing_id: s.signing_id,
              party_role: party.party_role,
              party_index: party.party_index,
              customer_id: party.customer_id,
              staff_id: party.staff_id,
              frozen_full_name: party.frozen_full_name,
              signing_type: s.type,
              change_reason: s.change_reason,
            })}
            onRequestDetail={() => setDetailTarget({
              signing_id: s.signing_id,
              signing_type: s.type,
              change_reason: s.change_reason,
            })}
          />
        ))
      )}

      <SigningVoidModal
        open={voidTarget !== null}
        onClose={() => setVoidTarget(null)}
        contractId={contractId}
        signingId={voidTarget?.signingId ?? 0}
        isSealedAddendum={voidTarget?.isSealedAddendum ?? false}
      />
      <SigningClearLesseeModal
        open={clearTarget !== null}
        onClose={() => setClearTarget(null)}
        contractId={contractId}
        preview={clearTarget?.preview ?? null}
        docLabel={clearTarget?.docLabel ?? null}
        onResign={() => setSignQrOpen(true)}
      />
      <SigningSignModal
        open={signTarget !== null}
        onClose={() => setSignTarget(null)}
        contractId={contractId}
        party={signTarget}
      />
      <SigningDetailModal
        open={detailTarget !== null}
        onClose={() => setDetailTarget(null)}
        signingId={detailTarget?.signing_id ?? null}
        contractId={contractId}
        signingType={detailTarget?.signing_type ?? ''}
        changeReason={detailTarget?.change_reason ?? null}
      />
      <ContractSignQrModal
        open={signQrOpen}
        onClose={() => setSignQrOpen(false)}
        contractId={contractId}
        contractCode={contractCode}
        onSigned={() => {
          // Live-refresh the cards as parties sign on the bridge (the modal
          // polls and fires this per upload) and once it closes.
          historyQuery.refetch();
          partyQuery.refetch();
        }}
      />
    </div>
  );
}

function SigningCard({
  signing, isStale, parties, expanded, contractId, onToggleExpand,
  onRequestVoid, onRequestSign, onRequestPreview, onRequestPrint, onRequestSignQr, onRequestDetail,
  onWitnessAssigned, canClearLessee, onRequestClearLessee,
}: {
  signing: SigningHistoryRow;
  isStale: boolean;
  parties: SigningPartyRow[];
  expanded: boolean;
  contractId: number;
  onToggleExpand: () => void;
  onRequestVoid: () => void;
  onRequestSign: (party: SigningPartyRow) => void;
  onRequestPreview?: () => void;
  onRequestPrint?: () => void;
  onRequestSignQr?: () => void;
  onRequestDetail: () => void;
  onWitnessAssigned: () => void;
  canClearLessee: boolean;
  onRequestClearLessee: (target: ClearTarget) => void;
}) {
  const { t } = useTranslation();
  const ttl = formatTtl(signing.ttl_remaining);
  const isCollecting = signing.status === 'COLLECTING';
  const isActionable = isCollecting && !isStale;

  // "Clear the customer's signature" — only the backend knows whether it is
  // allowed today (same day, day not closed, shop not submitted), so ask its
  // preview, and only for an open card whose customer has signed.
  const clearCandidate = canClearLessee && expanded && !isStale
    && CLEARABLE_REASONS.has(signing.change_reason ?? '')
    && (signing.status === 'SEALED' || signing.status === 'COLLECTING')
    && parties.some(p => p.party_role === 'LESSEE' && p.has_signed);
  const clearPreviewQuery = useQuery({
    queryKey: ['signing-clear-lessee-preview', signing.signing_id],
    queryFn: () => apiClient.rpc<ClearLesseePreview>('fn_contract_signing_clear_lessee', {
      p_signing_id: signing.signing_id,
      p_preview: true,
    }),
    enabled: clearCandidate,
    staleTime: 30_000,
    retry: false,
  });
  const clearPreview = clearCandidate && clearPreviewQuery.data?.allowed ? clearPreviewQuery.data : null;
  // A SEALED addendum (e.g. the BIND addendum) can be voided by a BRANCH_MANAGER
  // (mig 425) — required before the device can be unbound / the contract
  // cancelled. The FULL_CONTRACT snapshot is never voidable here (the RPC
  // rejects it); cancel that via the CONTRACT_OPEN bill instead.
  const canVoidSealedAddendum = signing.status === 'SEALED' && signing.type === 'ADDENDUM';
  const systemVoided = isSystemVoided(signing);
  const muted = signing.status === 'VOIDED' || signing.status === 'SUPERSEDED' || isStale;

  // Tail line — the right-aligned context that depends on status.
  let tail: React.ReactNode = null;
  if (isCollecting) {
    tail = (
      <span className="tabular-nums">
        {signing.signed_count}/{signing.total_parties}
        {ttl && <span className="text-warning-fg ml-2">{ttl}</span>}
      </span>
    );
  } else if (signing.status === 'SEALED' && signing.sealed_at) {
    tail = <DateTime value={signing.sealed_at} showTime={false} />;
  } else if (signing.status === 'VOIDED' && signing.voided_at) {
    tail = <DateTime value={signing.voided_at} showTime={false} />;
  } else if (signing.status === 'SUPERSEDED' && signing.sealed_at) {
    tail = <DateTime value={signing.sealed_at} showTime={false} />;
  }

  return (
    <div className={`border ${cardBorderClass(signing.status)} rounded-md overflow-hidden ${muted ? 'opacity-80' : ''}`}>
      {/* Collapsed header — clickable to toggle */}
      <button
        type="button"
        onClick={onToggleExpand}
        className="w-full px-3 py-2.5 flex items-center gap-2 text-left hover:bg-surface/40 transition-colors"
        aria-expanded={expanded}
      >
        <span className="shrink-0">
          {expanded ? <ChevronDown size={14} className="text-subtle" /> : <ChevronRight size={14} className="text-subtle" />}
        </span>
        <span className={`shrink-0 w-2 h-2 rounded-full ${statusDotClass(signing.status)}`} />
        {signing.version != null && (
          <span className="shrink-0 text-xs text-subtle tabular-nums">v{signing.version}</span>
        )}
        <span className="text-sm font-medium truncate">
          {signing.change_reason
            ? t(`signing.reason_${signing.change_reason}`, { defaultValue: signing.change_reason })
            : t(`signing.status_${signing.status}`)}
        </span>
        {signing.is_current_full_contract && (
          <Badge size="xs" color="success">{t('signing.currentContract')}</Badge>
        )}
        {signing.is_forced && (
          <Badge size="xs" color="warning">{t('signing.forced')}</Badge>
        )}
        {isStale && (
          <Tooltip content={t('signing.staleHint')}>
            <Badge size="xs" color="default">{t('signing.staleBadge')}</Badge>
          </Tooltip>
        )}
        {systemVoided && (
          <Tooltip content={t('signing.systemEventHint')}>
            <Bot size={13} className="text-subtle shrink-0" />
          </Tooltip>
        )}
        <span className="ml-auto shrink-0 text-xs text-subtle">{tail}</span>
      </button>

      {expanded && (
        <div className="border-t border-line/60">
          {/* Meta strip */}
          <div className="px-3 py-2 text-[11px] text-subtle flex flex-wrap gap-x-3 gap-y-0.5">
            <span className="inline-flex items-center gap-1">
              <Badge size="xs" color={statusBadgeColor(signing.status)}>
                {t(`signing.status_${signing.status}`, { defaultValue: signing.status })}
              </Badge>
              {/* What "1/4" means and how the rest get signed — only while collecting. */}
              {isCollecting && signing.change_reason !== 'BIND' && (
                <InfoHint
                  title={t('hint.signingParties.title', { total: signing.total_parties })}
                  lines={[t('hint.signingParties.l1'), t('hint.signingParties.l2'), t('hint.signingParties.l3'), t('hint.signingParties.l4')]}
                  size={12}
                />
              )}
              {/* The second document — why it exists and what it gates. */}
              {signing.change_reason === 'BIND' && signing.status !== 'VOIDED' && (
                <InfoHint
                  title={t('hint.bindDoc.title')}
                  lines={[t('hint.bindDoc.l1'), t('hint.bindDoc.l2'), t('hint.bindDoc.l3')]}
                  size={12}
                />
              )}
            </span>
            {signing.type && (
              <span>{signing.type === 'FULL_CONTRACT' ? t('signing.category_CONTRACT') : t('signing.category_AMENDMENT')}</span>
            )}
            <span>{t('signing.createdAt')} <DateTime value={signing.created_at} /></span>
            {signing.sealed_at && (
              <span>{t('signing.sealedAt')} <DateTime value={signing.sealed_at} /></span>
            )}
            {signing.voided_at && (
              <span>{t('signing.voidedAt')} <DateTime value={signing.voided_at} /></span>
            )}
            {signing.expires_at && isCollecting && (
              <span>{t('signing.expiresAt')} <DateTime value={signing.expires_at} /></span>
            )}
          </div>

          {isStale && (
            <div className="px-3 pb-2">
              <div className="alert alert-info">
                <Info size={14} />
                <div className="alert-description text-xs">{t('signing.staleHint')}</div>
              </div>
            </div>
          )}
          {signing.void_reason && (
            <div className="px-3 pb-2 text-xs text-danger">
              {t('signing.voidReason')}: {signing.void_reason}
            </div>
          )}
          {signing.change_note && (
            <div className="px-3 pb-2 text-xs text-subtle italic">"{signing.change_note}"</div>
          )}

          {/* Party list */}
          {parties.length === 0 ? (
            <div className="px-3 py-3 text-xs text-subtler border-t border-line/60">{t('signing.noParties')}</div>
          ) : (
            <ul className="divide-y divide-line/60 border-t border-line/60">
              {parties.map(p => (
                <li key={p.id} className="px-3 py-2 flex items-center gap-3">
                  <span className="shrink-0">
                    {p.has_signed
                      ? <CheckCircle2 size={16} className="text-success" />
                      : <Circle size={16} className="text-subtle" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge size="xs" color={roleColor(p.party_role)}>
                        {t(`signing.role_${p.party_role}`, { defaultValue: p.party_role })}
                      </Badge>
                      <span className="text-sm font-medium truncate">
                        {p.frozen_full_name ?? '—'}
                      </span>
                    </div>
                    <div className="text-[11px] text-subtle mt-0.5 flex flex-wrap gap-x-3">
                      {p.frozen_id_number && <span>{formatCid(p.frozen_id_number)}</span>}
                      {p.frozen_phone && <span>{formatTel(p.frozen_phone)}</span>}
                    </div>
                  </div>
                  <div className="shrink-0 flex items-center gap-2">
                    {p.signed_at && p.party_role === 'LESSEE' && clearPreview && (
                      <Button
                        size="sm"
                        variant="outline"
                        color="danger"
                        startIcon={<Eraser size={13} />}
                        onClick={() => onRequestClearLessee({
                          preview: clearPreview,
                          // The modal names the document exactly as this card's header does.
                          docLabel: `${signing.version != null ? `v${signing.version} ` : ''}${t(`signing.reason_${signing.change_reason}`, { defaultValue: signing.change_reason ?? '' })}`,
                        })}
                        data-testid="clear-lessee-open"
                      >
                        {t('signing.clearLessee.button')}
                      </Button>
                    )}
                    {p.signed_at ? (
                      <Tooltip content={<DateTime value={p.signed_at} />}>
                        <span className="text-[11px] text-subtle tabular-nums">
                          <DateTime value={p.signed_at} showTime={false} />
                        </span>
                      </Tooltip>
                    ) : isActionable && p.customer_id != null ? (
                      <Button
                        size="sm"
                        color="primary"
                        startIcon={<PenLine size={13} />}
                        onClick={() => onRequestSign(p)}
                      >
                        {t('signing.signConfirm')}
                      </Button>
                    ) : isActionable && p.party_role === 'WITNESS' ? (
                      <WitnessSlotPicker
                        contractId={contractId}
                        signingId={p.signing_id}
                        slot={p.party_index === 0 ? 'WITNESS_1' : 'WITNESS_2'}
                        onAssigned={onWitnessAssigned}
                      />
                    ) : isCollecting && isStale ? (
                      <Tooltip content={t('signing.staleHint')}>
                        <span className="text-[11px] text-subtler">—</span>
                      </Tooltip>
                    ) : (
                      <Tooltip content={t('signing.signStaffPartyUnsupported')}>
                        <span className="text-[11px] text-subtler">—</span>
                      </Tooltip>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* Footer actions — View detail always; Preview (live SAMPLE doc) on
              COLLECTING; Print (sealed snapshot) on SEALED/SUPERSEDED; Void on
              COLLECTING drafts and on SEALED ADDENDUMs (BM + PIN). */}
          <div className="px-3 py-2.5 border-t border-line/60 flex flex-wrap gap-1.5 justify-end bg-surface/30">
            <Button
              size="sm"
              variant="outline"
              startIcon={<Info size={13} />}
              onClick={onRequestDetail}
            >
              {t('signing.viewDetail', { defaultValue: 'View detail' })}
            </Button>
            {isActionable && onRequestPreview && (
              <Button
                size="sm"
                variant="outline"
                startIcon={<Eye size={13} />}
                onClick={onRequestPreview}
              >
                {t('contract.previewContract', { defaultValue: 'Preview' })}
              </Button>
            )}
            {(signing.status === 'SEALED' || signing.status === 'SUPERSEDED') && onRequestPrint && (
              <Button
                size="sm"
                variant="outline"
                startIcon={<Printer size={13} />}
                onClick={onRequestPrint}
              >
                {t('contract.printContractPdf', { defaultValue: 'Print contract PDF' })}
              </Button>
            )}
            {isActionable && (
              <Button
                size="sm"
                variant="outline"
                color="danger"
                startIcon={<Trash2 size={13} />}
                onClick={onRequestVoid}
              >
                {t('signing.voidConfirm')}
              </Button>
            )}
            {canVoidSealedAddendum && (
              <Button
                size="sm"
                variant="outline"
                color="danger"
                startIcon={<Trash2 size={13} />}
                onClick={onRequestVoid}
              >
                {t('signing.voidAddendumConfirm', { defaultValue: 'Void addendum' })}
              </Button>
            )}
            {/* Send this document to the iPad for the customer parties to sign
                on the bridge. Mints contract-scoped; the roster covers this
                signing's pending parties (lessee + co-lessees). */}
            {isActionable && onRequestSignQr && (
              <Button
                size="sm"
                color="primary"
                startIcon={<Smartphone size={13} />}
                onClick={onRequestSignQr}
              >
                {t('workspace.signQr', { defaultValue: 'Sign' })}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
