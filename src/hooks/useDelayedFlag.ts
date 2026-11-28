import { useEffect, useState } from 'react';

/**
 * `flag`, but only once it has stayed true for `delayMs`; it drops at once.
 * For a "still loading" look (fade, spinner) on something that usually answers
 * fast: a slider step that refetches in 150 ms shouldn't blink the result.
 */
export function useDelayedFlag(flag: boolean, delayMs = 400): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!flag) { setOn(false); return; }
    const id = setTimeout(() => setOn(true), delayMs);
    return () => clearTimeout(id);
  }, [flag, delayMs]);
  return on;
}
