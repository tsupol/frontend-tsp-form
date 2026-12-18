// "ส่งปุ่มให้ลูกค้ากด" in the composer (WO 2026-12-16 §3): staff send the customer a button that
// opens one page of the NNF App. Which buttons, in what order and whether each may be sent
// all come from fn_chat_room_access.shortcuts. One that can't be sent stays in the list, grey,
// with the reason under it in words.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, MenuItem, PopOver, TextArea } from 'tsp-form';
import { ChevronLeft, ChevronRight, Send, Zap } from 'lucide-react';
import { isKnownShortcut, shortcutIcon, shortcutReasonText } from './chatShortcuts';
import type { ChatRoomAccess } from './chatTypes';

export function ChatShortcutButton({ access, disabled, pending, onOpen, onSend }: {
  access: ChatRoomAccess | undefined;
  disabled: boolean;
  pending: boolean;
  /** The list is opening: read the access again, the customer may have updated the app. */
  onOpen: () => void;
  /** Rejects when the backend refuses; the note is then kept for the next try. */
  onSend: (kind: string, note: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const shortcuts = (access?.shortcuts ?? []).filter(s => isKnownShortcut(s.code));
  // One button on offer → straight to its form, no list to pick from.
  const only = shortcuts.length === 1 ? shortcuts[0] : null;
  const current = shortcuts.find(s => s.can_send && s.code === (only?.code ?? picked)) ?? null;

  // The form opens ready to type. PopOver keeps its content hidden for the first 80 ms, and a
  // hidden field can't take focus, so autoFocus does nothing there.
  const formCode = open ? current?.code : undefined;
  useEffect(() => {
    if (!formCode) return;
    const id = window.setTimeout(() => noteRef.current?.focus(), 120);
    return () => window.clearTimeout(id);
  }, [formCode]);

  if (shortcuts.length === 0) return null;
  const CurrentIcon = shortcutIcon(current?.code);

  const toggle = () => {
    if (!open) { setPicked(null); onOpen(); }
    setOpen(o => !o);
  };

  const send = () => {
    if (!current || pending) return;
    onSend(current.code, note.trim())
      .then(() => setNote(''), () => {})
      .finally(() => setOpen(false));
  };

  return (
    <PopOver
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="top"
      align="start"
      offset={8}
      width="300px"
      maxHeight="420px"
      trigger={
        <Button
          variant="ghost"
          size="sm"
          className="btn-icon-sm"
          startIcon={<Zap size={18} />}
          onClick={toggle}
          disabled={disabled}
          aria-label={t('chat.shortcut.button')}
          title={t('chat.shortcut.button')}
          data-testid="chat-shortcut-button"
        />
      }
    >
      {current && CurrentIcon ? (
        <div className="p-3 flex flex-col gap-3" data-testid="chat-shortcut-form">
          <div className="flex items-start gap-2">
            {!only && (
              <Button
                variant="ghost"
                size="sm"
                className="btn-icon-sm shrink-0 -ml-1 -mt-1"
                startIcon={<ChevronLeft size={16} />}
                onClick={() => setPicked(null)}
                aria-label={t('common.back')}
              />
            )}
            <div className="shrink-0 h-5 flex items-center text-primary-fg"><CurrentIcon size={16} /></div>
            <div className="min-w-0">
              <div className="text-sm leading-5 font-medium">{t(`chat.shortcut.label.${current.code}`)}</div>
              <div className="text-xs text-subtle">{t(`chat.shortcut.does.${current.code}`)}</div>
            </div>
          </div>
          <div>
            <label className="form-label" htmlFor="chat-shortcut-note">{t('chat.shortcut.note')}</label>
            <TextArea
              id="chat-shortcut-note"
              rows={3}
              size="sm"
              className="w-full"
              ref={noteRef}
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder={t(`chat.shortcut.notePlaceholder.${current.code}`, { defaultValue: '' })}
              disabled={pending}
            />
          </div>
          <Button color="primary" size="sm" className="self-end" startIcon={<Send />} onClick={send} disabled={pending}>
            {t('chat.send')}
          </Button>
        </div>
      ) : (
        <div className="py-2" data-testid="chat-shortcut-list">
          <div className="px-3 pb-1 text-xs text-subtle">{t('chat.shortcut.title')}</div>
          {shortcuts.map((s) => {
            const Icon = shortcutIcon(s.code)!;
            const label = t(`chat.shortcut.label.${s.code}`);
            return s.can_send ? (
              <MenuItem
                key={s.code}
                icon={<Icon size={16} />}
                label={(
                  <span className="block">
                    <span className="block">{label}</span>
                    <span className="block text-xs text-subtle">{t(`chat.shortcut.does.${s.code}`)}</span>
                  </span>
                )}
                rightIcon={<ChevronRight size={16} />}
                onClick={() => setPicked(s.code)}
              />
            ) : (
              // The reason sits outside the greyed row, so it stays readable.
              <div key={s.code} data-testid="chat-shortcut-blocked">
                <MenuItem icon={<Icon size={16} />} label={label} disabled />
                <div className="pl-9 pr-3 pb-1.5 -mt-1 text-xs">
                  {shortcutReasonText(t, s.reason, access?.customer_app, s.min_app_version)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PopOver>
  );
}
