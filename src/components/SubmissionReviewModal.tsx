import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from 'tsp-form';
import { useSubmissionReview, type SubmissionReviewProps, type SubmissionRow } from './SubmissionReviewPanel';

/**
 * The slip review panel in a wide modal — for places that open one slip over
 * their own content (the contract chat). The slip page shows the same panel in
 * its detail column instead.
 *
 * A modal, not a side drawer (Ton 2026-12-14): the drawer blurred the page
 * behind it anyway, so it gave no context, and at 351px its cards stacked in one
 * column. ~960px lets the panel lay its cards in two columns and scroll less.
 * The panel brings its own header, scrolling body and action footer, so the
 * modal holds it as is instead of modal-header / modal-content / modal-footer.
 */
export function SubmissionReviewModal({
  row, open, onClose, onSuccess, onChanged, onStale,
}: Pick<SubmissionReviewProps, 'onSuccess' | 'onChanged' | 'onStale'> & {
  row: SubmissionRow | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // The host clears `row` in the same handler that closes — keep showing the
  // last slip while the modal fades out instead of blanking it.
  const lastRow = useRef(row);
  if (row) lastRow.current = row;
  const shown = row ?? lastRow.current;

  // Overlays (confirm boxes, zoom) render beside the Modal, never inside it:
  // the Modal unmounts its content once closed, which would cut a box off mid-exit.
  const { panel, overlays, guardNote } = useSubmissionReview({
    row: shown,
    active: open,
    onSuccess,
    onStale, onChanged,
    onNavigate: onClose,
    linkCode: true,
    headerEnd: (
      <button type="button" className="modal-close-btn" onClick={() => close()} aria-label={t('common.close')}>&times;</button>
    ),
  });

  // Every way out (×, backdrop, Esc) goes through here: a typed, unsaved staff
  // note is asked about before the modal closes.
  function close() { guardNote(onClose); }

  return (
    <>
      <Modal open={open} onClose={close} width="100%" maxWidth="60rem" ariaLabel={t('paymentSubmissions.review')}>
        {/* The modal grows with the slip up to 90vh; past that the panel's own
            body scrolls and its action footer stays in view. */}
        <div className="flex-1 min-h-0 min-w-0 flex flex-col">{panel}</div>
      </Modal>
      {overlays}
    </>
  );
}
