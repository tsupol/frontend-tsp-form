// The shortcut buttons staff can send into a chat (WO 2026-12-16 §3). The backend owns which
// ones are offered (fn_chat_room_access.shortcuts) and whether each may be sent; this file only
// knows how to draw the five codes it has words for. A code outside it is not offered, and a
// message carrying one is drawn as plain text.
import { Camera, FileText, ListOrdered, QrCode, Receipt, type LucideIcon } from 'lucide-react';
import type { TFunction } from 'i18next';
import type { ChatCustomerApp } from './chatTypes';

const SHORTCUT_ICON: Record<string, LucideIcon> = {
  PHOTO_SHORTCUT: Camera,
  SLIP_SHORTCUT: Receipt,
  CONTRACT_SHORTCUT: QrCode,
  INSTALLMENTS_SHORTCUT: ListOrdered,
  RECEIPTS_SHORTCUT: FileText,
};

export function shortcutIcon(code: string | null | undefined): LucideIcon | null {
  return code && Object.prototype.hasOwnProperty.call(SHORTCUT_ICON, code) ? SHORTCUT_ICON[code] : null;
}

export const isKnownShortcut = (code: string | null | undefined): code is string => shortcutIcon(code) !== null;

const PLATFORM: Record<string, string> = { ios: 'iOS', android: 'Android' };

/** Why a shortcut can't be sent: one sentence from the backend's reason, plus the version it
 *  needs. Also words the refusal of staff_chat_send_shortcut, which carries the same fields. */
export function shortcutReasonText(
  t: TFunction, reason: string | null | undefined,
  app: ChatCustomerApp | null | undefined, minVersion: string | null | undefined,
): string {
  if (reason === 'NO_APP') return t('chat.shortcut.reason.NO_APP');
  if (reason !== 'APP_TOO_OLD' || !app) return t('chat.shortcut.reason.OTHER');
  const platform = app.platform ? PLATFORM[app.platform] ?? app.platform : null;
  const text = t('chat.shortcut.reason.APP_TOO_OLD', { app: [platform, app.version].filter(Boolean).join(' ') });
  return minVersion ? `${text} ${t('chat.shortcut.needsVersion', { version: minVersion })}` : text;
}
