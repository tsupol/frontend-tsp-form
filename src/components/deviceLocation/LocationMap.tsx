// The map in the location window (UI_SUMMARY 159 §1 ④, mig 434): every fix of
// the device as a dot, the backend's groups of fixes as rings, a pin with its
// accuracy ring on the fix that is chosen, and a house for the verdict "this is
// where they live". Leaflet + OSM tiles, loaded only when a location window opens.

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AWAY_COLOR, SIGN_COLOR, SLIP_COLOR, clusterColor } from './mapColors';
import { ShowAllButton } from './ShowAllButton';

export interface MapPoint {
  lat: number;
  lon: number;
  /** Accuracy ring for a fix, spread for the home point. */
  radiusM?: number | null;
}

export interface MapFix {
  id: number;
  lat: number;
  lon: number;
  clusterNo: number | null;
  /** Shown on hover. */
  label: string;
  /** Taken while the phone was not with the customer (e.g. in repair): drawn
   *  as a hollow grey dot so it does not read as a place the customer was. */
  away?: boolean;
}

export interface MapCluster {
  clusterNo: number;
  lat: number;
  lon: number;
  radiusM: number;
  /** How many fixes the group holds; drawn on the ring, since its dots stack. */
  fixes: number;
  label: string;
}

// The fix count of a group, beside its centre (the pin and the house sit on it).
function countIcon(count: number, color: string): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [26, 18],
    iconAnchor: [-8, 9],
    html: `<div style="min-width:26px;height:18px;padding:0 5px;border-radius:9px;background:${color};color:#fff;font:600 11px/18px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 1.5px #fff">${count}</div>`,
  });
}

/** Where someone signed a document (nnf-mdm 539): the signing phone, not the
 *  leased one, so it is drawn as its own shape and never joins a group. */
export interface MapSign {
  id: number;
  lat: number;
  lon: number;
  label: string;
}

/** A request to bring a place into view; `tick` changes on every request. */
export interface MapFocus {
  tick: number;
  lat: number;
  lon: number;
  radiusM?: number | null;
}

const ZOOM = 16;
const FIT_OPTIONS: L.FitBoundsOptions = { padding: [32, 32], maxZoom: 17 };
// Rings smaller than this are hard to see or hover on a city-scale view.
const MIN_RING_M = 25;

const pinIcon = L.divIcon({
  className: '',
  iconSize: [28, 36],
  iconAnchor: [14, 36],
  html: '<svg width="28" height="36" viewBox="0 0 28 36" xmlns="http://www.w3.org/2000/svg"><path d="M14 0C6.3 0 0 6.2 0 13.9 0 24.3 14 36 14 36s14-11.7 14-22.1C28 6.2 21.7 0 14 0z" fill="#dc2626" stroke="#ffffff" stroke-width="1.5"/><circle cx="14" cy="14" r="5" fill="#ffffff"/></svg>',
});

// A slate square with a pen: unlike the round fix dots and the house.
const signIcon = L.divIcon({
  className: '',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
  html: `<svg width="22" height="22" viewBox="0 0 22 22" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="20" height="20" rx="5" fill="${SIGN_COLOR}" stroke="#ffffff" stroke-width="1.5"/><path d="M7 15l1-3.2 5.6-5.6a1.4 1.4 0 0 1 2 2L10 13.8 7 15z" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
});

// Where a slip was sent (nnf-mdm 594): a teal square with Lucide's receipt. Squares are
// the points not taken by the leased phone; the fixes are round dots.
const slipIcon = L.divIcon({
  className: '',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
  html: `<svg width="22" height="22" viewBox="0 0 22 22" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="20" height="20" rx="5" fill="${SLIP_COLOR}" stroke="#ffffff" stroke-width="1.5"/><g transform="translate(4 4) scale(0.5833)" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M14 8H8"/><path d="M16 12H8"/><path d="M13 16H8"/></g></svg>`,
});

const homeIcon = L.divIcon({
  className: '',
  iconSize: [30, 30],
  iconAnchor: [15, 15],
  html: '<svg width="30" height="30" viewBox="0 0 30 30" xmlns="http://www.w3.org/2000/svg"><circle cx="15" cy="15" r="14" fill="#16a34a" stroke="#ffffff" stroke-width="1.5"/><path d="M8 15l7-6 7 6M10 13.5V21h3.5v-4h3v4H20v-7.5" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
});

export default function LocationMap({
  fixes, clusters, signs = [], slips = [], selected, home, focus, onSelectFix, onSelectSign, onSelectSlip, showAllLabel, className = '',
}: {
  showAllLabel: string;
  fixes: MapFix[];
  clusters: MapCluster[];
  signs?: MapSign[];
  onSelectSign?: (id: number) => void;
  /** Where slips were sent (nnf-mdm 594); the window passes [] while its toggle is off. */
  slips?: MapSign[];
  onSelectSlip?: (id: number) => void;
  selected: (MapPoint & { id: number }) | null;
  home: MapPoint | null;
  focus?: MapFocus | null;
  onSelectFix?: (id: number) => void;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const clusterLayer = useRef<L.LayerGroup | null>(null);
  const fixLayer = useRef<L.LayerGroup | null>(null);
  const homeLayer = useRef<L.LayerGroup | null>(null);
  const pinLayer = useRef<L.LayerGroup | null>(null);
  const signLayer = useRef<L.LayerGroup | null>(null);
  const slipLayer = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectFix);
  onSelectRef.current = onSelectFix;
  const onSignRef = useRef(onSelectSign);
  onSignRef.current = onSelectSign;
  const onSlipRef = useRef(onSelectSlip);
  onSlipRef.current = onSelectSlip;
  const fitRef = useRef<{ bounds: L.LatLngBounds; at: number } | null>(null);

  useEffect(() => {
    if (!hostRef.current) return;
    const map = L.map(hostRef.current, { zoomControl: true });
    map.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    }).addTo(map);
    clusterLayer.current = L.layerGroup().addTo(map);
    homeLayer.current = L.layerGroup().addTo(map);
    fixLayer.current = L.layerGroup().addTo(map);
    signLayer.current = L.layerGroup().addTo(map);
    slipLayer.current = L.layerGroup().addTo(map);
    pinLayer.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    // The window animates open and the panel resizes with it. A fit made just
    // before the pane settled is made again, or the dots end up at an edge.
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
      const fit = fitRef.current;
      if (fit && Date.now() - fit.at < 1500) map.fitBounds(fit.bounds, FIT_OPTIONS);
    });
    observer.observe(hostRef.current);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Every fix and every group; the view fits all of them when they arrive.
  const fixKey = fixes.map((f) => f.id).join(',');
  const signKey = signs.map((s) => s.id).join(',');
  useEffect(() => {
    const map = mapRef.current;
    const cl = clusterLayer.current;
    const fl = fixLayer.current;
    const sl = signLayer.current;
    if (!map || !cl || !fl || !sl) return;
    cl.clearLayers();
    fl.clearLayers();
    sl.clearLayers();
    for (const s of signs) {
      L.marker([s.lat, s.lon], { icon: signIcon, keyboard: false, zIndexOffset: 500 })
        .bindTooltip(s.label, { direction: 'top' })
        .on('click', () => onSignRef.current?.(s.id))
        .addTo(sl);
    }
    for (const c of clusters) {
      const color = clusterColor(c.clusterNo);
      L.circle([c.lat, c.lon], {
        radius: Math.max(c.radiusM, MIN_RING_M), color, weight: 2, dashArray: '5 4', fillColor: color, fillOpacity: 0.08,
      }).bindTooltip(c.label, { direction: 'top' }).addTo(cl);
      if (c.fixes > 1) {
        L.marker([c.lat, c.lon], { icon: countIcon(c.fixes, color), keyboard: false, interactive: false, zIndexOffset: 1500 }).addTo(cl);
      }
    }
    for (const f of fixes) {
      const color = clusterColor(f.clusterNo);
      const style: L.CircleMarkerOptions = f.away
        ? { radius: 6, color: AWAY_COLOR, weight: 2.5, dashArray: '3 2', fillColor: '#ffffff', fillOpacity: 0.9 }
        : { radius: 6, color: '#ffffff', weight: 1.5, fillColor: color, fillOpacity: 0.95 };
      L.circleMarker([f.lat, f.lon], style)
        .bindTooltip(f.label, { direction: 'top' })
        .on('click', () => onSelectRef.current?.(f.id))
        .addTo(fl);
    }
    showAll(true);
  }, [fixKey, signKey, clusters.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // The slip points on a layer of their own: hiding them leaves the view where it is;
  // showing them widens it only when one lies outside it (or nothing else is drawn).
  const slipKey = slips.map((s) => s.id).join(',');
  useEffect(() => {
    const map = mapRef.current;
    const layer = slipLayer.current;
    if (!map || !layer) return;
    layer.clearLayers();
    for (const s of slips) {
      L.marker([s.lat, s.lon], { icon: slipIcon, keyboard: false, zIndexOffset: 400 })
        .bindTooltip(s.label, { direction: 'top' })
        .on('click', () => onSlipRef.current?.(s.id))
        .addTo(layer);
    }
    if (slips.length === 0) return;
    if (fixes.length + signs.length === 0) { showAll(true); return; }
    const view = map.getBounds();
    if (slips.some((s) => !view.contains([s.lat, s.lon]))) showAll();
  }, [slipKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Every fix and the house in view. */
  function showAll(justDrawn = false) {
    const map = mapRef.current;
    if (!map) return;
    const points: L.LatLngTuple[] = fixes.map((f) => [f.lat, f.lon]);
    for (const s of signs) points.push([s.lat, s.lon]);
    for (const s of slips) points.push([s.lat, s.lon]);
    if (home) points.push([home.lat, home.lon]);
    if (points.length === 1) { map.setView(points[0], ZOOM); return; }
    if (points.length === 0) return;
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, FIT_OPTIONS);
    if (justDrawn) fitRef.current = { bounds, at: Date.now() };
  }

  useEffect(() => {
    const layer = homeLayer.current;
    if (!layer) return;
    layer.clearLayers();
    if (!home) return;
    if (home.radiusM) {
      L.circle([home.lat, home.lon], { radius: home.radiusM, color: '#16a34a', weight: 1, fillOpacity: 0.12 }).addTo(layer);
    }
    L.marker([home.lat, home.lon], { icon: homeIcon, keyboard: false, zIndexOffset: -100 }).addTo(layer);
    if (fixes.length === 0) mapRef.current?.setView([home.lat, home.lon], ZOOM);
  }, [home?.lat, home?.lon, home?.radiusM]); // eslint-disable-line react-hooks/exhaustive-deps

  // The chosen fix: a pin with its accuracy ring, brought into view if it is off it.
  useEffect(() => {
    const map = mapRef.current;
    const layer = pinLayer.current;
    if (!map || !layer) return;
    layer.clearLayers();
    if (!selected) return;
    if (selected.radiusM) {
      L.circle([selected.lat, selected.lon], { radius: selected.radiusM, color: '#dc2626', weight: 1, fillOpacity: 0.1 }).addTo(layer);
    }
    L.marker([selected.lat, selected.lon], { icon: pinIcon, keyboard: false, zIndexOffset: 1000 }).addTo(layer);
    const at = L.latLng(selected.lat, selected.lon);
    if (!map.getBounds().contains(at)) map.panTo(at);
  }, [selected?.id, selected?.lat, selected?.lon, selected?.radiusM]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    if (focus.radiusM) map.fitBounds(L.latLng(focus.lat, focus.lon).toBounds(Math.max(focus.radiusM, MIN_RING_M) * 3), { maxZoom: 18 });
    else map.setView([focus.lat, focus.lon], ZOOM);
  }, [focus?.tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // `isolate` keeps Leaflet's own z-indexes (up to 1000) inside this box.
  return (
    <div className={`relative isolate z-0 ${className}`}>
      <div ref={hostRef} className="h-full w-full" />
      {fixes.length + signs.length + slips.length > 1 && <ShowAllButton label={showAllLabel} onClick={() => showAll()} />}
    </div>
  );
}
