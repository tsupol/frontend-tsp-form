import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Tooltip } from 'tsp-form';
import { Check, Copy, Palette, RotateCcw, Undo2 } from 'lucide-react';
import { SimWindow } from './SimWindow';
import type { WindowStack } from './useWindowStack';
import { COLOR_GROUPS, colorsAsText, originalColor, resetAllColors, resetColor, restoreColors, setColor, useColorPicks, type ColorKey, type ColorPicks } from './simulationColors';
import './simColors.css';

// Ton's tool for trying scene colours (2026-12-18), dev build only: the page mounts it behind
// import.meta.env.DEV. He tunes here, copies the values and sends them; the new defaults are
// then written into `const C` in simulationWorld.ts. tsp-form has no colour picker, so a swatch
// is the browser's own colour input.

export function SimColorPanel({ stack }: { stack: WindowStack }) {
  const { t } = useTranslation();
  const picks = useColorPicks();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // "Reset all" can be taken back instead of asking first; it also flips between old and new.
  const [before, setBefore] = useState<ColorPicks | null>(null);
  const opener = useRef<HTMLDivElement>(null);
  const changed = Object.keys(picks).length;

  // The page behind the picture is grass too (.sim's own background), so it follows the swatch.
  const grass = picks.grass;
  useEffect(() => {
    const page = opener.current?.closest<HTMLElement>('.sim');
    if (grass) page?.style.setProperty('--sim-grass', grass);
    else page?.style.removeProperty('--sim-grass');
  }, [grass]);

  const copy = () => {
    navigator.clipboard.writeText(colorsAsText(picks)).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  const nameOf = (key: ColorKey) => t(`simulation.colors.key.${key.replace('.', '_')}`);

  return (
    <>
      <div ref={opener} className="sim__card sim__colors-open">
        <Button variant="ghost" size="sm" startIcon={<Palette />} aria-expanded={open} data-testid="sim-colors-open" onClick={() => setOpen(o => !o)}>
          {changed > 0 ? t('simulation.colors.openChanged', { n: changed }) : t('simulation.colors.open')}
        </Button>
      </div>
      {open && (
        <SimWindow id="colors" openWidth={300} stack={stack} onClose={() => setOpen(false)} className="sim__colors" role="dialog" aria-label={t('simulation.colors.title')} data-testid="sim-colors"
          head={<h3>{t('simulation.colors.title')}</h3>}>
          <div className="sim__colors-list better-scroll">
            {COLOR_GROUPS.map(g => (
              <section key={g.id}>
                <h4>{t(`simulation.colors.group.${g.id}`)}</h4>
                {g.keys.map(key => {
                  const value = picks[key] ?? originalColor(key);
                  const reset = t('simulation.colors.resetOne', { hex: originalColor(key) });
                  return (
                    <div key={key} className="sim__colors-row" data-testid={`sim-color-${key}`}>
                      <label>
                        <input type="color" value={value} onChange={e => setColor(key, e.target.value)} />
                        <span>{nameOf(key)}</span>
                        <code>{value}</code>
                      </label>
                      <span className="sim__colors-reset">
                        {picks[key] && (
                          <Tooltip content={reset}>
                            <Button variant="ghost" size="xs" startIcon={<RotateCcw />} aria-label={`${nameOf(key)}: ${reset}`} onClick={() => resetColor(key)} />
                          </Tooltip>
                        )}
                      </span>
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
          <div className="sim__colors-foot">
            {!changed && before ? (
              <Button variant="outline" size="sm" className="flex-1" startIcon={<Undo2 />} data-testid="sim-colors-undo" onClick={() => restoreColors(before)}>
                {t('simulation.colors.undo')}
              </Button>
            ) : (
              <Button variant="outline" size="sm" className="flex-1" startIcon={<RotateCcw />} disabled={!changed} data-testid="sim-colors-reset-all"
                onClick={() => { setBefore(picks); resetAllColors(); }}>
                {t('simulation.colors.resetAll')}
              </Button>
            )}
            <Button color="primary" size="sm" className="flex-1" startIcon={copied ? <Check /> : <Copy />} data-testid="sim-colors-copy" onClick={copy}>
              {copied ? t('common.copied') : t('simulation.colors.copy')}
            </Button>
          </div>
        </SimWindow>
      )}
    </>
  );
}
