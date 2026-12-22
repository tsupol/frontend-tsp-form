// Components shared by the two recovered-device screens (ยึดสำเร็จแล้ว list and
// รายงานยึดเครื่อง): the row, the "ตอนนี้" line, the mine/all switch, the company
// picker and the error band. One row component so the list under the report
// chart looks exactly like the list on its own (spec §5). Helpers and hooks live
// in repoRecoveredHelpers.ts.
// Spec: UI_FEEDBACK/2026-11-28_IMPLEMENT_repo_recovered_menu_and_report_1806.md

import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, IconText, Select, Tooltip } from 'tsp-form';
import { ExternalLink, User, RotateCw, AlertTriangle } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { HomePin } from '../../components/homePin/HomePin';
import { FieldFindMark } from '../../components/fieldFind/FieldFindMark';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import type { RepoRecoveredCompany, RepoRecoveredRow } from './repoRecoveredApi';
import {
  bucketLabel, closeReasonLabel, companyBadgeColor, contractStateLabel, methodLabel, repoStatusLabel,
} from './repoRecoveredHelpers';

// ── "ตอนนี้" line — built in the order of spec §4's table ──────────────────
export function RecoveredNowLine({ row }: { row: RepoRecoveredRow }) {
  const { t } = useTranslation();
  return (
    <span>
      <span className="text-subtle">{t('repo.recovered.nowLabel')} </span>
      {row.contract_closed_at ? (
        <>
          {t('repo.recovered.nowClosed')} <DateTime value={row.contract_closed_at} showTime={false} />
          {row.contract_state && <> — {contractStateLabel(row.contract_state, t)}</>}
          {row.contract_close_reason && <> ({closeReasonLabel(row.contract_close_reason, t)})</>}
        </>
      ) : (
        t('repo.recovered.nowOpen')
      )}
      {' · '}
      {row.device_still_on_contract === true
        // Never the bucket here: it would say "with the customer" while the device
        // is already back with us — stock isn't moved until the branch unbinds it.
        ? t('repo.recovered.deviceStillOnContract')
        : row.device_bucket
          ? (row.device_branch_name
            ? t('repo.recovered.deviceAtBranch', { bucket: bucketLabel(row.device_bucket, t), branch: row.device_branch_name })
            : t('repo.recovered.deviceAt', { bucket: bucketLabel(row.device_bucket, t) }))
          : t('repo.recovered.deviceUnknown')}
      {/* The job's own state, only once it has moved on from "recovered". */}
      {row.dunning_status && row.dunning_status !== 'REPO_COMPLETED' && (
        <> · {t('repo.recovered.jobNow', { status: repoStatusLabel(row.dunning_status, t) })}</>
      )}
    </span>
  );
}

const dash = (v: string | number | null | undefined): string => (v == null || v === '' ? '—' : String(v));

/** One recovery. The caller wraps it in the DataTable row (click / selection). */
export function RecoveredRowView({ row }: { row: RepoRecoveredRow }) {
  const { t } = useTranslation();
  const r = row;
  return (
    <div className="flex flex-col gap-1 min-w-0">
      {/* Wraps on a narrow list: code · company · branch · who never push the row wider than the rail. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        {/* A real link, so ctrl/cmd-click and middle-click open the contract in a
            new tab; a plain click stays with the row. */}
        <Tooltip content={t('repo.pool.openContract')} placement="top">
          <Link
            to={`/admin/contracts/search/${r.contract_id}`}
            onClick={(e) => e.stopPropagation()}
            className="font-mono text-sm font-medium text-primary-fg hover:underline min-w-0"
          >
            <IconText endIcon={<ExternalLink />} truncate>{r.contract_code_display}</IconText>
          </Link>
        </Tooltip>
        {/* One unit, so the two touch; gone from the row's gaps when neither is drawn. */}
        <span className="inline-flex items-center shrink-0 empty:hidden">
          <HomePin contractId={r.contract_id} known={r.home_known} canView={r.can_view_location} size={16} />
          <FieldFindMark row={r} />
        </span>
        <Badge size="xs" color={companyBadgeColor(r.company_id)} className="shrink-0">{r.company_name}</Badge>
        {r.branch_name && <span className="text-xs text-subtle truncate min-w-0">{r.branch_name}</span>}
        <span className="ml-auto min-w-0">
          {r.is_mine ? (
            <Badge size="xs" color="success">{t('repo.recovered.mineBadge')}</Badge>
          ) : (
            <IconText className="text-xs text-subtle" startIcon={<User />} truncate>{dash(r.agent_username)}</IconText>
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 text-xs min-w-0">
        <span className="truncate min-w-0">{dash(r.customer_name)}</span>
        <span className="ml-auto text-subtle">
          {t('repo.recovered.recoveredAt')} <DateTime value={r.recovered_at} showTime />
          {' · '}
          {r.days_since === 0 ? t('repo.recovered.today') : t('repo.recovered.daysAgo', { count: r.days_since })}
        </span>
      </div>
      <div className="text-xs text-subtle min-w-0">
        {dash(r.product_display_name)}
        {' · '}<span className="font-mono">{dash(r.device_code_display)}</span>
        {' · '}{methodLabel(r.method_code, t)}
        {r.signing_code_display && <> (<span className="font-mono">{r.signing_code_display}</span>)</>}
        {' · '}{t('repo.recovered.visits', { count: r.visit_count ?? 0, value: dash(r.visit_count) })}
        {' · '}{t('repo.recovered.photos', { value: dash(r.photo_count) })}
        {' · '}{t('repo.recovered.notes', { value: dash(r.note_count) })}
      </div>
      <div className="text-xs min-w-0">
        <RecoveredNowLine row={r} />
      </div>
    </div>
  );
}

export function MineSwitch({ mine, onChange }: { mine: boolean | null; onChange: (v: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <div className="btn-group">
      <Button
        size="sm"
        variant={mine === true ? 'solid' : 'outline'}
        color={mine === true ? 'primary' : 'default'}
        onClick={() => onChange(true)}
        aria-pressed={mine === true}
      >
        {t('repo.recovered.mine')}
      </Button>
      <Button
        size="sm"
        variant={mine === false ? 'solid' : 'outline'}
        color={mine === false ? 'primary' : 'default'}
        onClick={() => onChange(false)}
        aria-pressed={mine === false}
      >
        {t('repo.recovered.all')}
      </Button>
    </div>
  );
}

/** Company picker — the caller hides it with 0 or 1 company (nothing to pick,
 *  spec §4). The count after each name is the RPC's all_mine / all_count for
 *  the switch's position. */
export function CompanyPicker({ companies, value, onChange, mine }: {
  companies: RepoRecoveredCompany[];
  value: number | null;
  onChange: (id: number | null) => void;
  mine: boolean | null;
}) {
  const { t } = useTranslation();
  const options = useMemo(
    () => companies.map((c) => ({
      value: String(c.company_id),
      label: `${c.company_name} (${mine ? c.all_mine : c.all_count})`,
    })),
    [companies, mine],
  );
  return (
    <Select
      options={options}
      value={value == null ? null : String(value)}
      onChange={(v) => onChange(v ? Number(v as string) : null)}
      placeholder={t('repo.recovered.allCompanies')}
      size="sm"
      clearable
      showChevron
      searchable={companies.length > 8}
    />
  );
}

/** A failed request: the standard error text + retry (spec §4 "คำขอล้ม"). */
export function RecoveredErrorBand({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  const msg = error instanceof ApiError ? translateApiError(error, t) : t('common.error');
  return (
    <Alert
      color="danger"
      className="m-2"
      icon={<AlertTriangle />}
      description={msg}
      actions={<Button variant="outline" size="sm" startIcon={<RotateCw />} onClick={onRetry}>{t('common.retry')}</Button>}
    />
  );
}
