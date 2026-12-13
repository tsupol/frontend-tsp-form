// The full credit score panel (#7) in a window, opened from the contract page's
// strip (work order §4.0: pressing the strip opens the full panel). Every score
// saves on its own press, so the window has nothing to submit: closing it only
// has to let a reason being typed save first.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'tsp-form';
import { CreditScorePanel } from './CreditScorePanel';
import { CreditScoreProductLine } from './CreditScoreSummary';
import { useCreditScore } from './creditScore';

/** Body width (px, inside the padding) from which history gets its own column. */
const SPLIT_MIN_PX = 860;

export function CreditScoreModal({ contractId, contractCode, customerName, open, onClose }: {
  contractId: number;
  contractCode: string;
  customerName?: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data } = useCreditScore(contractId);
  // Wide enough → scoring and history side by side (the panel's `split`).
  // Decided by the room the window's body gets, not the screen.
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const [split, setSplit] = useState(false);
  useEffect(() => {
    if (!body) return;
    const ro = new ResizeObserver(([e]) => setSplit(e.contentRect.width >= SPLIT_MIN_PX));
    ro.observe(body);
    return () => ro.disconnect();
  }, [body]);
  // Every way out (×, Esc, backdrop, Done) comes here. Blurring first fires the
  // reason field's onBlur save before the window unmounts.
  const handleClose = () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onClose();
  };
  return (
    <Modal open={open} onClose={handleClose} maxWidth="72rem" width="100%" ariaLabel={t('creditScore.title')}>
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t('creditScore.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>
        <div ref={setBody} className={`modal-content min-w-0 ${split ? 'flex flex-col overflow-hidden' : ''}`}>
          {/* One line where the window is wide: code + customer, then the device and
              the cash down (read before scoring ความสอดคล้อง, §4.0b); wraps when narrow. */}
          <div className="flex-none mb-3 px-3 py-2 rounded-md bg-surface border border-line text-sm min-w-0 flex items-baseline gap-x-4 gap-y-0.5 flex-wrap">
            <span className="min-w-0 truncate">
              <b className="tabular-nums">{contractCode}</b>
              {customerName && <span className="text-subtle"> · {customerName}</span>}
            </span>
            {data?.product && <CreditScoreProductLine product={data.product} className="min-w-0" />}
          </div>
          <CreditScorePanel contractId={contractId} bare split={split} />
        </div>
        <div className="modal-footer">
          <Button color="primary" onClick={handleClose}>{t('common.done')}</Button>
        </div>
      </div>
    </Modal>
  );
}
