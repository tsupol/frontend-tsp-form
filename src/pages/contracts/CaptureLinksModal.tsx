// Every photo link / QR opened for a contract (v_contract_capture_links, mig
// 1959) — work order 2026-12-12 §4. Read only. Opens on the links sent to the
// customer; a checkbox adds the staff album QRs. A link that closed with no
// photo stays in the list: credit staff want to see the customer didn't take any.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, IconText, LabeledCheckbox, Modal } from 'tsp-form';
import { QrCode, Smartphone } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { formatRelativeAgo } from '../../lib/format';
import { translateApiError } from '../../lib/apiErrors';
import { useContractCaptureLinks } from './captureEvidence';

export function CaptureLinksModal({ open, onClose, contractId, contractCode }: {
  open: boolean;
  onClose: () => void;
  contractId: number;
  contractCode: string | null;
}) {
  const { t, i18n } = useTranslation();
  const [showStaff, setShowStaff] = useState(false);
  const { data, isLoading, error } = useContractCaptureLinks(contractId, open);
  const all = data ?? [];
  // A staff album QR carries customer_link null, not false.
  const rows = showStaff ? all : all.filter(l => l.customer_link === true);
  const staffCount = all.length - all.filter(l => l.customer_link === true).length;

  return (
    <Modal open={open} onClose={onClose} maxWidth="34rem" width="100%" ariaLabel={t('captureLinks.title')}>
      <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
        <div className="modal-header">
          <h2 className="modal-title">{t('captureLinks.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>×</button>
        </div>
        <div className="modal-content min-w-0">
          <div className="flex items-center justify-between gap-3 mb-2 flex-wrap">
            {contractCode && <span className="text-sm font-semibold">{contractCode}</span>}
            {staffCount > 0 && (
              <LabeledCheckbox
                label={t('captureLinks.showStaff', { count: staffCount })}
                checked={showStaff}
                onChange={e => setShowStaff(e.target.checked)}
                data-testid="capture-links-show-staff"
              />
            )}
          </div>
          {isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map(i => <div key={i} className="h-16 rounded-md bg-surface-soft animate-pulse" />)}
            </div>
          ) : error ? (
            <div className="alert alert-danger"><div className="alert-description text-xs">{translateApiError(error, t)}</div></div>
          ) : rows.length === 0 ? (
            <div className="text-sm text-subtle">{showStaff ? t('captureLinks.emptyAll') : t('captureLinks.empty')}</div>
          ) : (
            <ol className="flex flex-col" data-testid="capture-links-list">
              {rows.map(l => {
                // Only a customer link that closed empty means anything: the
                // customer didn't take the photos. A staff album QR is minted on
                // every open of the manage window, so an unused one is normal.
                const noPhoto = l.customer_link === true && !l.is_open && l.upload_count === 0;
                const role = l.requested_by_role
                  ? t(`role.${l.requested_by_role}`, { defaultValue: l.requested_by_role })
                  : null;
                return (
                  <li key={l.session_id} className="py-2.5 border-b border-line last:border-b-0 text-sm" data-testid="capture-link-row">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex flex-col gap-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          {/* is_open, never status: status stays ACTIVE after expiry. */}
                          <Badge size="sm" color={l.is_open ? 'success' : 'default'}>
                            {l.is_open ? t('captureLinks.open') : t('captureLinks.closed')}
                          </Badge>
                          {/* Same phone icon as the "send link for customer photos" button;
                              a QR icon for the staff album QR — the two read apart at a glance. */}
                          <IconText
                            // The customer link is what credit staff look for — it
                            // takes the colour; the staff QR stays muted.
                            className={`text-xs font-medium ${l.customer_link ? 'text-info-fg' : 'text-subtle'}`}
                            startIcon={l.customer_link ? <Smartphone /> : <QrCode />}
                            data-testid="capture-link-kind"
                          >
                            {l.customer_link ? t('captureLinks.kindCustomer') : t('captureLinks.kindStaff')}
                          </IconText>
                        </div>
                        <div className="text-xs text-subtle">
                          {t('captureLinks.issuedBy', { name: l.requested_by_username ?? '—' })}
                          {role && ` · ${role}`}
                        </div>
                        <div className="text-xs">
                          <span className={noPhoto ? 'text-warning-fg font-medium' : undefined}>
                            {noPhoto
                              ? t('captureLinks.noPhoto', { max: l.max_uploads })
                              : t('captureLinks.received', { count: l.upload_count, max: l.max_uploads })}
                          </span>
                          {l.last_upload_at && (
                            <span className="text-subtle"> · {t('captureLinks.lastAt')} <DateTime value={l.last_upload_at} /></span>
                          )}
                        </div>
                        <div className="text-xs text-subtle">
                          {t('captureLinks.expiresAt')} <DateTime value={l.expires_at} />
                        </div>
                      </div>
                      <div className="text-xs text-subtle shrink-0 tabular-nums text-right">
                        <DateTime value={l.requested_at} />
                        <div>{formatRelativeAgo(l.requested_at, i18n.language).rel}</div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
        <div className="modal-footer">
          <Button variant="ghost" size="sm" onClick={onClose}>{t('common.close')}</Button>
        </div>
      </div>
    </Modal>
  );
}
