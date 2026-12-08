// A customer's ID card photo (ID_CARD_FRONT): read it and upload it (UI 181).
// The boxes and buttons that show it are in components/CustomerIdCard.tsx.
//
// The read is asked fresh each time a box mounts — a cached "has a card" from
// earlier is exactly the guess UI 181 §7 forbids.
import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import type { UploadedImage } from 'tsp-form';
import { apiClient, ApiError } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { beMediaUploadFromImage } from '../lib/beMedia';
import { invalidateMediaUrl } from '../lib/upload';

export interface CustomerIdCardDoc {
  id: number;
  file_url: string | null;
}

export const customerIdCardQueryKey = (customerId: number | null) => ['customer-idcard', customerId] as const;

/** The customer's active ID_CARD_FRONT, or null. `isFetched` tells "no card"
 *  apart from "not asked yet" (for display — it stays true while re-asking);
 *  `isChecking` is true while a fresh answer is on its way (gate a button on
 *  it, so a stale "has a card" never lets a pick through). */
export function useCustomerIdCard(customerId: number | null) {
  const query = useQuery({
    queryKey: customerIdCardQueryKey(customerId),
    queryFn: () => apiClient.get<CustomerIdCardDoc[]>(
      `/v_customer_documents?customer_id=eq.${customerId}&doc_type=eq.ID_CARD_FRONT&is_active=eq.true&select=id,file_url&order=uploaded_at.desc&limit=1`,
    ),
    enabled: customerId != null,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  return {
    card: query.data?.[0] ?? null,
    isFetched: query.isFetched,
    isChecking: query.isFetching,
    error: query.error,
  };
}

/** Every cache that shows whether this customer has a card. */
export function invalidateCustomerIdCard(queryClient: QueryClient, customerId: number) {
  for (const key of [
    customerIdCardQueryKey(customerId),
    ['co-lessee-idcard', customerId],
    ['customer-documents', customerId],
    ['entity-media', 'CUSTOMER', customerId],
    ['customer-summary', customerId],
    ['co-lessee-status'],
    ['co-lessee-all-complete'],
    ['contract-readiness'],
  ]) queryClient.invalidateQueries({ queryKey: key });
}

/** be-media upload, then fn_customer_document_upload (which retires the old
 *  card). Throws on any failure — callers that must not go on without the card
 *  (adding a co-lessee) stop on it. */
export async function uploadCustomerIdCard(queryClient: QueryClient, customerId: number, image: UploadedImage) {
  const results = await beMediaUploadFromImage({
    type: 'customer_id_card',
    image,
    params: { customer_id: customerId },
  });
  const key = results.lg?.key ?? Object.values(results)[0]?.key;
  if (!key) throw new Error('be-media returned no key');
  await apiClient.rpc('fn_customer_document_upload', {
    p_customer_id: customerId,
    p_doc_type: 'ID_CARD_FRONT',
    p_file_url: `/${key}`,
  });
  invalidateMediaUrl(key);
  invalidateCustomerIdCard(queryClient, customerId);
}

/** An upload failure as the text to show. */
export function describeIdCardError(err: unknown, t: TFunction): string {
  if (err instanceof ApiError) return translateApiError(err, t) || err.code || err.message;
  return err instanceof Error ? err.message : String(err);
}
