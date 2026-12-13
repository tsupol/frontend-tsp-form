import type { MouseEvent } from 'react';

/**
 * Middle click on a button that opens something in a new tab (a server PDF, another page).
 *
 * A real link gets this from the browser; a button does not. Chrome on Windows starts
 * autoscroll on a middle press over anything that isn't a link, and then never fires
 * `auxclick` — the user sees the page scroll instead of a new tab (Ton, 2026-12-14). So the
 * press itself must be cancelled, not only the click. Spread on the button:
 *   <Button {...middleClick(() => openDoc(true))} onClick={(e) => openDoc(e.ctrlKey || e.metaKey)} />
 * Not for a <Link>: the browser already opens those in a new tab.
 */
export function middleClick(open: () => void) {
  return {
    onMouseDown: (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); },
    onAuxClick: (e: MouseEvent) => { if (e.button === 1) { e.preventDefault(); open(); } },
  };
}
