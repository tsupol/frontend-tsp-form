import {
  useEffect, useLayoutEffect, useRef, useState,
  type CSSProperties, type HTMLAttributes, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'tsp-form';
import { GripVertical, Maximize2, Minimize2, X } from 'lucide-react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { NARROW_QUERY } from './simulationTypes';
import type { WindowStack } from './useWindowStack';

// The windows floating over the picture (shop card, HQ room card, collection, opened
// contracts) behave like desktop windows: drag by the title bar, a press anywhere brings
// one to the front, none leaves .sim__body, and each kind remembers where it was put (per
// browser, like the fold states); double-click the title bar to put it back. Not tsp-form's Modal — nothing dims, the floor stays
// usable, several are open at once. Pointer events + setPointerCapture, the same as the
// scene's pan; not dnd-kit (no drop target, nothing sortable). Trial here first; moves into
// tsp-form as FloatingWindow once it has settled. A portrait iPad moves and sizes them too, and
// remembers its own spots and sizes: one from the wide layout would land on the wrong thing.
// `openWidth` is required: how wide the window is when it opens (Ton 12-18: one opened too narrow
// and had to be resized every time). Don't guess it. Open the window with real data and take the
// width at which every column shows with no sideways scroll and names stay on one line, in both
// languages and every tab of the window, then add about 40px. Set it here, never in the CSS.
// Windows that show a chart or a table get `resizable maximizable`; the 300px cards (shop, team,
// person) stay fixed. What is inside must use the room: a chart drawn in pixels takes useBoxSize.
// `resizable` adds a grip on the bottom-right corner: drag it to size the
// window, remembered per kind like the spot; double-click on the title bar puts both back.
// `maximizable` adds a button beside ✕ that fills the whole picture area with the window and
// back, like a desktop window (remembered per kind). On such a window the
// title bar's double-click does the same, as on Windows / macOS, instead of putting it back.

const DRAG_START = 3; // px before a press becomes a drag, so a tap on the title stays a tap
const NO_DRAG = 'button, input, select, textarea, a, [data-no-drag]';
const keyOf = (id: string) => `nnf.simulation.win.${id}`;
const sizeKeyOf = (id: string) => `nnf.simulation.win.${id}.size`;
const maxKeyOf = (id: string) => `nnf.simulation.win.${id}.max`;
const MIN_W = 360;
const MIN_H = 240;

type Pos = { x: number; y: number };
type Size = { w: number; h: number };

// A size is kept with the openWidth it was dragged from: change openWidth and the old size is
// dropped, so the new opening width reaches people who had resized the window before.
function readSize(id: string, openWidth: number): Size | null {
  try {
    const v = localStorage.getItem(sizeKeyOf(id));
    if (!v) return null;
    const p = JSON.parse(v);
    return p?.from === openWidth && Number.isFinite(p?.w) && Number.isFinite(p?.h) ? { w: p.w, h: p.h } : null;
  } catch {
    return null;
  }
}
function saveSize(id: string, s: Size | null, openWidth: number) {
  try {
    if (s) localStorage.setItem(sizeKeyOf(id), JSON.stringify({ ...s, from: openWidth }));
    else localStorage.removeItem(sizeKeyOf(id));
  } catch {
    /* no storage: the window just opens at openWidth next time */
  }
}

// Never bigger than the body, never smaller than MIN (unless the body itself is).
function clampSize(s: Size, el: HTMLElement): Size {
  const body = el.parentElement!;
  return {
    w: Math.round(Math.max(Math.min(MIN_W, body.clientWidth), Math.min(s.w, body.clientWidth))),
    h: Math.round(Math.max(Math.min(MIN_H, body.clientHeight), Math.min(s.h, body.clientHeight))),
  };
}

function readPos(id: string): Pos | null {
  try {
    const v = localStorage.getItem(keyOf(id));
    if (!v) return null;
    const p = JSON.parse(v);
    return Number.isFinite(p?.x) && Number.isFinite(p?.y) ? { x: p.x, y: p.y } : null;
  } catch {
    return null;
  }
}
function savePos(id: string, p: Pos | null) {
  try {
    if (p) localStorage.setItem(keyOf(id), JSON.stringify(p));
    else localStorage.removeItem(keyOf(id));
  } catch {
    /* no storage: the window just starts in its default place next time */
  }
}

// Inside the body, title bar always reachable. A window wider than the body sits at 0.
function clampPos(p: Pos, el: HTMLElement): Pos {
  const body = el.parentElement!;
  const maxX = Math.max(0, body.clientWidth - el.offsetWidth);
  const maxY = Math.max(0, body.clientHeight - el.offsetHeight);
  return { x: Math.min(maxX, Math.max(0, Math.round(p.x))), y: Math.min(maxY, Math.max(0, Math.round(p.y))) };
}

function readMax(id: string) {
  try { return localStorage.getItem(maxKeyOf(id)) === '1'; } catch { return false; }
}

type Props = Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
  /** Which window this is: its z-order key and the name its position is remembered under. */
  id: string;
  stack: WindowStack;
  /** Title bar content (the h3, anything beside it); the close button is added after it. */
  head: ReactNode;
  /** Width in px when it opens; capped to the screen. Measure it with real data, see the top of this file. */
  openWidth: number;
  /** A grip on the bottom-right corner sizes the window */
  resizable?: boolean;
  /** A button beside ✕ fills the picture area with the window, and back. */
  maximizable?: boolean;
  headClassName?: string;
  onClose: () => void;
  children: ReactNode;
};

export function SimWindow({ id, stack, head, openWidth, headClassName, resizable = false, maximizable = false, onClose, className, style, children, ...rest }: Props) {
  const { t } = useTranslation();
  // What its spot, size and maximized state are remembered under.
  const spot = useMediaQuery(NARROW_QUERY) ? `${id}.portrait` : id;
  const el = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(() => readPos(spot));
  const posRef = useRef(pos);
  posRef.current = pos;
  const drag = useRef<{ px: number; py: number; x: number; y: number; on: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [size, setSize] = useState<Size | null>(() => (resizable ? readSize(spot, openWidth) : null));
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const sizing = useRef<{ px: number; py: number; w: number; h: number } | null>(null);
  const [resizing, setResizing] = useState(false);
  const [maxed, setMaxed] = useState(() => maximizable && readMax(spot));
  const max = maximizable && maxed;
  const toggleMax = () => setMaxed(m => {
    try {
      if (m) localStorage.removeItem(maxKeyOf(spot));
      else localStorage.setItem(maxKeyOf(spot), '1');
    } catch { /* no storage: it just opens restored next time */ }
    return !m;
  });
  const { raise } = stack;

  // Opening brings the window to the front.
  useEffect(() => { raise(id); }, [id, raise]);

  // The iPad was turned while the window is open: to where it was in this orientation.
  const shownSpot = useRef(spot);
  useLayoutEffect(() => {
    if (shownSpot.current === spot) return;
    shownSpot.current = spot;
    setPos(readPos(spot));
    setSize(resizable ? readSize(spot, openWidth) : null);
    setMaxed(maximizable && readMax(spot));
  }, [spot, resizable, maximizable, openWidth]);

  // A remembered spot stays inside the body: checked when the window opens and whenever the
  // body changes size (browser window, side menus).
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const fix = () => {
      setSize(s => {
        if (!s) return s;
        const c = clampSize(s, node);
        return c.w === s.w && c.h === s.h ? s : c;
      });
      setPos(p => {
        if (!p) return p;
        const c = clampPos(p, node);
        return c.x === p.x && c.y === p.y ? p : c;
      });
    };
    fix();
    const ro = new ResizeObserver(fix);
    ro.observe(node.parentElement!);
    return () => ro.disconnect();
  }, [spot]);

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (max || e.button !== 0 || !el.current) return;
    if ((e.target as HTMLElement).closest(NO_DRAG)) return; // the close button, the month picker…
    const body = el.current.parentElement!.getBoundingClientRect();
    const r = el.current.getBoundingClientRect();
    drag.current = { px: e.clientX, py: e.clientY, x: r.left - body.left, y: r.top - body.top, on: false };
    // Captured from the press: a quick flick leaves the title bar before the first move
    // event otherwise, and the drag never starts. A plain tap still clicks (released on up).
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !el.current) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    if (!d.on) {
      if (Math.hypot(dx, dy) < DRAG_START) return;
      d.on = true;
      setDragging(true);
    }
    setPos(clampPos({ x: d.x + dx, y: d.y + dy }, el.current));
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d?.on) return;
    setDragging(false);
    if (posRef.current) savePos(spot, posRef.current);
  };

  // The corner grip. A window the CSS still centres is pinned where it stands first, so the
  // corner follows the pointer (a centred box grows both ways, at half the pointer's speed).
  const onSizeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !el.current) return;
    e.stopPropagation();
    const body = el.current.parentElement!.getBoundingClientRect();
    const r = el.current.getBoundingClientRect();
    if (!posRef.current) setPos({ x: Math.round(r.left - body.left), y: Math.round(r.top - body.top) });
    sizing.current = { px: e.clientX, py: e.clientY, w: r.width, h: r.height };
    setResizing(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onSizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = sizing.current;
    const node = el.current;
    if (!s || !node) return;
    const body = node.parentElement!;
    const at = posRef.current ?? { x: 0, y: 0 };
    // Grows up to the body's far edges from where the window sits.
    const w = Math.min(s.w + e.clientX - s.px, body.clientWidth - at.x);
    const h = Math.min(s.h + e.clientY - s.py, body.clientHeight - at.y);
    setSize(clampSize({ w, h }, node));
  };
  const onSizeUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!sizing.current) return;
    sizing.current = null;
    setResizing(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (sizeRef.current) saveSize(spot, sizeRef.current, openWidth);
    if (posRef.current) savePos(spot, posRef.current);
  };

  // Double-click the title bar: back to where and how big the CSS makes it; forget both.
  // A maximizable window maximizes / restores instead, as desktop windows do.
  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(NO_DRAG)) return;
    if (maximizable) {
      toggleMax();
      return;
    }
    setPos(null);
    savePos(spot, null);
    if (resizable) {
      setSize(null);
      saveSize(spot, null, openWidth);
    }
  };

  // Until it is moved, a window sits where its CSS puts it (centred, bottom-left…); a moved
  // one is placed by left/top from the body's corner.
  const placed: CSSProperties | undefined = pos
    ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto', transform: 'none' }
    : undefined;
  const sized: CSSProperties | undefined = resizable && size
    ? { width: size.w, height: size.h, maxWidth: 'none', maxHeight: 'none' }
    : undefined;
  // Maximized: the whole picture area, whatever spot and size it had (both kept for restore).
  const filled: CSSProperties | undefined = max
    ? { left: 0, top: 0, right: 'auto', bottom: 'auto', transform: 'none', width: '100%', height: '100%', maxWidth: 'none', maxHeight: 'none' }
    : undefined;

  return (
    <div
      ref={el}
      {...rest}
      className={`sim__card sim__win${dragging ? ' sim__win--dragging' : ''}${resizing ? ' sim__win--resizing' : ''}${max ? ' sim__win--max' : ''}${className ? ` ${className}` : ''}`}
      style={{ '--sim-win-w': `${openWidth}px`, ...style, ...placed, ...sized, ...filled, zIndex: stack.z(id) } as CSSProperties}
      onPointerDownCapture={() => raise(id)}
    >
      {/* The title bar: the same strip as the overview panel's and the legend's, so every
          floating part on the picture has one head. It stays put while the body scrolls. */}
      <div
        className={`sim__win-head${headClassName ? ` ${headClassName}` : ''}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={onDoubleClick}
      >
        <GripVertical size={14} className="sim__win-grip" aria-hidden />
        {head}
        {maximizable && (
          <Button variant="ghost" size="sm" className="sim__win-close sim__win-max" startIcon={max ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            aria-label={t(max ? 'simulation.winRestore' : 'simulation.winMaximize')} title={t(max ? 'simulation.winRestore' : 'simulation.winMaximize')}
            data-testid="sim-win-max" onClick={toggleMax} />
        )}
        <Button variant="ghost" size="sm" className="sim__win-close" startIcon={<X size={14} />} aria-label={t('common.close')} onClick={onClose} />
      </div>
      <div className="sim__win-body better-scroll">{children}</div>
      {resizable && !max && (
        <div className="sim__win-resize" role="separator" aria-label={t('simulation.winResize')} data-testid="sim-win-resize"
          onPointerDown={onSizeDown} onPointerMove={onSizeMove} onPointerUp={onSizeUp} onPointerCancel={onSizeUp}>
          <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
            <path d="M9 3 L3 9 M9 6.5 L6.5 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
        </div>
      )}
    </div>
  );
}
