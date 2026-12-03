// Copied from UI_SUMMARY/175 code/quality.ts (the rules must match the backend team's; only the constructor is spelled out for this project's TypeScript settings).
// คุณภาพสัญญาณระหว่างโทร/คุย — ส่วนคิด (ไม่มี React · ทดสอบด้วย node ได้)
//
// แหล่งข้อมูล:
//   1) ระดับ (แถบสัญญาณ) = คะแนนที่ LiveKit server ให้ "ทุกคนในห้อง" (excellent/good/poor/lost)
//      คิดจากเสียงหาย · jitter · RTT ของการเชื่อมต่อคนนั้นกับ server ⇒ สองฝั่งเห็นตรงกัน:
//      A เห็น "ปลายทางอ่อน" = B เห็น "คุณอ่อน" (บอกได้ว่าปัญหาอยู่ฝั่งไหน ไม่ใช่แค่ "เสียงไม่ดี")
//      ⚠️ วัดจริง 12-03 (LiveKit 1.13.11 · เสียหาย 25%): คะแนนลดเป็น good ใน ~10 วิ และ poor ใน 15–20 วิ — ช้ากว่าที่หูได้ยิน
//   2) แถบ "คุณ" เร็วขึ้นด้วยการวัดของแท็บนี้เอง: เสียงขาออกที่หายระหว่างทางถึง server (รายงาน RTCP ของ server ทุก ~1 วิ)
//      — เป็นของฝั่งฉันแน่นอน · ใช้ "ค่าที่แย่กว่า" ของ (คะแนน LiveKit, การวัดเอง) · ฝั่งปลายทางใช้คะแนน LiveKit อย่างเดียว
//      (เสียงขาเข้าที่หาย แยกไม่ได้ว่าเน็ตฉันหรือเน็ตเขา — แสดงเป็นตัวเลขในรายละเอียดเท่านั้น)
//   3) ตัวเลข (กดดูรายละเอียด) = สถิติ WebRTC ที่แท็บนี้วัดเอง ทุก 2 วิ: RTT ถึง server · เสียงขาออก/ขาเข้าที่หาย 6 วิล่าสุด · jitter · UDP/TCP
//
// กันกะพริบ: แย่ลง = แสดงทันที · ดีขึ้น = ต้องดีต่อเนื่อง HOLD_MS ก่อน (เน็ตแกว่งแล้วแถบไม่เต้นไปมา)
// อีกฝั่งออกจากห้อง ≠ หลุด: วางสายปกติ LiveKit แจ้ง "ออก" ก่อนฐานแจ้ง "จบ" ⇒ รอ PEER_GONE_AFTER_MS ก่อนเรียก peerGone(true)
// ⛔ ตัวเลขเหล่านี้เป็นข้อมูลของเครื่องผู้ใช้ ไม่ใช่ความจริงทางธุรกิจ — ใช้แสดงและสรุปตอนจบสาย (fn_voice_call_quality) เท่านั้น

export type Level = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';
export type Side = 'me' | 'peer';
export interface NetLevels { me: Level; peer: Level }

export const HOLD_MS = 6000;
/** อีกฝั่งออกจากห้อง LiveKit แล้วรอเท่านี้ก่อนขึ้น "หลุด กำลังรอต่อกลับ" (CallProvider ตั้งเวลา)
 *  วัดจริง 12-03: วางสายปกติ สัญญาณ "จบ" จากฐานตามหลัง "ออกจากห้อง" 10–1,625 ms · รีโหลดหน้ากลับเข้าสายใน ~0.6 วิ
 *  · ฐานรอต่อกลับ 20 วิอยู่แล้ว ⇒ รอ 3 วิไม่พลาดการหลุดจริง */
export const PEER_GONE_AFTER_MS = 3000;
const RANK: Record<Level, number> = { lost: 0, poor: 1, good: 2, excellent: 3, unknown: -1 };
/** จำนวนแถบที่ติด (จาก 4) */
export const BARS: Record<Level, number> = { excellent: 4, good: 3, poor: 1, lost: 0, unknown: 0 };
export const isBad = (l: Level) => l === 'poor' || l === 'lost';
const worse = (a: Level, b: Level): Level => (a === 'unknown' ? b : b === 'unknown' ? a : RANK[a] <= RANK[b] ? a : b);

/** การวัดของแท็บนี้: เสียงขาออกที่หาย (% ใน 6 วิ) → ระดับ · ต่ำกว่า 2% = ไม่ออกความเห็น (ให้คะแนน LiveKit ตัดสิน) */
export const LOCAL_LOSS = { good: 2, poor: 5 } as const;
export function levelFromLoss(pct: number | null): Level {
  return pct == null ? 'unknown' : pct >= LOCAL_LOSS.poor ? 'poor' : pct >= LOCAL_LOSS.good ? 'good' : 'unknown';
}

/** ค่าจาก LiveKit (ConnectionQuality เป็นสตริง excellent/good/poor/lost/unknown) → Level */
export function levelOf(q: unknown): Level {
  return q === 'excellent' || q === 'good' || q === 'poor' || q === 'lost' ? q : 'unknown';
}

export class NetMeter {
  private raw: NetLevels = { me: 'unknown', peer: 'unknown' };      // คะแนน LiveKit
  private local: NetLevels = { me: 'unknown', peer: 'unknown' };    // การวัดของแท็บนี้ (unknown = ไม่ออกความเห็น)
  private shown: NetLevels = { me: 'unknown', peer: 'unknown' };
  private betterSince: Record<Side, number | null> = { me: null, peer: null };
  private reconnectingMe = false;
  private peerAway = false;
  private badMs: Record<Side, number> = { me: 0, peer: 0 };
  private worst: Record<Side, Level> = { me: 'unknown', peer: 'unknown' };
  private last: number | null = null;

  private readonly holdMs: number;
  constructor(holdMs = HOLD_MS) { this.holdMs = holdMs; }

  /** คะแนนใหม่จาก LiveKit · คืน true เมื่อสิ่งที่ต้องแสดงเปลี่ยน */
  score(side: Side, q: Level, now: number): boolean { this.account(now); this.raw[side] = q; return this.update(now); }
  /** การวัดของแท็บนี้ (levelFromLoss) — เรียกทุก 2 วิพร้อมสถิติ · ทำหน้าที่ tick ด้วย */
  measured(side: Side, q: Level, now: number): boolean { this.account(now); this.local[side] = q; return this.update(now); }
  /** เน็ตของฉันหลุด กำลังต่อใหม่ (LiveKit Reconnecting/Reconnected) */
  reconnecting(on: boolean, now: number): boolean { this.account(now); this.reconnectingMe = on; return this.update(now); }
  /** อีกฝั่งหลุดจากห้องจริง (เรียกหลังรอ PEER_GONE_AFTER_MS แล้วสายยังไม่จบ) · false = กลับเข้าห้องแล้ว
   *  ⛔ ไม่ใช้ score('peer','lost'): ค่าของ LiveKit เป็นของการเชื่อมต่อเดิม — กลับมาแล้วต้องเริ่มจากคะแนนของการเชื่อมต่อใหม่ */
  peerGone(on: boolean, now: number): boolean { this.account(now); this.peerAway = on; return this.update(now); }
  /** เรียกทุกครั้งที่เก็บสถิติ (2 วิ) — ให้ "ดีขึ้น" ที่รอครบเวลาแล้วขึ้นจอ */
  tick(now: number): boolean { this.account(now); return this.update(now); }
  levels(): NetLevels { return { ...this.shown }; }

  /** สรุปตอนจบสาย (รวมใน QualitySummary) — เวลาที่ "สัญญาณจริง" อ่อน/ขาด ไม่ใช่เวลาที่จอแสดง */
  summary(now: number) {
    this.account(now);
    return { bad_ms_me: Math.round(this.badMs.me), bad_ms_peer: Math.round(this.badMs.peer),
      worst_me: this.worst.me === 'unknown' ? null : this.worst.me, worst_peer: this.worst.peer === 'unknown' ? null : this.worst.peer };
  }

  private target(side: Side): Level {
    if (side === 'me' ? this.reconnectingMe : this.peerAway) return 'lost';
    return worse(this.raw[side], this.local[side]);
  }

  private account(now: number) {
    if (this.last != null) for (const s of ['me', 'peer'] as const) if (isBad(this.target(s))) this.badMs[s] += now - this.last;
    this.last = now;
  }

  private update(now: number): boolean {
    let changed = false;
    for (const s of ['me', 'peer'] as const) {
      const want = this.target(s);
      if (want !== 'unknown' && (this.worst[s] === 'unknown' || RANK[want] < RANK[this.worst[s]])) this.worst[s] = want;
      const cur = this.shown[s];
      if (want === cur) { this.betterSince[s] = null; continue; }
      const better = cur !== 'unknown' && want !== 'unknown' && RANK[want] > RANK[cur];
      if (!better) { this.shown[s] = want; this.betterSince[s] = null; changed = true; continue; }   // แย่ลง / เพิ่งรู้ / ไม่รู้แล้ว = ทันที
      if (this.betterSince[s] == null) this.betterSince[s] = now;
      else if (now - this.betterSince[s]! >= this.holdMs) { this.shown[s] = want; this.betterSince[s] = null; changed = true; }
    }
    return changed;
  }
}

// ── ตัวเลขรายละเอียด: เกณฑ์สีของแต่ละช่อง (ok / warn / bad) ─────────────────────────────
// RTT = ไป-กลับ ถึง server (ไม่ใช่ปลายทาง) · เสียงที่หาย = 6 วิล่าสุด (RED ช่วยกู้ได้ราว 10%) · jitter ของเสียงขาเข้า
export const LIMITS = { rtt_ms: [150, 300], loss_pct: [2, 5], jitter_ms: [30, 60] } as const;
export type Grade = 'ok' | 'warn' | 'bad';
export function grade(metric: keyof typeof LIMITS, v: number | null): Grade | null {
  if (v == null) return null;
  const [warn, bad] = LIMITS[metric];
  return v >= bad ? 'bad' : v >= warn ? 'warn' : 'ok';
}

/** ตัวเลขล่าสุดที่หน้ารายละเอียดอ่าน (อัปเดตทุก 2 วิ ระหว่างสาย) */
export interface LiveStats { rtt_ms: number | null; up_loss_pct: number | null; loss_pct: number | null; jitter_ms: number | null; protocol: string | null; at: number }

// ร้านเก็บตัวเลขแยกจาก context ของสาย: อัปเดตทุก 2 วิแล้ว re-render เฉพาะกล่องรายละเอียดที่เปิดอยู่
// (ไม่ทำให้ทุกหน้าที่ใช้ useVoiceCall วาดใหม่ทุก 2 วิ)
let current: LiveStats | null = null;
const subs = new Set<() => void>();
export const liveStats = {
  get: (): LiveStats | null => current,
  set(v: LiveStats | null) { current = v; subs.forEach((f) => f()); },
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
};
