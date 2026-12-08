// A chat notification clicked in a browser whose account has changed since it
// was sent (BE mig 1921, DELIVERY 2026-12-08 §2). The service worker puts the
// account the push was sent to on the URL (`?for_user=` + `for_username=`); if
// that is not the account in use, opening the room would show an empty chat
// with a composer — the "notification but no message" report. Instead say whose
// notification it was, and offer the switch when the two accounts are linked,
// landing on the same room. Same account, or no `for_user` (a push sent before
// 1921, or another kind of push): the params are dropped and nothing shows.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Modal } from 'tsp-form';
import { BellRing } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { canUseUserLinks, useMyUserLinks } from '../../lib/userLinks';
import { SwitchUserConfirmModal } from './SwitchUserConfirmModal';

/** URL params written by public/sw.js — keep the two in step. */
const FOR_USER_PARAM = 'for_user';
const FOR_USERNAME_PARAM = 'for_username';

interface PushHit {
  userId: number;
  /** As the push named it; '' when it didn't. */
  username: string;
  /** The page the push opened, without the two params. */
  landing: string;
}

export function PushForOtherAccount() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [hit, setHit] = useState<PushHit | null>(null);

  const myUserId = user?.user_id ?? null;
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const raw = params.get(FOR_USER_PARAM);
    if (raw === null) return;
    const username = params.get(FOR_USERNAME_PARAM) ?? '';
    params.delete(FOR_USER_PARAM);
    params.delete(FOR_USERNAME_PARAM);
    const qs = params.toString();
    const landing = location.pathname + (qs ? `?${qs}` : '');
    navigate(landing, { replace: true });
    const id = Number(raw);
    if (myUserId === null || !Number.isInteger(id) || id === myUserId) return;
    setHit({ userId: id, username, landing });
  }, [location.search, location.pathname, navigate, myUserId]);

  const linksAllowed = canUseUserLinks(user?.actual_role_code ?? user?.role_code);
  const { data: links, isPending: linksPending } = useMyUserLinks(hit !== null && linksAllowed);
  const linked = hit ? (links ?? []).find(l => l.user_id === hit.userId && l.can_switch) ?? null : null;
  // Decided once the links are in (or there are none to ask for).
  const decided = hit !== null && (!linksAllowed || !linksPending);

  // Keep the last hit through the close animation.
  const lastHit = useRef(hit);
  if (hit) lastHit.current = hit;
  const shown = hit ?? lastHit.current;
  const username = linked?.username || shown?.username || (shown ? `#${shown.userId}` : '');

  const close = () => setHit(null);

  const intro = (
    <div className="alert alert-info mb-3">
      <BellRing size={16} />
      <div>{t('userLinks.pushOther.body', { username })}</div>
    </div>
  );

  return (
    <>
      <SwitchUserConfirmModal
        target={decided && linked ? linked : null}
        onClose={close}
        intro={intro}
        landing={shown?.landing}
        hint={t('userLinks.pushOther.switchHint', { username })}
      />
      <Modal
        open={decided && !linked}
        onClose={close}
        maxWidth="30rem"
        width="100%"
        ariaLabel={t('userLinks.pushOther.title')}
      >
        <div className="modal-header">
          <h2 className="modal-title">{t('userLinks.pushOther.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={close}>&times;</button>
        </div>
        <div className="modal-content min-w-0">
          {intro}
          <p className="text-sm text-subtle">{t('userLinks.pushOther.notLinked', { username })}</p>
        </div>
        <div className="modal-footer">
          <Button color="primary" onClick={close}>{t('common.close')}</Button>
        </div>
      </Modal>
    </>
  );
}
