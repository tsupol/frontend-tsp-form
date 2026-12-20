import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MenuItem, PopOver } from 'tsp-form';
import { ChevronDown } from 'lucide-react';
import { companyEdge, type SimCompany } from './simulationTypes';
import { SimNum } from './SimTile';

// Portrait iPad: the company on screen, one line high, and a list to pick another from. The row of
// tabs a wide screen has shows 1–2 of a holding's companies here, with the rest off its edge.
// One company only: the same box with nothing to press.
export function SimCompanySwitch({ companies, current, canSwitch, onSwitch }: { companies: SimCompany[]; current: SimCompany; canSwitch: boolean; onSwitch: (id: number) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const about = (c: SimCompany) => (
    <>{t(`simulation.companyType.${c.company_type}`)} · <SimNum n={c.branch_count} label={n => t('simulation.branchCount', { n, count: c.branch_count })} /></>
  );
  const name = (
    <>
      <i className="sim__company-dot" style={{ background: companyEdge(current.company_type) }} />
      <b>{current.name}</b>
      <small>{about(current)}</small>
    </>
  );
  if (!canSwitch || companies.length < 2) return <div className="sim__card sim__switch" data-testid="sim-company-switch">{name}</div>;
  return (
    <>
      <button ref={button} type="button" className="sim__card sim__switch sim__switch--opens" data-testid="sim-company-switch"
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {name}
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <PopOver isOpen={open} onClose={() => setOpen(false)} triggerRef={button} placement="bottom" align="start" width="340px" maxHeight="60vh">
        {companies.map(c => (
          <MenuItem key={c.id} active={c.id === current.id} className="sim__switch-item" data-testid={`sim-company-${c.id}`}
            icon={<i className="sim__company-dot" style={{ background: companyEdge(c.company_type) }} />}
            label={<span className="sim__switch-name">{c.name}<small>{about(c)}</small></span>}
            rightIcon={<small className="sim__switch-today">{t('simulation.openedToday', { n: c.opened_today })}</small>}
            onClick={() => { setOpen(false); if (c.id !== current.id) onSwitch(c.id); }} />
        ))}
      </PopOver>
    </>
  );
}
