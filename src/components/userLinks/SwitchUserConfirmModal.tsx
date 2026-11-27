// "สลับบัญชีผู้ใช้" — the step between picking a linked user account and the
// switch itself. Pressing a row used to switch at once and drop the person on
// the dashboard with nothing saying why (Ton 11-27); this says who they are
// now, who they will be, and where they will land, before anything happens.

import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'tsp-form';
import { ArrowRight, Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { ModalErrorBand } from '../ModalErrorBand';
import { getRoleLabel } from '../../lib/roleLabel';
import { type MyUserLink } from '../../lib/userLinks';
import { useSwitchUser } from './useSwitchUser';
import { UserAvatar } from '../UserAvatar';

function Side({ caption, userId, username, detail, accent }: { caption: string; userId: number | null | undefined; username: string; detail: string; accent?: boolean }) {
  return (
    <div className={`flex-1 min-w-0 rounded-md border px-3 py-2 ${accent ? 'bg-primary-soft border-primary' : 'bg-surface border-line'}`}>
      <div className={`flex items-center gap-1.5 text-xs ${accent ? 'text-primary-fg' : 'text-subtle'}`}>
        <UserAvatar userId={userId} name={null} size={18} />{caption}
      </div>
      <div className={`text-sm font-medium break-all ${accent ? 'text-primary-fg' : ''}`}>{username}</div>
      {detail && <div className="text-xs text-subtle">{detail}</div>}
    </div>
  );
}

export function SwitchUserConfirmModal({ target: targetProp, onClose }: {
  /** The linked user account picked in the menu; null = closed. */
  target: MyUserLink | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { switchTo, pendingUserId, error, clearError } = useSwitchUser();
  // Keep the last target through the close animation.
  const last = useRef(targetProp);
  if (targetProp) last.current = targetProp;
  const target = targetProp ?? last.current;
  const open = targetProp != null;
  const busy = pendingUserId !== null;

  useEffect(() => { if (open) clearError(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleClose = () => { if (!busy) onClose(); };

  const nowDetail = [getRoleLabel(t, user?.actual_role_code ?? user?.role_code), user?.branch_name || user?.company_name]
    .filter(Boolean).join(' · ');
  const toDetail = target
    ? [getRoleLabel(t, target.role_code), target.branch_name || target.company_name].filter(Boolean).join(' · ')
    : '';

  return (
    <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('userLinks.confirmTitle')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('userLinks.confirmTitle')}</h2>
        <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
      </div>
      <div className="modal-content min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <Side caption={t('userLinks.confirmNow')} userId={user?.user_id} username={user?.username ?? ''} detail={nowDetail} />
          <ArrowRight size={18} className="text-subtle shrink-0" />
          <Side caption={t('userLinks.confirmWillBe')} userId={target?.user_id} username={target?.username ?? ''} detail={toDetail} accent />
        </div>
        <p className="text-sm text-subtle mt-3">{t('userLinks.confirmHint', { username: target?.username ?? '' })}</p>
      </div>
      <ModalErrorBand message={error || null} />
      <div className="modal-footer">
        <Button variant="ghost" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
        <Button
          color="primary"
          disabled={busy || !target}
          startIcon={busy ? <Loader2 className="animate-spin" /> : undefined}
          onClick={() => { if (target) void switchTo(target.user_id); }}
        >
          {t('userLinks.confirmSubmit')}
        </Button>
      </div>
    </Modal>
  );
}
