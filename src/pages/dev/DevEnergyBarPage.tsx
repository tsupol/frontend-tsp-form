// หลอดพลัง — อ่านยังไง. A dev-only explainer for Ton (2026-11-20): what each part and each
// colour of the energy bar means, with live bars. Temporary — delete the page, its route and
// its two menu lines when it is no longer needed. Thai written in place (dev pages are not
// translated, like the other /dev pages).

import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge, RadioGroup, Slider } from 'tsp-form';
import { Coins } from 'lucide-react';
import { EnergyBar } from '../../components/EnergyBar';
import { bkkDay, useDunningEnergy } from '../call-center/queue/energyApi';

const LOW = '#ef4444';
const MID = '#f59e0b';
const HIGH = '#22c55e';
const EMPTY = '#64748b';

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 p-4 rounded-lg border border-line bg-surface">
      <h2 className="text-base font-semibold flex items-center gap-2">
        <Badge color="primary">{n}</Badge>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Swatch({ color }: { color: string }) {
  return <i className="inline-block w-4 h-3 rounded-sm align-middle" style={{ background: color }} />;
}

/** A bar shown big, with a caption. */
function Big({ done, paid, total, caption }: { done: number; paid: number; total: number; caption?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div style={{ zoom: 1.6 }} className="max-w-[340px]"><EnergyBar done={done} paid={paid} total={total} /></div>
      {caption && <div className="text-xs text-subtle">{caption}</div>}
    </div>
  );
}

// One made-up day of a collector holding 12 customers.
const DAY = [
  { time: '03:35', done: 0, paid: 0, what: 'เปิดวัน: ระบบนับลูกค้าในมือ 12 คน หลอดว่าง' },
  { time: '09:00', done: 2, paid: 0, what: 'โทรไป 2 คน' },
  { time: '10:30', done: 4, paid: 1, what: 'โทรเพิ่ม 2 คน · 1 คนในนั้นจ่ายแล้ว (เหรียญ 1)' },
  { time: '12:00', done: 6, paid: 1, what: 'นัดได้ 2 คน → ครึ่งหลอด สีส้ม' },
  { time: '14:00', done: 8, paid: 2, what: 'ลูกค้าที่ยังไม่ได้ติดต่อโอนเงินมาเอง 1 คน → นับด้วย (เหรียญ 2)' },
  { time: '16:00', done: 10, paid: 3, what: 'เกิน ⅔ → สีเขียว' },
  { time: '17:30', done: 12, paid: 3, what: 'ครบทุกคน → แสงวิ่งผ่านหลอดเป็นระยะ' },
];

// Section 2: one block holding 10 customers, drawn big — solid = halves done, faded = the half being filled.
const HALVES: [number, string][] = [[0, 'เทาทั้งช่อง'], [3, 'จางครึ่งช่อง'], [5, 'ทึบครึ่งช่อง'], [7, 'ทึบครึ่ง + จางครึ่ง'], [10, 'ทึบเต็มช่อง']];
const QUARTERS: [number, string][] = [[2, 'จาง ¼'], [3, 'ทึบ ¼ + จาง ¼'], [6, 'ทึบ ½ + จาง ¼'], [8, 'ทึบ ¾ + จาง ¼'], [10, 'ทึบเต็มช่อง']];
function OneBlock({ n, parts = 2 }: { n: number; parts?: number }) {
  const f = n / 10;
  const solid = Math.floor(f * parts) / parts * 100, reach = Math.ceil(f * parts) / parts * 100;
  const fade = `color-mix(in srgb, ${HIGH} 35%, ${EMPTY})`;
  return <i className="block w-16 h-4 rounded-sm" style={{ background: `linear-gradient(90deg, ${HIGH} ${solid}%, ${fade} ${solid}% ${reach}%, ${EMPTY} ${reach}%)` }} />;
}

// Sweep: the bar from few customers to many, at a few points of the day, to find what breaks.
const SWEEP_TOTALS = [3, 11, 25, 52, 201];
const sweepDone = (total: number) =>
  [...new Set([1, Math.round(total / 2), total - 1, total])]
    .filter(d => d >= 1 && d <= total).sort((a, b) => a - b);
/** Bar widths on the real screens: a branch row (track 126 px) and the team card (track 254 px). */
const SWEEP_WIDTH = { row: 234, card: 362 } as const;

function Sweep() {
  const [width, setWidth] = useState<keyof typeof SWEEP_WIDTH>('row');
  return (
    <section className="flex flex-col gap-3 p-4 rounded-lg border-2 border-primary bg-surface">
      <h2 className="text-base font-semibold">ไล่จากน้อยไปมาก</h2>
      <p className="text-sm text-subtle">
        แต่ละแถว = ลูกค้าในมือ N คน · ซ้ายบอกจำนวนช่องและช่องละกี่คน · หลอดในแถวคือทำแล้ว 1 คน, ครึ่ง, ขาด 1 คน, ครบ
        · ทึบ = ส่วนที่ครบ · จาง = ส่วนที่กำลังเติม · เทา = ยังไม่เริ่ม
      </p>
      <RadioGroup name="sweep-width" value={width} onChange={setWidth} className="flex gap-4"
        options={[{ value: 'row', label: 'กว้างเท่าแถวสาขา (ช่องแคบ)' }, { value: 'card', label: 'กว้างเท่าการ์ดทีมทวง (ช่องกว้าง)' }]} />
      <div className="flex flex-col">
        {SWEEP_TOTALS.map(total => {
          const blocks = Math.min(total, 25);
          const per = total / blocks;
          return (
            <div key={total} className="grid grid-cols-[120px_minmax(0,1fr)] gap-3 py-2 border-b border-line items-start">
              <div className="text-sm leading-tight">
                <b>{total} คน</b>
                <div className="text-xs text-subtle">{blocks} ช่อง · ช่องละ {per === 1 ? '1' : `~${per.toFixed(per < 10 ? 1 : 0)}`} คน</div>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {sweepDone(total).map(done => (
                  <div key={done} style={{ width: SWEEP_WIDTH[width] }}><EnergyBar done={done} paid={0} total={total} /></div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// Section 5: a made-up list of collectors.
const LIST = [
  { name: 'แบม', done: 5, paid: 1, total: 5 },
  { name: 'ต้น', done: 9, paid: 2, total: 12 },
  { name: 'บี', done: 30, paid: 4, total: 32 },
  { name: 'มิว', done: 6, paid: 0, total: 11 },
  { name: 'บางใหญ่', done: 40, paid: 7, total: 52 },
];

export function DevEnergyBarPage() {
  const [step, setStep] = useState(3);
  const now = DAY[step];
  const today = bkkDay();
  const { data } = useDunningEnergy(null, today, today, 30);
  const live = data?.days[0] ?? null;
  const top = live ? [...live.collectors].sort((a, b) => b.done / b.in_hand - a.done / a.in_hand).slice(0, 4) : [];

  return (
    <div className="h-full overflow-auto better-scroll">
      <div className="max-w-6xl mx-auto p-4 md:p-6 flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">⚡ หลอดพลังคนทวง — อ่านยังไง</h1>
          <p className="text-sm text-subtle">
            "Energy bar" คือคำของโอม (BE) จากที่ owner ขอ: อยากเห็นแบบเกมว่า <b className="text-fg">วันนี้คนทวงติดต่อลูกค้าไปแล้วกี่คน จากลูกค้าในมือ</b> เช่น 10 จาก 15
          </p>
        </header>

        <div className="alert alert-info text-sm">
          <span>
            <b>ไม่ใช่ health bar</b> — health bar เริ่มเต็มแล้วลดลง สีบอกว่าเหลือเท่าไร
            หลอดนี้ตรงข้าม: <b>เริ่มว่างทุกเช้าแล้วเติมขึ้นทั้งวัน</b> ยิ่งเติมยิ่งดี
          </span>
        </div>

        <Sweep />

        <Section n={1} title="หลอด 1 อัน มีอะไรบ้าง">
          <Big done={9} paid={3} total={12} />
          <table className="text-sm w-full">
            <tbody className="[&_td]:py-1.5 [&_td]:pr-3 [&_tr]:border-b [&_tr]:border-line">
              <tr><td className="w-28"><Swatch color={HIGH} /> ช่องที่มีสี</td><td>ลูกค้าที่<b>ทำแล้ว</b>วันนี้ (ติดต่อแล้วหรือจ่ายแล้ว) — 1 ช่อง = 1 คน</td><td className="text-subtle text-right">9 คน</td></tr>
              <tr><td><Swatch color={EMPTY} /> ช่องเทา</td><td><b>ยังไม่มีใครติดต่อ</b>วันนี้</td><td className="text-subtle text-right">3 คน</td></tr>
              <tr><td><b>9</b>/12</td><td>ทำแล้ว 9 จากลูกค้าในมือ 12</td><td /></tr>
              <tr><td><Coins size={12} className="inline text-warning-fg" /> 3</td><td>ในนั้น<b>จ่ายแล้ว</b> 3 คน · ไม่มีคนจ่าย = ไม่แสดง</td><td /></tr>
            </tbody>
          </table>
        </Section>

        <Section n={2} title="จำนวนช่อง = จำนวนลูกค้า">
          <div className="grid gap-3 sm:grid-cols-2">
            <Big done={2} paid={0} total={5} caption="5 คน = 5 ช่อง" />
            <Big done={7} paid={1} total={12} caption="12 คน = 12 ช่อง" />
            <Big done={30} paid={4} total={32} caption="32 คน: 25 ช่อง (ช่องละ ~1.3 คน)" />
            <Big done={100} paid={16} total={201} caption="201 คน: 25 ช่อง (ช่องละ ~8 คน)" />
          </div>
          <p className="text-sm">หลอดกว้างเท่ากันเสมอ · ลูกค้าไม่เกิน 25 คน: 1 ช่อง = 1 คน นับช่องได้เป็นคน · เกิน 25 คน: 25 ช่องเท่ากัน 1 ช่องแทนหลายคน</p>
          <div className="flex flex-col gap-1 text-sm">
            <b>ตอน 1 ช่อง = หลายคน: นับเป็นส่วนของช่อง</b>
            <p>ทึบ = ส่วนที่ทำครบแล้ว · จาง = ส่วนที่กำลังเติม · เทา = ยังไม่เริ่ม (ตัวอย่าง: 1 ช่อง = 10 คน ขยายให้เห็น)</p>
            {([['ช่องแคบ (ต่ำกว่า 8px): แบ่ง 2', HALVES, 2], ['ช่องกว้าง (ตั้งแต่ 8px เช่นการ์ดทีมทวงวันนี้): แบ่ง 4', QUARTERS, 4]] as const).map(([title, list, parts]) => (
              <div key={parts} className="flex flex-col gap-1">
                <span className="text-xs font-medium">{title}</span>
                <div className="flex flex-wrap gap-4">
                  {list.map(([n, text]) => (
                    <div key={n} className="flex flex-col items-center gap-1 text-xs">
                      <OneBlock n={n} parts={parts} />
                      <span>{n} จาก 10</span>
                      <span className="text-subtle">{text}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Section>

        <Section n={3} title="สีของหลอด = เติมไปแค่ไหนแล้ว">
          <div className="grid gap-3 sm:grid-cols-2">
            <Big done={3} paid={0} total={12} caption={<><Swatch color={LOW} /> แดง: ยังไม่ถึง ⅓</>} />
            <Big done={6} paid={0} total={12} caption={<><Swatch color={MID} /> ส้ม: ยังไม่ถึง ⅔</>} />
            <Big done={10} paid={0} total={12} caption={<><Swatch color={HIGH} /> เขียว: ตั้งแต่ ⅔ ขึ้นไป</>} />
            <Big done={12} paid={2} total={12} caption={<><Swatch color={HIGH} /> ครบทุกคน: เขียว + แสงวิ่งผ่านทุก ~7 วินาที</>} />
          </div>
          <p className="text-xs text-subtle">ไอคอน ⚡ หน้าหลอดเป็นสีเดียวกับระดับ</p>
        </Section>

        <Section n={4} title="หลอดเติมขึ้นทั้งวัน — ลองเลื่อนดู">
          <div className="flex flex-col gap-2">
            <Slider value={step} min={0} max={DAY.length - 1} step={1} onChange={(v: number) => setStep(v)} />
            <div className="flex items-baseline gap-3">
              <b className="text-lg tabular-nums w-14">{now.time}</b>
              <span className="text-sm">{now.what}</span>
            </div>
            <Big done={now.done} paid={now.paid} total={12} />
          </div>
          <p className="text-xs text-subtle">ตัวอย่างสมมุติ คนทวงถือลูกค้า 12 คน · พรุ่งนี้ 03:35 หลอดเริ่มว่างใหม่</p>
        </Section>

        <Section n={5} title="ในรายชื่อ แต่ละแถวคิดขนาดช่องเอง">
          <div className="flex flex-col gap-1 max-w-[420px]">
            {LIST.map(r => (
              <div key={r.name} className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-2 text-sm">
                <span>{r.name}</span><EnergyBar done={r.done} paid={r.paid} total={r.total} />
              </div>
            ))}
          </div>
          <p className="text-sm">แถวที่ลูกค้าไม่เกิน 25 คน นับช่องได้เป็นคน (6/11 = 6 ช่องทึบ) · แถวที่เกิน 25 คนมี 25 ช่องเท่ากัน</p>
        </Section>

        <Section n={6} title="นับอะไรบ้าง">
          <ul className="text-sm list-disc pl-5 flex flex-col gap-1">
            <li><b>ลูกค้าในมือ</b> = ที่ถืออยู่ตอนเปิดวัน 03:35 + ที่แจกเพิ่มระหว่างวัน</li>
            <li><b>ติดต่อแล้ว</b> = โทร · นัด · บอกคนอ้างอิง · แชทจากพนักงาน — <b>ใครติดต่อก็นับ</b> ไม่ต้องเป็นคนทวงเจ้าของ</li>
            <li><b>จ่ายแล้ว</b> = จ่ายค่างวดหรือปิดยอดวันนี้ นับเป็นทำแล้วแม้ยังไม่มีใครโทร</li>
            <li>ลูกค้าที่จ่ายแล้ว<b>หลุดจากแถว แต่ยังอยู่ในหลอด</b> — ถ้าหลุดด้วย ทำดีแล้วหลอดจะลด (10/15 → 9/14)</li>
            <li>คนในแถวที่<b>จาง</b> = ได้รับการติดต่อแล้ววันนี้ ตรงกับส่วนที่เติมของหลอด</li>
          </ul>
        </Section>

        <Section n={7} title="หลอดอยู่ตรงไหนบนจอ">
          <ul className="text-sm list-disc pl-5 flex flex-col gap-1">
            <li>
              <Link className="text-primary-fg hover:underline" to="/admin/collections/calls?view=queue">คอลเซ็นเตอร์ › มุมมองแถว</Link>:
              ในป้ายเคาน์เตอร์ (ดูรวม = ทั้งทีม · เลือกคนทวง = ของคนนั้น) และปุ่ม <b>⚡ พลังวันนี้</b> = หลอดของทุกคน + เลือกวันย้อนหลัง + กราฟ 30 วัน
            </li>
            <li>
              <Link className="text-primary-fg hover:underline" to="/admin/simulation">ภาพสาขา</Link>:
              การ์ด <b>ทีมทวงวันนี้</b> (รวมทุกสาขา) และหลอดใต้ชื่อสาขาทุกแถว — นับตามสาขาของสัญญา ไม่ใช่ตามคนทวง
            </li>
          </ul>
        </Section>

        {live && (
          <Section n={8} title="ตอนนี้จริง (ทุกสาขาที่บัญชีนี้เห็น)">
            <Big done={live.total.done} paid={live.total.paid} total={live.total.in_hand}
              caption={`ทั้งทีม · ติดต่อ ${live.total.contacted} · จ่ายแล้ว ${live.total.paid}`} />
            <div className="flex flex-col gap-2">
              {top.map(c => (
                <div key={c.collector_id} className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2 text-sm">
                  <span className="truncate font-medium">{c.name}</span>
                  <EnergyBar done={c.done} paid={c.paid} total={c.in_hand} />
                </div>
              ))}
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}
