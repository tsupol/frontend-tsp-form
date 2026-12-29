// The window behind the buttons of SlipMoneySection (work order 2110 §4): search the
// notices a shop phone relayed, tie one to this slip, move one here from another slip, or
// untie the one it has.
//
// Rows come in the database's order, nearest first, and are never re-sorted. Nothing is
// ticked in advance: which one is this slip's money is the reviewer's call, with the same
// slip-vs-notice table as the card. A different amount can still be tied (the database
// allows it) and the done step says the two differ.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Badge, Button, LabeledCheckbox, Modal, TextArea } from 'tsp-form';
import { AlertTriangle, ArrowRightLeft, Link2, Unlink } from 'lucide-react';
import { ActionDoneView } from '../pages/contracts/ActionDoneView';
import { DateTime } from './DateTime';
import { EntityCodeLink } from './EntityCodeLink';
import { ModalErrorBand } from './ModalErrorBand';
import { ModalSubjectTitle } from './ModalSubjectTitle';
import { PickList, PickRow } from './PickRow';
import { SearchInput } from './SearchInput';
import { NoticeText, SlipMoneyChecks } from './SlipMoneyChecks';
import type { SlipMoneyAction } from './SlipMoneySection';
import { ApiError } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { linkSms, linkedToFromError, unlinkSms, type SmsLinkResult } from '../lib/smsLink';
import {
  DEFAULT_SLIP_MONEY_FILTERS, SLIP_PAYMENT_TABLE, slipMoneyAmount, slipPagePath, useSlipMoneyInvalidate, useSlipMoneySearch, useSlipStatus,
  type SlipMoneyFilters, type SlipMoneyNotice, type SlipMoneyRow, type SlipMoneySearchRow,
} from '../lib/slipMoney';

type View = 'search' | 'link' | 'move' | 'unlink' | 'done';
type Done =
  | { kind: 'linked'; result: SmsLinkResult; notice: SlipMoneyNotice; movedFrom: MoveFrom | null }
  | { kind: 'unlinked' };

/** The document the notice is on now. */
interface MoveFrom { doc_code?: string | null; payment_table?: string; payment_id?: number }

interface Slip { id: number; code_display: string | null; status: string }

export function SlipMoneyModal({ action, slip: slipProp, money: moneyProp, onClose }: {
  /** null = closed. */
  action: SlipMoneyAction | null;
  slip: Slip | null;
  money: SlipMoneyRow | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const invalidate = useSlipMoneyInvalidate();
  const open = action != null && slipProp != null;

  // What the window was opened on, kept while it is open and while it fades: tying a
  // notice refreshes the card behind it, and closing clears the action.
  const opened = useRef<{ action: SlipMoneyAction; slip: Slip; money: SlipMoneyRow | null } | null>(null);
  if (open && opened.current?.action !== action) opened.current = { action, slip: slipProp, money: moneyProp };
  const slip = opened.current?.slip ?? null;
  const money = opened.current?.money ?? null;
  const kind = opened.current?.action.kind ?? 'search';
  const name = money?.confirm_name ?? '';

  const [view, setView] = useState<View>('search');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<SlipMoneyFilters>(DEFAULT_SLIP_MONEY_FILTERS);
  const [pickedId, setPickedId] = useState<number | null>(null);
  // The notice being tied: the one the card's button named, or the picked row.
  const [notice, setNotice] = useState<SlipMoneyNotice | null>(null);
  const [moveFrom, setMoveFrom] = useState<MoveFrom | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (!action) return;
    setView(action.kind);
    setSearch('');
    // A notice that is on another slip is what a USED slip is looking for.
    setFilters({ ...DEFAULT_SLIP_MONEY_FILTERS, unlinkedOnly: moneyProp?.result !== 'USED' });
    setPickedId(null);
    setNotice(action.kind === 'search' ? null : action.notice);
    setMoveFrom(null);
    setReason('');
    setBusy(false);
    setError('');
    setDone(null);
    setConfirmClose(false);
    // Only when the window opens: the card behind it may refresh meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  const searchOn = open && kind === 'search' && view !== 'done';
  const { data: found, isFetching, isLoading, error: searchError } = useSlipMoneySearch(slip?.id ?? null, filters, searchOn);
  const rows = found?.rows ?? [];
  // A pick the new filters dropped from the list is no pick at all.
  const picked = rows.find(r => r.sms_message_id === pickedId) ?? null;

  const dirty = view !== 'done' && ((kind === 'search' && picked != null) || !!reason.trim());
  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (busy) return;
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  /** Someone changed the pair meanwhile: read both again, and say what happened. */
  const showError = (err: unknown) => {
    const code = err instanceof ApiError ? err.code : undefined;
    const gone = code === 'CORE.CONFLICT.PAYMENT_ALREADY_LINKED' ? 'slipMoney.errSlipHasNotice'
      : code === 'CORE.NOT_FOUND.SMS_LINK' ? 'slipMoney.errLinkGone'
        : code === 'CORE.NOT_FOUND.SMS_MESSAGE' ? 'slipMoney.errNoticeGone'
          : null;
    if (gone) invalidate();
    setError(gone ? t(gone) : translateApiError(err, t));
  };

  const askMove = (target: SlipMoneyNotice, from: MoveFrom) => {
    setNotice(target);
    setMoveFrom(from);
    setView('move');
  };

  const doLink = async (target: SlipMoneyNotice, move: boolean) => {
    if (!slip) return;
    setBusy(true);
    setError('');
    try {
      const result = await linkSms({
        smsMessageId: target.sms_message_id, paymentTable: SLIP_PAYMENT_TABLE, paymentId: slip.id, move,
      });
      setDone({ kind: 'linked', result, notice: target, movedFrom: move ? moveFrom : null });
      setView('done');
      invalidate();
    } catch (err) {
      const onOther = linkedToFromError(err);
      if (onOther && !move) askMove(target, onOther);
      else showError(err);
    } finally {
      setBusy(false);
    }
  };

  const submitPicked = (row: SlipMoneySearchRow) => {
    setError('');
    if (row.linked_to) askMove(row, row.linked_to);
    else void doLink(row, false);
  };

  const submitUnlink = async () => {
    if (action?.kind !== 'unlink') return;
    setBusy(true);
    setError('');
    try {
      await unlinkSms(action.notice.link_id, reason);
      setDone({ kind: 'unlinked' });
      setView('done');
      invalidate();
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    setError('');
    setMoveFrom(null);
    if (kind === 'search') { setNotice(null); setView('search'); } else setView('link');
  };

  const title = kind === 'unlink' ? t('slipMoney.unlinkTitle')
    : view === 'move' || (done?.kind === 'linked' && done.movedFrom) ? t('slipMoney.moveTitle')
      : kind === 'link' ? t('slipMoney.linkTitle')
        : t('slipMoney.searchTitle', { name });

  // What is still narrowing an empty search.
  const widen = [
    filters.days < 31 ? t('slipMoney.widenDays') : '',
    filters.unlinkedOnly ? t('slipMoney.widenLinked') : '',
    filters.allAccounts ? '' : t('slipMoney.widenPhones'),
  ].filter(Boolean);

  const read = money?.slip;
  const lit = (node: ReactNode) => <span className="text-fg tabular-nums">{node}</span>;
  const subject = (
    <ModalSubjectTitle
      title={title}
      code={slip?.code_display}
      to={slip?.code_display ? slipPagePath(slip.id, slip.code_display, slip.status) : null}
    >
      {/* What to look for, in view while the rows scroll. */}
      {kind === 'search' && view === 'search' && read && (
        <>
          {read.read_amount != null && <span>{t('slipMoney.key_AMOUNT')} {lit(slipMoneyAmount(read.read_amount))}</span>}
          {read.read_transfer_at && <span>{t('slipMoney.key_TIME')} {lit(<DateTime value={read.read_transfer_at} showTime />)}</span>}
          {read.read_sender_name && <span>{t('slipMoney.key_NAME')} {lit(read.read_sender_name)}</span>}
        </>
      )}
    </ModalSubjectTitle>
  );

  const noticeBody = notice && (
    <>
      <SlipMoneyChecks checks={notice.checks} confirmName={name} />
      <NoticeText text={notice.sms_text} />
    </>
  );

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="42rem" width="100%" ariaLabel={title}>
        <div className="modal-header items-start">
          {subject}
          <button type="button" className="modal-close-btn shrink-0" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>

        {view === 'done' && done ? (
          done.kind === 'unlinked' ? (
            <ActionDoneView
              headline={t('slipMoney.unlinkedDone')}
              contractCode={slip?.code_display ?? ''}
              extras={<p className="text-sm text-center m-0">{t('slipMoney.unlinkedNext')}</p>}
              onClose={forceClose}
            />
          ) : (
            <ActionDoneView
              headline={done.movedFrom ? t('slipMoney.movedDone') : t('slipMoney.linkedDone')}
              contractCode={slip?.code_display ?? ''}
              tone={done.result.amount_matches ? 'success' : 'warning'}
              detailRows={[
                ...(done.movedFrom
                  ? [{ label: t('slipMoney.movedFrom'), value: <MoveFromCode from={done.movedFrom} /> }]
                  : []),
                // `already` (the pair was tied before this press) comes back without the figures.
                ...(done.result.line_amount != null
                  ? [{ label: t('slipMoney.slipAmount'), value: slipMoneyAmount(done.result.line_amount) }]
                  : []),
                ...(done.result.sms_amount != null
                  ? [{ label: t('slipMoney.noticeAmount'), value: slipMoneyAmount(done.result.sms_amount) }]
                  : []),
              ]}
              extras={(
                <div className="flex flex-col gap-3">
                  {!done.result.amount_matches && (
                    <div className="alert alert-warning">
                      <AlertTriangle size={16} />
                      <div className="alert-description text-sm">{t('slipMoney.amountsDiffer')}</div>
                    </div>
                  )}
                  <NoticeText text={done.notice.sms_text} />
                </div>
              )}
              onClose={forceClose}
            />
          )
        ) : view === 'unlink' ? (
          <>
            <div className="modal-content flex flex-col gap-3 min-w-0">
              {noticeBody}
              <p className="text-sm m-0">{t('slipMoney.unlinkBody')}</p>
              <div className="form-grid pb-0">
                <div className="flex flex-col">
                  <label className="form-label" htmlFor="slip-money-reason">{t('slipMoney.unlinkReason')}</label>
                  <TextArea
                    id="slip-money-reason" className="w-full" rows={2}
                    value={reason} onChange={e => setReason(e.target.value)}
                  />
                </div>
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
              <Button
                color="danger" startIcon={<Unlink />} disabled={busy}
                onClick={() => { void submitUnlink(); }}
                data-testid="slip-money-unlink-submit"
              >
                {t('slipMoney.unlink')}
              </Button>
            </div>
          </>
        ) : view === 'link' || view === 'move' ? (
          <>
            <div className="modal-content flex flex-col gap-3 min-w-0">
              {view === 'move' && (
                <div className="alert alert-warning" data-testid="slip-money-move-from">
                  <ArrowRightLeft size={16} />
                  <div className="min-w-0">
                    <div className="alert-title text-sm">
                      <Trans i18nKey="slipMoney.moveFrom" components={{ doc: <MoveFromCode from={moveFrom} /> }} />
                    </div>
                    <div className="alert-description text-xs">{t('slipMoney.moveHint')}</div>
                  </div>
                </div>
              )}
              {noticeBody}
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={view === 'move' ? back : handleClose} disabled={busy}>
                {view === 'move' ? t('common.back') : t('common.cancel')}
              </Button>
              <Button
                color="primary"
                startIcon={view === 'move' ? <ArrowRightLeft /> : <Link2 />}
                onClick={() => { if (notice) void doLink(notice, view === 'move'); }}
                disabled={busy || !notice}
                data-testid="slip-money-confirm"
              >
                {view === 'move' ? t('slipMoney.moveHere') : t('slipMoney.linkThis')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="modal-content flex flex-col gap-3 min-w-0">
              <SearchInput
                value={search}
                onChange={setSearch}
                onDebouncedChange={query => setFilters(f => (f.query === query ? f : { ...f, query }))}
                placeholder={t('slipMoney.searchPlaceholder')}
                className="w-full"
              />
              <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
                <div className="btn-group">
                  {([1, 7, 31] as const).map(d => (
                    <Button
                      key={d}
                      size="sm"
                      variant={filters.days === d ? 'solid' : 'outline'}
                      color={filters.days === d ? 'primary' : 'default'}
                      onClick={() => setFilters(f => ({ ...f, days: d }))}
                    >
                      {t('slipMoney.days', { count: d })}
                    </Button>
                  ))}
                </div>
                <LabeledCheckbox
                  label={t('slipMoney.unlinkedOnly')}
                  checked={filters.unlinkedOnly}
                  onChange={e => { const on = e.target.checked; setFilters(f => ({ ...f, unlinkedOnly: on })); }}
                />
                <LabeledCheckbox
                  label={t('slipMoney.allAccounts')}
                  checked={filters.allAccounts}
                  onChange={e => { const on = e.target.checked; setFilters(f => ({ ...f, allAccounts: on })); }}
                />
              </div>
              {found && (
                <div className="text-xs text-subtle">
                  <Trans
                    i18nKey="slipMoney.window"
                    components={{
                      from: <DateTime className="text-fg" value={found.window.from} showTime={false} />,
                      to: <DateTime className="text-fg" value={found.window.to} showTime={false} />,
                    }}
                  />
                </div>
              )}
              {searchError ? (
                <div className="alert alert-danger"><span>{translateApiError(searchError, t)}</span></div>
              ) : isLoading ? (
                <div className="text-sm text-subtle py-6 text-center">{t('common.loading')}</div>
              ) : rows.length === 0 ? (
                <div className="py-6 text-center text-sm" data-testid="slip-money-none">
                  <div>{t('slipMoney.noneInRange', { name })}</div>
                  {widen.length > 0 && <div className="text-xs text-subtle mt-1">{t('slipMoney.noneTry', { ways: widen.join(' · ') })}</div>}
                  {found?.phone_last_message_at && (
                    <div className="text-xs text-subtle mt-1">
                      <Trans
                        i18nKey="slipMoney.lastMessage"
                        components={{ at: <DateTime className="text-fg" value={found.phone_last_message_at} showTime /> }}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className={`flex flex-col gap-2 transition-opacity ${isFetching ? 'opacity-60' : ''}`}>
                  <PickList label={title} testId="slip-money-results">
                    {rows.map(r => (
                      <PickRow
                        key={r.sms_message_id}
                        selected={r.sms_message_id === picked?.sms_message_id}
                        disabled={r.linked_to?.is_this_slip === true}
                        onPick={() => { setPickedId(r.sms_message_id); setError(''); }}
                        testId="slip-money-result"
                      >
                        <div className="flex items-center gap-x-2 gap-y-1 flex-wrap text-xs">
                          <DateTime value={r.received_at} showTime />
                          {r.source_label && <span className="text-subtle">{r.source_label}</span>}
                          {r.linked_to && (
                            <Badge size="xs" color="warning" startIcon={<Link2 />}>
                              {r.linked_to.is_this_slip ? t('slipMoney.onThisSlip') : t('slipMoney.linkedTo', { doc: r.linked_to.doc_code ?? '—' })}
                            </Badge>
                          )}
                        </div>
                        <SlipMoneyChecks checks={r.checks} confirmName={r.confirm_name} />
                        <NoticeText text={r.sms_text} />
                      </PickRow>
                    ))}
                  </PickList>
                  {found && found.total > rows.length && (
                    <div className="text-xs text-center" data-testid="slip-money-more">
                      {t('slipMoney.moreThanShown', { shown: rows.length, total: found.total })}
                    </div>
                  )}
                </div>
              )}
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                startIcon={picked?.linked_to ? <ArrowRightLeft /> : <Link2 />}
                onClick={() => { if (picked) submitPicked(picked); }}
                disabled={busy || !picked || picked.linked_to?.is_this_slip === true}
                data-testid="slip-money-submit"
              >
                {picked?.linked_to ? t('slipMoney.moveHere') : t('slipMoney.linkThis')}
              </Button>
            </div>
          </>
        )}
      </Modal>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%" ariaLabel={t('common.unsavedChanges')}>
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}

/** Its code: a link when it is a slip, so the reviewer can look at it before taking its notice. */
function MoveFromCode({ from }: { from: MoveFrom | null }) {
  const slipId = from?.payment_table === SLIP_PAYMENT_TABLE ? from.payment_id ?? null : null;
  const status = useSlipStatus(slipId);
  return (
    <EntityCodeLink
      code={from?.doc_code}
      to={slipId != null && from?.doc_code ? slipPagePath(slipId, from.doc_code, status) : null}
    />
  );
}
