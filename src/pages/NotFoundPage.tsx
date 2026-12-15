// The page for an address no route matches. It used to be a silent redirect to
// the public home page (`/`), whose "Sign in" button made a broken link look
// like being logged out (Ohm 2026-12-15: a partner-return contract link that
// pointed at /admin/contracts/<id>, which never existed). Saying "not found"
// and showing the address lets whoever hit it report the broken link.

import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from 'tsp-form';
import { FileQuestion } from 'lucide-react';

export function NotFoundPage({ inAdmin }: { inAdmin: boolean }) {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();

  return (
    <div className={`flex flex-col items-center justify-center gap-3 p-8 text-center ${inAdmin ? 'h-full' : 'h-dvh bg-bg'}`}>
      <FileQuestion size={40} className="text-subtler" />
      <h1 className="heading-3">{t('notFound.title')}</h1>
      <p className="text-sm text-subtle max-w-md">{t('notFound.body')}</p>
      <code className="text-xs text-subtle font-mono break-all">{pathname}{search}</code>
      <Link to={inAdmin ? '/admin' : '/'} className="mt-2">
        <Button color="primary" size="sm">{t(inAdmin ? 'notFound.backAdmin' : 'notFound.backHome')}</Button>
      </Link>
    </div>
  );
}
