// A link inside a modal opens in a new tab, always (Ton 2026-12-16): following it in
// the same tab leaves the modal, and Back does not bring the modal (or what was typed
// in it) back. Pass as the `ref` of a <Link>/<a>; outside a modal it does nothing,
// so one component can sit in both a page and a modal.
export function modalLinkTargetRef(el: HTMLAnchorElement | null) {
  if (el && el.closest('.modal-panel')) {
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
  }
}
