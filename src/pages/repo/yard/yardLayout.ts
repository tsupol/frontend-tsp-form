// Where everybody stands in ลานงานยึด. Two ways to stand, the same lanes and bands in both
// (Ton 2026-12-19, from pictures of 10 / 75 / 150 jobs):
//   layoutYard       = place in line: within a lane + band, `pos` order, front row first. The tag
//                      over a head has no room for a shop name, so it carries the shop's colour.
//   layoutYardByShop = the same cell split into one block per shop under a sign with the shop's
//                      full name; blocks stand in the order of their first place in line, people
//                      in `pos` order inside a block.
// Lane, band and pos are the RPC's; nothing here buckets. World frame: see yardWorld.ts.
//
// How a crowd folds into rows depends on the stage, so both take a size and the scene picks the
// one that opens biggest (YardScene `fold`). Distances are measured, not round numbers: at the
// starting zoom no tag touches another tag or covers a face.

import type { YardBand, YardJob, YardLane } from './yardApi';

export interface YardSpot { j: YardJob; x: number; z: number }
/** One shop's block inside a lane + band: the first person's place, and the floor under them all. */
export interface YardGroup { key: string; branchId: number; name: string; n: number; x: number; z: number; w: number; d: number; /** 0–1 while fading in or out */ alpha?: number }
export interface YardLaid {
  spots: YardSpot[];
  lanes: { code: YardLane; x: number; w: number }[];
  bands: { code: YardBand; z0: number; z1: number }[];
  groups: YardGroup[];
  w: number; depth: number;
}

const X0 = 1.7; // first lane, clear of the band labels
const Y0 = 1.8; // first row in front of the counter
const LANE_MIN = 4.4; // lane signs never overlap at the starting zoom
const LANE_EMPTY = 2.6; // an empty lane keeps its place, with a one-line sign
const LANE_EMPTY_NEXT = 6.4; // … wider when the sign after it is a full one
const COL_W = 3;
const STEP = 2;
const SHOP_COL = 1.8;
const SHOP_STEP = 1.6;
const SHOP_GAP_X = 4.2; // a shop's full name fits over its block
const SHOP_GAP_Z = 3.7; // … and stands clear of the block behind
const SHOP_PAD = 0.75; // floor colour around a block
const SHOP_LEAD = 2.4; // the first signs of a band stay off the band behind
/** Sizes worth trying for `fold`. */
export const FOLD_MIN = 2;
export const FOLD_MAX = 18;

const cellOf = (jobs: YardJob[]) => {
  const m = new Map<string, YardJob[]>();
  for (const j of jobs) {
    const k = `${j.lane}|${j.band}`;
    const cell = m.get(k);
    if (cell) cell.push(j); else m.set(k, [j]);
  }
  m.forEach(cell => cell.sort((p, q) => p.pos - q.pos));
  return (l: YardLane, b: YardBand) => m.get(`${l}|${b}`) ?? [];
};

/** Lanes left to right; `need` = the width a lane with people takes, next lane's start to start. */
function placeLanes(laneOrder: YardLane[], filled: boolean[], widths: number[], need: (w: number) => number) {
  const lanes: YardLaid['lanes'] = [];
  let x = X0;
  laneOrder.forEach((code, i) => {
    lanes.push({ code, x, w: widths[i] });
    x += filled[i] ? Math.max(need(widths[i]), LANE_MIN) : filled[i + 1] ? LANE_EMPTY_NEXT : LANE_EMPTY;
  });
  return { lanes, w: x - 1 };
}

/** `fold` = most people in one row of a lane. */
export function layoutYard(jobs: YardJob[], laneOrder: YardLane[], bandOrder: YardBand[], fold: number): YardLaid {
  const at = cellOf(jobs);
  const most = laneOrder.map(l => Math.max(0, ...bandOrder.map(b => at(l, b).length)));
  const cols = most.map(n => Math.max(1, Math.min(fold, Math.ceil(n / 2))));
  const { lanes, w } = placeLanes(laneOrder, most.map(n => n > 0), cols.map(c => (c - 1) * COL_W), lw => lw + COL_W / 2 + 1);

  const bands: YardLaid['bands'] = [];
  const spots: YardSpot[] = [];
  let z = Y0;
  bandOrder.forEach(b => {
    const rows = Math.max(1, ...laneOrder.map((l, li) => Math.ceil(at(l, b).length / cols[li])));
    bands.push({ code: b, z0: z - STEP / 2, z1: z + (rows - 1) * STEP + STEP / 2 });
    laneOrder.forEach((l, li) => at(l, b).forEach((j, i) => spots.push({
      j, x: lanes[li].x + (i % cols[li]) * COL_W, z: z + Math.floor(i / cols[li]) * STEP,
    })));
    z += rows * STEP + 0.4;
  });
  return { spots, lanes, bands, groups: [], w, depth: bands[bands.length - 1]?.z1 ?? Y0 };
}

/** `fold` = how wide the fullest lane may get, in steps of 2 m; the others in proportion. */
export function layoutYardByShop(jobs: YardJob[], laneOrder: YardLane[], bandOrder: YardBand[], fold: number): YardLaid {
  const at = cellOf(jobs);
  const most = laneOrder.map(l => Math.max(0, ...bandOrder.map(b => at(l, b).length)));
  const top = Math.max(1, ...most);

  interface Block { jobs: YardJob[]; x: number; z: number; cols: number; w: number; d: number }
  const cells = laneOrder.map((l, li) => bandOrder.map(b => {
    const shops = new Map<number, YardJob[]>(); // in the order of their first place in line
    at(l, b).forEach(j => { const s = shops.get(j.branch_id); if (s) s.push(j); else shops.set(j.branch_id, [j]); });
    const maxW = fold * 2 * Math.sqrt(most[li] / top);
    const blocks: Block[] = [];
    let x = 0;
    let z = 0;
    let rowD = 0;
    let w = 0;
    shops.forEach(js => {
      const cols = Math.ceil(Math.sqrt(js.length * 1.6));
      const bw = (cols - 1) * SHOP_COL;
      const bd = (Math.ceil(js.length / cols) - 1) * SHOP_STEP;
      if (x > 0 && x + bw > maxW) { x = 0; z += rowD + SHOP_GAP_Z; rowD = 0; }
      blocks.push({ jobs: js, x, z, cols, w: bw, d: bd });
      w = Math.max(w, x + bw);
      x += bw + SHOP_GAP_X;
      rowD = Math.max(rowD, bd);
    });
    return { blocks, w, d: z + rowD };
  }));
  const { lanes, w } = placeLanes(laneOrder, most.map(n => n > 0), cells.map(c => Math.max(0, ...c.map(x => x.w))), lw => lw + SHOP_GAP_X);

  const bands: YardLaid['bands'] = [];
  const spots: YardSpot[] = [];
  const groups: YardGroup[] = [];
  const edge = 1.1; // strip before the first row and after the last
  let z = Y0 + 0.6;
  bandOrder.forEach((b, bi) => {
    const has = laneOrder.some(l => at(l, b).length > 0);
    const z0 = z + (has && bi > 0 ? SHOP_LEAD : 0);
    const d = Math.max(0, ...cells.map(c => c[bi].d));
    bands.push({ code: b, z0: z - edge, z1: z0 + d + edge });
    laneOrder.forEach((l, li) => cells[li][bi].blocks.forEach(bl => {
      const bx = lanes[li].x + bl.x;
      const bz = z0 + bl.z;
      bl.jobs.forEach((j, i) => spots.push({ j, x: bx + (i % bl.cols) * SHOP_COL, z: bz + Math.floor(i / bl.cols) * SHOP_STEP }));
      const { branch_id, branch_name } = bl.jobs[0];
      groups.push({ key: `${l}|${b}|${branch_id}`, branchId: branch_id, name: branch_name, n: bl.jobs.length, x: bx, z: bz, w: bl.w, d: bl.d });
    }));
    z = z0 + d + edge * 2 + 0.2;
  });
  return { spots, lanes, bands, groups, w, depth: bands[bands.length - 1]?.z1 ?? Y0 };
}

/** The coloured floor under a block. */
export const groupFloor = (g: YardGroup) => ({ x: g.x - SHOP_PAD, z: g.z - SHOP_PAD, w: g.w + SHOP_PAD * 2, d: g.d + SHOP_PAD * 2 });

/** The yard part way from one way to stand to the other: the floor stretches, the old blocks fade
 *  out in the first half and the new ones fade in during the second. People walk by themselves. */
export function mixYard(from: YardLaid, to: YardLaid, u: number): YardLaid {
  if (u >= 1 || from.lanes.length !== to.lanes.length || from.bands.length !== to.bands.length) return to;
  const at = (a: number, b: number) => a + (b - a) * u;
  const stays = new Set(to.groups.map(g => g.key));
  return {
    spots: to.spots,
    lanes: to.lanes.map((l, i) => ({ code: l.code, x: at(from.lanes[i].x, l.x), w: at(from.lanes[i].w, l.w) })),
    bands: to.bands.map((b, i) => ({ code: b.code, z0: at(from.bands[i].z0, b.z0), z1: at(from.bands[i].z1, b.z1) })),
    groups: [
      ...from.groups.filter(g => !stays.has(g.key)).map(g => ({ ...g, alpha: (g.alpha ?? 1) * Math.max(0, 1 - u * 2) })),
      ...to.groups.map(g => {
        const was = from.groups.find(f => f.key === g.key);
        return was
          ? { ...g, x: at(was.x, g.x), z: at(was.z, g.z), w: at(was.w, g.w), d: at(was.d, g.d), alpha: at(was.alpha ?? 1, 1) }
          : { ...g, alpha: Math.max(0, u * 2 - 1) };
      }),
    ],
    w: at(from.w, to.w),
    depth: at(from.depth, to.depth),
  };
}
