// A deal-partner shop taking its own device out of stock and putting it back
// (IMPLEMENT 2026-12-28 partner_stock_exit_buttons, mig 2096): the rules and
// texts shared by the device page's footer, the two windows and the history.

import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { EntityCodeLink } from '../../components/EntityCodeLink';

type TFn = ReturnType<typeof useTranslation>['t'];
type Params = Record<string, unknown>;

export const PARTNER_EXIT = 'ASSET_PARTNER_EXIT';
export const PARTNER_RETURN = 'ASSET_PARTNER_RETURN';

/** The two blocks worth showing: the shop can do something about them. */
const EXPLAINED_BLOCKS: ReadonlySet<string> = new Set(['asset_in_credit_use', 'partner_return_open']);

export const isExplainedBlock = (reason: string | null | undefined) => EXPLAINED_BLOCKS.has(reason ?? '');

export const isPartnerStockAction = (code: string) => code === PARTNER_EXIT || code === PARTNER_RETURN;

/** §3: pressable → shown; blocked by a contract or a return document → the exit
 *  button greyed with the reason; blocked by anything else → no button. */
export function partnerStockActionShown(a: { action_code: string; is_available: boolean; blocking_reason: string | null }): boolean {
  if (a.is_available) return true;
  return a.action_code === PARTNER_EXIT && isExplainedBlock(a.blocking_reason);
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** The document in the way: the sentence naming it, its code and its page. */
export function partnerExitBlockParts(reason: string, params: Params | null | undefined, t: TFn) {
  const isReturn = reason === 'partner_return_open';
  const code = str(isReturn ? params?.return_code : params?.code_display) ?? '—';
  const id = isReturn ? params?.return_id : params?.contract_id;
  const to = id == null ? null
    : isReturn ? `/admin/contracts/returns/${id}` : `/admin/contracts/search/${id}`;
  const text = t(`partnerStock.block.${reason}`, { ns: 'assetActions', code_display: code, return_code: code });
  return { text, code, to };
}

/** The same sentence with the code in it as the link (the page footer's line). */
export function PartnerExitBlock({ reason, params }: { reason: string; params?: Params | null }) {
  const { t } = useTranslation();
  const { text, code, to } = partnerExitBlockParts(reason, params, t);
  const at = text.indexOf(code);
  if (at < 0) return <span>{text}</span>;
  return (
    <span>
      {text.slice(0, at)}
      <EntityCodeLink to={to} code={code} />
      {text.slice(at + code.length)}
    </span>
  );
}

/** A refused exit: the two document blocks get this button's own wording (the
 *  shared one says "before editing"); null = use `partnerStockErrorText`. */
export function partnerExitBlockOf(err: unknown): { reason: string; params?: Params } | null {
  if (!(err instanceof ApiError)) return null;
  if (err.code === 'INV.STATE.ASSET_IN_CREDIT_USE') return { reason: 'asset_in_credit_use', params: err.messageParams };
  if (err.code === 'PARTNER.STATE.DEVICE_IN_OPEN_RETURN') return { reason: 'partner_return_open', params: err.messageParams };
  return null;
}

/** A code in the shop's words where the shared catalog speaks to staff ("ask the
 *  branch that holds it"), otherwise the catalog's own; '' when neither has it. */
export function partnerStockCodeText(code: string, t: TFn): string {
  return t(`partnerStock.error.${code.split('.').pop()}`, { ns: 'assetActions', defaultValue: '' })
    || t(code.toLowerCase(), { ns: 'apiErrors', defaultValue: '' });
}

export function partnerStockErrorText(err: unknown, t: TFn): string {
  return (err instanceof ApiError && err.code && partnerStockCodeText(err.code, t)) || translateApiError(err, t);
}

/** A history row's title and note. The backend writes the reason as a code:
 *  "SOLD_ELSEWHERE | the shop's note"; putting back is a re-register whose note
 *  is "PARTNER_STOCK_RETURN". Null = not one of these two rows. */
export function partnerStockTxn(
  txn: { txn_type: string; reason_note: string | null }, t: TFn,
): { title: string; note: string | null } | null {
  const [head, ...rest] = (txn.reason_note ?? '').split('|').map(s => s.trim());
  const note = rest.join(' | ').trim();
  if (txn.txn_type === PARTNER_EXIT) {
    const reason = head ? t(`partnerStock.reason.${head}`, { ns: 'assetActions', defaultValue: head }) : '';
    return { title: t(PARTNER_EXIT, { ns: 'assetActions' }), note: [reason, note].filter(Boolean).join(' · ') || null };
  }
  if (head === 'PARTNER_STOCK_RETURN') return { title: t(PARTNER_RETURN, { ns: 'assetActions' }), note: note || null };
  return null;
}
