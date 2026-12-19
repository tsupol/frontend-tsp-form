// คำอธิบาย of the queue view: grouped by where you look (the person, the tag over the head,
// the line, the counter sign); each row = what it looks like on the left, what it means on the
// right. The samples are the scene's own chips and colours, so the legend matches the picture.

import { useTranslation } from 'react-i18next';
import { useMdmEnabled } from '../../../hooks/useMdmEnabled';
import { Hourglass, Star, User, Zap } from 'lucide-react';
import { situationColor } from '../../../lib/situation';
import { SHIRT } from './queueWorld';
import { RepoLabel } from './RepoBadge';

function Row({ sample, children }: { sample: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <div className="dq-lg-sample">{sample}</div>
      <div className="dq-lg-meaning">{children}</div>
    </>
  );
}

export function QueueLegend() {
  const { t } = useTranslation();
  const mdmEnabled = useMdmEnabled();
  return (
    <div className="dq-legend">
      <h4>{t('dunningQueue.lg.person')}</h4>
      <div className="dq-lg-grid">
        <Row sample={<span className="dq-lg-word">{t('dunningQueue.lg.shirt')}</span>}>
          <span><i className="dq-swatch" style={{ background: SHIRT.M }} />{t('dunningQueue.gender.M')}</span>
          <span><i className="dq-swatch" style={{ background: SHIRT.F }} />{t('dunningQueue.gender.F')}</span>
          <span><i className="dq-swatch" style={{ background: SHIRT[''] }} />{t('dunningQueue.genderNone')}</span>
        </Row>
        <Row sample={<span className="dq-lg-word">{t('dunningQueue.legendRing')}</span>}>
          {(['OVERDUE', 'IN_GRACE', 'DUE_TODAY', 'CURRENT'] as const).map(k => (
            <span key={k}><b className="dq-ring" style={{ borderColor: situationColor(k) }} />{t(`situation.${k}`)}</span>
          ))}
        </Row>
        <Row sample={<><b className="dq-ring dq-ring--focus" /><Star size={12} className="dq-tag-star" /></>}>
          {t('dunningQueue.lg.focus')}
        </Row>
        <Row sample={<User size={16} className="dq-lg-faded" />}>{t('dunningQueue.lg.faded')}</Row>
      </div>

      <h4>{t('dunningQueue.lg.tag')}</h4>
      <div className="dq-lg-grid">
        <Row sample={<span className="dq-lg-tag">{t('dunningQueue.daysShort', { n: 2 })}</span>}>{t('dunningQueue.lg.lastContact')}</Row>
        <Row sample={<i className="dq-tag-flag" style={{ background: '#DC2626' }}><b /></i>}>{t('dunningQueue.lg.flag')}</Row>
        <Row sample={<em className="dq-tag-chat">2</em>}>{t('dunningQueue.lg.chat')}</Row>
        <Row sample={<span className="dq-lg-word">{t('dunningQueue.lg.repo')}</span>}>
          {(['WITH_REPO', 'RETURNED', 'WITH_LEGAL'] as const).map(k => <RepoLabel key={k} state={k} />)}
        </Row>
        {mdmEnabled && <Row sample={<i className="dq-tag-relief"><Hourglass size={10} strokeWidth={2.6} /></i>}>{t('dunningQueue.legendRelief')}</Row>}
      </div>

      <h4>{t('dunningQueue.lg.line')}</h4>
      <div className="dq-lg-grid">
        <Row sample={<span className="dq-lg-headword">{t('dunningQueue.head')}</span>}>{t('dunningQueue.lg.head')}</Row>
      </div>

      <h4>{t('dunningQueue.lg.counter')}</h4>
      <div className="dq-lg-grid">
        <Row sample={<Zap size={14} className="text-warning-fg" />}>{t('dunningQueue.lg.energy')}</Row>
      </div>
    </div>
  );
}
