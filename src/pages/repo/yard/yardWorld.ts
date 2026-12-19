// ลานงานยึด — the yard's floor, drawn in the dunning queue's world (QueueWorld: the
// simulation's camera, light, lot and people) so the repo team's picture reads as one set
// with the collectors' queue.
//
// World frame: metres, y up. The repo office counter runs along +x at z = 0 and the yard
// comes toward the camera (+z):
//   x (left → right) = lanes from fn_repo_yard_live `lanes[]` by `seq`: easy to find → hard;
//   z (near → far)   = bands from `bands[]` by `seq`: new · free · picked · worked.
// A lane is as wide as its biggest band needs; a band as deep as its fullest lane. Who stands
// where is yardLayout.ts; this file draws it.

import { Mesh, MeshLambertMaterial, type BufferGeometry, type MeshLambertMaterialParameters } from 'three';
import { QueueWorld, UNIT_BOX, UNIT_CYL } from '../../call-center/queue/queueWorld';
import type { YardBand, YardLane } from './yardApi';
import { groupFloor, type YardLaid } from './yardLayout';

export const LANE_TONE: Record<YardLane, string> = {
  FIX_RECENT: '#15803d',
  FIX_OLD: '#4d7c0f',
  MDM_ALIVE: '#0369a1',
  MDM_SILENT: '#c2410c',
  NO_MDM: '#475569',
};
export const BAND_FLOOR: Record<YardBand, string> = {
  NEW: '#e9e0f7',
  FREE: '#f4dcdc',
  PICKED: '#dce6f2',
  WORKED: '#dfeadf',
};
export const BAND_TONE: Record<YardBand, string> = { NEW: '#7c3aed', FREE: '#b91c1c', PICKED: '#1d4ed8', WORKED: '#15803d' };

export const SIGN_Y = 2.75;
/** Where the band slabs start and end along x — the labels and the band hover use the same edges. */
export const BAND_X0 = 0.1;
export const bandX1 = (L: { w: number }) => L.w + 0.2;

/** QueueWorld's people and camera on the yard floor. The floor's pieces are kept and moved, not
 *  rebuilt: while the yard changes shape this runs on every frame. */
export class YardWorld extends QueueWorld {
  private pieces = new Map<string, Mesh>();
  private mats = new Map<string, MeshLambertMaterial>();

  setYardLayout(L: YardLaid, shopColor: (branchId: number) => string) {
    const used = new Set<string>();
    const mat = (key: string, color: string, more: MeshLambertMaterialParameters = {}) => {
      let m = this.mats.get(key);
      if (!m) { m = new MeshLambertMaterial({ color, ...more }); this.mats.set(key, m); this.staticMats.push(m); }
      return m;
    };
    const piece = (key: string, geo: BufferGeometry, material: MeshLambertMaterial, cast: boolean) => {
      used.add(key);
      let m = this.pieces.get(key);
      if (!m) { m = new Mesh(geo, material); m.castShadow = cast; m.receiveShadow = true; this.pieces.set(key, m); this.staticRoot.add(m); }
      return m;
    };
    const box = (key: string, x: number, y: number, z: number, w: number, h: number, d: number, color: string, shadow = true) => {
      const m = piece(key, UNIT_BOX, mat(color, color), shadow);
      m.scale.set(w, h, d);
      m.position.set(x + w / 2, y + h / 2, z + d / 2);
    };

    const x0 = BAND_X0;
    const x1 = bandX1(L);
    // The lot, as in the queue.
    box('lot', -2.4, -0.12, -3, L.w + 6.4, 0.12, L.depth + 5, '#cfcbc1', false);
    // One slab per band, edge to edge, side by side in depth (never stacked).
    L.bands.forEach(b => box(`band ${b.code}`, x0, 0, b.z0, x1 - x0, 0.012, b.z1 - b.z0, BAND_FLOOR[b.code], false));
    // Grouped by shop: the shop's colour over the band's floor, above the dashes (top 0.024) and
    // under the rings at people's feet (0.03).
    L.groups.forEach(g => {
      const f = groupFloor(g);
      const color = shopColor(g.branchId);
      const m = mat(`shop ${g.key}`, color, { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      m.color.set(color);
      m.opacity = 0.28 * (g.alpha ?? 1);
      const tile = piece(`shop ${g.key}`, UNIT_BOX, m, false);
      tile.scale.set(f.w, 0.002, f.d);
      tile.position.set(f.x + f.w / 2, 0.027, f.z + f.d / 2);
    });
    // White dashed line between lanes, over the bands: on top of the slabs (0.012 high), never in
    // their plane (threejs-guide). A dash every half metre, so a longer yard only adds at its end.
    const near = L.bands[0]?.z0 ?? 0.6;
    for (let i = 1; i < L.lanes.length; i++) {
      const prev = L.lanes[i - 1];
      const xb = (prev.x + prev.w + L.lanes[i].x) / 2;
      for (let k = 0; near + (k + 1) * 0.5 <= L.depth + 0.01; k++) {
        const d = piece(`dash ${i} ${k}`, UNIT_BOX, mat('dash', '#ffffff'), false);
        d.scale.set(0.09, 0.01, 0.26);
        d.position.set(xb, 0.019, near + (k + 0.5) * 0.5);
      }
    }
    // The repo office counter across the front; a sign post for each lane behind it.
    box('counter', -0.3, 0, -0.55, L.w + 0.6, 0.78, 0.55, '#ecdcb6');
    box('counter top', -0.36, 0.78, -0.6, L.w + 0.72, 0.05, 0.65, '#d8c69c');
    L.lanes.forEach(l => {
      const m = piece(`post ${l.code}`, UNIT_CYL, mat('post', '#7d8b94'), true);
      m.scale.set(0.025, SIGN_Y, 0.025);
      m.position.set(l.x + l.w / 2, SIGN_Y / 2, -0.25);
    });

    this.pieces.forEach((m, key) => { if (!used.has(key)) { this.staticRoot.remove(m); this.pieces.delete(key); } });
    this.renderer.shadowMap.needsUpdate = true;
    this.start();
  }
}
