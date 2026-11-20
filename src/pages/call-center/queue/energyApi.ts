// หลอดพลังคนทวง (IMPLEMENT 2026-11-20 dunning_energy_bar_1728). Every figure comes from
// fn_dunning_day_energy — never counted from the queue's people[]: a customer who pays
// leaves the line but stays in the bar, counted as done.

import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { apiClient } from '../../../lib/api';

export interface EnergyCount {
  /** Customers in hand that day: held at day open (03:35) + handed out during the day. Paid ones still count. */
  in_hand: number;
  contacted: number;
  paid: number;
  /** Contacted OR paid — the filled part of the bar. */
  done: number;
}
export interface EnergyCollector extends EnergyCount { collector_id: number; name: string }
export interface EnergyDay { day: string; total: EnergyCount; collectors: EnergyCollector[] }
export interface EnergyData { today: string; from: string; to: string; days: EnergyDay[] }

/** Data starts the day the backend began recording; earlier days have no row (never 0). */
export const ENERGY_FIRST_DAY = '2026-11-20';

/** YYYY-MM-DD in Bangkok time. */
export const bkkDay = (d: Date = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Lives under ['cc','book'] so a save in the dunning detail refetches it with the queue. */
export function useDunningEnergy(branchId: number | null, from: string, to: string, refreshSec: number | null, enabled = true) {
  return useQuery({
    queryKey: ['cc', 'book', 'energy', branchId, from, to] as const,
    queryFn: () => apiClient.rpc<EnergyData>('fn_dunning_day_energy', {
      ...(branchId ? { p_branch_id: branchId } : {}), p_from: from, p_to: to,
    }),
    enabled,
    placeholderData: keepPreviousData,
    // Today's figures move with every contact/payment; refreshed with the queue (~1–2 ms a call).
    refetchInterval: refreshSec ? refreshSec * 1000 : false,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
}
