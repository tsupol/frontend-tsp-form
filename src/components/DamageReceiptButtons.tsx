// The buttons of a paid damage bill: its one paper for the customer, as a PDF or printed.
// They take the place of the bill's own print / PDF buttons (owner 2026-12-24: one paper only).
import { useTranslation } from 'react-i18next';
import { Button, Tooltip } from 'tsp-form';
import { Download, Loader2, Printer } from 'lucide-react';
import type { BillPaper } from '../hooks/useBillPaper';

export function DamageReceiptButtons({ billId, paper }: { billId: number; paper: BillPaper }) {
  const { t } = useTranslation();
  const icon = (kind: 'print' | 'pdf', Icon: typeof Printer) =>
    (paper.isBusy(billId, kind) ? <Loader2 size={14} className="animate-spin" /> : <Icon size={14} />);
  return (
    <span className="inline-flex items-center gap-1 shrink-0" data-testid="damage-receipt-buttons" data-bill={billId}>
      <Tooltip content={t('damageReceipt.download')}>
        <Button
          variant="outline"
          size="sm"
          startIcon={icon('pdf', Download)}
          aria-label={t('damageReceipt.download')}
          disabled={paper.busy}
          onClick={() => paper.download(billId)}
        />
      </Tooltip>
      <Button variant="outline" size="sm" startIcon={icon('print', Printer)} disabled={paper.busy} onClick={() => paper.print(billId)}>
        {t('damageReceipt.print')}
      </Button>
    </span>
  );
}
