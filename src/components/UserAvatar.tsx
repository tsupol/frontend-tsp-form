// A user's initials in a circle whose colour comes from the user id, so two
// user accounts of the same person (same name, same initials) still look
// different — after a switch the avatar visibly changes (Ton 11-27). Theme
// colours only, each with its contrast text.

import { UserRound } from 'lucide-react';

const PALETTE = [
  'bg-primary text-primary-contrast',
  'bg-secondary text-secondary-contrast',
  'bg-success text-success-contrast',
  'bg-warning text-warning-contrast',
  'bg-info text-info-contrast',
] as const;

export function userAvatarColor(userId: number | null | undefined): string {
  return PALETTE[Math.abs(userId ?? 0) % PALETTE.length];
}

export function userInitials(name: string | null | undefined): string {
  return (name || 'User').slice(0, 2).toUpperCase();
}

export function UserAvatar({ userId, name, size = 36, className = '' }: {
  userId: number | null | undefined;
  /** null = a person glyph instead of initials (a linked account's row: its display name is not known here). */
  name: string | null | undefined;
  /** px; 36 on the user button, ~20 inside a menu row. */
  size?: number;
  className?: string;
}) {
  return (
    <div
      className={`rounded-full flex items-center justify-center font-semibold shrink-0 ${userAvatarColor(userId)} ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      aria-hidden="true"
    >
      {name === null
        ? <UserRound size={Math.round(size * 0.58)} strokeWidth={2.25} />
        : <span style={{ transform: 'translateY(var(--text-shift-y, 0px))' }}>{userInitials(name)}</span>}
    </div>
  );
}
