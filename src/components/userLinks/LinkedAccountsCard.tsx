import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Modal, Badge } from 'tsp-form';
import { ArrowLeftRight, Link2Off, Loader2, UserPlus, Users, XCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { getRoleLabel } from '../../lib/roleLabel';
import { canUseUserLinks, linkStatusText, MY_USER_LINKS_KEY, useMyUserLinks, workplaceLabel, type MyUserLink, type UserLinkRemoveResult } from '../../lib/userLinks';
import { DateTime } from '../DateTime';
import { ModalErrorBand } from '../ModalErrorBand';
import { ActionDoneView } from '../../pages/contracts/ActionDoneView';
import { AddLinkedAccountModal } from './AddLinkedAccountModal';
import { useSwitchUser } from './useSwitchUser';
import { LinkViaBadge } from './LinkViaBadge';

/**
 * "Linked accounts" on the profile page (user_link_switch §3 C): every account
 * linked to this one, with switch / unlink, and "add account". Ended links of
 * the last 30 days stay listed with their reason and a "link again" button.
 * Not rendered for SYSTEM_DEV. Read-only viewers get it in full — the backend
 * lets them manage their own links.
 */
export function LinkedAccountsCard() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const allowed = canUseUserLinks(user?.actual_role_code ?? user?.role_code);
  const { data: links = [], isLoading } = useMyUserLinks(allowed);
  const { switchTo, pendingUserId, error: switchError } = useSwitchUser();
  const [addOpen, setAddOpen] = useState(false);
  const [relinkUsername, setRelinkUsername] = useState<string | undefined>(undefined);
  const [unlinkRow, setUnlinkRow] = useState<MyUserLink | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  // The user menu's "manage linked accounts" lands here with #linked-accounts.
  useEffect(() => {
    if (location.hash === '#linked-accounts' && !isLoading) {
      cardRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }, [location.hash, location.key, isLoading]);

  if (!allowed) return null;

  return (
    <div id="linked-accounts" ref={cardRef} className="border border-line bg-surface p-6 rounded-lg">
      <div className="flex items-center gap-2 mb-2">
        <Users size={20} />
        <h2 className="text-lg font-semibold flex-1">{t('userLinks.cardTitle')}</h2>
        <Button size="sm" variant="outline" startIcon={<UserPlus size={14} />} onClick={() => { setRelinkUsername(undefined); setAddOpen(true); }}>
          {t('userLinks.addAccount')}
        </Button>
      </div>
      <p className="text-sm text-subtle mb-4">{t('userLinks.cardHint')}</p>

      {switchError && (
        <div className="alert alert-danger mb-3" role="alert">
          <XCircle size={18} />
          <div><div className="alert-description">{switchError}</div></div>
        </div>
      )}

      {isLoading ? (
        <div className="text-sm text-subtle">{t('common.loading')}</div>
      ) : links.length === 0 ? (
        <div className="text-sm text-subtle">{t('userLinks.empty')}</div>
      ) : (
        <div className="flex flex-col divide-y divide-line border-y border-line">
          {links.map((row) => {
            const reason = linkStatusText(row, t);
            const where = workplaceLabel(row);
            const pending = pendingUserId === row.user_id;
            return (
              <div key={row.link_id} className="py-3 flex flex-col gap-2" data-testid="linked-account-row">
                <div className="flex items-start gap-2 min-w-0">
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{row.username}</div>
                    <div className="text-xs text-subtle">{getRoleLabel(t, row.role_code)}</div>
                    {where && <div className="text-xs text-subtle">{where}</div>}
                  </div>
                  {row.is_open ? (
                    <Badge size="sm" color={row.can_switch ? 'success' : 'warning'}>
                      {row.can_switch ? t('userLinks.status.open') : t('userLinks.status.blocked')}
                    </Badge>
                  ) : (
                    <Badge size="sm" color="danger">{t('userLinks.status.ended')}</Badge>
                  )}
                </div>
                {reason && <div className="text-xs text-warning-fg">{reason}</div>}
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-subtler">
                  <LinkViaBadge via={row.linked_via} />
                  <DateTime value={row.linked_at} showTime={true} />
                </div>
                <div className="flex flex-wrap gap-2 justify-end">
                  {row.is_open ? (
                    <>
                      <Button size="sm" variant="ghost" color="danger" startIcon={<Link2Off size={14} />} disabled={pendingUserId !== null} onClick={() => setUnlinkRow(row)}>
                        {t('userLinks.unlink')}
                      </Button>
                      <Button
                        size="sm"
                        color="primary"
                        startIcon={pending ? <Loader2 size={14} className="animate-spin" /> : <ArrowLeftRight size={14} />}
                        disabled={!row.can_switch || pendingUserId !== null}
                        onClick={() => switchTo(row.user_id)}
                      >
                        {pending ? t('userLinks.switching') : t('userLinks.switchTo')}
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="outline" startIcon={<UserPlus size={14} />} onClick={() => { setRelinkUsername(row.username); setAddOpen(true); }}>
                      {t('userLinks.relink')}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AddLinkedAccountModal open={addOpen} onClose={() => setAddOpen(false)} initialUsername={relinkUsername} />
      <UnlinkModal row={unlinkRow} open={!!unlinkRow} onClose={() => setUnlinkRow(null)} groupCount={links.filter((l) => l.is_open).length} />
    </div>
  );
}

/**
 * Confirm + result of ending one of the user's own links (§4.5). Since mig 1797
 * linked accounts are one group and "unlink" makes the row's account leave the
 * whole group (DELIVERY 2026-11-27 user_link_group §3.1) — the confirm says so
 * whenever the group is bigger than this pair. `groupCount` = the open rows,
 * i.e. every account the leaving one is linked to.
 */
function UnlinkModal({ row, open, onClose, groupCount }: { row: MyUserLink | null; open: boolean; onClose: () => void; groupCount: number }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const last = useRef<MyUserLink | null>(null);
  if (row) last.current = row;
  const shown = row ?? last.current;
  const [view, setView] = useState<'form' | 'done'>('form');
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [result, setResult] = useState<UserLinkRemoveResult | null>(null);
  // Counted when the window opens: the list refetches after the unlink.
  const countRef = useRef(groupCount);
  if (row && view === 'form') countRef.current = groupCount;
  const count = countRef.current;

  const handleClose = () => {
    setErrorMessage('');
    setView('form');
    setResult(null);
    onClose();
  };

  const handleConfirm = async () => {
    if (!shown) return;
    setIsPending(true);
    setErrorMessage('');
    try {
      setResult(await apiClient.rpc<UserLinkRemoveResult>('user_link_remove', { p_link_id: shown.link_id }));
      setView('done');
      queryClient.invalidateQueries({ queryKey: MY_USER_LINKS_KEY });
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? translateApiError(err, t) : t('common.error'));
      // Gone already (ended from the other side): the list should say so.
      if (err instanceof ApiError && err.httpStatus === 404) {
        queryClient.invalidateQueries({ queryKey: MY_USER_LINKS_KEY });
      }
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="26rem" width="100%" ariaLabel={t('userLinks.unlinkTitle')}>
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t('userLinks.unlinkTitle')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>×</button>
        </div>
        {view === 'done' ? (
          <ActionDoneView
            headline={t('userLinks.unlinkDone')}
            contractCode={shown?.username ?? ''}
            detailRows={result && result.links_ended > 1 ? [
              { label: t('userLinks.leftGroup'), value: shown?.username ?? '' },
              { label: t('userLinks.linksEnded'), value: String(result.links_ended) },
            ] : undefined}
            onClose={handleClose}
          />
        ) : (
          <>
            <div className="modal-content">
              <p className="text-sm">
                {count > 1
                  ? t('userLinks.unlinkConfirmGroup', { username: shown?.username ?? '', count })
                  : t('userLinks.unlinkConfirm', { username: shown?.username ?? '' })}
              </p>
            </div>
            <ModalErrorBand message={errorMessage} onDismiss={() => setErrorMessage('')} />
            <div className="modal-footer">
              <Button type="button" variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
              <Button type="button" color="danger" disabled={isPending} onClick={handleConfirm}>
                {isPending ? t('common.loading') : t('userLinks.unlink')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
