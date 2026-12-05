// ตั้งค่า → การโทร: the name colleagues see, calling on or off, and the tests of the
// speaker, microphone and network. The tests help; nothing requires them
// (UI_SUMMARY/175 §3.2).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRightFromLine, Bell, CheckCircle2, Headphones, Info, Mic, Phone, UserRound, Volume2, Wifi, XCircle } from 'lucide-react';
import { Button, IconText, Input, MobileHeader, Select, Switch, useSnackbarContext } from 'tsp-form';
import { DateTime } from '../components/DateTime';
import { apiClient } from '../lib/api';
import { useVoiceCall } from './CallProvider';
import { canPickSpeaker, loadDevicePrefs, networkCheck, playThrough, saveDevicePrefs, tones, type DevicePrefs, type NetResult } from './media';
import type { TestToken } from './types';
import { callErrorText, DIRECTORY_KEY, micTestErrorText } from './voiceCall';

/** Quieter than this, the microphone is not picking anything up. */
const SILENT = 0.01;

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="border border-line bg-surface p-5 rounded-lg flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="text-subtle shrink-0">{icon}</span>
        <h2 className="font-medium">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function ErrorNote({ text }: { text: string | null }) {
  if (!text) return null;
  return <div className="alert alert-danger" role="alert"><XCircle size={16} className="shrink-0" /><div>{text}</div></div>;
}

/** The devices this browser names; it names them only after the microphone was allowed once. */
function useDevices() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const reload = useCallback(() => {
    navigator.mediaDevices?.enumerateDevices().then(setDevices).catch(() => {});
  }, []);
  useEffect(() => {
    reload();
    navigator.mediaDevices?.addEventListener?.('devicechange', reload);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', reload);
  }, [reload]);
  return { devices, reload };
}

export default function CallSettingsPage() {
  const { t } = useTranslation();
  const { me, available, refreshMe } = useVoiceCall();
  const qc = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState<'name' | 'enabled' | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [enableError, setEnableError] = useState<string | null>(null);

  const saved = me?.profile.calling_name ?? '';
  const proposed = me ? me.profile.calling_name ?? me.suggested_name ?? '' : '';
  useEffect(() => { setName(proposed); }, [proposed]);

  // Calling is not for this person: the menu is hidden, and so is the page.
  if (!available || !me) return null;
  const { profile } = me;

  const save = async (what: 'name' | 'enabled', fn: string, body: Record<string, unknown>, done: string, onError: (m: string | null) => void) => {
    setSaving(what);
    onError(null);
    try {
      await apiClient.rpc(fn, body);
      await refreshMe();
      void qc.invalidateQueries({ queryKey: DIRECTORY_KEY });
      addSnackbar({ message: t(done), type: 'success' });
    } catch (e) {
      onError(callErrorText(e, t));
    } finally {
      setSaving(null);
    }
  };
  const saveName = () => save('name', 'fn_voice_call_set_name', { p_name: name.trim() }, 'voiceCall.settings.nameSaved', setNameError);
  const setEnabled = (on: boolean) => save('enabled', 'fn_voice_call_set_enabled', { p_on: on },
    on ? 'voiceCall.settings.enabledOn' : 'voiceCall.settings.enabledOff', setEnableError);
  const typed = name.trim();
  const nameOk = typed.length >= me.name_length.min && typed.length <= me.name_length.max && typed !== saved;

  return (
    <>
      <MobileHeader className="mobile-header-scrolled-shadow md:hidden">
        <div className="mobile-header-start">
          <button
            className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
            aria-label={t('nav.openMenu', { defaultValue: 'Open menu' })}
            onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
          >
            <ArrowRightFromLine size={18} />
          </button>
        </div>
        <div className="mobile-header-title mobile-header-title-truncate">{t('voiceCall.menu.settings')}</div>
        <div className="mobile-header-end w-nav" />
      </MobileHeader>

      <div className="page-content max-w-2xl">
        <div className="flex items-center gap-2 mb-6 max-md:hidden">
          <Phone size={20} />
          <h1 className="heading-2">{t('voiceCall.menu.settings')}</h1>
        </div>

        <div className="flex flex-col gap-6">
          {profile.company_moved && (
            <div className="alert alert-info"><Info size={16} className="shrink-0" /><div>{t('voiceCall.settings.companyMoved')}</div></div>
          )}
          {!me.service.ready && (
            <div className="alert alert-warning" data-testid="call-service">
              <AlertTriangle size={16} className="shrink-0" />
              <div>{t(`voiceCall.reason.${me.service.reason ?? 'SERVICE_DOWN'}`)}</div>
            </div>
          )}

          <Section icon={<UserRound size={16} />} title={t('voiceCall.settings.nameTitle')}>
            <p className="text-sm text-subtle">{t('voiceCall.settings.nameHint', me.name_length)}</p>
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (nameOk) void saveName(); }}>
              <Input className="w-full" value={name} maxLength={me.name_length.max} aria-label={t('voiceCall.settings.nameTitle')}
                onChange={e => { setName(e.target.value); setNameError(null); }} />
              <Button type="submit" color="primary" className="shrink-0" disabled={!nameOk || saving != null}>{t('common.save')}</Button>
            </form>
            {!profile.calling_name && me.suggested_name_taken && typed === me.suggested_name && (
              <p className="text-xs text-warning-fg">{t('voiceCall.settings.suggestTaken')}</p>
            )}
            <ErrorNote text={nameError} />
          </Section>

          <Section icon={<Phone size={16} />} title={t('voiceCall.settings.enableTitle')}>
            <div className="flex items-center gap-3">
              <Switch checked={profile.enabled} disabled={saving != null || (!profile.enabled && !me.can_enable)}
                aria-label={t('voiceCall.settings.enableTitle')} onChange={e => { void setEnabled(e.target.checked); }} />
              <span className="text-sm">{t(profile.enabled ? 'voiceCall.settings.enabledLabel' : 'voiceCall.settings.disabledLabel')}</span>
            </div>
            {!profile.enabled && !me.can_enable && !profile.calling_name && (
              <p className="text-xs text-warning-fg">{t('voiceCall.settings.needNameFirst')}</p>
            )}
            <p className="text-xs text-subtle">{t('voiceCall.settings.enableHint')}</p>
            {(me.stand_ins?.length ?? 0) > 0 && (
              <p className="text-sm" data-testid="call-stand-ins">
                {t('voiceCall.settings.standIns', {
                  list: me.stand_ins!.map(s => `${s.calling_name} (${s.company_name})`).join(', '),
                })}
              </p>
            )}
            <ErrorNote text={enableError} />
          </Section>

          <TestSection passedAt={profile.test_passed_at} onSaved={refreshMe} />
        </div>
      </div>
    </>
  );
}

function TestSection({ passedAt, onSaved }: { passedAt: string | null; onSaved: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const { devices, reload } = useDevices();
  const [prefs, setPrefs] = useState<DevicePrefs>(loadDevicePrefs);
  const [mic, setMic] = useState<'idle' | 'recording' | 'playing' | 'done'>('idle');
  const [peak, setPeak] = useState(0);
  const [heard, setHeard] = useState<boolean | null>(null);
  const [net, setNet] = useState<'idle' | 'running' | NetResult>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notify, setNotify] = useState(() => ('Notification' in window ? Notification.permission : 'denied'));
  // Leaving the page ends a test at once, with the microphone off.
  const page = useRef(new AbortController());
  useEffect(() => {
    if (page.current.signal.aborted) page.current = new AbortController();
    const ctl = page.current;
    return () => ctl.abort();
  }, []);

  // '' = the device's own choice, so a cleared Select means exactly that.
  const pick = (k: keyof DevicePrefs, id: string) => {
    const next = { ...prefs, [k]: id || undefined };
    setPrefs(next);
    saveDevicePrefs(next);
  };
  const options = (kind: MediaDeviceKind, label: string) => devices
    .filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default')
    .map((d, n) => ({ value: d.deviceId, label: d.label || `${label} ${n + 1}` }));
  const labelOf = (id: string | undefined) => devices.find(d => d.deviceId === id)?.label || 'default';

  // Recorded, then played back: a live loop through the speaker would howl.
  const testMic = async () => {
    setMic('recording');
    setHeard(null);
    setError(null);
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let tick: ReturnType<typeof setInterval> | undefined;
    let url = '';
    const { signal } = page.current;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: prefs.micId, echoCancellation: true, noiseSuppression: true } });
      if (signal.aborted) return;
      reload();
      ctx = new AudioContext();
      const meter = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(meter);
      const buf = new Float32Array(meter.fftSize);
      let loudest = 0;
      tick = setInterval(() => {
        meter.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        loudest = Math.max(loudest, Math.sqrt(sum / buf.length));
      }, 100);
      const rec = new MediaRecorder(stream);
      const parts: Blob[] = [];
      rec.ondataavailable = e => parts.push(e.data);
      await new Promise<void>(res => { rec.onstop = () => res(); rec.start(); setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, 3000); signal.addEventListener('abort', () => { stream?.getTracks().forEach(tr => tr.stop()); }, { once: true }); });
      clearInterval(tick);
      stream.getTracks().forEach(tr => tr.stop());
      if (signal.aborted) return;
      setPeak(loudest);
      setMic('playing');
      url = URL.createObjectURL(new Blob(parts, { type: parts[0]?.type }));
      const el = new Audio(url);
      await new Promise<void>(res => {
        el.onended = () => res();
        el.onerror = () => res();
        void playThrough(el, prefs.speakerId);
        setTimeout(res, 6000); // a browser that will not play it must not leave the button stuck
      });
      setMic('done');
    } catch (e) {
      setMic('idle');
      setError(micTestErrorText(e, t));
    } finally {
      clearInterval(tick);
      stream?.getTracks().forEach(tr => tr.stop());
      void ctx?.close().catch(() => {});
      if (url) URL.revokeObjectURL(url);
    }
  };

  const testNet = async () => {
    setNet('running');
    setError(null);
    const { signal } = page.current;
    try {
      setNet(await networkCheck(await apiClient.rpc<TestToken>('fn_voice_call_test_token', {}), signal));
    } catch (e) {
      if (signal.aborted) return;
      setNet('idle');
      setError(micTestErrorText(e, t));
    }
  };

  // Kept for when someone says "there is no sound". Not required.
  const saveResult = async (ok: boolean) => {
    setHeard(ok);
    const netResult = typeof net === 'object' ? net : null;
    try {
      await apiClient.rpc('fn_voice_call_test_result', {
        p_passed: ok && peak > SILENT && (!netResult || netResult.ok),
        p_result: {
          heard_self: ok, mic_peak: Number(peak.toFixed(4)), mic: labelOf(prefs.micId), speaker: labelOf(prefs.speakerId),
          net: netResult, browser: navigator.userAgent.slice(0, 160),
        },
      });
      await onSaved();
    } catch (e) {
      setError(callErrorText(e, t));
    }
  };

  const step = (icon: ReactNode, button: ReactNode, result?: ReactNode) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-subtle shrink-0">{icon}</span>
      {button}
      {result}
    </div>
  );

  return (
    <Section icon={<Headphones size={16} />} title={t('voiceCall.settings.testTitle')}>
      <p className="text-sm text-subtle">{t('voiceCall.settings.testHint')}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="flex flex-col min-w-0">
          <label className="form-label">{t('voiceCall.settings.mic')}</label>
          <Select options={options('audioinput', t('voiceCall.settings.mic'))} value={prefs.micId ?? null} clearable showChevron searchable={false}
            placeholder={t('voiceCall.settings.default')} onChange={v => pick('micId', (v as string) ?? '')} />
        </div>
        {canPickSpeaker && (
          <div className="flex flex-col min-w-0">
            <label className="form-label">{t('voiceCall.settings.speaker')}</label>
            <Select options={options('audiooutput', t('voiceCall.settings.speaker'))} value={prefs.speakerId ?? null} clearable showChevron searchable={false}
              placeholder={t('voiceCall.settings.default')} onChange={v => pick('speakerId', (v as string) ?? '')} />
          </div>
        )}
      </div>

      {step(<Volume2 size={16} />,
        <Button size="sm" variant="outline" onClick={() => tones.testSpeaker(prefs.speakerId)}>{t('voiceCall.settings.testSpeaker')}</Button>)}

      {step(<Mic size={16} />,
        <Button size="sm" variant="outline" disabled={mic === 'recording' || mic === 'playing'} onClick={() => { void testMic(); }} data-testid="call-test-mic">
          {t(mic === 'recording' ? 'voiceCall.settings.recording' : mic === 'playing' ? 'voiceCall.settings.playing' : 'voiceCall.settings.testMic')}
        </Button>,
        mic === 'done' && (
          <>
            {peak < SILENT && <span className="text-sm text-danger-fg">{t('voiceCall.settings.micSilent')}</span>}
            <span className="text-sm">{t('voiceCall.settings.heardQuestion')}</span>
            <div className="btn-group">
              <Button size="sm" variant={heard === true ? 'solid' : 'outline'} color={heard === true ? 'success' : 'default'} aria-pressed={heard === true}
                onClick={() => { void saveResult(true); }}>{t('voiceCall.settings.heardYes')}</Button>
              <Button size="sm" variant={heard === false ? 'solid' : 'outline'} color={heard === false ? 'danger' : 'default'} aria-pressed={heard === false}
                onClick={() => { void saveResult(false); }}>{t('voiceCall.settings.heardNo')}</Button>
            </div>
          </>
        ))}

      {step(<Wifi size={16} />,
        <Button size="sm" variant="outline" disabled={net === 'running'} onClick={() => { void testNet(); }} data-testid="call-test-net">
          {t(net === 'running' ? 'voiceCall.settings.testingNet' : 'voiceCall.settings.testNet')}
        </Button>,
        typeof net === 'object' && (net.ok
          ? <IconText className="text-sm text-success-fg" startIcon={<CheckCircle2 />}>
              {t('voiceCall.settings.netOk', { protocol: (net.protocol ?? '?').toUpperCase(), rtt: net.rtt_ms ?? '?' })}
            </IconText>
          : <span className="text-sm text-danger-fg">{t('voiceCall.settings.netFail')}</span>))}

      <ErrorNote text={error} />
      {passedAt && (
        <p className="text-xs text-subtle">{t('voiceCall.settings.lastPassed')} <DateTime value={passedAt} /></p>
      )}
      {notify === 'default' && (
        <Button size="sm" variant="outline" className="self-start" startIcon={<Bell />}
          onClick={() => { void Notification.requestPermission().then(setNotify); }}>
          {t('voiceCall.settings.allowNotify')}
        </Button>
      )}
    </Section>
  );
}
