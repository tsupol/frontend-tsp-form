// What happens to the customer's device when a contract moves into or out of รอดำเนินคดี
// (nnf-mdm 588 · 589): the backend opens a silent device search on its own (lost mode as soon
// as the device is online) and releases it when the contract leaves the status, whichever way
// it leaves. The person pressing the button is told before they press it.
//
// Hidden for a company that does not use MDM: there is no device to lock.

import { useTranslation } from 'react-i18next';
import { Lock, LockOpen } from 'lucide-react';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import type { LegalLockMove } from './legalLockMove';

export function LegalLockNote({ move }: { move: LegalLockMove | null }) {
  const { t } = useTranslation();
  const mdm = useMdmEnabled();
  if (!move || !mdm) return null;
  return move === 'enter' ? (
    <div className="alert alert-warning" data-testid="legal-lock-note" data-move="enter">
      <Lock size={16} />
      <div className="alert-description">{t('repoLegal.lockNote.enter')}</div>
    </div>
  ) : (
    <div className="alert alert-info" data-testid="legal-lock-note" data-move="leave">
      <LockOpen size={16} />
      <div className="alert-description">{t('repoLegal.lockNote.leave')}</div>
    </div>
  );
}
