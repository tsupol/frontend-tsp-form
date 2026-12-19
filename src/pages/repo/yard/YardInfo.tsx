// The yard's one "?" button: what the marks in the picture mean, and how fresh the picture is
// (Ton 2026-12-19: the legend and the separate "i" with only a time became one). Pointing at it
// answers "how old is this?"; a click opens the whole thing, laid out like the queue's legend
// (QueueLegend): the mark as it looks in the scene on the left, its meaning on the right.
// A failed refresh turns the button into the warning sign; the words stand in the counts row.

import { useState, type CSSProperties, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Button, PopOver, Tooltip } from 'tsp-form';
import { AlertTriangle, CircleHelp, Lock, MapPin, Sparkles } from 'lucide-react';
import { DateTime } from '../../../components/DateTime';
import { useMdmEnabled } from '../../../hooks/useMdmEnabled';
import type { YardData, YardLane } from './yardApi';
import { BAND_TONE, LANE_TONE } from './yardWorld';

// = MINE_RING / OTHERS_RING / ATTEMPT_COLOR in YardScene
const MINE = '#16a34a';
const OTHERS = '#64748b';
const ATTEMPT = '#1f2d3a';

/** The pill over a head; its words sit where the scene's do (--text-shift-y). */
const Tag = ({ children, end, className = '', style }: { children: ReactNode; end?: ReactNode; className?: string; style?: CSSProperties }) => (
  <span className={`dq-lg-tag ${className}`} style={style}><span className="dq-shift">{children}</span>{end}</span>
);

function Row({ sample, children }: { sample: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="dq-lg-sample">{sample}</div>
      <div>{children}</div>
    </>
  );
}

export function YardInfo({ data, failed, byShop, shopColor }: {
  data: YardData | undefined;
  /** The last refresh did not come through; `data` is the one before it. */
  failed: boolean;
  /** People stand grouped by shop (the shop is on a sign), not in line (a dot on each tag). */
  byShop: boolean;
  /** The first shop's colour, for the sample dot. */
  shopColor: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const mdmEnabled = useMdmEnabled();
  const rules = data?.rules;
  // Left to right, as in the scene; the day limits are the RPC's own (`rules`).
  const lanes: { code: YardLane; key?: string; days?: number }[] = [
    { code: 'FIX_RECENT', key: 'fixRecent', days: rules?.fix_recent_days },
    { code: 'FIX_OLD', key: 'fixOld', days: rules?.fix_recent_days },
    { code: 'MDM_ALIVE', key: 'alive', days: rules?.mdm_alive_days },
    { code: 'MDM_SILENT', key: 'silent', days: rules?.mdm_alive_days },
    { code: 'NO_MDM' },
  ];
  const every = data && <Trans i18nKey="repoYard.info.everySec" values={{ n: data.refresh_sec }} components={{ b: <b /> }} />;

  return (
    <PopOver
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom"
      align="end"
      width="380px"
      maxHeight="640px"
      trigger={(
        <Tooltip
          disabled={open}
          placement="bottom"
          content={(
            <div className="flex flex-col gap-0.5">
              <div className="font-medium">{t('repoYard.info.title')}</div>
              {failed && <div>{t('dunningQueue.refreshFailed')}</div>}
              {data && <div>{t('repoYard.info.updated')} <DateTime value={data.generated_at} /></div>}
              {data && <div>{t('repoYard.info.next')} {every}</div>}
            </div>
          )}
        >
          <Button size="sm" variant="ghost" aria-label={failed ? t('dunningQueue.refreshFailed') : t('repoYard.info.title')} aria-expanded={open}
            startIcon={failed ? <AlertTriangle className="text-warning-fg" /> : <CircleHelp />} onClick={() => setOpen(v => !v)} />
        </Tooltip>
      )}
    >
      <div className="dq-legend yd-legend">
        <h4>{t('repoYard.info.fresh')}</h4>
        <div className="dq-lg-grid">
          <Row sample={<span className="dq-lg-word">{t('repoYard.info.updated')}</span>}>
            {data ? <b><DateTime value={data.generated_at} /></b> : '—'}
            {failed && <div className="text-warning-fg">{t('dunningQueue.refreshFailed')}</div>}
          </Row>
          {data && <Row sample={<span className="dq-lg-word">{t('repoYard.info.next')}</span>}>{every}</Row>}
        </div>

        <h4>{t('repoYard.info.tag')}</h4>
        <div className="dq-lg-grid">
          <Row sample={byShop ? <i className="yd-dot" style={{ background: shopColor }} /> : <Tag className="yd-lg-strip" style={{ ['--shop' as string]: shopColor }}>12</Tag>}>{t(byShop ? 'repoYard.info.shopSign' : 'repoYard.info.shop')}</Row>
          <Row sample={<Tag>12</Tag>}>{t('repoYard.info.days')}</Row>
          <Row sample={<Tag className="dq-tag-never">12</Tag>}>{t('repoYard.info.daysRed')}</Row>
          <Row sample={<i className="dq-tag-repo" style={{ background: BAND_TONE.NEW }}><Sparkles size={10} strokeWidth={2.6} /></i>}>
            <Trans i18nKey="repoYard.info.isNew" values={{ d: rules?.new_days ?? '—' }} components={{ b: <b /> }} />
          </Row>
          <Row sample={<i className="dq-tag-repo" style={{ background: LANE_TONE.FIX_RECENT }}><MapPin size={10} strokeWidth={2.6} /></i>}>{t('repoYard.markFix')}</Row>
          {mdmEnabled && <Row sample={<i className="dq-tag-repo" style={{ background: '#dc2626' }}><Lock size={10} strokeWidth={2.6} /></i>}>{t('repoYard.markLocked')}</Row>}
          <Row sample={<Tag className="yd-lg-ends" end={<em className="dq-tag-chat" style={{ background: ATTEMPT }}>2</em>}>12</Tag>}>{t('repoYard.info.attempts')}</Row>
        </div>

        <h4>{t('repoYard.info.feet')}</h4>
        <div className="dq-lg-grid">
          <Row sample={<b className="dq-ring" style={{ borderColor: MINE }} />}>{t('repoYard.info.mine')}</Row>
          <Row sample={<b className="dq-ring" style={{ borderColor: OTHERS }} />}>{t('repoYard.info.others')}</Row>
        </div>

        <h4>{t('repoYard.info.lanes')}</h4>
        <div className="dq-lg-grid">
          {lanes.map(l => (
            <Row key={l.code} sample={<i className="yd-lg-lane" style={{ borderColor: LANE_TONE[l.code] }} />}>
              {l.key ? <Trans i18nKey={`repoYard.info.${l.key}`} values={{ d: l.days ?? '—' }} components={{ b: <b /> }} /> : t(`repoYard.${mdmEnabled ? 'lane' : 'laneNoMdm'}.NO_MDM`)}
            </Row>
          ))}
          <Row sample={<span className="dq-lg-word">{t('repoYard.info.order')}</span>}>{t(byShop ? 'repoYard.info.longestByShop' : 'repoYard.info.longest')}</Row>
        </div>
      </div>
    </PopOver>
  );
}
