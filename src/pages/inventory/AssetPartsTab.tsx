// The asset page's อะไหล่ tab (work order 2026-12-06 §3.1): the state of the
// device's parts as the device itself reported it, the tasks the backend opened
// when a part changed (with notes + acknowledge), and every value ever reported.
// One fn_asset_parts_health call, shared with the MDM status line. Shown to
// everyone who can open the asset — the RPC checks; buttons follow each task's
// can_note / can_ack. Still shows after the device left the MDM.

import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Tooltip } from 'tsp-form';
import { Activity, ClipboardList, Cpu, History, Info, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { DetailLine, DetailSection } from '../../components/DetailLine';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { RelativeDateTime } from './mdm/RelativeDateTime';
import {
  assetPartsHealthKey, refreshAfterPartsLog, useAssetPartsHealth,
  type AssetPartsHealth, type PartsHistoryRow,
} from '../nnf-extra/partsTask/partsApi';
import {
  AppleLimits, ChangeLine, ChangeWindow, NoteAckBar, StatusBadge, TaskBody, TestDataBadge, ValueBadge, usePartsText,
} from '../nnf-extra/partsTask/partsBits';

export function AssetPartsTab({ assetId }: { assetId: number }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data, error, isLoading, isFetching, refetch } = useAssetPartsHealth(assetId);

  // After a note / acknowledgement: the task order and open count change, so
  // read the whole answer again (§5.5) — the MDM line follows from the same key.
  const reload = () => {
    void qc.invalidateQueries({ queryKey: assetPartsHealthKey(assetId) });
    refreshAfterPartsLog(qc);
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto better-scroll p-4 flex flex-col gap-3" data-testid="asset-parts-tab">
      <div className="flex-none flex items-center gap-2">
        {data?.is_test_data && <TestDataBadge />}
        <div className="ml-auto">
          <Tooltip content={t('partsTask.reload')} placement="bottom">
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('partsTask.reload')}
              startIcon={<RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />}
              disabled={isFetching}
              onClick={() => void refetch()}
            />
          </Tooltip>
        </div>
      </div>

      {error ? (
        <div className="alert alert-danger">
          <XCircle size={16} />
          <span className="alert-description">{error instanceof ApiError ? translateApiError(error, t) : t('common.error')}</span>
        </div>
      ) : isLoading || !data ? (
        <div className="py-10 flex justify-center text-subtler"><Loader2 size={20} className="animate-spin" /></div>
      ) : (
        <div className={`flex flex-col gap-3 ${isFetching ? 'opacity-60' : ''} transition-opacity`}>
          <ReportingSection d={data} />
          {(data.parts.length > 0 || data.battery) && <CurrentSection d={data} />}
          {data.tasks.length > 0 && <TasksSection d={data} onSaved={reload} />}
          {data.history.length > 0 && <HistorySection d={data} />}
          <AppleLimits />
        </div>
      )}
    </div>
  );
}

function ReportingSection({ d }: { d: AssetPartsHealth }) {
  const { t } = useTranslation();
  const r = d.reporting;
  const hasAnything = d.history.length > 0 || d.tasks.length > 0;
  const alertTone = r.code === 'REPORTING' ? null : r.code === 'OS_NOT_SUPPORTED' ? 'alert-warning' : 'alert-info';
  return (
    <DetailSection icon={<Activity size={14} />} title={t('partsTask.sec.reporting')}>
      <div className="flex items-center gap-2 flex-wrap">
        <Badge size="sm" color={r.code === 'REPORTING' ? 'success' : r.code === 'OS_NOT_SUPPORTED' ? 'warning' : 'default'}>
          {t(`partsTask.reporting.${r.code}`, { defaultValue: r.code })}
        </Badge>
      </div>
      {alertTone && (
        <div className={`alert ${alertTone}`}>
          <Info size={16} />
          <span className="alert-description">
            {r.code === 'NOT_IN_MDM' && hasAnything
              ? (r.left_mdm_at
                  ? <>{t('partsTask.reportingHint.NOT_IN_MDM_HISTORY')} <DateTime value={r.left_mdm_at} showTime={false} /></>
                  : t('partsTask.reportingHint.NOT_IN_MDM_HISTORY_NO_DATE'))
              : t(`partsTask.reportingHint.${r.code}`)}
          </span>
        </div>
      )}
      {r.code === 'REPORTING' && r.parts_supported === false && (
        <div className="alert alert-info">
          <Info size={16} />
          <span className="alert-description">{t('partsTask.reportingHint.batteryOnly')}</span>
        </div>
      )}
      {r.last_report_at && (
        <DetailLine label={t('partsTask.f.lastReport')}><RelativeDateTime value={r.last_report_at} staleAfterDays={3} /></DetailLine>
      )}
      {r.first_report_at && (
        <DetailLine label={t('partsTask.f.firstReport')}><DateTime value={r.first_report_at} showTime /></DetailLine>
      )}
      {r.ios_version && <DetailLine label="iOS">{r.ios_version}</DetailLine>}
    </DetailSection>
  );
}

/** One row per part the device reported, then the battery. A part missing from
 *  `parts[]` is unknown, not fine — so it gets no row at all. */
function CurrentSection({ d }: { d: AssetPartsHealth }) {
  const { t } = useTranslation();
  const { component } = usePartsText();
  const abnormal = new Set(d.summary.abnormal.map((a) => a.component));
  const row = (key: string, name: string, value: string, since: string | null) => (
    <div
      key={key}
      className={`flex items-center gap-2 px-3 py-1.5 text-sm flex-wrap ${abnormal.has(key) ? 'bg-danger-soft' : ''}`}
      data-component={key}
    >
      <span className={`w-44 shrink-0 ${abnormal.has(key) ? 'font-semibold' : ''}`}>{name}</span>
      <ValueBadge component={key} value={value} />
      {since && <span className="ml-auto text-xs text-subtle inline-flex items-center gap-1">{t('partsTask.since')} <DateTime value={since} showTime={false} /></span>}
    </div>
  );
  return (
    <DetailSection icon={<Cpu size={14} />} title={t('partsTask.sec.current')}>
      <div className="flex flex-col divide-y divide-line border border-line rounded-md overflow-hidden">
        {d.parts.map((p) => row(p.component, component(p.component), p.value, p.since))}
        {d.battery && row('Battery', component('Battery'), d.battery.value, d.battery.since)}
      </div>
      <div className="text-xs text-subtler">{t('partsTask.missingIsUnknown')}</div>
    </DetailSection>
  );
}

function TasksSection({ d, onSaved }: { d: AssetPartsHealth; onSaved: () => void }) {
  const { t } = useTranslation();
  return (
    <DetailSection icon={<ClipboardList size={14} />} title={t('partsTask.sec.tasks', { n: d.tasks.length })}>
      {d.tasks.map((task) => (
        <div
          key={task.task_id}
          id={`parts-task-${task.task_id}`}
          className={`rounded-md border px-3 py-3 flex flex-col gap-3 scroll-mt-4 ${task.status === 'OPEN' ? 'border-warning-border' : 'border-line'}`}
          data-task={task.task_id}
        >
          <div className="flex items-center gap-x-2 gap-y-1 flex-wrap text-xs text-subtle">
            <StatusBadge task={task} />
            <span className="whitespace-nowrap">{t('partsTask.openedAt')} <DateTime value={task.opened_at} showTime /></span>
          </div>
          <TaskBody task={task} />
          <NoteAckBar
            taskId={task.task_id}
            canNote={task.can_note}
            canAck={task.can_ack}
            onSaved={onSaved}
            onAlreadyAcked={onSaved}
            boxed
          />
        </div>
      ))}
    </DetailSection>
  );
}

function HistorySection({ d }: { d: AssetPartsHealth }) {
  const { t } = useTranslation();
  const taskIds = new Set(d.tasks.map((x) => x.task_id));
  return (
    <DetailSection icon={<History size={14} />} title={t('partsTask.sec.history', { n: d.summary.history_count })}>
      <div className="flex flex-col divide-y divide-line border border-line rounded-md">
        {d.history.map((h) => <HistoryRow key={h.change_id} h={h} inList={h.task_id != null && taskIds.has(h.task_id)} />)}
      </div>
    </DetailSection>
  );
}

function HistoryRow({ h, inList }: { h: PartsHistoryRow; inList: boolean }) {
  const { t } = useTranslation();
  const { disposition } = usePartsText();
  const goToTask = () => document.getElementById(`parts-task-${h.task_id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <div className="px-3 py-2 flex flex-col gap-1" data-change={h.change_id}>
      <div className="flex items-center gap-2 flex-wrap">
        <ChangeLine change={h} isFirst={h.is_first_value} compact />
        {h.is_task && <Badge size="xs" color="warning">{t('partsTask.isTask')}</Badge>}
        {h.is_task && inList && (
          <button type="button" onClick={goToTask} className="text-xs text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer">
            {t('partsTask.goToTask')}
          </button>
        )}
        <span className="ml-auto text-xs text-subtle"><DateTime value={h.seen_at} showTime /></span>
      </div>
      {!h.is_first_value && h.not_before && <ChangeWindow notBefore={h.not_before} seenAt={h.seen_at} />}
      <div className="text-xs text-subtle inline-flex items-center gap-1.5 flex-wrap">
        <span>{t('partsTask.holderThen')}</span>
        {h.contract ? <EntityCodeLink to={`/admin/contracts/search/${h.contract.id}`} code={h.contract.code} className="font-mono" /> : <span>{t('partsTask.noContract')}</span>}
        <span>({disposition(h.disposition)})</span>
        {!h.is_first_value && (h.prev_contract?.id !== h.contract?.id) && (
          <>
            <span className="ml-2">{t('partsTask.holderBefore')}</span>
            {h.prev_contract ? <EntityCodeLink to={`/admin/contracts/search/${h.prev_contract.id}`} code={h.prev_contract.code} className="font-mono" /> : <span>{disposition(h.prev_disposition)}</span>}
          </>
        )}
      </div>
    </div>
  );
}
