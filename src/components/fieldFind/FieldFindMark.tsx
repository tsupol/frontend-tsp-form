// The radar beside a contract's home pin (WO 2071, 2073): drawn only when the row's `field_find_open` is true.
// The value is the backend's alone, never worked out from dunning_status or the overdue days.
// A shop session always gets false, so there is no role check here.
import { useTranslation } from 'react-i18next';
import { Tooltip } from 'tsp-form';
import { formatDateTime } from '../../lib/format';
import { MarkBox } from '../MarkBox';
import { FieldFindIcon } from './FieldFindIcon';

export interface FieldFindMarkFields {
  /** Absent or null: no radar. */
  field_find_open?: boolean | null;
  /** Sent by fn_contract_search only: without it the tooltip names no time. */
  field_find_started_at?: string | null;
}

export function FieldFindMark({ row }: { row: FieldFindMarkFields }) {
  const { t, i18n } = useTranslation();
  if (row.field_find_open !== true) return null;
  const text = row.field_find_started_at
    ? t('contract.fieldFindSince', { at: formatDateTime(row.field_find_started_at, i18n.language, false) })
    : t('contract.fieldFindOpen');
  return (
    // flex on the Tooltip's trigger: as a block it puts the icon on a text line, above its neighbours.
    // -my-1: its button-high box is taller than a line of small text and would grow the row.
    <span className="inline-flex shrink-0 -my-1 [&>.tooltip-trigger]:flex">
      <Tooltip content={text}>
        <MarkBox role="img" aria-label={text} data-testid="field-find-mark">
          <FieldFindIcon size={16} />
        </MarkBox>
      </Tooltip>
    </span>
  );
}
