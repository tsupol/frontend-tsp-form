import { useTranslation } from 'react-i18next';
import { Button } from 'tsp-form';

// variant/color default to the plain ghost button every page uses; the login page
// passes its own (green outline).
export function LanguageSwitcher({ variant = 'ghost', color }: { variant?: string; color?: string }) {
  const { i18n } = useTranslation();

  const toggleLanguage = () => {
    const newLang = i18n.language === 'th' ? 'en' : 'th';
    i18n.changeLanguage(newLang);
  };

  return (
    <Button
      variant={variant}
      color={color}
      size="sm"
      onClick={toggleLanguage}
    >
      {i18n.language === 'th' ? 'EN' : 'TH'}
    </Button>
  );
}
