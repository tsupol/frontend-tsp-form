// ============================================================================
// "Linked accounts" for ONE user, opened from the Users page row menu
// (IMPLEMENT 2026-11-27 user_link_switch §4.7 E).
//
// The backend decides everything: who may look (fn_user_links_list answers
// AUTH.AUTH.PERMISSION_DENIED → a "no permission" state here, not a page
// error), which pairs may be linked, which accounts are outside this admin's
// scope (other_visible:false — shown as such, still cut-able while open).
// The picker offers every active account this admin can see; no rule of our
// own filters it.
// ============================================================================

import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal, Button, Badge, TextArea, FormErrorMessage } from 'tsp-form';
import { Link2, Link2Off, ShieldOff } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { getRoleLabel } from '../../lib/roleLabel';
import { linkStatusText, workplaceLabel, type AdminUserLink, type UserLinkRemoveResult } from '../../lib/userLinks';
import { useAuth } from '../../contexts/AuthContext';
import { DateTime } from '../../components/DateTime';
import { LinkViaBadge } from '../../components/userLinks/LinkViaBadge';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { GrantUserPicker } from './GrantUserPicker';
import { grantUsersQuery, type GrantUser } from './permissionGrants';

export interface LinkTargetUser {
  id: number;
  username: string;
  role_code: string;
  company_name: string | null;
  branch_name: string | null;
}

interface LinksListResponse {
  user_id: number;
  links: AdminUserLink[];
}

const linksKey = (userId: number | null) => ['user-links-admin', userId] as const;

/** AUTH.AUTH.PERMISSION_DENIED with on=BOTH_ACCOUNTS names what was missing. */
function adminLinkError(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError && err.code === 'AUTH.AUTH.PERMISSION_DENIED' && err.messageParams?.on === 'BOTH_ACCOUNTS') {
    return t('userLinks.admin.deniedBothAccounts');
  }
  return err instanceof ApiError ? translateApiError(err, t) : t('common.error');
}

export function UserLinksAdminModal({ user: userProp, open, onClose }: {
  user: LinkTargetUser | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { isReadOnlyViewer } = useAuth();
  // The users list clears its row on close; keep showing it while the window fades.
  const last = useRef(userProp);
  if (userProp) last.current = userProp;
  const user = userProp ?? last.current;
  const [addOpen, setAddOpen] = useState(false);
  const [cutRow, setCutRow] = useState<AdminUserLink | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: linksKey(user?.id ?? null),
    queryFn: () => apiClient.rpc<LinksListResponse>('fn_user_links_list', { p_user_id: user!.id }),
    enabled: open && !!user,
    retry: false,
    staleTime: 0,
  });
  const denied = error instanceof ApiError && (error.code === 'AUTH.AUTH.PERMISSION_DENIED' || error.httpStatus === 403);
  const links = data?.links ?? [];

  // Names for "linked by": only from the list this page can already see.
  const { data: allUsers = [] } = useQuery({ ...grantUsersQuery, enabled: open && !denied });
  const nameById = useMemo(() => new Map(allUsers.map((u) => [u.id, u.username])), [allUsers]);
  const canWrite = !isReadOnlyViewer && !denied;

  return (
    <>
      <Modal open={open} onClose={onClose} maxWidth="36rem" width="100%" ariaLabel={t('userLinks.admin.title')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('userLinks.admin.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>&times;</button>
        </div>

        <div className="modal-content min-w-0">
          <div className="flex flex-col gap-4 min-w-0">
            <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
              <div className="font-medium text-sm">{user?.username ?? '—'}</div>
              <div className="text-xs text-subtle">
                {[user ? getRoleLabel(t, user.role_code) : null, user?.company_name, user?.branch_name].filter(Boolean).join(' · ')}
              </div>
            </div>

            {denied ? (
              <div className="alert alert-warning" data-testid="user-links-denied">
                <ShieldOff size={18} />
                <div>
                  <div className="alert-title">{t('userLinks.admin.deniedTitle')}</div>
                  <div className="alert-description mt-0.5">{t('userLinks.admin.deniedHint')}</div>
                </div>
              </div>
            ) : error ? (
              <div className="alert alert-danger">
                <ShieldOff size={18} />
                <div><div className="alert-description">{translateApiError(error, t)}</div></div>
              </div>
            ) : isLoading ? (
              <div className="text-sm text-subtle">{t('common.loading')}</div>
            ) : links.length === 0 ? (
              <div className="text-sm text-subtle">{t('userLinks.admin.empty')}</div>
            ) : (
              <div className="flex flex-col divide-y divide-line border-y border-line">
                {links.map((row) => {
                  const reason = linkStatusText(row, t);
                  const where = workplaceLabel(row);
                  const linkedBy = row.linked_by_user_id != null ? nameById.get(row.linked_by_user_id) : undefined;
                  return (
                    <div key={row.link_id} className="py-3 flex items-start gap-3 min-w-0" data-testid="admin-link-row">
                      <div className="flex-1 min-w-0">
                        {row.other_visible ? (
                          <>
                            <div className="font-medium text-sm truncate">{row.username}</div>
                            <div className="text-xs text-subtle">
                              {[row.role_code ? getRoleLabel(t, row.role_code) : null, where].filter(Boolean).join(' · ')}
                            </div>
                          </>
                        ) : (
                          <div className="font-medium text-sm text-subtle italic">{t('userLinks.admin.outOfScope')}</div>
                        )}
                        {reason && <div className="text-xs text-warning-fg mt-0.5">{reason}</div>}
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-subtler mt-1">
                          <LinkViaBadge via={row.linked_via} />
                          {linkedBy && <span>{linkedBy}</span>}
                          {linkedBy && <span>·</span>}
                          <DateTime value={row.linked_at} showTime={true} />
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <Badge size="sm" color={row.is_open ? (row.blocked_reason ? 'warning' : 'success') : 'danger'}>
                          {row.is_open
                            ? (row.blocked_reason ? t('userLinks.status.blocked') : t('userLinks.status.open'))
                            : t('userLinks.status.ended')}
                        </Badge>
                        {row.is_open && canWrite && (
                          <Button size="sm" variant="ghost" color="danger" startIcon={<Link2Off size={14} />} onClick={() => setCutRow(row)}>
                            {/* Out of scope: the backend makes this user the one who leaves (mig 1797). */}
                            {row.other_visible ? t('userLinks.admin.cut') : t('userLinks.admin.leaveSelf', { a: user?.username ?? '' })}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
          {canWrite && !isLoading && (
            <Button color="primary" startIcon={<Link2 size={16} />} onClick={() => setAddOpen(true)}>
              {t('userLinks.admin.add')}
            </Button>
          )}
        </div>
      </Modal>

      <AdminLinkAddModal
        user={user}
        candidates={allUsers}
        open={addOpen}
        onClose={() => setAddOpen(false)}
      />
      <AdminLinkCutModal
        user={user}
        row={cutRow}
        open={!!cutRow}
        onClose={() => setCutRow(null)}
        groupCount={links.filter((l) => l.is_open).length}
      />
    </>
  );
}

/** "Link for them": pick the other account, give the reason (required). */
function AdminLinkAddModal({ user, candidates, open, onClose }: {
  user: LinkTargetUser | null;
  candidates: GrantUser[];
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [picked, setPicked] = useState<GrantUser | null>(null);
  const [note, setNote] = useState('');
  const [noteMissing, setNoteMissing] = useState(false);
  const [pickMissing, setPickMissing] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  // Every active account this admin can see, except the row's own.
  const offered = useMemo(
    () => candidates.filter((u) => u.is_active && u.id !== user?.id),
    [candidates, user?.id],
  );
  const dirty = view === 'form' && (!!picked || note.trim() !== '');

  const forceClose = () => {
    setView('form');
    setPicked(null);
    setNote('');
    setNoteMissing(false);
    setPickMissing(false);
    setErrorMessage('');
    setConfirmCloseOpen(false);
    onClose();
  };
  const handleClose = () => {
    if (dirty) { setConfirmCloseOpen(true); return; }
    forceClose();
  };

  const handleSubmit = async () => {
    if (!user) return;
    const missingPick = !picked;
    const missingNote = note.trim() === '';
    setPickMissing(missingPick);
    setNoteMissing(missingNote);
    if (missingPick || missingNote) return;
    setIsPending(true);
    setErrorMessage('');
    try {
      await apiClient.rpc('user_link_add_by_admin', {
        p_user_id_a: user.id,
        p_user_id_b: picked!.id,
        p_note: note.trim(),
      });
      setView('done');
      queryClient.invalidateQueries({ queryKey: linksKey(user.id) });
      queryClient.invalidateQueries({ queryKey: linksKey(picked!.id) });
    } catch (err) {
      setErrorMessage(adminLinkError(err, t));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('userLinks.admin.add')}>
        <div className="flex flex-col overflow-hidden">
          <div className="modal-header">
            <h2 className="modal-title">{t('userLinks.admin.add')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
          </div>
          {view === 'done' ? (
            <ActionDoneView
              headline={t('userLinks.admin.addDone')}
              contractCode={`${user?.username ?? ''} ↔ ${picked?.username ?? ''}`}
              onClose={forceClose}
            />
          ) : (
            <>
              <div className="modal-content min-w-0">
                <div className="form-grid">
                  <p className="text-sm text-subtle">{t('userLinks.admin.addIntro', { username: user?.username ?? '' })}</p>
                  <div className="flex flex-col">
                    <label className="form-label">{t('userLinks.admin.pickAccount')}</label>
                    <GrantUserPicker candidates={offered} value={picked} onChange={(u) => { setPicked(u); setPickMissing(false); }} />
                    {pickMissing && <FormErrorMessage error={{ message: t('userLinks.admin.pickRequired') }} />}
                  </div>
                  <div className="flex flex-col">
                    <label className="form-label" htmlFor="ula-note">{t('userLinks.admin.note')}</label>
                    <TextArea
                      id="ula-note"
                      rows={3}
                      className="w-full"
                      value={note}
                      error={noteMissing}
                      onChange={(e) => { setNote(e.target.value); setNoteMissing(false); }}
                      placeholder={t('userLinks.admin.notePlaceholder')}
                    />
                    {noteMissing && <FormErrorMessage error={{ message: t('userLinks.admin.noteRequired') }} />}
                  </div>
                </div>
              </div>
              <ModalErrorBand message={errorMessage} onDismiss={() => setErrorMessage('')} />
              <div className="modal-footer">
                <Button type="button" variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
                <Button type="button" color="primary" disabled={isPending} onClick={handleSubmit}>
                  {isPending ? t('common.loading') : t('userLinks.admin.addSubmit')}
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal open={confirmCloseOpen} onClose={() => setConfirmCloseOpen(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmCloseOpen(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}

/**
 * "Cut" one link (user_link_remove), with an optional note. Since mig 1797 a
 * cut makes one account leave the whole group of linked accounts (DELIVERY
 * 2026-11-27 user_link_group §3.2): the row's account, named with
 * `p_leave_user_id` so the backend does not pick "whoever joined later". A row
 * outside this admin's scope has no user_id — then this user is the one who
 * leaves, and the window says so. `groupCount` = this user's open rows, i.e.
 * every account the leaving one is linked to.
 */
function AdminLinkCutModal({ user, row: rowProp, open, onClose, groupCount }: {
  user: LinkTargetUser | null;
  row: AdminUserLink | null;
  open: boolean;
  onClose: () => void;
  groupCount: number;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const last = useRef(rowProp);
  if (rowProp) last.current = rowProp;
  const row = rowProp ?? last.current;
  const [view, setView] = useState<'form' | 'done'>('form');
  const [note, setNote] = useState('');
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [result, setResult] = useState<UserLinkRemoveResult | null>(null);
  // Counted when the window opens: the list refetches after the cut.
  const countRef = useRef(groupCount);
  if (rowProp && view === 'form') countRef.current = groupCount;
  const count = countRef.current;

  const other = row?.other_visible ? (row.username ?? '') : t('userLinks.admin.outOfScope');
  const leaveUserId = row?.other_visible ? row.user_id : null;
  const leftName = (id: number | undefined) =>
    id == null ? '' : id === user?.id ? (user?.username ?? '') : id === row?.user_id ? (row?.username ?? '') : `#${id}`;

  const handleClose = () => {
    setView('form');
    setNote('');
    setErrorMessage('');
    setResult(null);
    onClose();
  };

  const handleConfirm = async () => {
    if (!row || !user) return;
    setIsPending(true);
    setErrorMessage('');
    try {
      setResult(await apiClient.rpc<UserLinkRemoveResult>('user_link_remove', {
        p_link_id: row.link_id,
        ...(leaveUserId != null ? { p_leave_user_id: leaveUserId } : {}),
        ...(note.trim() ? { p_note: note.trim() } : {}),
      }));
      setView('done');
      queryClient.invalidateQueries({ queryKey: linksKey(user.id) });
    } catch (err) {
      setErrorMessage(adminLinkError(err, t));
      if (err instanceof ApiError && err.httpStatus === 404) {
        queryClient.invalidateQueries({ queryKey: linksKey(user.id) });
      }
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="26rem" width="100%" ariaLabel={t('userLinks.admin.cutTitle')}>
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t('userLinks.admin.cutTitle')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>
        {view === 'done' ? (
          <ActionDoneView
            headline={t('userLinks.admin.cutDone')}
            contractCode={`${user?.username ?? ''} ↔ ${other}`}
            detailRows={result ? [
              { label: t('userLinks.leftGroup'), value: leftName(result.left_user_id), emphasis: true },
              { label: t('userLinks.linksEnded'), value: String(result.links_ended) },
            ] : undefined}
            onClose={handleClose}
          />
        ) : (
          <>
            <div className="modal-content">
              <div className="form-grid pb-0">
                <p className="text-sm">
                  {!row?.other_visible
                    ? t('userLinks.admin.cutConfirmSelfLeaves', { a: user?.username ?? '', count })
                    : count > 1
                      ? t('userLinks.admin.cutConfirmGroup', { a: user?.username ?? '', b: other, count })
                      : t('userLinks.admin.cutConfirm', { a: user?.username ?? '', b: other })}
                </p>
                <div className="flex flex-col">
                  <label className="form-label" htmlFor="ulc-note">{t('userLinks.admin.noteOptional')}</label>
                  <TextArea id="ulc-note" rows={2} className="w-full" value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
              </div>
            </div>
            <ModalErrorBand message={errorMessage} onDismiss={() => setErrorMessage('')} />
            <div className="modal-footer">
              <Button type="button" variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
              <Button type="button" color="danger" disabled={isPending} onClick={handleConfirm}>
                {isPending ? t('common.loading') : t('userLinks.admin.cut')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
