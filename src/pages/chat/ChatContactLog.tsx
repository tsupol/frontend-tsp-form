// The chat room's "การติดต่อ" button (IMPLEMENT 2026-12-12 contact_log_tab_and_chat_button_1967):
// opens the same contact panel as the contract page's tab, for the room's contract.
// Nothing is read until pressed (WO §5: never for every row of the chat list).
// Shown to everyone who sees the room; the panel decides who may add (OPS.CONTACT.LOG).
//
// The add form lives inside the panel with its own Save beside its error line, so
// the error sits next to the button that caused it (not in a band under the window).

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal, Tooltip } from 'tsp-form';
import { NotebookPen } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { ContactLogPanel, useCanAddContactLog } from '../call-center/ContactLogPanel';
import type { ChatInboxRow } from './chatTypes';

export function ChatContactLogButton({ contractId, row, iconOnly = false }: {
  contractId: number;
  row: ChatInboxRow | null | undefined;
  /** Icon + tooltip, for the cramped chat dock header. */
  iconOnly?: boolean;
}) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  const [open, setOpen] = useState(false);
  // Pressed at least once for this room: the panel (and its request) exists from
  // then on, so it stays drawn while the window animates shut.
  const [seen, setSeen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Bumped on close: an entry left unsaved (and discarded) is gone next time.
  const [gen, setGen] = useState(0);
  // Wide enough for the form beside the history only when there is a form to show.
  const canAdd = useCanAddContactLog(row?.contract_state);

  // Another room opened while the window is up → close it, so nothing is saved
  // onto the new room's contract.
  useEffect(() => { setOpen(false); setSeen(false); setDirty(false); setConfirmDiscard(false); }, [contractId]);

  // Deal-partner shops have no collection work and no right to log (same as the
  // appointment button beside it).
  if (isDealPartner) return null;

  const label = t('contactLog.button');
  const show = () => { setSeen(true); setOpen(true); };
  const close = () => { setOpen(false); if (dirty) setGen(g => g + 1); setDirty(false); };
  const handleClose = () => { if (dirty) setConfirmDiscard(true); else close(); };

  const trigger = iconOnly ? (
    <Tooltip content={label} placement="bottom">
      <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<NotebookPen />}
        onClick={show} aria-label={label} data-testid="chat-contact-log-button" />
    </Tooltip>
  ) : (
    <Button size="sm" variant="outline" startIcon={<NotebookPen />} onClick={show} data-testid="chat-contact-log-button">
      {label}
    </Button>
  );

  return (
    <>
      {trigger}

      <Modal open={open} onClose={handleClose} maxWidth={canAdd ? '60rem' : '36rem'} width="100%" ariaLabel={t('contactLog.title')}>
        {/* The contract and customer ride in the title line, not a box in the body
            (the usual record box): every line here is taken from the history list. */}
        <div className="modal-header">
          <div className="flex items-baseline gap-2 min-w-0 flex-1">
            <h2 className="modal-title shrink-0">{t('contactLog.title')}</h2>
            {row && (
              <span className="text-sm text-subtle truncate min-w-0">
                <span className="font-medium text-fg tabular-nums">{row.contract_code_display}</span>
                {row.customer_name && <> · {row.customer_name}</>}
              </span>
            )}
          </div>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>
        {/* The panel draws the body: form | history side by side when there is
            room, one long scroll when not. */}
        {seen ? (
          <ContactLogPanel
            key={gen}
            layout="modal"
            contractId={contractId}
            contractState={row?.contract_state}
            onDirtyChange={setDirty}
          />
        ) : <div className="modal-content" />}
        <div className="modal-footer">
          <Button size="sm" onClick={handleClose}>{t('common.close')}</Button>
        </div>
      </Modal>

      <Modal open={confirmDiscard} onClose={() => setConfirmDiscard(false)} maxWidth="24rem" width="100%">
        <div className="modal-header">
          <h2 className="modal-title">{t('common.unsavedChanges')}</h2>
        </div>
        <div className="modal-content">
          <p>{t('common.unsavedChangesMessage')}</p>
        </div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmDiscard(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={() => { setConfirmDiscard(false); close(); }}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
