// The credit team's "คะแนนประเมิน" panel (#7, migs 1975a–1978a): one row per
// category with a 0–5 number row, a reason and who scored it; the total; history; the
// scores frozen at each decision; the customer's earlier contracts.
//
// Rendered in two places, the same component:
// - the shop credit review page (partner-cases/:caseId), under the checklist —
//   where the credit team works;
// - a window opened from the contract page's strip (CreditScoreModal, `bare`) —
//   for every other fund-side reader, and for scoring a shop draft that has no
//   request yet.
// Every number press saves that one category at once (no Save-all button); the
// reason saves on blur / Enter. Renders nothing for a user who may not see it.

import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, IconText, Input, Skeleton, Tooltip } from 'tsp-form';
import { Briefcase, Camera, ChevronDown, ChevronRight, ClipboardCheck, Lock, MapPin, Share2, Users, X, XCircle } from 'lucide-react';
import { ApiError } from '../../../lib/api';
import { translateApiError } from '../../../lib/apiErrors';
import { DateTime } from '../../../components/DateTime';
import { EntityCodeLink } from '../../../components/EntityCodeLink';
import { ScoreChip, ScoreScaleInput } from '../../../components/ScoreScaleInput';
import {
  useCreditScore,
  useCanViewCreditScore,
  useDimText,
  useSetCreditScore,
  type CreditScore,
  type CreditScoreDimension,
  type CreditScoreSnapshot,
} from './creditScore';

/**
 * `bare`: no card frame or title, for the window that already has both.
 * `split` (window wide enough): scoring on the left, history always open on the
 * right, each column scrolling on its own, so the reviewer reads who changed
 * what while scoring. The parent gives the panel a bounded height.
 */
export function CreditScorePanel({ contractId, bare = false, split = false }: {
  contractId: number | null;
  bare?: boolean;
  split?: boolean;
}) {
  const { t } = useTranslation();
  const canView = useCanViewCreditScore();
  const { data, isLoading } = useCreditScore(contractId);

  if (!canView || contractId == null) return null;
  if (isLoading) {
    return (
      <section className={`flex flex-col gap-3 ${bare ? '' : 'border border-line rounded-md px-4 py-3'}`}>
        <Skeleton width="40%" />
        {[0, 1, 2, 3, 4].map(i => <Skeleton key={i} variant="rectangular" height={44} />)}
      </section>
    );
  }
  if (!data) return null;

  const lockedNote = !data.can_edit && data.locked_reason
    ? t(`creditScore.locked_${data.locked_reason}`, { defaultValue: '' })
    : '';
  const decided = !data.can_edit
    ? data.snapshots.find(s => s.reason === 'CASE_APPROVED') ?? null
    : null;
  const earlierDecisions = data.can_edit ? data.snapshots : [];

  const head = (
    <>
      <div className="flex items-baseline gap-2 flex-wrap">
        {!bare && <h3 className="text-sm font-semibold">{t('creditScore.title')}</h3>}
        <span className={`text-sm whitespace-nowrap ${bare ? '' : 'ml-auto'}`}>
          <b className="tabular-nums">{t('creditScore.scoreOf', { total: data.total, max: data.max_total })}</b>
          <span className="text-subtle">
            {' · '}{t('creditScore.scoredOf', { n: data.scored_count, m: data.dimension_count })}
          </span>
        </span>
      </div>
      {lockedNote && (
        <IconText startIcon={<Lock />} className="text-xs text-subtle mt-1">{lockedNote}</IconText>
      )}
      {decided && <DecisionLine snap={decided} className="mt-1" />}

      <div className="divide-y divide-line mt-2">
        {data.dimensions.map(d => (
          <DimensionRow key={d.code} contractId={data.contract_id} dim={d} editable={data.can_edit} />
        ))}
      </div>
    </>
  );

  // Earlier decisions and earlier contracts stay folded in both layouts.
  const pastFolds = (
    <>
        {earlierDecisions.length > 0 && (
          <Fold label={t('creditScore.snapshotsPrev', { count: earlierDecisions.length })}>
            <div className="flex flex-col gap-2">
              {earlierDecisions.map(s => <SnapshotBlock key={s.id} snap={s} />)}
            </div>
          </Fold>
        )}
        {data.previous_contracts.length > 0 && (
          <Fold label={t('creditScore.earlier', { count: data.previous_contracts.length })}>
            <EarlierContracts data={data} />
          </Fold>
        )}
    </>
  );

  if (split) {
    return (
      <section className="flex-1 min-h-0 grid grid-cols-[minmax(0,1fr)_22rem] grid-rows-[minmax(0,1fr)] gap-4">
        <div className="min-h-0 overflow-y-auto better-scroll pr-3">{head}</div>
        <div className="min-h-0 overflow-y-auto better-scroll border-l border-line pl-4 -mr-4 pr-4 flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t('creditScore.history', { count: data.history.length })}</h3>
          {data.history.length > 0
            ? <HistoryList data={data} />
            : <div className="text-sm text-subtler">{t('creditScore.historyEmpty')}</div>}
          <div className="flex flex-col gap-1">{pastFolds}</div>
        </div>
      </section>
    );
  }

  return (
    <section className={bare ? '' : 'border border-line rounded-md px-4 py-3'}>
      {head}
      <div className="flex flex-col gap-1 mt-2">
        {data.history.length > 0 && (
          <Fold label={t('creditScore.history', { count: data.history.length })}>
            <HistoryList data={data} />
          </Fold>
        )}
        {pastFolds}
      </div>
    </section>
  );
}

// ── One category ────────────────────────────────────────────────────────────

function DimensionRow({ contractId, dim, editable }: {
  contractId: number;
  dim: CreditScoreDimension;
  editable: boolean;
}) {
  const { t } = useTranslation();
  const dimText = useDimText();
  const { name, hint } = dimText(dim);
  const setScore = useSetCreditScore(contractId);
  const [pending, setPending] = useState<number | null | undefined>(undefined);
  const [note, setNote] = useState(dim.note ?? '');
  const [noteFocused, setNoteFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Someone else's change (or our own save) arrives as a new blob: follow it,
  // unless the reviewer is typing in this field right now.
  useEffect(() => { if (!noteFocused) setNote(dim.note ?? ''); }, [dim.note, noteFocused]);

  const save = (score: number | null, noteToSend?: string) => {
    setError(null);
    setPending(score);
    setScore.mutate(
      { dimension: dim.code, score, note: noteToSend },
      {
        onError: (err) => setError(err instanceof ApiError ? translateApiError(err, t) : String(err)),
        onSettled: () => setPending(undefined),
      },
    );
  };

  const saveNote = () => {
    const next = note.trim();
    if (dim.score == null || next === (dim.note ?? '')) return;
    save(dim.score, next); // '' clears the reason
  };

  const shownScore = pending !== undefined ? pending : dim.score;
  const busy = setScore.isPending;

  const nameBlock = (
    <div className="flex-1 min-w-[10rem]">
      <IconText startIcon={<DimIcon code={dim.code} />} className="text-sm font-medium [--icon-text-icon-size:12px]" truncate>{name}</IconText>
      {/* Under the name, not under the icon: icon 1em + gap .3em of the text-sm name. */}
      {hint && <div className={`text-xs text-subtle ${INDENT}`}>{hint}</div>}
    </div>
  );

  return (
    <div className="py-2.5">
      {/* Name on the left, the 0–5 row on the right; the reason field only once
          there is a score, so unscored categories take one line pair. */}
      <div className="flex items-start gap-x-3 gap-y-1.5 flex-wrap">
        {nameBlock}
        {editable ? (
          <div className="flex items-center gap-0.5">
            <ScoreScaleInput value={shownScore} onChange={v => save(v)} busy={busy} label={name} />
            {/* Keeps its place when empty so the row doesn't shift on clear. */}
            <span className="inline-flex w-7 justify-center">
              {dim.score != null && (
                <Tooltip content={t('creditScore.clear')}>
                  <Button
                    size="sm"
                    variant="ghost"
                    startIcon={<X />}
                    aria-label={t('creditScore.clear')}
                    disabled={busy}
                    onClick={() => save(null)}
                  />
                </Tooltip>
              )}
            </span>
          </div>
        ) : dim.score == null ? (
          <span className="text-sm text-subtler">{t('creditScore.notScored')}</span>
        ) : (
          <ScoreChip value={dim.score} label={name} />
        )}
      </div>

      {/* Everything under the name lines up with the name, past the icon. */}
      <div className={INDENT}>
      {editable && dim.score != null && (
        <Input
          size="sm"
          className="w-full mt-1.5"
          value={note}
          disabled={busy}
          placeholder={t('creditScore.notePlaceholder')}
          onChange={e => setNote(e.target.value)}
          onFocus={() => setNoteFocused(true)}
          onBlur={() => { setNoteFocused(false); saveNote(); }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        />
      )}
      {!editable && dim.note && <div className="text-sm mt-1">{dim.note}</div>}

      {dim.scored_by_name && (
        <div className="text-xs text-subtle mt-1">
          {t('creditScore.by', { name: dim.scored_by_name })} · <DateTime value={dim.scored_at} showTime />
        </div>
      )}
      {error && (
        <div className="alert alert-danger mt-1.5">
          <XCircle size={16} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}
      </div>
    </div>
  );
}

// ── Folded extras ───────────────────────────────────────────────────────────

function Fold({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button
        size="sm"
        variant="ghost"
        className="-ml-2"
        startIcon={open ? <ChevronDown /> : <ChevronRight />}
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        {label}
      </Button>
      {open && <div className="mt-1 mb-2">{children}</div>}
    </div>
  );
}

/** One icon per category, so the five rows (and history lines) tell apart at a
 *  glance. A category BE adds later gets the panel's own icon until it has one. */
const DIM_ICONS: Record<string, typeof Briefcase> = {
  OCCUPATION: Briefcase,
  REFERENCE: Users,
  ADDRESS: MapPin,
  SOCIAL: Share2,
  PHOTO: Camera,
};
/** The name's icon (12px, set below) + IconText gap (.3em) at the name's text-sm. */
const INDENT = 'pl-[calc(12px+0.3*0.875rem)]';

/** Each category in its own colour (.dim-icon in app.css), a little smaller than the name. */
function DimIcon({ code }: { code: string }) {
  const Icon = DIM_ICONS[code] ?? ClipboardCheck;
  return <Icon className="dim-icon" data-dim={code} />;
}

const scoreText = (s: number | null) => (s == null ? '—' : String(s));

/** A score in its 0–5 colour (red → green); — for none. */
function ScoreText({ score }: { score: number | null }) {
  if (score == null) return <span className="text-subtle">—</span>;
  return <span data-score={score} className="score-text">{score}</span>;
}

function HistoryList({ data }: { data: CreditScore }) {
  const { t } = useTranslation();
  const dimText = useDimText();
  return (
    <div className="rounded-md border border-line divide-y divide-line">
      {data.history.map(h => {
        const noteOnly = h.old_score === h.new_score;
        return (
          <div key={h.id} className="px-3 py-2 text-sm">
            {/* What changed, then who and when: the same two lines in a narrow column. */}
            <div className="flex items-baseline gap-2 flex-wrap">
              <IconText startIcon={<DimIcon code={h.code} />} className="font-medium [--icon-text-icon-size:12px]">{dimText(h).name}</IconText>
              {noteOnly ? (
                <span className="text-subtle">{t('creditScore.historyNoteOnly')}</span>
              ) : (
                <span className="tabular-nums font-medium">
                  <ScoreText score={h.old_score} /> → <ScoreText score={h.new_score} />
                </span>
              )}
            </div>
            <div className={`text-xs text-subtle ${INDENT}`}>
              {h.actor_name ?? '—'} · <DateTime value={h.created_at} showTime />
            </div>
            {h.new_note && h.new_note !== h.old_note && (
              <div className={`text-xs text-subtle mt-0.5 ${INDENT}`}>{h.new_note}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function DecisionLine({ snap, className }: { snap: CreditScoreSnapshot; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={`text-xs text-subtle ${className ?? ''}`}>
      {t(`creditScore.snap_${snap.reason}`, { defaultValue: t('creditScore.snap_other') })}{' '}
      <b className="text-fg tabular-nums">{t('creditScore.scoreOf', { total: snap.total, max: snap.max_total })}</b>
      {snap.taken_by_name && <> · {t('creditScore.decidedBy', { name: snap.taken_by_name })}</>}
      {' · '}<DateTime value={snap.taken_at} showTime />
    </div>
  );
}

function SnapshotBlock({ snap }: { snap: CreditScoreSnapshot }) {
  const dimText = useDimText();
  return (
    <div className="rounded-md border border-line px-3 py-2">
      <DecisionLine snap={snap} />
      <div className="text-xs mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
        {snap.dimensions.map(d => (
          <span key={d.code}>{dimText(d).name} <b className="tabular-nums">{scoreText(d.score)}</b></span>
        ))}
      </div>
    </div>
  );
}

function EarlierContracts({ data }: { data: CreditScore }) {
  const { t } = useTranslation();
  const dimText = useDimText();
  const nameOf = (code: string) => {
    const d = data.dimensions.find(x => x.code === code);
    return d ? dimText(d).name : code; // a category closed since: show its code
  };
  return (
    <div className="rounded-md border border-line divide-y divide-line">
      {data.previous_contracts.map(c => (
        <div key={c.contract_id} className="px-3 py-2 text-sm">
          <div className="flex items-baseline gap-2">
            <EntityCodeLink
              to={`/admin/contracts/search/${c.contract_id}`}
              code={c.contract_code}
              className="font-medium"
            />
            <span className="ml-auto tabular-nums font-medium">
              {t('creditScore.scoreOf', { total: c.total, max: c.max_total })}
            </span>
          </div>
          <div className="text-xs text-subtle mt-0.5 flex flex-wrap gap-x-3">
            {Object.entries(c.scores).map(([code, s]) => (
              <span key={code}>{nameOf(code)} <b className="tabular-nums text-fg">{scoreText(s)}</b></span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
