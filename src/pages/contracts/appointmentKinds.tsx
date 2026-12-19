// Appointment kinds (IMPLEMENT 2026-12-11 appointment_kind_no_wallpaper, mig 1941/1942):
// STANDARD "นัดชำระ" (default) and NO_WALLPAPER "นัดชำระ ไม่เปลี่ยนภาพ" — while the
// appointment runs, the customer's phone gets no dunning / waiting wallpaper.
//
// - The list comes from v_ref_appointment_kinds, never written here. What a kind
//   means is its `no_wallpaper` flag, never its code.
// - A new appointment starts on the row with is_default; a reschedule starts on the
//   kind of the appointment it replaces.
// - Only a kind that is not the default gets a badge, so the screen stays quiet.

import { useTranslation } from 'react-i18next';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Badge } from 'tsp-form';
import { apiClient } from '../../lib/api';
import { PickList, PickRow } from '../../components/PickRow';
import { forbearanceHistoryKey } from '../../components/ForbearanceHistory';

export interface AppointmentKind {
  code: string;
  no_wallpaper: boolean;
  is_default: boolean;
  sort_order: number;
}

export function useAppointmentKinds(enabled = true) {
  return useQuery({
    queryKey: ['ref-appointment-kinds'],
    queryFn: () => apiClient.get<AppointmentKind[]>('/v_ref_appointment_kinds?order=sort_order'),
    staleTime: 30 * 60 * 1000,
    enabled,
  });
}

export function defaultKindCode(kinds: AppointmentKind[] | undefined): string | null {
  return kinds?.find(k => k.is_default)?.code ?? null;
}

/** The kind's name; a code the screen has no words for is shown as it is. */
export function useKindLabel() {
  const { t } = useTranslation();
  return (code: string) => t(`contract.appointmentKind.${code}`, { defaultValue: code });
}

/** One card per kind, the no-wallpaper one with what it does to the phone. */
export function AppointmentKindPicker({ kinds, value, onChange }: {
  kinds: AppointmentKind[];
  value: string | null;
  onChange: (code: string) => void;
}) {
  const { t } = useTranslation();
  const label = useKindLabel();
  return (
    <PickList label={t('contract.appointmentKind.label')}>
      {kinds.map(k => (
        <PickRow key={k.code} selected={value === k.code} onPick={() => onChange(k.code)} testId={`appointment-kind-${k.code}`}>
          <span className="text-sm font-medium">{label(k.code)}</span>
          <span className="text-xs text-subtle">
            {k.no_wallpaper ? t('contract.appointmentKind.noWallpaperHint') : t('contract.appointmentKind.standardHint')}
          </span>
        </PickRow>
      ))}
    </PickList>
  );
}

/** Badge for an appointment whose kind is not the default; nothing otherwise. */
export function AppointmentKindBadge({ code, kinds }: { code: string | null | undefined; kinds: AppointmentKind[] | undefined }) {
  const label = useKindLabel();
  const mdmEnabled = useMdmEnabled();
  if (!mdmEnabled || !code || !kinds) return null;
  const kind = kinds.find(k => k.code === code);
  if (kind?.is_default) return null;
  return <Badge size="xs" color={kind?.no_wallpaper ? 'info' : 'default'}>{label(code)}</Badge>;
}

const MDM_STORY_KEYS = ['chat-contract-mdm-story', 'contract-mdm-story-window', 'contract-device-mdm-story', 'asset-mdm-story'];

function refreshAppointmentQueries(qc: QueryClient, contractId: number) {
  for (const key of [
    ['contract-appointments', contractId],
    ['contract-appointment-active', contractId],
    ['chat-active-appointment', contractId],
    ['contract-appointment-open', contractId],
    ['cc', 'appointment', contractId],
    forbearanceHistoryKey(contractId),
  ]) qc.invalidateQueries({ queryKey: key });
  qc.invalidateQueries({ queryKey: ['appointment-reminder-row'] });
  qc.invalidateQueries({ queryKey: ['cc', 'book'] });
  qc.invalidateQueries({ queryKey: ['chat-inbox'] });
  qc.invalidateQueries({ queryKey: ['chat-dock-inbox'] });
  qc.invalidateQueries({ queryKey: ['chat-thread-meta', contractId] });
  for (const k of MDM_STORY_KEYS) qc.invalidateQueries({ queryKey: [k] });
}

/**
 * After an appointment is booked, moved or switched: re-read every place that shows
 * it and the MDM status box, then the MDM box once more ~90 s later, when the phone
 * has usually taken the command. The second read does not depend on the window
 * staying open.
 */
export function useAppointmentRefresh(contractId: number) {
  const qc = useQueryClient();
  return () => {
    refreshAppointmentQueries(qc, contractId);
    window.setTimeout(() => { for (const k of MDM_STORY_KEYS) qc.invalidateQueries({ queryKey: [k] }); }, 90_000);
  };
}
