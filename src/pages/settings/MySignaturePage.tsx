// "ลายเซ็น" — the user's own signature (mig 1357), printed on the repo authority
// letter. Its own settings page so people find it by name; the repo windows
// link here when the signature is what is missing (Ton 11-27).

import { useTranslation } from 'react-i18next';
import { MySignatureCard } from '../MySignatureCard';
import { SettingsCardPage } from './SettingsCardPage';

export function MySignaturePage() {
  const { t } = useTranslation();
  return (
    <SettingsCardPage title={t('nav.mySignature')}>
      <MySignatureCard />
    </SettingsCardPage>
  );
}
