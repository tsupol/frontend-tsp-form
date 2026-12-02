import { useEffect, useRef, useState } from 'react';

/** A press asking to be taken to one part of a panel. A new `n` is a new press. */
export interface JumpRequest { id: number; n: number }

/** Takes the user to a block inside a scrolling panel and flashes it
 *  (`animate-jump-flash`) once the scroll has stopped, so the flash is seen.
 *  Each press runs once: coming back to the same item later does not repeat it.
 *  Scrolls only the panel's own `better-scroll` box, never the page or a
 *  PageNav track around it. */
export function useJumpFlash(request: JumpRequest | null | undefined, currentId: number | null) {
  const ref = useRef<HTMLDivElement>(null);
  const handled = useRef(0);
  const [flashing, setFlashing] = useState(false);

  useEffect(() => {
    if (!request || request.id !== currentId || request.n === handled.current) return;
    let cancelled = false;
    let timer = 0;
    let box: HTMLElement | null = null;
    const flash = () => {
      if (cancelled) return;
      box?.removeEventListener('scrollend', flash);
      window.clearTimeout(timer);
      handled.current = request.n;
      // Off for a frame first, so a second press restarts the animation.
      setFlashing(false);
      requestAnimationFrame(() => requestAnimationFrame(() => { if (!cancelled) setFlashing(true); }));
    };
    // A moment for the panel to draw the item (and slide in on a phone).
    const start = window.setTimeout(() => {
      const el = ref.current;
      box = el?.closest<HTMLElement>('.better-scroll') ?? null;
      if (!el || !box) return;
      const e = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      const wanted = box.scrollTop + (e.top - b.top) - Math.max(0, (b.height - e.height) / 2);
      const top = Math.max(0, Math.min(wanted, box.scrollHeight - box.clientHeight));
      if (Math.abs(top - box.scrollTop) < 2) { flash(); return; }
      box.addEventListener('scrollend', flash);
      timer = window.setTimeout(flash, 1200); // scrollend never comes on older Safari
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      box.scrollTo({ top, behavior: still ? 'auto' : 'smooth' });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(start);
      window.clearTimeout(timer);
      box?.removeEventListener('scrollend', flash);
    };
  }, [request, currentId]);

  return {
    ref,
    className: flashing ? 'animate-jump-flash' : '',
    onAnimationEnd: () => setFlashing(false),
  };
}
