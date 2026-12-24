// ============================================================================
// ใบรับเงินค่าชดใช้ความเสียหาย — the customer's proof that the fund's lessor received damage money
// (WO 2026-12-24, mig 2081). Built only from fn_fund_damage_receipt_render, never from the bill:
// the bill's own lines are the fund / company split, which the customer must not see.
//
// The paper is always Thai (the customer reads it), whatever language the staff use, so every word
// comes from the Thai dictionary (`damageReceipt.paper.*`) and the doc carries plain strings.
// Its look is the instalment receipt's (billDetailToDoc.ts): same sizes, dashed line under the title,
// solid lines between the parts, muted footer in the middle. Only the amount of this time is bigger.
// Not on it, on purpose: ID number, signature, amount in words, shop / company / fund name, the
// bill's lines, what is still owed, "closed" or "fully paid", the thank-you line.
// ============================================================================

import i18n from '../i18n/config';
import { BILL_DOC_FORMAT, type BillDoc, type DocBlock, type Emphasis } from './billDoc';

export interface DamageReceiptMethod {
  method: string;
  amount: number;
}

/** fn_fund_damage_receipt_render — one bill = one receipt. */
export interface DamageReceipt {
  receipt_no: string;
  contract_id: number;
  contract_code_display: string;
  lessor_name: string;
  lessee_name: string;
  this_receipt: { seq: number; bill_id: number; amount: number; paid_at: string; methods: DamageReceiptMethod[] };
  /** True once the contract has more than one receipt: the table of all of them is shown. */
  show_history: boolean;
  receipts: { seq: number; bill_code: string; amount: number; paid_at: string; is_this: boolean }[];
  receipt_count: number;
  total: number;
  as_of: string;
  is_production: boolean;
  printed_by_name: string | null;
}

/** 20000 → "20,000.00": always two decimals on this paper. */
const money = (v: number) => new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);

/** "24 ธ.ค. 2569 11:36 น." — Bangkok time, full Buddhist year, whatever calendar the staff chose. */
function dateTime(value: string | Date): string {
  const d = new Date(value);
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('th-TH-u-ca-buddhist-nu-latn', { timeZone: 'Asia/Bangkok', ...o });
  const day = part({ day: 'numeric', month: 'short', year: 'numeric' }).formatToParts(d);
  const get = (type: string) => day.find(p => p.type === type)?.value ?? '';
  const time = part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  return `${get('day')} ${get('month')} ${get('year')} ${time} น.`;
}

export function buildDamageReceiptDoc(r: DamageReceipt, now: Date = new Date()): BillDoc {
  const t = i18n.getFixedT('th');
  const w = (key: string, args?: Record<string, string | number>) => t(`damageReceipt.paper.${key}`, args);
  const method = (m: string) => t(`wizard.method_${m}`, { defaultValue: m });
  const { methods } = r.this_receipt;

  const blocks: DocBlock[] = [
    { type: 'text', text: w('title'), align: 'center', emphasis: 'strong' },
    { type: 'divider' },
    {
      type: 'rows',
      lines: [
        { template: 'kv', label: w('receiptNo'), value: r.receipt_no, valueMono: true },
        { template: 'kv', label: w('contractNo'), value: r.contract_code_display, valueMono: true },
        // A name can be longer than half the paper: it wraps, so it is two columns, not a kv.
        ...([['lessor', r.lessor_name], ['lessee', r.lessee_name]] as const).map(([key, name]) => ({
          template: 'cols' as const,
          cols: [
            { text: w(key), flex: 5, wrap: true },
            { text: name, flex: 6, wrap: true, align: 'right' as const },
          ],
        })),
      ],
    },
    { type: 'divider', rule: true },
    { type: 'text', text: w('receivedThisTime'), align: 'center' },
    { type: 'text', text: w('baht', { amount: money(r.this_receipt.amount) }), align: 'center', emphasis: 'strong', size: 'hero' },
    {
      type: 'rows',
      lines: [
        { template: 'kv', label: w('paidAt'), value: dateTime(r.this_receipt.paid_at) },
        ...(methods.length === 1
          ? [{ template: 'kv' as const, label: w('method'), value: method(methods[0].method) }]
          : [
            { template: 'text' as const, text: w('method') },
            ...methods.map(m => ({ template: 'kv' as const, label: `- ${method(m.method)}`, value: money(m.amount), valueMono: true })),
          ]),
      ],
    },
  ];

  if (r.show_history) {
    blocks.push(
      { type: 'divider', rule: true },
      { type: 'text', text: w('historyTitle'), emphasis: 'strong' },
      { type: 'text', text: w('asOf', { at: dateTime(r.as_of) }), emphasis: 'muted' },
      {
        type: 'rows',
        lines: [
          { template: 'cols', cols: historyCols(w('colSeq'), w('colPaidAt'), w('colAmount'), 'muted') },
          ...r.receipts.map(x => ({
            template: 'cols' as const,
            cols: historyCols(x.is_this ? w('seqThis', { seq: x.seq }) : String(x.seq), dateTime(x.paid_at), money(x.amount), x.is_this ? 'strong' : undefined),
          })),
        ],
      },
      { type: 'divider', rule: true },
      { type: 'rows', lines: [{ template: 'kv', label: w('total'), value: money(r.total), valueMono: true, emphasis: 'strong' }] },
    );
  }

  blocks.push(
    { type: 'divider', rule: true },
    { type: 'text', text: w('receivedBy', { name: r.lessor_name }), align: 'center' },
    { type: 'text', text: w('printedAt', { at: dateTime(now), name: r.printed_by_name ?? '—' }), align: 'center', emphasis: 'muted', size: 'small' },
  );

  return { format: BILL_DOC_FORMAT, paper: '80mm', watermark: r.is_production ? null : 'DEMO', blocks };
}

/** Every column has a weight, so the rows line up under each other. */
function historyCols(seq: string, paidAt: string, amount: string, emphasis?: Emphasis) {
  return [
    { text: seq, flex: 6, wrap: true, emphasis },
    { text: paidAt, flex: 13, wrap: true, emphasis },
    { text: amount, flex: 7, wrap: true, align: 'right' as const, mono: true, emphasis },
  ];
}
