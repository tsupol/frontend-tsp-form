// Which way a contract's move crosses รอดำเนินคดี (nnf-mdm 588): see LegalLockNote.

export type LegalLockMove = 'enter' | 'leave';

/** Which way a move crosses รอดำเนินคดี, or null when it doesn't. */
export function legalLockMove(from: string | null | undefined, to: string | null | undefined): LegalLockMove | null {
  if (from === to) return null;
  if (to === 'WAIT_FOR_LEGAL') return 'enter';
  if (from === 'WAIT_FOR_LEGAL') return 'leave';
  return null;
}
