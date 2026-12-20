import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Button, DataTable, MobileHeader, PageNav, PageNavPanel, Skeleton, Switch, useSnackbarContext } from 'tsp-form';
import { ArrowRightFromLine, Bike, CarFront, ChevronLeft, ChevronRight, House, Minus, PersonStanding, Plus, UsersRound, XCircle, Zap } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { DateTime } from '../../components/DateTime';
import { EnergyBar } from '../../components/EnergyBar';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { useSimulationLive } from './useSimulationLive';
import type { Focus, PersonPick, SceneHandle } from './SimulationScene';
import { SimPersonWindow, SimWaitingLines } from './SimPersonWindow';
import { useChatters, useCustomers } from './useCustomers';
import { PILE_ICON } from './simulationIcons';
import { SimulationCollection } from './SimulationCollection';
import { SimulationOpened } from './SimulationOpened';
import { SimulationStaff, type StaffTarget } from './SimulationStaff';
import { BranchRanking } from '../../components/BranchRanking';
import { HqPoolCard } from './HqPoolCard';
import { HqTeamCard } from './HqTeamCard';
import { SimColorPanel } from './SimColorPanel';
import { SimCompanySwitch } from './SimCompanySwitch';
import { Money } from './SimMoney';
import { SimWindow } from './SimWindow';
import { stackProps, useWindowStack } from './useWindowStack';
import { SimNum, SimTile } from './SimTile';
import { HQ_COLOR, trafficCounts } from './simulationWorld';
import { flightSvg, type FlightKind } from './simulationFlights';
import {
  AMBER, BLUE, FLOOR, GREEN, NARROW_QUERY, PILES, PURPLE, SIMULATION_PERMISSION, SOLD_EDGE,
  ageText, annualAtRate, chatterText, annualPct, assetOf, baht, bangkokClock, codeOf, companyEdge, downPct, downPctOf, gradeLabel, hqRoomsOf, plainNum, stateColor, stateLabel, termsOf,
  type PileKey, type SimBranch, type SimPanelTarget,
} from './simulationTypes';
import { SITUATION_ORDER, situationColor, situationText } from '../../lib/situation';
import './simulation.css';

// Simulation / ภาพจำลอง — UI_SUMMARY/156_SIMULATION.md, work order
// UI_FEEDBACK/2026-11-03_IMPLEMENT_simulation_page.md. Today's dashboard drawn
// as a floor plan. What may be seen is decided ONLY by the RPC's can_see_* flags:
// a hidden figure hides its whole card or line, never a "—" or a 0 (§3).

// Three.js is only worth downloading for the people who open this page.
const SimulationScene = lazy(() => import('./SimulationScene').then(m => ({ default: m.SimulationScene })));

const COMPANY_KEY = 'nnf.simulation.company';
/** The one floating window: opened contracts, collection (§7 · §7b · §7c) or branch ranking (§7d, company only). */
type WinKind = 'opened' | 'collect' | 'ranking' | 'staff';
type WinScope = 'branch' | 'company' | 'pool';
// UI 177: the [พนักงาน] button — its own grant, apart from the Simulation one.
const STAFF_ONLINE_PERMISSION = 'REPORT.STAFF_ONLINE.VIEW';
const PANEL_KEY = 'nnf.simulation.panelClosed';
const TABS_KEY = 'nnf.simulation.tabsClosed';
const LEGEND_KEY = 'nnf.simulation.legendClosed';
const KPIS_KEY = 'nnf.simulation.kpisClosed';
const LEGEND_STATES = ['DRAFT', 'PENDING_APPROVAL', 'PENDING_SIGN', 'PENDING_PAYMENT'];
const PHONE_QUERY = '(max-width: 743.98px)';

function readCompany(): number | null {
  try {
    const v = localStorage.getItem(COMPANY_KEY);
    return v ? Number(v) : null;
  } catch {
    return null;
  }
}
function saveCompany(id: number) {
  try {
    localStorage.setItem(COMPANY_KEY, String(id));
  } catch {
    /* no storage: the page just forgets the company */
  }
}

// Whether a floating part is minimized is this viewer's own convenience, kept per browser.
function useClosed(key: string, initial = false) {
  const [closed, setClosed] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      return v == null ? initial : v === '1';
    } catch {
      return initial;
    }
  });
  const set = (next: boolean) => {
    setClosed(next);
    try {
      localStorage.setItem(key, next ? '1' : '0');
    } catch {
      /* no storage: it just opens again next time */
    }
  };
  return [closed, set] as const;
}

function useIsPhone() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function Kpi({ label, value, unit, sub, sub2, icon, extra, className, inline }: { label: string; value: ReactNode; unit?: string; sub?: string; sub2?: string; icon?: ReactNode; extra?: ReactNode; className?: string; inline?: boolean }) {
  const figure = <strong>{value}{unit && <span className="sim__unit"> {unit}</span>}</strong>;
  return (
    <div className={`sim__kpi${className ? ` ${className}` : ''}`}>
      {/* inline: a full-width figure whose bar sits under it — the figure goes on the label's
          line at its right end, on the label's baseline, over the bar's end (Ton 12-17). */}
      {inline ? <div className="sim__kpi-line"><label>{icon}{label}</label>{figure}</div> : <><label>{icon}{label}</label>{figure}</>}
      {sub && <small>{sub}</small>}
      {sub2 && <small>{sub2}</small>}
      {extra}
    </div>
  );
}

const PILE_SHADE: Record<PileKey, string> = {
  cash: GREEN[1], transfer: BLUE[1], wallet: AMBER[1], other: PURPLE[1], pending_payout: AMBER[1], payout: GREEN[1],
};
/** A legend swatch: a flat colour block (a floor, a stack of folders). */
function Folder({ color, edge }: { color: string; edge?: string }) {
  return <i className="sim__legend-swatch" style={{ background: color, borderColor: edge ?? 'rgba(0,0,0,.25)' }} />;
}

/** A legend swatch: the envelope or bank note that flies (fixed SVG, no data in it). */
function Flight({ k }: { k: FlightKind }) {
  return <span className={`sim__legend-flight sim__legend-flight--${k}`} dangerouslySetInnerHTML={{ __html: flightSvg(k) }} />;
}

/** A legend line: its symbol in a box of one size, then its words, so every line's words start at
 *  the same distance. `fly` (the company's lines) = the envelope or bank note, in a box after the
 *  folder's. `wide` = two columns. Not IconText: that one never wraps, and a line must in a narrow box. */
function LegendItem({ mark, fly, wide, className, children, ...rest }: { mark?: ReactNode; fly?: ReactNode; wide?: boolean; className?: string; children: ReactNode; 'data-testid'?: string }) {
  return (
    <div className={`sim__legend-item${wide ? ' sim__legend-item--wide' : ''}${className ? ` ${className}` : ''}`} {...rest}>
      {mark && <span className="sim__legend-mark">{mark}</span>}
      {fly && <span className="sim__legend-mark sim__legend-mark--fly">{fly}</span>}
      <span className="sim__legend-text">{children}</span>
    </div>
  );
}

/** A legend note: muted words, its figures in the text colour (figures are never grey). */
function LegendNote({ text }: { text: string }) {
  return <>{text.split(/(\d+)/).map((part, i) => (i % 2 ? <span key={i} className="sim__val">{part}</span> : part))}</>;
}

function PileIcon({ k, size = 14 }: { k: PileKey; size?: number }) {
  const Icon = PILE_ICON[k];
  return <Icon size={size} color={PILE_SHADE[k]} className="sim__icon" aria-hidden="true" />;
}

export function SimulationPage() {
  const { t } = useTranslation();
  const { hasPermission, isLoading: permissionsLoading } = useMyPermissions();
  const phone = useIsPhone();
  const allowed = hasPermission(SIMULATION_PERMISSION);

  if (!permissionsLoading && !allowed) return <Navigate to="/admin" replace />;

  return (
    <PageNav panels={['list']} className="h-dvh overflow-hidden">
      {({ isMobile }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                <button
                  className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                  aria-label={t('nav.openMenu', { defaultValue: 'Open menu' })}
                  onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
                >
                  <ArrowRightFromLine size={18} />
                </button>
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">{t('simulation.title')}</div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}
          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className="flex-1 min-w-0 min-h-0">
              {phone
                ? <div className="h-full flex items-center justify-center p-6 text-center text-subtle">{t('simulation.smallScreen')}</div>
                : <SimulationFloor ready={!permissionsLoading && allowed} isMobile={isMobile} />}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}

// The row scrolls sideways when the companies don't fit. Its edge fades only on a side
// that has more, so a tab cut by the edge reads as "there is more" and not as broken.
function CompanyTabs({ children, activeId }: { children: ReactNode; activeId: number }) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = () => {
    const el = row.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore(m => (m.left === left && m.right === right ? m : { left, right }));
  };
  useEffect(() => {
    measure();
    const el = row.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    row.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    measure();
  }, [activeId]);
  return (
    <div ref={row} className="sim__companies hidden-scroll" role="tablist" onScroll={measure}
      onWheel={e => { if (row.current && e.deltaY && !e.deltaX) row.current.scrollLeft += e.deltaY; }}
      style={{ '--sim-fade-left': more.left ? '36px' : '0px', '--sim-fade-right': more.right ? '36px' : '0px' } as CSSProperties}>
      {children}
    </div>
  );
}

function SimulationFloor({ ready, isMobile }: { ready: boolean; isMobile: boolean }) {
  const { t } = useTranslation();
  const { hasPermission } = useMyPermissions();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const now = useClock();

  const [company, setCompany] = useState<number | null>(readCompany);
  const [picked, setPicked] = useState<number | null>(null);
  // One window at a time: opened contracts, or collection (§7 · §7b) — of the picked shop
  // (scope 'branch', follows the selection) or of the whole company from the branch card's
  // buttons (scope 'company', §7c: stays put while shops are picked). Scope 'pool' is the staff
  // window of a pool room in the company building (id = hq.pools[].id), its only window.
  const [win, setWin] = useState<{ kind: WinKind; scope: WinScope; id: number } | null>(null);
  // A tapped person's window (SimPersonWindow): tapping the same person again closes it.
  const [person, setPerson] = useState<PersonPick | null>(null);
  const pickPerson = (p: PersonPick) => setPerson(cur => (cur && cur.kind === p.kind && cur.id === p.id ? null : p));
  // The company building's room whose card is open (§6h); a shop and a pool card never both.
  const [pickedHq, setPickedHq] = useState<number | null>(null);
  const [legendClosed, setLegendClosed] = useClosed(LEGEND_KEY, true);
  const [panelClosed, setPanelClosed] = useClosed(PANEL_KEY);
  // Portrait iPad has its own layout (simulation.css, "Portrait iPad"). Today's figures stand beside
  // the branches there, so folding them would give the list nothing: never folded, whatever is remembered.
  const narrow = useMediaQuery(NARROW_QUERY);
  const [kpisFolded, setKpisClosed] = useClosed(KPIS_KEY);
  const kpisClosed = kpisFolded && !narrow;
  const panel = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const [tabsClosed, setTabsClosed] = useClosed(TABS_KEY);
  // Which floating part is in front (SimWindow.tsx): the last one pressed.
  const stack = useWindowStack();
  const scene = useRef<SceneHandle>(null);

  // §4.6 — permission revoked while the page is open.
  const onForbidden = (err: ApiError) => {
    queryClient.invalidateQueries({ queryKey: ['my-permissions'] });
    addSnackbar({ message: <div className="alert alert-danger"><XCircle size={16} /><span>{translateApiError(err, t)}</span></div> });
    navigate('/admin', { replace: true });
  };
  const { data, failed } = useSimulationLive(company, ready, onForbidden);
  const customers = useCustomers(data);
  const chatters = useChatters(data);

  const [focusKey, setFocusKey] = useState<string | null>(null);
  const focusTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(focusTimer.current), []);
  const focus: Focus = {
    key: focusKey,
    set: key => {
      window.clearTimeout(focusTimer.current);
      setFocusKey(key);
      focusTimer.current = window.setTimeout(() => setFocusKey(null), 4000);
    },
    hover: key => {
      window.clearTimeout(focusTimer.current);
      setFocusKey(key);
    },
  };

  // WO 2055 §2: retail on this page is the company's share, plus the holding's while the
  // switch is on (not remembered across visits). The RPC's old `retail` counts only bills
  // with no contract, so it is replaced here: every reader below (cards, rows, the road's
  // motorcycles) takes the shown figure from `retail`.
  const [withHolding, setWithHolding] = useState(false);
  const branches = useMemo(
    () => (data?.branches ?? []).map(b => ({ ...b, retail: (b.retail_company ?? 0) + (withHolding ? b.retail_holding ?? 0 : 0) })),
    [data, withHolding],
  );
  const companies = data?.companies ?? [];
  const current = companies.find(c => c.id === data?.company_id) ?? companies[0];
  const isFund = current?.company_type === 'FINANCIER';
  const canProfit = !!data?.can_see_profit;
  const canFuture = !!data?.can_see_future;
  const canCollect = !!data?.can_see_collection;
  const showTabs = data?.viewer_scope === 'HOLDING' || data?.viewer_scope === 'GLOBAL';
  // [พนักงาน] (UI 177 §2): the grant alone on the shop card; on the branch card also not a
  // branch-level viewer — never can_see_profit, never role_code.
  const canStaff = hasPermission(STAFF_ONLINE_PERMISSION);
  const canStaffCompany = canStaff && !!data && data.viewer_scope !== 'BRANCH';
  // Chat waiting (§2e, mig 1628): the flag alone decides; false draws nothing about chat.
  const canChat = !!data?.can_see_chat;
  const chat = useMemo(() => (canChat ? data?.chat ?? [] : []), [canChat, data]);
  const chatIn = (id: number) => chat.filter(c => c.branch_id === id);
  const chatUnread = chat.reduce((s, c) => s + c.unread, 0);
  const chatLongest = Math.max(0, ...chat.map(c => c.age_min));
  // Waiting customers per bubble colour (owner 11-11: "จำนวนแยกตามสี"), worst first. The
  // grey ones — paused, paid off, no longer collecting (null) — share one colour, so one count.
  const chatMix = useMemo(() => {
    const colourKey = (code: string | null | undefined) => (code === 'OVERDUE' || code === 'IN_GRACE' || code === 'DUE_TODAY' || code === 'CURRENT' ? code : null);
    const keys = [...SITUATION_ORDER.filter(k => colourKey(k)), null] as (string | null)[];
    return keys.map(k => [k, chat.filter(c => colourKey(c.situation_code) === k).length] as const).filter(([, n]) => n > 0);
  }, [chat]);
  // The company building (§2f): the flag alone decides; false = no building, no room kept for it.
  const hq = data?.can_see_hq ? data.hq ?? null : null;
  // pickedHq is a room index: hq.pools first, then hq.teams (mig 2059).
  const hqRoom = pickedHq != null ? hqRoomsOf(hq)[pickedHq] ?? null : null;
  const hqPool = hqRoom?.kind === 'pool' ? hqRoom.pool : null;
  const hqTeam = hqRoom?.kind === 'team' ? hqRoom.team : null;

  // Tap a branch: tapping the same one again deselects and closes the collection
  // window; an open window follows the new selection (§7).
  const pick = (id: number) => {
    const next = id === picked ? null : id;
    setPicked(next);
    setPickedHq(null);
    if (win?.scope === 'branch') setWin(next == null ? null : { ...win, id: next });
    // A pool's staff window becomes that shop's, on the same day (pool §3.3).
    else if (win?.scope === 'pool') setWin(next == null ? null : { kind: 'staff', scope: 'branch', id: next });
  };
  // Arrow keys in the list move the selection, so they must never toggle it off.
  const pickRow = (id: number) => {
    setPicked(id);
    setPickedHq(null);
    if (win?.scope === 'branch') setWin({ ...win, id });
    else if (win?.scope === 'pool') setWin({ kind: 'staff', scope: 'branch', id });
  };
  // The shop card's pair and the branch card's pair share the one window: pressing the open
  // one again closes it, any other replaces it.
  const toggleWin = (kind: WinKind, scope: WinScope, id: number) =>
    setWin(w => (w?.kind === kind && w.scope === scope && w.id === id ? null : { kind, scope, id }));
  const switchCompany = (id: number) => {
    setCompany(id);
    saveCompany(id);
    setPicked(null);
    setPerson(null);
    setWin(null);
    setPickedHq(null);
  };
  // Pool §3.3: the whole company's window stays; an open staff window (a shop's or a pool's)
  // follows to this pool, same day; a shop's other windows close (a pool has none of them).
  // Tapping the open room again closes its card, and its window with it.
  const pickHq = (i: number) => {
    const next = pickedHq === i ? null : i;
    // Only a pool room has a staff window; a collection / repo / legal room closes it (WO 2059).
    const room = next == null ? null : hqRoomsOf(hq)[next] ?? null;
    const pool = room?.kind === 'pool' ? room.pool : null;
    setPickedHq(next);
    setPicked(null);
    setWin(w => (w?.scope === 'company' ? w
      : w?.kind === 'staff' && pool ? { kind: 'staff', scope: 'pool', id: pool.id }
      : null));
  };
  const closeHq = () => {
    setPickedHq(null);
    setWin(w => (w?.scope === 'pool' ? null : w));
  };

  // In the shop now = today's contracts; earlier days' are counted apart as files left.
  const inRoom = (id: number) => customers.filter(c => c.branchId === id && !c.stale);
  // waiting[] rows by contract id: the card prints their terms like an opened contract's (mig 1635).
  const waitingById = useMemo(() => new Map((data?.waiting ?? []).map(w => [w.id, w])), [data]);
  const staleIn = (id: number) => customers.filter(c => c.branchId === id && c.stale);
  const staleTotal = customers.filter(c => c.stale).length;
  const sum = (f: (b: SimBranch) => number | null | undefined) => branches.reduce((s, b) => s + (f(b) ?? 0), 0);
  // The switch only means something where the holding has a share (TPA sends it all to the company).
  const holdingRetail = sum(b => b.retail_holding);
  // Late fees collected: "-" when every shop is a deal partner (null), never 0 (WO 2055 §1).
  const lateFee = branches.some(b => b.late_fee_collected != null) ? sum(b => b.late_fee_collected) : null;
  const openedRows = branches.flatMap(b => b.opened);
  // One car on the road per contract opened today (the scene draws the same count).
  const openedToday = openedRows.length;
  // Motorcycles / people on the footpath: the scene draws exactly these (NOTICE 1635 §2).
  const traffic = trafficCounts(branches);
  // ⚡ ทีมทวงวันนี้ — the sum of the branches' own figures (IMPLEMENT 2026-11-20 1729 §2);
  // no card when every branch is 0/null (deal partner shops get null).
  const dunIn = sum(b => b.dunning_in_hand);
  const dunDone = sum(b => b.dunning_done);
  const dunPaid = sum(b => b.dunning_paid);
  const newCount = openedRows.filter(o => o.grade === 'NEW').length;
  const standing = branches.reduce((s, b) => s + inRoom(b.id).length, 0);
  const longest = Math.max(0, ...branches.flatMap(b => inRoom(b.id).map(c => c.age)));
  const ranked = useMemo(
    () => [...branches].sort((a, b) => b.opened.length - a.opened.length || (canProfit ? (b.profit ?? 0) - (a.profit ?? 0) : 0)),
    [branches, canProfit],
  );
  const detail = branches.find(b => b.id === picked) ?? null;
  // Keyed on the ids, not the array: the live data refetches on a timer, and a new target
  // object each time would redraw the window's chart (its bars replay their animation).
  const branchIdsKey = branches.map(b => b.id).join(',');
  const companyTarget = useMemo<SimPanelTarget | null>(
    () => (current ? {
      scope: 'company', companyId: current.id, name: current.name, companyType: current.company_type,
      branchIds: branchIdsKey ? branchIdsKey.split(',').map(Number) : [],
    } : null),
    [current?.id, current?.name, current?.company_type, branchIdsKey], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const winBranch = win?.scope === 'branch' ? branches.find(b => b.id === win.id) ?? null : null;
  const winPool = win?.scope === 'pool' ? hq?.pools.find(p => p.id === win.id) ?? null : null;
  const winTarget: SimPanelTarget | null = win?.scope === 'company'
    ? (companyTarget?.scope === 'company' && companyTarget.companyId === win.id ? companyTarget : null)
    : winBranch ? { scope: 'branch', branch: winBranch } : null;
  const staffTarget: StaffTarget | null = winPool ? { scope: 'pool', poolId: winPool.id, name: winPool.name } : winTarget;
  // The whole-company pair (§7c): company level and up only — can_see_profit, never role_code.
  const companyOn = (kind: WinKind) => win?.scope === 'company' && win.kind === kind;
  const shopOn = (kind: 'opened' | 'collect' | 'staff') => win?.scope === 'branch' && win.kind === kind;
  // 403 from the staff RPCs: close the window and say so, reload the permissions so the button
  // goes — but stay on the page (§5), unlike the Simulation's own 403.
  const onStaffForbidden = (err: ApiError) => {
    setWin(w => (w?.kind === 'staff' ? null : w));
    queryClient.invalidateQueries({ queryKey: ['my-permissions'] });
    addSnackbar({ message: <div className="alert alert-danger"><XCircle size={16} /><span>{translateApiError(err, t)}</span></div> });
  };
  const grades = t('simulation.gradeSplit', { n: newCount, m: openedRows.length - newCount });

  const empty = !!data && companies.length === 0;

  // Portrait iPad: a picked shop's or room's card opens over the legend's corner, so the legend folds.
  useEffect(() => {
    if (narrow && (picked != null || pickedHq != null)) setLegendClosed(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrow, picked, pickedHq]);

  // Portrait iPad: the overview is as tall as its figures; the shop card fills what is left under it.
  const hasPanel = !!data && !empty;
  useEffect(() => {
    const el = panel.current;
    if (!el || !hasPanel || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => body.current?.style.setProperty('--sim-panel-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasPanel]);

  // Today's counts on a folded bar: the numbers in the text colour, the words muted.
  const foldedCounts = t('simulation.kpisFolded', { contracts: openedRows.length, people: standing }).split(/(\d+)/).map((part, i) =>
    i % 2 ? <span key={i} className="sim__val">{part}</span> : part);
  const zoomButtons = (
    <>
      <Button variant="ghost" size="sm" startIcon={<Plus size={14} />} aria-label={t('simulation.zoomIn')} onClick={() => scene.current?.zoom(1.2)} />
      <Button variant="ghost" size="sm" startIcon={<Minus size={14} />} aria-label={t('simulation.zoomOut')} onClick={() => scene.current?.zoom(0.83)} />
      <Button variant="ghost" size="sm" startIcon={<House size={14} />} aria-label={t('simulation.zoomFit')} onClick={() => scene.current?.fit()} />
    </>
  );

  return (
    <div className="sim">
      {data && !empty && (
        <Suspense fallback={null}>
          <SimulationScene key={data.company_id} ref={scene} branches={branches} customers={customers} chatters={chatters} showChat={!!data.can_see_chat} showProfit={canProfit} picked={picked} panelClosed={panelClosed} focus={focus} onPick={pick}
            hq={hq} companyName={current?.name ?? ''} pickedHq={pickedHq} onPickHq={pickHq} onPickPerson={pickPerson} selected={person} />
        </Suspense>
      )}

      <div className="sim__stack">
        <div className="sim__top">
          {/* One box, one height, folded or open (Ton 12-18): the scene's buttons stand in a column
              on the left, the fold chevron at the right end, so opening it only grows it to the right. */}
          {data && narrow && current && <SimCompanySwitch companies={companies} current={current} canSwitch={showTabs} onSwitch={switchCompany} />}
          {data && !empty && !narrow && (
            <div className={`sim__card sim__corner${showTabs && !tabsClosed ? ' sim__corner--open' : ''}`} data-testid="sim-corner">
              <div className="sim__zoom">{zoomButtons}</div>
              {showTabs && !tabsClosed ? (
                <CompanyTabs activeId={data.company_id}>
                  {companies.map(c => {
                    const on = c.id === data.company_id;
                    return (
                      <button key={c.id} type="button" role="tab" aria-selected={on} className={`sim__company${on ? ' sim__company--on' : ''}`}
                        style={on ? { background: companyEdge(c.company_type) } : undefined} onClick={() => switchCompany(c.id)}>
                        <span>{c.name}</span>
                        <small><i style={{ background: companyEdge(c.company_type) }} />{t(`simulation.companyType.${c.company_type}`)} · <SimNum n={c.branch_count} label={n => t('simulation.branchCount', { n, count: c.branch_count })} /></small>
                        <em>{t('simulation.openedToday', { n: c.opened_today })}</em>
                      </button>
                    );
                  })}
                </CompanyTabs>
              ) : current && (
                <div className={`sim__company-label${showTabs ? ' sim__company-label--opens' : ''}`} onClick={showTabs ? () => setTabsClosed(false) : undefined}>
                  <b>{current.name}</b>
                  <small><i style={{ background: companyEdge(current.company_type) }} />{t(`simulation.companyType.${current.company_type}`)}</small>
                  <small><SimNum n={current.branch_count} label={n => t('simulation.branchCount', { n, count: current.branch_count })} /></small>
                </div>
              )}
              {showTabs && (
                <button type="button" className="sim__tabs-toggle" data-testid="sim-corner-toggle" aria-expanded={!tabsClosed}
                  aria-label={t(tabsClosed ? 'simulation.companiesShow' : 'simulation.companiesHide')} onClick={() => setTabsClosed(!tabsClosed)}>
                  {tabsClosed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
                </button>
              )}
            </div>
          )}
          <div className="sim__card sim__clock">
            <b className={failed ? 'sim__dot sim__dot--bad' : 'sim__dot'} />
            <strong>{bangkokClock(now)}</strong>
            <small>{data ? <SimNum n={bangkokClock(new Date(data.generated_at))} label={time => t('simulation.lastData', { time })} /> : '…'}</small>
          </div>
        </div>

        {failed && <div className="alert alert-warning sim__band">{t('simulation.loadError')}</div>}
      </div>

      <div ref={body} className={`sim__body${panelClosed ? ' sim__body--panel-closed' : ''}`}>
        {!data && !failed && (
          <div className="sim__loading" aria-busy="true">
            <Skeleton variant="rectangular" width="100%" height={72} />
            <Skeleton variant="rectangular" width="100%" height={320} />
          </div>
        )}
        {empty && <div className="sim__card sim__empty">{t('simulation.noBranches')}</div>}

        {data && !empty && (
          <>
            <aside ref={panel} className={`sim__card sim__panel${panelClosed ? ' sim__panel--closed' : ''}${kpisClosed ? ' sim__panel--kpis-closed' : ''}`} {...stackProps(stack, 'panel')}>
              {/* Open: the strip is a title bar (a press only brings the panel to the front, like
                  a window's); only the chevron folds it. Folded: the whole strip opens it. */}
              {panelClosed ? (
                <button type="button" className="sim__panel-toggle" aria-expanded={false} aria-label={t('simulation.panelShow')} onClick={() => setPanelClosed(false)}>
                  <span>{t('simulation.overview')}</span>
                  {narrow && <small>{foldedCounts}</small>}
                  <ChevronRight size={16} className="sim__disclosure" />
                </button>
              ) : (
                <div className="sim__panel-toggle">
                  <span>{t('simulation.overview')}</span>
                  <button type="button" className="sim__fold" aria-expanded={true} aria-label={t('simulation.panelHide')} onClick={() => setPanelClosed(true)}><ChevronRight size={16} className="sim__disclosure sim__disclosure--open" /></button>
                </div>
              )}
              {!panelClosed && <>
              {/* Today's figures fold away so the branch list below can grow (Ton 12-17). Folded,
                  the line keeps the two counts that matter, and says when retail includes the
                  holding's share — the switch that sets it is folded away with the figures. */}
              <div className="sim__col">
              {narrow ? <h3 className="sim__section-head">{t('simulation.kpisTitle')}</h3> : <button type="button" className={`sim__section-head sim__kpis-head${kpisClosed ? '' : ' sim__kpis-head--open'}`} aria-expanded={!kpisClosed}
                data-testid="sim-kpis-fold" onClick={() => setKpisClosed(!kpisClosed)}>
                <span>{t('simulation.kpisTitle')}</span>
                {kpisClosed && (
                  <small>
                    {foldedCounts}
                    {withHolding && holdingRetail > 0 && ` · ${t('simulation.kpisFoldedHolding')}`}
                  </small>
                )}
                <ChevronRight size={16} className={`sim__disclosure${kpisClosed ? '' : ' sim__disclosure--open'}`} aria-hidden="true" />
              </button>}
              {!kpisClosed && <div className="sim__kpis better-scroll">
                <Kpi label={t('simulation.kpi.standing')} value={standing} unit={t('simulation.unit.people', { count: standing })}
                  sub={standing > 0 ? t('simulation.kpi.longest', { age: ageText(t, longest) }) : undefined}
                  sub2={staleTotal > 0 ? t('simulation.kpi.staleSub', { n: staleTotal }) : undefined} />
                {canChat && (
                  <Kpi label={t('simulation.kpi.chat')} value={chat.length} unit={t('simulation.unit.people', { count: chat.length })}
                    sub={chat.length > 0 ? t('simulation.kpi.chatSub', { n: chatUnread, age: ageText(t, chatLongest), count: chatUnread }) : undefined}
                    extra={chatMix.length > 0 && (
                      // How many waiting customers per situation colour (owner 11-11), worst first.
                      <small className="sim__sitmix" data-testid="sim-chat-sitmix">{chatMix.map(([k, n]) => (
                        <span key={k ?? 'NONE'}><i className="sim__sit-dot" style={{ background: situationColor(k) }} />{n}</span>
                      ))}</small>
                    )} />
                )}
                {dunIn > 0 && (
                  <Kpi className="sim__kpi--wide" inline icon={<Zap size={12} className="sim__icon text-warning-fg" />} label={t('simulation.kpi.dunning')}
                    value={`${dunDone}/${dunIn}`} unit={t('simulation.unit.people', { count: dunIn })}
                    sub={dunPaid > 0 ? t('energy.paidLine', { n: dunPaid }) : undefined}
                    extra={<EnergyBar done={dunDone} paid={dunPaid} total={dunIn} hideCount className="sim__kpi-energy" />} />
                )}
                <Kpi label={t('simulation.kpi.contracts')} value={openedRows.length} unit={t('simulation.unit.contracts', { count: openedRows.length })} sub={grades} />
                {isFund ? (
                  <>
                    <Kpi label={t('simulation.kpi.financed')} value={<Money n={sum(b => b.financed)} />} sub={`${t('simulation.commission')} ${baht(sum(b => b.commission))}`}
                      sub2={`${t('simulation.downAvg')} ${downPctOf(sum(b => b.down), sum(b => b.device_price))}`} />
                    <Kpi label={t('simulation.kpi.paidOut')} value={<Money n={sum(b => b.payout)} />} sub={t('simulation.kpi.paidOutSub')} />
                    <Kpi label={t('simulation.kpi.pendingPayout')} value={<Money n={sum(b => b.pending_payout)} />}
                      sub={sum(b => b.pending_older) > 0
                        ? t('simulation.kpi.olderSub', { amount: baht(sum(b => b.pending_older)) })
                        : t('simulation.billsReady', { bills: sum(b => b.pending_bills), ready: sum(b => b.pending_ready), count: sum(b => b.pending_bills) })} />
                    {canFuture && <Kpi label={t('simulation.kpi.future')} value={<Money n={sum(b => b.future)} />} sub={t('simulation.kpi.futureSub')} />}
                    {canProfit && <Kpi label={t('simulation.kpi.profit')} value={<Money n={sum(b => b.profit)} />} />}
                    {canProfit && <Kpi label={t('simulation.kpi.annual')} value={annualPct(sum(b => b.profit), sum(b => b.capital_years))} sub={t('simulation.kpi.annualSub')} />}
                    {canProfit && <Kpi label={t('simulation.kpi.annualRate')} value={annualAtRate(sum(b => b.future), sum(b => b.investment), sum(b => b.capital_years))} />}
                  </>
                ) : (
                  <>
                    {canFuture && <Kpi label={t('simulation.kpi.future')} value={<Money n={sum(b => b.future)} />} sub={t('simulation.kpi.futureSub')} />}
                    {canProfit && <Kpi label={t('simulation.kpi.profit')} value={<Money n={sum(b => b.profit)} />} sub={t('simulation.kpi.profitSubOperating')} />}
                    <Kpi label={t('simulation.kpi.retail')} value={<Money n={sum(b => b.retail)} />}
                      sub={holdingRetail > 0
                        ? (withHolding
                          ? t('simulation.retailSplit', { company: baht(sum(b => b.retail_company)), holding: baht(holdingRetail) })
                          : t('simulation.retailCompanyOnly'))
                        : undefined}
                      extra={holdingRetail > 0 && (
                        <label className="sim__kpi-switch">
                          <Switch size="sm" checked={withHolding} onChange={e => setWithHolding(e.target.checked)} data-testid="sim-retail-holding" />
                          {t('simulation.withHolding')}
                        </label>
                      )} />
                    <Kpi label={t('simulation.kpi.service')} value={<Money n={sum(b => b.service)} />} />
                    <Kpi label={t('simulation.kpi.lateFee')} value={lateFee == null ? '-' : <Money n={lateFee} />} sub={t('simulation.kpi.lateFeeSub')} />
                    <Kpi icon={<PileIcon k="cash" />} label={t('simulation.pile.cash')} value={<Money n={sum(b => b.cash)} />} />
                    <Kpi icon={<PileIcon k="transfer" />} label={t('simulation.pile.transfer')} value={<Money n={sum(b => b.transfer)} />} />
                    <Kpi icon={<PileIcon k="wallet" />} label={t('simulation.pile.wallet')} value={<Money n={sum(b => b.wallet)} />} />
                  </>
                )}
              </div>}
              </div>
              <div className="sim__col sim__col--branches">
              <h3 className="sim__section-head">
                {t('simulation.branches')}
                {/* The branch card lists many branches, so buttons on it mean the whole company
                    (owner 11-15) — the small line says so. */}
                {(canProfit || canStaffCompany) && current && <small>{t('simulation.companyButtonsHint', { name: current.name, count: branches.length })}</small>}
              </h3>
              {(canProfit || canStaffCompany) && current && (
                <div className="sim__overview-actions sim__actions" data-testid="sim-company-actions">
                  {canProfit && (
                    <Button color={companyOn('opened') ? 'primary' : undefined} variant={companyOn('opened') ? undefined : 'outline'} size="sm" className="flex-1"
                      data-testid="sim-company-opened" onClick={() => toggleWin('opened', 'company', current.id)}>
                      {t('simulation.opened.open')}
                    </Button>
                  )}
                  {canProfit && canCollect && (
                    <Button color={companyOn('collect') ? 'primary' : undefined} variant={companyOn('collect') ? undefined : 'outline'} size="sm" className="flex-1"
                      data-testid="sim-company-collect" onClick={() => toggleWin('collect', 'company', current.id)}>
                      {t('simulation.collection.openShort')}
                    </Button>
                  )}
                  {/* §7d: the third button — branch ranking, whole company only. */}
                  {canProfit && (
                    <Button color={companyOn('ranking') ? 'primary' : undefined} variant={companyOn('ranking') ? undefined : 'outline'} size="sm" className="flex-1"
                      data-testid="sim-company-ranking" onClick={() => toggleWin('ranking', 'company', current.id)}>
                      {t('simulation.ranking.open')}
                    </Button>
                  )}
                  {canStaffCompany && (
                    <Button color={companyOn('staff') ? 'primary' : undefined} variant={companyOn('staff') ? undefined : 'outline'} size="sm" className="flex-1" startIcon={<UsersRound />}
                      data-testid="sim-company-staff" onClick={() => toggleWin('staff', 'company', current.id)}>
                      {t('staffOnline.open')}
                    </Button>
                  )}
                </div>
              )}
              <DataTable<SimBranch>
                data={ranked}
                enablePagination={false}
                getRowProps={row => ({ 'data-state': row.original.id === picked ? 'selected' : undefined })}
                enableKeyboardNav={!isMobile}
                onRowActivate={row => pickRow(row.original.id)}
                className="flex-1 min-h-0 panel-datatable"
                noResults={<div className="p-6 text-center text-subtler">{t('simulation.noBranches')}</div>}
                renderRow={row => {
                  const b = row.original;
                  const rank = ranked.indexOf(b) + 1;
                  const n = inRoom(b.id).length;
                  return (
                    <button type="button" className="sim__row" onClick={() => pick(b.id)}>
                      {/* One grid: the rank in its own column, every line after it in one
                          column under the name — the name gets the full width (one line), and
                          the facts start at the same x in every row. */}
                      <i className={`sim__rank${b.opened.length > 0 ? ' sim__rank--sold' : ''}`}>{rank}</i>
                      <b className="sim__row-name">{b.name}</b>
                      <span className="sim__row-facts">
                        <span>{t('simulation.contractCount', { n: b.opened.length, count: b.opened.length })} · <span className={n > 0 ? 'sim__people--on' : undefined}>{t('simulation.peopleCount', { n: n, count: n })}</span></span>
                        {staleIn(b.id).length > 0 && <SimTile kind="stale" n={staleIn(b.id).length} label={v => t('simulation.staleChip', { n: v })} />}
                        {chatIn(b.id).length > 0 && <SimTile kind="chat" n={chatIn(b.id).length} label={v => t('simulation.chatChip', { n: v })} />}
                      </span>
                      {/* The team's energy for this branch, under the name: same start, same length in
                          every row, so a short one shows at a glance (1729 §0.2). None when 0/null. */}
                      {(b.dunning_in_hand ?? 0) > 0 && (
                        <EnergyBar done={b.dunning_done ?? 0} paid={b.dunning_paid ?? 0} total={b.dunning_in_hand ?? 0} className="sim__row-energy" />
                      )}
                      {isFund ? (
                        <>
                          {canProfit && <span className="sim__row-sub">{t('simulation.profitShort')} {baht(b.profit)}</span>}
                          {canProfit && (
                            <span className="sim__row-sub">
                              {t('simulation.annualShort')} {annualPct(b.profit ?? 0, b.capital_years ?? 0)} · {t('simulation.rateShort')} {annualAtRate(b.future ?? 0, b.investment ?? 0, b.capital_years ?? 0)}
                            </span>
                          )}
                          <span className="sim__row-sub">
                            {t('simulation.paidShort')} {baht(b.payout)} · {t('simulation.pendingShort')} {baht(b.pending_payout)}
                            {b.pending_older > 0 ? ` · ${t('simulation.olderShort')} ${baht(b.pending_older)}` : ''}
                          </span>
                          {b.opened.slice(0, 3).map(o => (
                            <span key={o.code} className="sim__row-sub">{[o.product, gradeLabel(t, o.grade)].filter(Boolean).join(' · ')}</span>
                          ))}
                          {b.opened.length > 3 && <span className="sim__row-sub">{t('simulation.moreDevices', { n: b.opened.length - 3, count: b.opened.length - 3 })}</span>}
                        </>
                      ) : (
                        <>
                          <span className="sim__row-sub">
                            {canProfit ? `${t('simulation.profitShort')} ${baht(b.profit)} · ` : ''}
                            {t('simulation.kpi.retail')} {baht(b.retail)} · {t('simulation.kpi.service')} {baht(b.service)}
                            {b.late_fee_collected != null && ` · ${t('simulation.kpi.lateFee')} ${baht(b.late_fee_collected)}`}
                          </span>
                          <span className="sim__row-sub sim__row-money">
                            <PileIcon k="cash" size={12} />{baht(b.cash)} <PileIcon k="transfer" size={12} />{baht(b.transfer)} <PileIcon k="wallet" size={12} />{baht(b.wallet)}
                          </span>
                        </>
                      )}
                    </button>
                  );
                }}
              />
              </div>
              </>}
            </aside>

            {/* Portrait iPad: the picture's own buttons in one row, in the corner a thumb reaches, as on a map. */}
            {narrow && <div className="sim__card sim__zoom sim__zoom--bar" data-testid="sim-zoom-bar">{zoomButtons}</div>}

            {detail && (
              <SimWindow id="shop" openWidth={300} stack={stack} onClose={() => pick(detail.id)} className="sim__detail" data-testid="sim-shop-card"
                head={<h3>{detail.name}<small>{detail.code}{detail.day_closed ? ` · ${t('simulation.dayClosed')}` : ''}</small></h3>}>
                {/* เปิดสัญญา for everyone, เก็บค่างวด when can_see_collection — side by side,
                    the open one filled; pressing it again closes it. */}
                <div className="sim__actions mb-2">
                  <Button color={shopOn('opened') ? 'primary' : undefined} variant={shopOn('opened') ? undefined : 'outline'} size="sm" className="flex-1" data-testid="sim-open-opened"
                    onClick={() => toggleWin('opened', 'branch', detail.id)}>
                    {t('simulation.opened.open')}
                  </Button>
                  {canCollect && (
                    <Button color={shopOn('collect') ? 'primary' : undefined} variant={shopOn('collect') ? undefined : 'outline'} size="sm" className="flex-1"
                      onClick={() => toggleWin('collect', 'branch', detail.id)}>
                      {t('simulation.collection.openShort')}
                    </Button>
                  )}
                  {/* UI 177: every shop type, deal partner shops included. */}
                  {canStaff && (
                    <Button color={shopOn('staff') ? 'primary' : undefined} variant={shopOn('staff') ? undefined : 'outline'} size="sm" className="flex-1" startIcon={<UsersRound />} data-testid="sim-open-staff"
                      onClick={() => toggleWin('staff', 'branch', detail.id)}>
                      {t('staffOnline.open')}
                    </Button>
                  )}
                </div>
                <dl>
                  <dt>{t('simulation.kpi.contracts')}</dt><dd>{t('simulation.contractUnit', { n: detail.opened.length, count: detail.opened.length })}</dd>
                  {isFund ? (
                    <>
                      <dt>{t('simulation.financed')}</dt><dd><Money n={detail.financed} /></dd>
                      <dt>{t('simulation.downAvg')}</dt><dd>{detail.down_pct == null ? '—' : t('simulation.downOfPrice', { pct: downPct(detail.down_pct) })}</dd>
                      <dt>{t('simulation.commission')}</dt><dd><Money n={detail.commission} /></dd>
                      <dt><PileIcon k="payout" />{t('simulation.kpi.paidOut')}</dt><dd><Money n={detail.payout} /></dd>
                      <dt><PileIcon k="pending_payout" />{t('simulation.kpi.pendingPayout')}</dt><dd><Money n={detail.pending_payout} /></dd>
                      {detail.pending_older > 0 && <><dt>{t('simulation.older')}</dt><dd><Money n={detail.pending_older} /></dd></>}
                      <dt>{t('simulation.allBills')}</dt><dd>{t('simulation.billsReady', { bills: detail.pending_bills, ready: detail.pending_ready, count: detail.pending_bills })}</dd>
                      {canFuture && <><dt>{t('simulation.kpi.future')}</dt><dd><Money n={detail.future} /></dd></>}
                      {canProfit && (
                        <>
                          <dt>{t('simulation.kpi.profit')}</dt><dd><Money n={detail.profit} /></dd>
                          <dt>{t('simulation.kpi.annual')}</dt><dd>{annualPct(detail.profit ?? 0, detail.capital_years ?? 0)}</dd>
                          <dt>{t('simulation.kpi.annualRate')}</dt><dd>{annualAtRate(detail.future ?? 0, detail.investment ?? 0, detail.capital_years ?? 0)}</dd>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      {canFuture && <><dt>{t('simulation.kpi.future')}</dt><dd><Money n={detail.future} /></dd></>}
                      {canProfit && <><dt>{t('simulation.kpi.profit')}</dt><dd><Money n={detail.profit} /></dd></>}
                      <dt>{t('simulation.kpi.retail')}</dt><dd><Money n={detail.retail} /></dd>
                      <dt>{t('simulation.kpi.service')}</dt><dd><Money n={detail.service} /></dd>
                      <dt>{t('simulation.kpi.lateFee')}</dt><dd>{detail.late_fee_collected == null ? '-' : <Money n={detail.late_fee_collected} />}</dd>
                      <dt><PileIcon k="cash" />{t('simulation.pile.cash')}</dt><dd><Money n={detail.cash} /></dd>
                      <dt><PileIcon k="transfer" />{t('simulation.pile.transfer')}</dt><dd><Money n={detail.transfer} /></dd>
                      <dt><PileIcon k="wallet" />{t('simulation.pile.wallet')}</dt><dd><Money n={detail.wallet} /></dd>
                      {detail.other > 0 && <><dt><PileIcon k="other" />{t('simulation.pile.other')}</dt><dd><Money n={detail.other} /></dd></>}
                    </>
                  )}
                </dl>
                {isFund && (detail.payout_days.length > 0 || detail.pending_before > 0) && (
                  <table className="sim__days">
                    <thead className="table-header">
                      <tr className="table-row">
                        <th className="table-head">{t('simulation.submitDay')}</th>
                        <th className="table-head">{t('simulation.pendingShort')}</th>
                        <th className="table-head">{t('simulation.paidShort')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.payout_days.map(d => (
                        <tr key={d.day}><td><DateTime value={d.day} showTime={false} /></td><td><Money n={d.pending} /></td><td><Money n={d.paid} /></td></tr>
                      ))}
                      {detail.pending_before > 0 && <tr><td>{t('simulation.earlier')}</td><td><Money n={detail.pending_before} /></td><td>—</td></tr>}
                    </tbody>
                  </table>
                )}
                {/* Contract lines (§6d, NOTICE 1630): the terms as the shop sold them.
                    "จัด" names the financed amount — without it the figure reads as
                    the device price. sale_price/uplift come as given, never derived. */}
                {detail.opened.map(o => {
                  const asset = assetOf(o.asset, o.serial);
                  const annual = isFund && canProfit
                    ? `${t('simulation.annualShort')} ${annualPct(o.profit ?? 0, ((o.investment ?? 0) * o.months) / 12)}`
                    : '';
                  return (
                    <div key={o.code} className="sim__opened" data-testid="sim-opened">
                      <b>{o.product || '—'}</b>
                      <span>{gradeLabel(t, o.grade)}{isFund && <> · {t('simulation.financedShort')} <Money n={o.financed} /></>}</span>
                      {isFund && o.sale_price != null && (
                        <small>{t('simulation.saleUplift', { sale: plainNum(o.sale_price), uplift: plainNum(o.uplift ?? 0) })}</small>
                      )}
                      <small>{isFund ? `${termsOf(o)} · ${t('simulation.downShort')} ${downPct(o.down_pct)}` : termsOf(o)}</small>
                      {(asset || annual) && <small>{[asset, annual].filter(Boolean).join(' · ')}</small>}
                    </div>
                  );
                })}
                {chatIn(detail.id).map(c => (
                  <div key={`chat-${c.id}`} className="sim__waiter" data-testid="sim-chat-row">
                    <i className="sim__sit-dot" style={{ background: situationColor(c.situation_code) }} />
                    {chatterText(t, { code: c.code, unread: c.unread, age: c.age_min, situation: c.situation_code ?? '', overdueDays: c.overdue_days ?? 0, collector: c.collector_name ?? '' })}
                  </div>
                ))}
                {/* Not signed yet (NOTICE 1635 §1): the same lines as an opened contract,
                    led by a flag in the person's status colour, ending with how long it has
                    waited. A part whose field is 0 / "" (not priced yet) is left out. */}
                {inRoom(detail.id).map(a => {
                  const w = waitingById.get(a.id);
                  return w ? <SimWaitingLines key={a.id} w={w} isFund={isFund} /> : null;
                })}
                {staleIn(detail.id).length > 0 && <h4 className="sim__sub">{t('simulation.staleHeading', { n: staleIn(detail.id).length })}</h4>}
                {staleIn(detail.id).map(a => (
                  <div key={a.id} className="sim__waiter">
                    <i style={{ background: stateColor(a.state) }} />{codeOf(a.code, a.months)} · {stateLabel(t, a.state)} · {ageText(t, a.age)}
                    {(a.product || a.asset) && <small className="sim__waiter-sub">{[a.product, a.asset].filter(Boolean).join(' · ')}</small>}
                  </div>
                ))}
              </SimWindow>
            )}

            {person && (
              <SimPersonWindow person={person} branches={branches} isFund={isFund} stack={stack} onClose={() => setPerson(null)}
                waiting={person.kind === 'wait' ? waitingById.get(person.id) : undefined}
                chat={person.kind === 'chat' ? chat.find(c => c.id === person.id) : undefined} />
            )}

            {hq && hqPool && (
              <HqPoolCard hq={hq} pool={hqPool} branches={branches} canChat={canChat} stack={stack} onClose={closeHq}
                canStaff={canStaff} staffOn={win?.kind === 'staff' && win.scope === 'pool' && win.id === hqPool.id}
                onStaff={() => toggleWin('staff', 'pool', hqPool.id)} />
            )}
            {hqTeam && (
              <HqTeamCard key={hqTeam.key} team={hqTeam} branches={branches} stack={stack} onClose={closeHq} />
            )}

            {winTarget && (winTarget.scope === 'branch' || canProfit) && win?.kind === 'collect' && canCollect && (
              <SimulationCollection target={winTarget} generatedAt={data.generated_at} stack={stack} onClose={() => setWin(null)} />
            )}
            {winTarget?.scope === 'company' && canProfit && win?.kind === 'ranking' && (
              <SimWindow id="ranking" openWidth={880} resizable maximizable stack={stack} onClose={() => setWin(null)} className="sim__collect sim__ranking-win"
                role="dialog" aria-label={`${t('branchRanking.title')} ${winTarget.name}`} data-testid="sim-ranking-window"
                head={<h3>{t('branchRanking.title')} · {winTarget.name}</h3>}>
                {/* The window has the table header's own colour, so the header takes the darker one to show (Ton 2026-12-18). */}
                <BranchRanking companyId={winTarget.companyId} companyName={winTarget.name} fill holdingToggle className="[--color-table-header-bg:var(--color-surface-shallow)]" />
              </SimWindow>
            )}
            {staffTarget && win?.kind === 'staff' && (staffTarget.scope === 'company' ? canStaffCompany : canStaff) && (
              <SimulationStaff target={staffTarget} stack={stack} onClose={() => setWin(null)} onForbidden={onStaffForbidden} />
            )}
            {winTarget && (winTarget.scope === 'branch' || canProfit) && win?.kind === 'opened' && (
              <SimulationOpened target={winTarget} generatedAt={data.generated_at} stack={stack} onClose={() => setWin(null)} />
            )}

            {/* Ton's colour-tuning tool: never in the live build. */}
            {import.meta.env.DEV && <SimColorPanel stack={stack} />}

            {/* What the picture's colours and things mean, in three groups. Folds down to its bar
                like the overview panel folds up; minimized by default, remembered per browser. */}
            <section className={`sim__card sim__legend${legendClosed ? ' sim__legend--closed' : ''}`} data-testid="sim-legend" {...stackProps(stack, 'legend')}>
              {legendClosed ? (
                <button type="button" className="sim__legend-toggle" aria-expanded={false} aria-label={t('simulation.legend.show')} onClick={() => setLegendClosed(false)}>
                  <span>{t('simulation.legend.title')}</span>
                  <ChevronRight size={16} className="sim__disclosure" />
                </button>
              ) : (
                <div className="sim__legend-toggle">
                  <span>{t('simulation.legend.title')}</span>
                  <button type="button" className="sim__fold" aria-expanded={true} aria-label={t('simulation.legend.hide')} onClick={() => setLegendClosed(true)}><ChevronRight size={16} className="sim__disclosure sim__disclosure--open" /></button>
                </div>
              )}
              {/* A band per group: its name on the left, its lines in columns that are the same for every
                  group (subgrid), so symbols and words line up down the whole box. The box is wide and
                  short on purpose (Ton 12-18): it covers less of the picture. */}
              {!legendClosed && <div className="sim__legend-body better-scroll"><div className="sim__legend-groups">
                <div className="sim__legend-group">
                  <h4>{t('simulation.legend.groupCustomers')}</h4>
                  <div className="sim__legend-items">
                    {LEGEND_STATES.map(s => (
                      <LegendItem key={s} mark={<i style={{ background: stateColor(s) }} />}>{stateLabel(t, s)}</LegendItem>
                    ))}
                    {canChat && <LegendItem wide mark={<i className="sim__chat-dot" />}>{t('simulation.legend.chat', { n: chat.length })}</LegendItem>}
                    <LegendItem wide mark={<Folder color="#e3d3a8" />}>{t('simulation.legend.stale')}</LegendItem>
                    <LegendItem wide>{t('simulation.legend.outside')}</LegendItem>
                    <LegendItem wide className="sim__legend-item--note"><LegendNote text={t('simulation.legend.customersNote')} /></LegendItem>
                  </div>
                </div>
                {/* The bubble over a chat customer's head takes their situation colour (owner 11-11). */}
                {canChat && <div className="sim__legend-group">
                  <h4>{t('simulation.legend.bubble')}</h4>
                  <div className="sim__legend-items">
                    {(['OVERDUE', 'IN_GRACE', 'DUE_TODAY', 'CURRENT'] as const).map(k => (
                      <LegendItem key={k} mark={<i className="sim__sit-dot" style={{ background: situationColor(k) }} />}>{situationText(t, k)}</LegendItem>
                    ))}
                    <LegendItem className="sim__legend-item--long" mark={<i className="sim__sit-dot" style={{ background: situationColor(null) }} />}>{t('simulation.legend.bubbleOther')}</LegendItem>
                    <LegendItem className="sim__legend-item--long" mark={<svg width={14} height={14} viewBox="-7.5 -7.5 15 15" aria-hidden="true"><circle r={6.5} fill="#fff" stroke="#d64541" strokeWidth={1.3} /><circle cy={-1.9} r={1.9} fill="#d64541" /><path d="M-3.3 3.6 a3.3 2.8 0 0 1 6.6 0z" fill="#d64541" /></svg>}>{t('simulation.legend.held')}</LegendItem>
                  </div>
                </div>}
                <div className="sim__legend-group">
                  <h4>{t('simulation.legend.groupShops')}</h4>
                  <div className="sim__legend-items">
                    <LegendItem mark={<Folder color={FLOOR.sold} edge={SOLD_EDGE} />}>{t('simulation.legend.sold')}</LegendItem>
                    <LegendItem mark={<Folder color={FLOOR.guest} edge="#e2c98f" />}>{t('simulation.legend.guest')}</LegendItem>
                    {isFund && PILES.FINANCIER.map(p => (
                      <LegendItem key={p.key} mark={<PileIcon k={p.key} />}>{t(`simulation.legend.${p.key}`)}</LegendItem>
                    ))}
                    <LegendItem wide data-testid="sim-legend-cars" mark={<CarFront size={14} />}>{t('simulation.legend.cars', { n: openedToday })}</LegendItem>
                    {/* A fund has no retail or service figures, so neither line nor traffic. */}
                    {!isFund && <LegendItem wide data-testid="sim-legend-motos" mark={<Bike size={14} />}>{t('simulation.legend.motos', { n: traffic.motos })}</LegendItem>}
                    {!isFund && <LegendItem wide data-testid="sim-legend-walkers" mark={<PersonStanding size={14} />}>{t('simulation.legend.walkers', { n: traffic.walkers })}</LegendItem>}
                  </div>
                </div>
                {hq && <div className="sim__legend-group">
                  <h4>{t('simulation.legend.groupCompany')}</h4>
                  <div className="sim__legend-items">
                    <LegendItem mark={<Folder color={HQ_COLOR.waiting} />} fly={<Flight k="submit" />}>{t('simulation.legend.hqWaiting')}</LegendItem>
                    <LegendItem mark={<Folder color={HQ_COLOR.approved} />} fly={<Flight k="approve" />}>{t('simulation.legend.hqApproved')}</LegendItem>
                    <LegendItem mark={<Folder color={HQ_COLOR.returned} />} fly={<Flight k="return" />}>{t('simulation.legend.hqReturned')}</LegendItem>
                    <LegendItem mark={<Folder color={HQ_COLOR.money} />} fly={<Flight k="money" />}>{t('simulation.legend.hqMoney')}</LegendItem>
                    <LegendItem wide fly={<Flight k="withdraw" />}>{t('simulation.legend.flightWithdraw')}</LegendItem>
                    <LegendItem mark={<Folder color={HQ_COLOR.checked} />}>{t('simulation.legend.hqChecked')}</LegendItem>
                    <LegendItem mark={<Folder color={HQ_COLOR.inPayout} />}>{t('simulation.legend.hqInPayout')}</LegendItem>
                    <LegendItem wide>{t('simulation.legend.hqDesks')}</LegendItem>
                    <LegendItem wide className="sim__legend-item--note"><LegendNote text={t('simulation.legend.hqNote')} /></LegendItem>
                  </div>
                </div>}
              </div></div>}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
