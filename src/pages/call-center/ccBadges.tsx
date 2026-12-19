// Shared visual bits for the collection call-center: flag chips (DB-driven color),
// skip-reason badge, dunning-status badge. Colors come from v_ref_contract_flag_levels;
// labels come from FE i18n; unknown codes render raw with a neutral color.

import { useTranslation } from 'react-i18next';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { Link } from 'react-router-dom';
import { Badge, Tooltip, IconText } from 'tsp-form';
import { AlertTriangle, Cpu, User, Wrench, Store, Repeat, CalendarClock, ExternalLink, Hourglass } from 'lucide-react';
import { RELIEF_COLOR, reliefUntilText } from '../../lib/relief';
import { DateTime } from '../../components/DateTime';
import { flagTone, type FlagLevelRef } from './callCenterApi';

function flagLabel(t: (k: string, o?: Record<string, unknown>) => string, code: string): string {
  const translated = t(`callCenter.flagLevel.${code}`, { defaultValue: '' });
  return translated || code;
}

function flagRank(levels: FlagLevelRef[] | undefined, code: string): number | null {
  return levels?.find(l => l.code === code)?.severity_rank ?? null;
}

/** A single flag: source icon tinted with the level color + the level label.
 *  No dot — the icon's color IS the level; its shape (cpu/user) is the source.
 *  Detail-panel style (labels visible). List rows use FlagDot instead. */
export function FlagChip({
  code,
  source,
  showSourceLabel = false,
}: {
  code: string;
  source: 'auto' | 'manual';
  /** Also render the source word ("auto"/"manual") before the level. */
  showSourceLabel?: boolean;
}) {
  const { t } = useTranslation();
  const Icon = source === 'auto' ? Cpu : User;
  const color = flagTone(code).fill;
  const sourceWord = t(source === 'auto' ? 'callCenter.flagAuto' : 'callCenter.flagManual');
  return (
    <Tooltip content={`${sourceWord}: ${flagLabel(t, code)}`}>
      <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap">
        <Icon size={13} className="shrink-0" style={{ color }} />
        {showSourceLabel && <span className="text-subtle">{sourceWord}</span>}
        <span>{flagLabel(t, code)}</span>
      </span>
    </Tooltip>
  );
}

/** A single flag as a tsp-form badge carrying the level NAME. The word is
 *  what's read — the colour only reinforces it. `emphasize` rings the Auto
 *  badge when auto and manual disagree. */
function FlagDot({
  code, levels, source, emphasize = false,
}: {
  code: string;
  levels: FlagLevelRef[] | undefined;
  source: 'auto' | 'manual';
  emphasize?: boolean;
}) {
  const { t } = useTranslation();
  const tone = flagTone(code);
  const rank = flagRank(levels, code);
  const sourceWord = t(source === 'auto' ? 'callCenter.flagAuto' : 'callCenter.flagManual');
  const full = `${sourceWord}: ${flagLabel(t, code)}${rank != null ? ` (${rank})` : ''}`;
  return (
    <Tooltip content={full}>
      <Badge
        size="xs"
        color={tone.badge}
        variant={tone.variant}
        aria-label={full}
        className={`shrink-0 ${emphasize ? 'ring-2 ring-offset-1 ring-warning-fg' : ''}`}
      >
        {flagLabel(t, code)}
      </Badge>
    </Tooltip>
  );
}

/**
 * Auto + manual flag pair, shown side by side (never merged).
 *
 * `compact` (dense list rows): two colored circles with the severity_rank
 *   number inside + short "Auto:"/"Manual:" prefixes — no level text. When the
 *   flags diverge the Auto circle gets a warning ring (no words).
 * `showLabels` (detail panel): source icon + full level label per flag, plus a
 *   warning marker on divergence.
 */
export function FlagPair({
  auto,
  manual,
  divergent,
  levels,
  showLabels = false,
  compact = false,
}: {
  auto: string;
  manual: string;
  divergent: boolean;
  levels: FlagLevelRef[] | undefined;
  showLabels?: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();

  if (compact) {
    // Source is the icon (cpu = auto, user = manual), level is the pill's word.
    // Spelling out "Auto:"/"Manual:" as well doubled the row's text for no
    // extra information, and pushed the actual level off the end on mobile.
    return (
      <span className="inline-flex items-center gap-2">
        <span className="inline-flex items-center gap-1">
          <Cpu size={12} className="shrink-0 text-subtle" />
          <FlagDot code={auto} levels={levels} source="auto" emphasize={divergent} />
        </span>
        <span className="inline-flex items-center gap-1">
          <User size={12} className="shrink-0 text-subtle" />
          <FlagDot code={manual} levels={levels} source="manual" />
        </span>
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 [&>.tooltip-trigger]:flex">
      <FlagChip code={auto} source="auto" showSourceLabel={showLabels} />
      <FlagChip code={manual} source="manual" showSourceLabel={showLabels} />
      {divergent && (
        <Tooltip content={t('callCenter.flagDivergent')}>
          <AlertTriangle size={13} className="text-warning-fg shrink-0" />
        </Tooltip>
      )}
    </span>
  );
}

/** "System paused dunning" badge — shown, never hides the row. */
export function SkipReasonBadge({ reason }: { reason: string | null }) {
  const { t } = useTranslation();
  if (!reason) return null;
  const label = t(`callCenter.skipReason.${reason}`, { defaultValue: reason });
  return <Badge size="sm" color="warning">{label}</Badge>;
}

export function DunningStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  if (status === 'ACTIVE') return null; // active is the default — no badge noise
  const label = t(`callCenter.dunningStatus.${status}`, { defaultValue: status });
  const color = status === 'WAIT_FOR_LEGAL' ? 'danger' : 'info';
  return <Badge size="sm" color={color}>{label}</Badge>;
}

/** Device-context badges: in-repair / deposited / has-loaner. Each is a distinct
 *  business signal for the collector — "may not truly be in default" / "we hold
 *  their device" / "another company asset is out with them". `loanerProminent`
 *  bumps the loaner chip to a solid danger fill for the repo team. */
export function DeviceContextBadges({
  inRepair, deposited, hasLoaner, loanerProminent = false,
}: {
  inRepair: boolean;
  deposited: boolean;
  hasLoaner: boolean;
  loanerProminent?: boolean;
}) {
  const { t } = useTranslation();
  if (!inRepair && !deposited && !hasLoaner) return null;
  return (
    <>
      {inRepair && (
        <Badge size="sm" color="info" startIcon={<Wrench size={11} />}>
          {t('callCenter.deviceInRepair')}
        </Badge>
      )}
      {deposited && (
        <Badge size="sm" color="warning" startIcon={<Store size={11} />}>
          {t('callCenter.deviceDeposited')}
        </Badge>
      )}
      {hasLoaner && (
        <Badge size="sm" color={loanerProminent ? 'danger' : 'info'} startIcon={<Repeat size={11} />}>
          {t('callCenter.hasLoaner')}
        </Badge>
      )}
    </>
  );
}

/** "มีนัด <date>" badge — an open promise-to-pay. Dunning is suppressed while
 *  it stands, so this tells the collector not to call again. */
export function AppointmentBadge({ date, time }: { date: string | null; time?: string | null }) {
  const { t } = useTranslation();
  if (!date) return null;
  return (
    <Badge size="sm" color="success" startIcon={<CalendarClock size={11} />}>
      {t('callCenter.appointmentOn')} <DateTime value={date} showTime={false} />{time ? ` ${time}` : ''}
    </Badge>
  );
}

/** 24-hour relief still running — purple, with when it ends (IMPLEMENT 2026-11-12
 *  relief_24h_for_collectors §5). Same colour as the mark on the queue floor. */
export function ReliefBadge({ until }: { until: string | null }) {
  const { t } = useTranslation();
  const mdmEnabled = useMdmEnabled();
  if (!until || !mdmEnabled) return null;
  return (
    <Badge
      size="sm"
      startIcon={<Hourglass size={11} />}
      style={{ ['--color-badge-default-bg' as string]: RELIEF_COLOR, ['--color-badge-default-fg' as string]: '#fff' }}
      data-testid="cc-relief-badge"
    >
      {reliefUntilText(t, until)}
    </Badge>
  );
}

/** "Product (code)" where the code links to the asset page. Used for both the
 *  bound device and the loaner (mig 883/885). code is the clickable part. */
export function DeviceLink({
  deviceId, code, product, stacked = false, className = '',
}: {
  deviceId: number | null;
  code: string | null;
  product: string | null;
  /** Model on one line, code under it — for detail boxes with room. List rows
   *  keep the single line. */
  stacked?: boolean;
  className?: string;
}) {
  if (!code && !product) return null;
  return (
    <span className={`${stacked ? 'inline-flex flex-col items-start gap-0.5' : 'inline-flex items-center gap-1.5'} min-w-0 ${className}`}>
      {/* Detail box: a long model wraps. As one line it pushed the narrow pane sideways. */}
      {product && <span className={stacked ? '' : 'truncate relative top-px'}>{product}</span>}
      {code && (
        deviceId ? (
          // A real link, not a button: ctrl/cmd-click and middle-click open the
          // device in a new tab, and the address shows on hover. stopPropagation
          // so clicking it inside a clickable row doesn't also open that row.
          <Link
            to={`/admin/inventory/assets/${deviceId}`}
            onClick={(e) => e.stopPropagation()}
            className="shrink-0 text-primary-fg hover:underline inline-flex font-mono text-xs"
          >
            <IconText endIcon={<ExternalLink />}>{code}</IconText>
          </Link>
        ) : (
          <span className="shrink-0 font-mono text-xs text-subtle">{code}</span>
        )
      )}
    </span>
  );
}
