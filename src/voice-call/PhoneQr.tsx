// The QR panel of a call made or taken on a phone (work order 2026-12-10 voice_call_qr_phone):
// the QR, how long it still works, and a new one when it stopped working. The state is usePhoneHandoff's.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import { AlertTriangle, Loader2, RefreshCw, Smartphone } from 'lucide-react';
import { Button } from 'tsp-form';
import { clock } from './voiceCall';
import { handoffCloseText } from './phone';
import { claimed, type usePhoneHandoff } from './usePhoneHandoff';

/** The time now, every half second while `on`. */
function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

export function PhoneQrPanel({ hs, hint }: { hs: ReturnType<typeof usePhoneHandoff>; hint: string }) {
  const { t } = useTranslation();
  const h = hs.handoff;
  const waiting = h?.state === 'WAITING';
  const now = useNow(waiting);
  const left = h ? Math.max(0, Math.ceil((Date.parse(h.expires_at) - now) / 1000)) : 0;
  // Out of time here before the backend says so: the same as expired.
  const closed = h && (h.state === 'EXPIRED' || h.state === 'CANCELLED' || (h.state === 'DONE' && !claimed(h)) || (waiting && left <= 0));
  const closedText = h && closed ? handoffCloseText(waiting ? { state: 'EXPIRED', close_reason: null } : h, t) ?? t('voiceCall.phone.expired') : null;

  if (!h) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-subtle" data-testid="call-qr-loading">
        {hs.creating ? <Loader2 size={24} className="animate-spin" /> : <Smartphone size={24} />}
        <span className="text-sm">{t('voiceCall.phone.making')}</span>
      </div>
    );
  }

  if (closedText) {
    return (
      <div className="flex flex-col items-center gap-3 py-4" data-testid="call-qr-closed" data-state={h.state} data-reason={h.close_reason ?? ''}>
        <div className="alert alert-warning w-full" role="alert">
          <AlertTriangle size={16} className="shrink-0" />
          <div className="flex-1 min-w-0 break-words">{closedText}</div>
        </div>
        <Button size="sm" color="primary" startIcon={<RefreshCw />} disabled={hs.creating} onClick={() => { void hs.renew(); }} data-testid="call-qr-renew">
          {t('voiceCall.phone.renew')}
        </Button>
      </div>
    );
  }

  if (claimed(h)) {
    return (
      <div className="flex flex-col items-center gap-2 py-10 text-success-fg">
        <Smartphone size={28} />
        <span className="text-sm">{t('voiceCall.phone.claimed')}</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3 min-w-0" data-testid="call-qr" data-handoff={h.handoff_uid}>
      <div className="rounded-lg border border-line bg-white p-3">
        <QRCodeSVG value={h.url ?? ''} size={200} data-testid="call-qr-code" data-url={h.url} />
      </div>
      <p className="text-sm text-subtle text-center">
        <Smartphone size={14} className="inline-block align-[-2px] mr-1.5" />
        {hint}
      </p>
      <div className="text-xs text-subtle tabular-nums" data-testid="call-qr-left">{t('voiceCall.phone.left', { time: clock(left) })}</div>
    </div>
  );
}
