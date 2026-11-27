// A settings page that is one card — the profile page's shell (mobile header
// with the title), so each setting is findable by its own name in the settings
// menu instead of sitting inside the profile.

import type { ReactNode } from 'react';
import { MobileHeader } from 'tsp-form';
import { ArrowRightFromLine } from 'lucide-react';

export function SettingsCardPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <MobileHeader className="mobile-header-scrolled-shadow md:hidden">
        <div className="mobile-header-start">
          <button
            className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
            aria-label="Open menu"
            onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
          >
            <ArrowRightFromLine size={18} />
          </button>
        </div>
        <div className="mobile-header-title mobile-header-title-truncate">{title}</div>
        <div className="mobile-header-end w-nav" />
      </MobileHeader>

      {/* No page title on desktop: the card's own heading is it, and a title
          above it only said the same words twice. */}
      <div className="page-content">
        <div className="max-w-2xl">{children}</div>
      </div>
    </>
  );
}
