import type { SideMenuItemData } from 'tsp-form';

// Shop menu set for DEAL_PARTNER branches — NOTICE 1193 (mig 1193).
//
// A deal-partner shop is an outsider. Its users are moving to a locked-down
// DB role (`nnf_partner`) whose view/RPC whitelist the owner derives by
// clicking through the menus that remain visible here. So this list is not
// cosmetics: everything kept is a page the shop is meant to use; everything
// absent will eventually return 403 at the DB.
//
// Kept = the shop flow of design v3.1: price check → open FIN1 contract →
// request approval → collect down at the shop → sign / bind / MDM enroll →
// watch own contracts, bills, customers, and devices.
//
// This is the single source of truth. AppSideNav filters through
// filterSideNavForShop; section layouts (Contracts/Inventory/Company/
// Accounting) filter through filterSubNavForShop — dual-nav rule.
// Cuts of 2026-09-11 (owner, partner-role NOTICE §2.4): savings, the two
// stock pages (only "สินทรัพย์" remains), and the users page are out — their
// endpoints (v_saving_contracts, v_users, user_*, …) are not in the
// nnf_partner whitelist and 403 at the DB.
export const SHOP_ALLOWED_PATHS = new Set<string>([
  // The shop's own dashboard (mig 1539) — accounts, work waiting, today's rank, the month's contracts.
  '/admin',
  // Contracts — the FIN1 wizard + the shop's own contract lists
  '/admin/contracts/search',
  // Everything the shop still has to act on, in one list (the dashboard card in full).
  '/admin/contracts/todo',
  '/admin/contracts/draft',
  // The shop's own credit-approval requests (NOTICE 2026-09-17) — reads the
  // same shop view the per-contract approval card already uses.
  '/admin/contracts/pending-approval',
  // The same requests, the ones that came back or lapsed — the shop has to act.
  '/admin/contracts/approval-returned',
  // The shop's money (140 / 145): contracts it still has to close out, ones
  // waiting on the fund, transfers received, and the commission report.
  '/admin/contracts/settlement-close',
  '/admin/contracts/settlement-payment',
  '/admin/contracts/partner-payouts',
  '/admin/contracts/partner-commission',
  // Commission by plan, tranche by tranche (work order 2026-10-10 §D).
  '/admin/contracts/my-commission',
  // Device-return documents (146) — the only way an active shop contract ends.
  '/admin/contracts/returns',
  // Buying a returned device back from the fund (mig 2017).
  '/admin/contracts/buybacks',
  '/admin/contracts/pending-payment',
  '/admin/contracts/new',
  // Customers (own branch)
  '/admin/customers',
  // Bills (own branch) — "บิลของร้าน" per NOTICE 1193 §3. The accounting
  // fan-out collapses to this single page for shops.
  '/admin/accounting/bills',
  // Shop devices: register / photos / correct variant
  '/admin/inventory/assets',
  // Price check (read-only rate/price tables; children already follow the
  // branch's commercial_models)
  '/admin/price-check/fin1',
  '/admin/price-check/fin2',
  '/admin/price-check/finance-rates',
  // ตารางราคาไฟแนนซ์ (mig 1457) — the owner built it for the shop first.
  '/admin/price-check/fin1-price-table',
  // Company: branch PIN, branch signers, ABM OTP (shown during MDM enroll)
  '/admin/company/pin',
  '/admin/company/signers',
  '/admin/company/abm-otp',
]);

export function shopMenuAllows(path: string): boolean {
  return SHOP_ALLOWED_PATHS.has(path);
}

// Section-layout sub-nav filter. Layout nav arrays mix links ({ path, ... })
// and group headers (no path); a group header survives only if at least one
// link after it survives. T is unconstrained so union item types (link |
// group) infer as-is — a `{ path?: string }` constraint makes some call
// sites widen the result to the constraint type.
export function filterSubNavForShop<T>(items: T[]): T[] {
  const kept: T[] = [];
  let pendingGroup: T | null = null;
  for (const item of items) {
    const path = (item as { path?: string }).path;
    if (path === undefined) {
      pendingGroup = item;
      continue;
    }
    if (shopMenuAllows(path)) {
      if (pendingGroup) {
        kept.push(pendingGroup);
        pendingGroup = null;
      }
      kept.push(item);
    }
  }
  return kept;
}

type SideMenuEntry = Extract<SideMenuItemData, { path?: string }>;

const isEntry = (i: SideMenuItemData): i is SideMenuEntry =>
  i.type === undefined || i.type === 'item';

function filterChildren(children: SideMenuItemData[]): {
  children: SideMenuItemData[];
  links: SideMenuEntry[];
} {
  const kept: SideMenuItemData[] = [];
  const links: SideMenuEntry[] = [];
  let pendingGroup: SideMenuItemData | null = null;
  for (const c of children) {
    if (c.type === 'group') {
      pendingGroup = c;
      continue;
    }
    if (!isEntry(c) || !c.path) continue;
    if (shopMenuAllows(c.path)) {
      if (pendingGroup) {
        kept.push(pendingGroup);
        pendingGroup = null;
      }
      kept.push(c);
      links.push(c);
    }
  }
  return { children: kept, links };
}

// Global side-nav filter. Top-level items survive if their own path is
// allowed, or if any child survives. A fan-out reduced to a single page
// becomes that page directly (accounting → บิล). Parents whose landing path
// was hidden land on their first surviving child instead.
export function filterSideNavForShop(items: SideMenuItemData[]): SideMenuItemData[] {
  const out: SideMenuItemData[] = [];
  for (const item of items) {
    if (item.type === 'custom') {
      if (item.key === 'notifications') out.push(item);
      continue;
    }
    if (!isEntry(item)) continue;
    if (item.key === 'dev') {
      // Local sandbox — only rendered on dev hosts anyway.
      out.push(item);
      continue;
    }
    if (item.children?.length) {
      const { children, links } = filterChildren(item.children);
      if (links.length === 0) continue;
      if (links.length === 1) {
        out.push(links[0]);
        continue;
      }
      out.push({
        ...item,
        path: item.path && shopMenuAllows(item.path) ? item.path : links[0].path,
        children,
      });
      continue;
    }
    if (item.path && shopMenuAllows(item.path)) out.push(item);
  }
  return out;
}
