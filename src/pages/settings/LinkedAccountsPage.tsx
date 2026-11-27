// "บัญชีที่ผูก" — the person's own linked accounts (work order 2026-11-27
// user_link_switch (B)(C)): switch, unlink, link again, add. A page of its own
// in settings, not part of the profile (Ton 11-27). Admins manage other
// people's links from the Users page.

import { useTranslation } from 'react-i18next';
import { LinkedAccountsCard } from '../../components/userLinks/LinkedAccountsCard';
import { SettingsCardPage } from './SettingsCardPage';

export function LinkedAccountsPage() {
  const { t } = useTranslation();
  return (
    <SettingsCardPage title={t('nav.linkedAccounts')}>
      <LinkedAccountsCard />
    </SettingsCardPage>
  );
}
