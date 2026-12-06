// The right half of the parts-change queue: one fn_parts_task_detail call when
// a row is opened (never preloaded, §8) — what changed and when, both holders,
// the contract that day, contracts bound in the window, the device today, its
// other tasks, the notes and the raw evidence. The bar at the bottom writes a
// note or acknowledges (fn_parts_task_log); the answer carries the whole task,
// so the panel is redrawn from it without a second detail call (§5.5).

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, JsonPretty, Tooltip } from 'tsp-form';
import { ClipboardList, ExternalLink, FileSearch, History, Loader2, RefreshCw, Smartphone, Users, XCircle } from 'lucide-react';
import { DateTime } from '../../../components/DateTime';
import { DetailLine, DetailSection } from '../../../components/DetailLine';
import { EntityCodeLink } from '../../../components/EntityCodeLink';
import { ApiError } from '../../../lib/api';
import { translateApiError } from '../../../lib/apiErrors';
import { RelativeDateTime } from '../../inventory/mdm/RelativeDateTime';
import {
  partsDetailKey, refreshAfterPartsLog, usePartsTaskDetail,
  type PartsLogResult, type PartsTaskDetail,
} from './partsApi';
import { NoteAckBar, StatusBadge, TaskBody, TestDataBadge, ValueBadge, usePartsText } from './partsBits';

export function PartsTaskDetailPanel({ taskId }: { taskId: number }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data, error, isLoading, isFetching, refetch } = usePartsTaskDetail(taskId);

  const onSaved = (res: PartsLogResult) => {
    // The task part is new; `now` and `other_tasks` do not change by writing.
    qc.setQueryData<PartsTaskDetail>(partsDetailKey(taskId), (old) =>
      old ? { ...old, task: res.task, can_note: res.can_note, can_ack: res.can_ack } : old);
    refreshAfterPartsLog(qc);
  };
  // Someone acknowledged first: reload this task and the queue.
  const onAlreadyAcked = () => {
    void refetch();
    refreshAfterPartsLog(qc);
  };

  return (
    <>
      <div className="flex-none flex items-center h-panel-header-h px-4 border-b border-line gap-2 min-w-0">
        {data ? (
          <>
            <StatusBadge task={data.task} />
            <Link
              to={`/admin/inventory/assets/${data.task.device.asset_id}?tab=parts`}
              className="font-mono text-sm font-medium text-primary-fg hover:underline shrink-0"
            >
              {data.task.device.asset_code}
            </Link>
            <span className="text-sm text-subtle truncate">{data.task.device.product_name ?? '—'}</span>
            {data.task.is_test_data && <TestDataBadge />}
          </>
        ) : <span className="text-sm text-subtle">{t('partsTask.title')}</span>}
        <div className="ml-auto shrink-0">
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
        <div className="flex-1 p-4">
          <div className="alert alert-danger">
            <XCircle size={16} />
            <span className="alert-description">{error instanceof ApiError ? translateApiError(error, t) : t('common.error')}</span>
          </div>
        </div>
      ) : isLoading || !data ? (
        <div className="flex-1 flex items-center justify-center text-subtler"><Loader2 size={20} className="animate-spin" /></div>
      ) : (
        <>
          <div className={`flex-1 overflow-auto better-scroll px-4 py-3 flex flex-col gap-3 ${isFetching ? 'opacity-60' : ''} transition-opacity`}>
            <DetailSection icon={<ClipboardList size={14} />} title={t('partsTask.sec.task')}>
              <TaskBody
                task={data.task}
                meta={(
                  <div className="flex flex-col gap-1.5">
                    <DetailLine label={t('partsTask.f.opened')}><DateTime value={data.task.opened_at} showTime /></DetailLine>
                    {data.task.branch && <DetailLine label={t('partsTask.f.branch')}>{data.task.branch.name}</DetailLine>}
                    {data.task.company && <DetailLine label={t('partsTask.f.company')}>{data.task.company.name}</DetailLine>}
                  </div>
                )}
              />
            </DetailSection>
            <WindowContractsSection d={data} />
            <NowSection d={data} />
            <OtherTasksSection d={data} />
            <EvidenceSection evidence={data.task.evidence} />
          </div>
          <NoteAckBar
            taskId={taskId}
            canNote={data.can_note}
            canAck={data.can_ack}
            onSaved={onSaved}
            onAlreadyAcked={onAlreadyAcked}
          />
        </>
      )}
    </>
  );
}

function WindowContractsSection({ d }: { d: PartsTaskDetail }) {
  const { t } = useTranslation();
  const rows = d.task.contracts_in_window ?? [];
  if (rows.length === 0) return null;
  return (
    <DetailSection icon={<Users size={14} />} title={t('partsTask.sec.windowContracts', { n: rows.length })}>
      {rows.map((c) => (
        <div key={c.contract_id} className="flex items-center gap-2 flex-wrap text-sm">
          <EntityCodeLink to={`/admin/contracts/search/${c.contract_id}`} code={c.contract_code} className="font-mono" />
          {c.state && <span className="text-xs text-subtle">{t(`contract.state_${c.state}`, { defaultValue: c.state })}</span>}
          {c.is_loaner && <Badge size="xs" color="info">{t('partsTask.loaner')}</Badge>}
          <span className="text-xs text-subtle inline-flex items-center gap-x-3 gap-y-0.5 flex-wrap">
            {c.activated_at && <span>{t('partsTask.activated')} <DateTime value={c.activated_at} showTime={false} /></span>}
            {c.handed_over_at && <span>{t('partsTask.handedOver')} <DateTime value={c.handed_over_at} showTime={false} /></span>}
            {c.closed_at && <span>{t('partsTask.closed')} <DateTime value={c.closed_at} showTime={false} /></span>}
          </span>
        </div>
      ))}
    </DetailSection>
  );
}

/** The device TODAY — kept apart from the task's snapshot above. */
function NowSection({ d }: { d: PartsTaskDetail }) {
  const { t } = useTranslation();
  const { component, disposition } = usePartsText();
  const n = d.now;
  if (!n) return null;
  return (
    <DetailSection
      icon={<Smartphone size={14} />}
      title={t('partsTask.sec.now')}
      action={
        <Link to={`/admin/inventory/assets/${d.task.device.asset_id}?tab=parts`} className="text-xs text-primary-fg hover:underline inline-flex items-center gap-1">
          {t('partsTask.openAsset')}<ExternalLink size={11} />
        </Link>
      }
    >
      <DetailLine label={t('partsTask.f.inMdm')}>{n.in_mdm ? t('partsTask.inMdm') : t('partsTask.leftMdm')}</DetailLine>
      {n.last_report_at && <DetailLine label={t('partsTask.f.lastReport')}><RelativeDateTime value={n.last_report_at} staleAfterDays={3} /></DetailLine>}
      {n.health && Object.keys(n.health).length > 0 && (
        <DetailLine label={t('partsTask.f.parts')}>
          {Object.entries(n.health).map(([c, v]) => (
            <span key={c} className="inline-flex items-center gap-1 text-xs">
              {component(c)} <ValueBadge component={c} value={v} />
            </span>
          ))}
        </DetailLine>
      )}
      {n.battery_health && <DetailLine label={component('Battery')}><ValueBadge component="Battery" value={n.battery_health} /></DetailLine>}
      <DetailLine label={t('partsTask.f.holderNow')}>
        {disposition(n.disposition)}
        {n.holder_as_of && <span className="text-xs text-subtle">({t('partsTask.asOf')} <DateTime value={n.holder_as_of} showTime />)</span>}
      </DetailLine>
    </DetailSection>
  );
}

function OtherTasksSection({ d }: { d: PartsTaskDetail }) {
  const { t } = useTranslation();
  const { component } = usePartsText();
  if (d.other_tasks.length === 0) return null;
  return (
    <DetailSection icon={<History size={14} />} title={t('partsTask.sec.otherTasks', { n: d.other_tasks.length })}>
      {d.other_tasks.map((o) => (
        <Link
          key={o.task_id}
          to={`/admin/nnf-extra/parts-task/${o.task_id}${o.status === 'ACKED' ? '?view=ACKED' : ''}`}
          className="rounded-md border border-line px-3 py-2 flex items-center gap-2 flex-wrap text-sm no-underline text-fg hover:bg-surface-hover"
        >
          <StatusBadge task={o} />
          <span>{o.components.map(component).join(', ')}</span>
          {o.contract_code && <span className="font-mono text-xs text-subtle">{o.contract_code}</span>}
          <span className="ml-auto text-xs text-subtle"><DateTime value={o.opened_at} showTime={false} /></span>
        </Link>
      ))}
    </DetailSection>
  );
}

/** What the device actually sent — raw JSON, shape not fixed. Hidden until asked. */
function EvidenceSection({ evidence }: { evidence: unknown }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (evidence == null) return null;
  return (
    <DetailSection
      icon={<FileSearch size={14} />}
      title={t('partsTask.sec.evidence')}
      action={
        <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)}>
          {open ? t('partsTask.hideEvidence') : t('partsTask.showEvidence')}
        </Button>
      }
    >
      {open ? <JsonPretty data={evidence} /> : <div className="text-xs text-subtle">{t('partsTask.evidenceHint')}</div>}
    </DetailSection>
  );
}
