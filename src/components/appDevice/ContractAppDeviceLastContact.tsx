// WO 2053 §2: "เครื่องในสัญญาติดต่อล่าสุด" in the contract's device card, from
// fn_contract_app_device: when the contract's own phone last talked to us through the
// NNF App, and who was signed in.
//
// - read once when the card opens, never polled (the value changes at most every 10 minutes).
// - enabled:false (the company's switch is off), or any error (401/403/404): draw nothing,
//   no alert. The line is extra information; a refusal says nothing staff can act on.
// - last_contact null: "ยังไม่มีข้อมูล" only. Never "lost" or "can't be reached":
//   an old app or a phone not stamped yet gives the same null.

import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiClient } from '../../lib/api';
import { DateTime } from '../DateTime';

interface AppDeviceInfo {
  enabled: boolean;
  phone_stamped: boolean;
  last_contact: {
    at: string;
    asset_code: string | null;
    customer_id: number | null;
    customer_name: string | null;
    customer_role: string | null;
  } | null;
}

export function ContractAppDeviceLastContact({ contractId, className }: { contractId: number; className?: string }) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['contract-app-device', contractId],
    queryFn: () => apiClient.rpc<AppDeviceInfo>('fn_contract_app_device', { p_contract_id: contractId }),
    retry: false,
    staleTime: 10 * 60 * 1000,
  });
  if (!data?.enabled) return null;
  const c = data.last_contact;
  const role = c?.customer_role
    ? t(`lesseeRole.${c.customer_role}`, { defaultValue: c.customer_role })
    : null;
  return (
    <div className={className} data-testid="contract-app-device">
      <div className="text-xs text-subtle">{t('appDevice.lastContact')}</div>
      {c ? (
        <div className="text-sm">
          <DateTime value={c.at} showTime />
          {c.customer_name && (
            <span className="text-subtle">
              {' · '}{t('appDevice.by', { name: c.customer_name })}{role && ` (${role})`}
            </span>
          )}
        </div>
      ) : (
        <div className="text-sm text-subtle">{t('appDevice.noData')}</div>
      )}
    </div>
  );
}
