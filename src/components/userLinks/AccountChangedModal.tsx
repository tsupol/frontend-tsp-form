import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'tsp-form';
import { useAuth } from '../../contexts/AuthContext';

/**
 * Covers the screen when another tab of this browser switched user account or
 * logged in as someone else (UI_FEEDBACK/2026-11-27_IMPLEMENT_user_switch_other_tabs.md).
 * The tab is already reloading to the start page; this is what stays up if a
 * leave-page guard (an unsaved form) holds that reload. Nothing behind it can
 * be sent any more — the request guard in tabAccount.ts refuses it — so there
 * is no onClose: the only way out is loading as the new account.
 */
export function AccountChangedModal() {
  const { t } = useTranslation();
  const { accountChangedElsewhere, reloadAsCurrentAccount } = useAuth();
  return (
    <Modal open={accountChangedElsewhere} maxWidth="26rem" width="100%" ariaLabel={t('userLinks.otherTab.title')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('userLinks.otherTab.title')}</h2>
      </div>
      <div className="modal-content">
        <p>{t('userLinks.otherTab.body')}</p>
      </div>
      <div className="modal-footer">
        <Button color="primary" onClick={reloadAsCurrentAccount}>{t('userLinks.otherTab.reload')}</Button>
      </div>
    </Modal>
  );
}
