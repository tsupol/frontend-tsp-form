// "สายในแอป" of one contract (IMPLEMENT 2026-12-15 contract_call_log_2028_2029):
// every call made through the app on this contract, newest first — the staff's
// calls (CUSTOMER) and the calls the system makes by itself: after hand-over (WELCOME)
// and about an overdue amount (OVERDUE, mig 2082).
// Read only: no call-again button here (owner 12-15).
//
// - fn_contract_voice_calls, 20 a page, the next page from the last row's id.
// - The query sits under RECENT_KEY, so the end of any call made from this screen
//   (CallProvider's refresh) reads the first page again. Nothing polls.
// - Talk time is the backend's talk_seconds, the outcome its end_reason: never
//   worked out from timestamps.
// - The caller of a system call is "ระบบ NNF · …" — its staff is the system account
//   (staff_user_id 0), whose username must never reach the screen, also for a kind
//   this file does not know yet.

import { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Ban, BellRing, Bot, Loader2, PhoneCall, PhoneOff, PhoneOutgoing, Sparkles, type LucideIcon } from 'lucide-react';
import { Alert, Badge, Button, DataTable } from 'tsp-form';
import { DateTime } from '../components/DateTime';
import { formatRelativeAgo } from '../lib/format';
import { apiClient, ApiError } from '../lib/api';
import { SpokenLine, type Spoken } from './SpokenLine';
import { clock, endText, RECENT_KEY } from './voiceCall';
import type { CallState, EndReason, LesseeRole, Side } from './types';

export interface ContractCall {
  id: number;
  kind: 'CUSTOMER' | 'WELCOME' | 'OVERDUE';
  state: CallState;
  created_at: string;
  ended_at: string | null;
  end_reason: EndReason | null;
  ended_by: Side | null;
  /** The backend's fault flag: the trouble was ours, not the customer's. */
  is_fault: boolean | null;
  phone_rang: boolean | null;
  /** Seconds of sound; null = the sound never connected. */
  talk_seconds: number | null;
  /** The name the customer's screen showed. */
  display_name: string | null;
  customer_role: LesseeRole | null;
  /** 0 = the system made the call. */
  staff_user_id: number | null;
  staff_username: string | null;
  /** mig 2029; null for the system's own calls. */
  staff_display_name: string | null;
  /** mig 2084: what an overdue-notice call said; null for other kinds and older calls. */
  spoken?: Spoken | null;
}

interface ContractCallsPage { contract_id: number; calls: ContractCall[] }

const PAGE = 20;

export const contractCallsKey = (contractId: number) => [...RECENT_KEY, 'contract', contractId];

export function useContractCalls(contractId: number) {
  return useInfiniteQuery({
    queryKey: contractCallsKey(contractId),
    queryFn: ({ pageParam }) => apiClient.rpc<ContractCallsPage>('fn_contract_voice_calls', {
      p_contract_id: contractId, p_limit: PAGE, p_before_id: pageParam,
    }),
    initialPageParam: null as number | null,
    getNextPageParam: last => (last.calls.length < PAGE ? undefined : last.calls[last.calls.length - 1].id),
    // Read again each time the list is shown: a welcome call happens with nobody
    // pressing anything, and the app-wide 5 minutes would hide it (WO §5).
    staleTime: 0,
    // A refusal is final (403 hides the section); a network failure is tried again.
    retry: (n, e) => !(e instanceof ApiError && e.httpStatus != null && e.httpStatus >= 400 && e.httpStatus < 500) && n < 2,
  });
}

/** 403: this person may not read the contract's calls — the section is not shown at all. */
export const isCallLogRefused = (e: unknown) => e instanceof ApiError && e.httpStatus === 403;

/** What became of a call: colour and shape both say it. */
type Outcome = 'talked' | 'ongoing' | 'notAnswered' | 'fault';
const OUTCOME: Record<Outcome, { Icon: LucideIcon; tint: string; text: string }> = {
  talked: { Icon: PhoneOutgoing, tint: 'bg-success-soft text-success-fg', text: '' },
  ongoing: { Icon: PhoneCall, tint: 'bg-info-soft text-info-fg', text: 'text-info-fg' },
  notAnswered: { Icon: Ban, tint: 'bg-surface-hover text-subtle', text: 'text-subtle' },
  fault: { Icon: PhoneOff, tint: 'bg-warning-soft text-warning-fg', text: 'text-warning-fg' },
};
const LEGEND: Outcome[] = ['talked', 'notAnswered', 'fault'];
const outcomeOf = (c: ContractCall): Outcome =>
  c.ended_at == null ? 'ongoing'
  : c.is_fault ? 'fault'
  : c.talk_seconds != null ? 'talked'
  : 'notAnswered';

/** The calls the system makes: their own icon, and the words for who called. */
const SYSTEM_CALL: Partial<Record<ContractCall['kind'], { Icon: LucideIcon; caller: string; legend: string }>> = {
  WELCOME: { Icon: Sparkles, caller: 'welcomeCaller', legend: 'welcomeLegend' },
  OVERDUE: { Icon: BellRing, caller: 'overdueCaller', legend: 'overdueLegend' },
};
const systemCallOf = (c: ContractCall) =>
  SYSTEM_CALL[c.kind] ?? (c.staff_user_id === 0 ? { Icon: Bot, caller: 'systemCaller' } : null);

const STATE_KEY: Record<CallState, string> = {
  DIALING: 'calling', RINGING: 'ringing', CONNECTING: 'connecting', IN_CALL: 'talking', ENDED: 'talking',
};

export function ContractCallLog({ contractId }: { contractId: number }) {
  const { t, i18n } = useTranslation();
  const q = useContractCalls(contractId);
  const calls = useMemo(() => q.data?.pages.flatMap(p => p.calls) ?? [], [q.data]);

  if (q.isError && isCallLogRefused(q.error)) return null;

  const row = (c: ContractCall) => {
    const outcome = outcomeOf(c);
    const { tint, text } = OUTCOME[outcome];
    const system = systemCallOf(c);
    const Icon = system?.Icon ?? OUTCOME[outcome].Icon;
    const who = system ? t(`voiceCall.contractLog.${system.caller}`) : (c.staff_display_name?.trim() || c.staff_username || '—');
    const sub = [
      c.customer_role === 'CO_LESSEE' ? t('voiceCall.contractLog.toCoLessee') : null,
      c.ended_by ? t(`voiceCall.contractLog.endedBy.${c.ended_by}`, { defaultValue: '' }) || null : null,
    ].filter(Boolean);
    return (
      <div className="px-3 py-2 flex flex-col gap-1" data-testid="contract-call" data-id={c.id} data-kind={c.kind} data-outcome={outcome}>
        <div className="flex items-center gap-3">
          <span className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${tint}`} role="img"
            aria-label={t(`voiceCall.contractLog.outcome.${outcome}`)}>
            <Icon size={16} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className={`text-sm font-medium ${system ? '' : 'truncate'}`}>{who}</div>
            <div className="text-xs text-subtle">
              <DateTime value={c.created_at} /> · {formatRelativeAgo(c.created_at, i18n.language, { thSuffix: true }).rel}
              {sub.length > 0 && <> · {sub.join(' · ')}</>}
            </div>
          </div>
          <div className={`text-xs text-right max-w-[50%] flex flex-col items-end gap-0.5 ${text}`}>
            {outcome === 'ongoing' ? (
              <span>{t('voiceCall.contractLog.ongoing')} · {t(`voiceCall.status.${STATE_KEY[c.state]}`)}</span>
            ) : (
              <>
                <span>{endText(t, 'caller', c.end_reason, c.ended_by)}</span>
                {c.talk_seconds != null && (
                  <span className="tabular-nums text-fg">{t('voiceCall.contractLog.talk', { time: clock(c.talk_seconds) })}</span>
                )}
                {c.is_fault && <Badge size="xs" color="warning">{t('voiceCall.contractLog.fault')}</Badge>}
              </>
            )}
          </div>
        </div>
        {/* Under the name: the icon (2rem) + the gap (.75rem). */}
        <div className="pl-11 empty:hidden"><SpokenLine key={c.id} spoken={c.spoken} ended={c.ended_at != null} /></div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-2 min-w-0" data-testid="contract-call-log">
      <div className="text-xs text-subtle flex flex-wrap gap-x-3">
        {LEGEND.map(k => {
          const { Icon, tint } = OUTCOME[k];
          return (
            <span key={k} className="inline-flex items-center gap-1">
              <Icon size={12} className={tint.split(' ').find(c => c.startsWith('text-'))} aria-hidden />
              {t(`voiceCall.contractLog.outcome.${k}`)}
            </span>
          );
        })}
        {Object.values(SYSTEM_CALL).map(({ Icon, legend }) => (
          <span key={legend} className="inline-flex items-center gap-1">
            <Icon size={12} aria-hidden />{t(`voiceCall.contractLog.${legend}`)}
          </span>
        ))}
      </div>
      {q.isError && (
        <Alert
          color="danger"
          role="alert"
          actions={<Button size="sm" variant="outline" onClick={() => { void q.refetch(); }}>{t('common.retry')}</Button>}
        >
          {t('voiceCall.error.network')}
        </Alert>
      )}
      {q.isLoading && (
        <div className="p-8 flex items-center justify-center text-subtler text-sm">
          <Loader2 size={16} className="animate-spin mr-2" />{t('common.loading')}
        </div>
      )}
      {q.data && (
        <DataTable<ContractCall>
          outlined
          className="h-auto"
          data={calls}
          renderRow={r => row(r.original)}
          noResults={<div className="p-8 text-center text-sm text-subtler">{t('voiceCall.contractLog.empty')}</div>}
        />
      )}
      {q.hasNextPage && (
        <Button size="sm" variant="outline" className="self-center shrink-0" disabled={q.isFetchingNextPage}
          onClick={() => { void q.fetchNextPage(); }}>
          {t('voiceCall.team.more')}
        </Button>
      )}
    </div>
  );
}
