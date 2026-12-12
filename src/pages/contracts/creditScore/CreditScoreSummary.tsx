// Short forms of the credit team's score (#7), from the same cached read as the panel.
//
// CreditScoreStrip — the contract page's one-line strip under the tabs. The
//   owner wants the score visible on every tab and in every state (work order
//   §2/§4.0, "ต้องเห็นตลอด"); the header row hides overflowing badges and has
//   no mobile form, so the strip sits at the top of every tab's content (inside
//   the scrolling pane, so it lines up with the cards under it). Press = the
//   full panel in a window (CreditScoreModal).
// CreditScoreApproveLine — beside the Approve button and inside the approve
//   window: total + which categories are still empty. Never blocks the button.

import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, ClipboardCheck } from 'lucide-react';
import { IconText } from 'tsp-form';
import { useCreditScore, useDimText, type CreditScore } from './creditScore';

/** "คะแนนประเมิน 6 / 25 (2/5 หมวด)" — the work order's wording (§4.0). */
function useHeadline() {
  const { t } = useTranslation();
  return (d: CreditScore) => {
    if (d.scored_count === 0) return `${t('creditScore.short')} — ${t('creditScore.none')}`;
    const base = `${t('creditScore.short')} ${t('creditScore.scoreOf', { total: d.total, max: d.max_total })}`;
    return d.scored_count < d.dimension_count
      ? `${base} ${t('creditScore.partial', { n: d.scored_count, m: d.dimension_count })}`
      : base;
  };
}

function useMissing() {
  const dimText = useDimText();
  return (d: CreditScore) => d.dimensions.filter(x => x.score == null).map(x => dimText(x).name);
}

export function CreditScoreStrip({ contractId, onOpen }: { contractId: number; onOpen: () => void }) {
  const { t } = useTranslation();
  const { data } = useCreditScore(contractId);
  const headline = useHeadline();
  const missing = useMissing();
  if (!data) return null;
  const empty = missing(data);
  return (
    <div className="px-4 pt-4">
      {/* The whole strip opens the full panel, like a list row. */}
      <button
        type="button"
        onClick={onOpen}
        className="w-full flex items-center gap-2 rounded-md border border-line px-3 py-2 text-left text-sm bg-transparent cursor-pointer hover:bg-item-hover-bg transition-colors"
      >
        <IconText startIcon={<ClipboardCheck />} className="font-medium shrink-0">
          {headline(data)}
        </IconText>
        {/* Empty categories matter only while they can still be filled. */}
        {data.can_edit && data.scored_count > 0 && empty.length > 0 && (
          <span className="text-xs text-warning-fg truncate min-w-0">
            {t('creditScore.missing', { list: empty.join(' · ') })}
          </span>
        )}
        <IconText endIcon={<ChevronRight />} className="ml-auto shrink-0 text-xs text-primary-fg">
          {t('creditScore.viewAll', { count: data.dimension_count })}
        </IconText>
      </button>
    </div>
  );
}

/**
 * For the approve decision. `refreshWhen` flips true when the approve window
 * opens, so the line shows what colleagues scored a moment ago (§5).
 */
export function CreditScoreApproveLine({ contractId, refreshWhen, compact = false }: {
  contractId: number | null;
  refreshWhen?: boolean;
  /** Beside the Approve button: two short right-aligned lines, empty categories as a count. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const { data, refetch, visible } = useCreditScore(contractId);
  const headline = useHeadline();
  const missing = useMissing();
  // refetch() ignores `enabled`, so only for a user who already sees the score.
  useEffect(() => { if (refreshWhen && visible) void refetch(); }, [refreshWhen, visible, refetch]);
  if (!data) return null;
  const empty = missing(data);
  const someScored = data.scored_count > 0;
  if (compact) {
    return (
      <div className="text-xs leading-snug text-right whitespace-nowrap">
        <div className="font-medium">
          {someScored
            ? `${t('creditScore.short')} ${t('creditScore.scoreOf', { total: data.total, max: data.max_total })}`
            : headline(data)}
        </div>
        {someScored && empty.length > 0 && (
          <div className="text-warning-fg">{t('creditScore.missingCount', { count: empty.length })}</div>
        )}
      </div>
    );
  }
  return (
    <div className="text-xs leading-snug min-w-0">
      <div className="font-medium">{headline(data)}</div>
      {someScored && empty.length > 0 && (
        <div className="text-warning-fg">{t('creditScore.missing', { list: empty.join(' · ') })}</div>
      )}
    </div>
  );
}
