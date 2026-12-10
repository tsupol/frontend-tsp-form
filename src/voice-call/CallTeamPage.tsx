// "โทรหาทีมงาน": everyone in the company who turned calling on, and one's own calls
// (UI_SUMMARY/175 §3.3). Who is online comes from the socket; nothing here polls.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowRightFromLine, Info, AlertTriangle, Ban, Loader2, Phone, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, XCircle, type LucideIcon } from 'lucide-react';
import { Badge, Button, DataTable, MobileHeader } from 'tsp-form';
import { DateTime } from '../components/DateTime';
import { formatRelativeAgo } from '../lib/format';
import { useVoiceCall } from './CallProvider';
import { CallHowModal, type CallHowTarget } from './CallHowModal';
import type { Person, RecentCall } from './types';
import { callErrorText, CALL_SETTINGS_PATH, clock, endText, forAccountText, useCallDirectory, useRecentCalls } from './voiceCall';

/** What became of a past call: the colour and the shape both say it. */
type Kind = 'out' | 'in' | 'missed' | 'failed' | 'declined';
const KIND: Record<Kind, { Icon: LucideIcon; tint: string; text: string; mark?: string }> = {
  out: { Icon: PhoneOutgoing, tint: 'bg-success-soft text-success-fg', text: '', mark: 'text-success-fg' },
  in: { Icon: PhoneIncoming, tint: 'bg-info-soft text-info-fg', text: '', mark: 'text-info-fg' },
  missed: { Icon: PhoneMissed, tint: 'bg-danger-soft text-danger-fg', text: 'text-danger-fg' },
  failed: { Icon: PhoneOff, tint: 'bg-warning-soft text-warning-fg', text: 'text-warning-fg' },
  declined: { Icon: Ban, tint: 'bg-surface-hover text-subtle', text: 'text-subtle' },
};
const LEGEND: Kind[] = ['out', 'in', 'missed', 'failed', 'declined'];
const kindOf = (r: RecentCall): Kind =>
  r.missed ? 'missed'
  : r.state === 'ENDED' && r.connected_at == null ? (r.direction === 'OUT' && r.end_reason !== 'CANCELLED' ? 'failed' : 'declined')
  : r.direction === 'OUT' ? 'out' : 'in';

function Failed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="alert alert-danger" role="alert">
      <XCircle size={16} className="shrink-0" />
      <div className="flex-1">{callErrorText(error, t)}</div>
      <Button size="sm" variant="outline" onClick={onRetry}>{t('common.retry')}</Button>
    </div>
  );
}

function Waiting() {
  const { t } = useTranslation();
  return (
    <div className="p-8 flex items-center justify-center text-subtler text-sm">
      <Loader2 size={16} className="animate-spin mr-2" />{t('common.loading')}
    </div>
  );
}

export default function CallTeamPage() {
  const { t, i18n } = useTranslation();
  // How long ago must not stand still: drawn again every minute.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick(n => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  const { me, available, online, inCall } = useVoiceCall();
  // Call now, or from a phone through a QR (work order 2026-12-10 voice_call_qr_phone).
  const [how, setHow] = useState<CallHowTarget | null>(null);
  const userId = available ? me?.user_id : undefined;
  const dir = useCallDirectory(userId);
  const recent = useRecentCalls(userId);

  // Online first; the backend already sorted by name.
  const people = useMemo(
    () => [...(dir.data?.people ?? [])].sort((a, b) => Number(online.has(b.user_id)) - Number(online.has(a.user_id))),
    [dir.data, online],
  );
  const calls = useMemo(() => recent.data?.pages.flatMap(p => p.calls) ?? [], [recent.data]);

  // Calling is not for this person: the menu is hidden, and so is the page.
  if (!available || !me) return null;
  const reason = dir.data ? dir.data.reason : me.reason;
  const down = reason === 'SERVICE_DOWN' || reason === 'LIVEKIT_DOWN' || reason === 'NOT_CONFIGURED';

  const standIns = me.stand_ins ?? [];
  const person = (p: Person) => {
    const on = online.has(p.user_id);
    // Another account of this same person: calling it is calling oneself (CALL_SELF).
    const own = standIns.some(s => s.user_id === p.user_id);
    return (
      <div className="flex items-center gap-3 px-3 py-2" data-testid="call-person" data-online={on}>
        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${on ? 'bg-success' : 'border border-line'}`}
          role="img" aria-label={t(on ? 'voiceCall.team.online' : 'voiceCall.team.offline')} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-medium truncate min-w-0">{p.calling_name}</span>
            {p.busy && <Badge size="xs" color="warning">{t('voiceCall.team.busy')}</Badge>}
            {own && <Badge size="xs" color="info" data-testid="call-own-account">{t('voiceCall.team.ownAccount')}</Badge>}
          </div>
          <div className="text-xs text-subtle">
            {p.branch_name ?? t('voiceCall.team.companyLevel')}
            {!on && <> · {t('voiceCall.team.offline')}</>}
          </div>
        </div>
        <Button size="sm" color="success" variant={on ? 'solid' : 'outline'} startIcon={<Phone />} disabled={!!reason || inCall || own}
          onClick={() => setHow({ kind: 'staff', person: { user_id: p.user_id, calling_name: p.calling_name, branch_name: p.branch_name } })}>
          {t('voiceCall.action.call')}
        </Button>
      </div>
    );
  };

  const pastCall = (r: RecentCall) => {
    const kind = kindOf(r);
    const { Icon, tint, text } = KIND[kind];
    return (
      <div className="flex items-center gap-3 px-3 py-2" data-testid="call-past" data-missed={r.missed} data-kind={kind}>
        <span className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${tint}`} role="img" aria-label={t(`voiceCall.team.kind.${kind}`)}>
          <Icon size={16} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className={`text-sm font-medium truncate ${r.missed ? 'text-danger-fg' : ''}`}>{r.other_name}</div>
          {r.for_other_account && (
            <div className="text-xs text-info-fg truncate" data-testid="call-past-for-account">
              {forAccountText(t, standIns.find(s => s.user_id === r.callee_user_id))}
            </div>
          )}
          <div className="text-xs text-subtle">
            <DateTime value={r.created_at} /> · {formatRelativeAgo(r.created_at, i18n.language, { thSuffix: true }).rel}
          </div>
        </div>
        <div className={`text-xs text-right max-w-[50%] tabular-nums ${r.state !== 'ENDED' ? 'text-success-fg' : text}`}>
          {r.missed ? t('voiceCall.team.missed')
            : r.state !== 'ENDED' ? t('voiceCall.team.ongoing')
            : r.talk_seconds != null ? clock(r.talk_seconds)
            : endText(t, r.direction === 'OUT' ? 'caller' : 'callee', r.end_reason, r.ended_by)}
        </div>
      </div>
    );
  };

  return (
    <>
      <MobileHeader className="mobile-header-scrolled-shadow md:hidden">
        <div className="mobile-header-start">
          <button
            className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
            aria-label={t('nav.openMenu', { defaultValue: 'Open menu' })}
            onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
          >
            <ArrowRightFromLine size={18} />
          </button>
        </div>
        <div className="mobile-header-title mobile-header-title-truncate">{t('voiceCall.team.title')}</div>
        <div className="mobile-header-end w-nav" />
      </MobileHeader>

      {/* Side by side, each list scrolls in itself, so reading old calls never takes the
          people away. Stacked, they go one under the other and the page scrolls. */}
      <div className="@container">
        <div className="page-content flex flex-col gap-4 md:@min-[44rem]:h-[calc(100dvh-var(--admin-strips-h,0px))]">
          <div className="flex items-center gap-2 max-md:hidden">
            <Phone size={20} />
            <h1 className="heading-2">{t('voiceCall.team.title')}</h1>
          </div>

          {/* Why calling is not possible, and the way on. */}
          {reason && (
            <div className={`alert ${down ? 'alert-warning' : 'alert-info'}`} role="alert" data-testid="call-reason" data-reason={reason}>
              {down ? <AlertTriangle size={16} className="shrink-0" /> : <Info size={16} className="shrink-0" />}
              <div className="flex-1">{t(`voiceCall.reason.${reason}`)}</div>
              {(reason === 'NEED_NAME' || reason === 'NOT_ENABLED') && (
                <Link to={CALL_SETTINGS_PATH} className="text-primary-fg hover:underline shrink-0">{t('voiceCall.team.goSettings')}</Link>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 @min-[44rem]:grid-cols-2 gap-6 min-w-0 md:@min-[44rem]:flex-1 md:@min-[44rem]:min-h-0 md:@min-[44rem]:grid-rows-[minmax(0,1fr)]">
            <section className="min-w-0 min-h-0 flex flex-col gap-2" data-testid="call-list">
              <div>
                <h2 className="font-medium">{t('voiceCall.team.people')}</h2>
                <p className="text-xs text-subtle"><span className="text-success" aria-hidden>●</span> {t('voiceCall.team.onlineHint')}</p>
              </div>
              {dir.isError && <Failed error={dir.error} onRetry={() => { void dir.refetch(); }} />}
              {dir.isLoading && <Waiting />}
              {dir.data && (
                <DataTable<Person>
                  outlined
                  className="h-auto"
                  data={people}
                  renderRow={row => person(row.original)}
                  noResults={<div className="p-8 text-center text-sm text-subtler">{t('voiceCall.team.empty')}</div>}
                />
              )}
            </section>

            <section className="min-w-0 min-h-0 flex flex-col gap-2" data-testid="call-list">
              <div>
                <h2 className="font-medium">{t('voiceCall.team.recent')}</h2>
                <div className="text-xs text-subtle flex flex-wrap gap-x-3">
                  {LEGEND.map(k => {
                    const { Icon, text, mark } = KIND[k];
                    return (
                      <span key={k} className="inline-flex items-center gap-1">
                        <Icon size={12} className={mark ?? text} aria-hidden />{t(`voiceCall.team.kind.${k}`)}
                      </span>
                    );
                  })}
                </div>
              </div>
              {recent.isError && <Failed error={recent.error} onRetry={() => { void recent.refetch(); }} />}
              {recent.isLoading && <Waiting />}
              {recent.data && (
                <DataTable<RecentCall>
                  outlined
                  className="h-auto"
                  data={calls}
                  renderRow={row => pastCall(row.original)}
                  noResults={<div className="p-8 text-center text-sm text-subtler">{t('voiceCall.team.noRecent')}</div>}
                />
              )}
              {recent.hasNextPage && (
                <Button size="sm" variant="outline" className="self-center shrink-0" disabled={recent.isFetchingNextPage}
                  onClick={() => { void recent.fetchNextPage(); }}>
                  {t('voiceCall.team.more')}
                </Button>
              )}
            </section>
          </div>
        </div>
      </div>
      <CallHowModal target={how} onClose={() => setHow(null)} />
    </>
  );
}
