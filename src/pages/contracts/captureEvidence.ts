// Where the contract's QR / customer-link photos came from (mig 1959/1963,
// work order 2026-12-12_IMPLEMENT_capture_links_photo_points_append_only §4–5).
// Staff only: a deal-partner shop gets 403 on both views, so these two queries
// don't fire for one — the sheet's own rule, the exception to "never gate a
// fetch on who the user is".
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';

/** Row of v_contract_capture_links: one per QR / link opened for the contract. */
export interface CaptureLink {
  contract_id: number;
  session_id: number;
  /** The group the link is pinned to; null for a staff album QR. */
  slot: string | null;
  /** true = sent to the customer; null = a staff QR. */
  customer_link: boolean | null;
  requested_at: string;
  requested_by: number | null;
  requested_by_username: string | null;
  requested_by_role: string | null;
  expires_at: string;
  /** Raw session status — stays ACTIVE after expiry; never read it, read is_open. */
  status: string;
  is_open: boolean;
  max_uploads: number;
  upload_count: number;
  gps_count: number;
  first_upload_at: string | null;
  last_upload_at: string | null;
  note: string | null;
}

/** Row of v_contract_photo_points: one per photo that carries a location. */
export interface PhotoPoint {
  contract_id: number;
  /** APP = the customer's NNF App camera · QR = the capture link. */
  channel?: string | null;
  /** WO 2053: which phone an APP photo came from (null on QR, or the switch off). */
  app_device_result?: string | null;
  app_device_asset?: string | null;
  /** mig 2058: for the link to the asset; null = the code is plain text. */
  app_device_asset_id?: number | null;
  /** mig 2036/2038, APP photos only (null on QR): who took it, with which camera, and
   *  whether iOS says the location was simulated (null = it didn't say). */
  taken_by_customer_id?: number | null;
  taken_by_role?: string | null;
  taken_by_name?: string | null;
  location_simulated?: boolean | null;
  camera?: string | null;
  entity_media_id: number;
  media_id: number;
  usage_type: string;
  uploaded_at: string;
  gps_lat: number;
  gps_lng: number;
  /** null on photos before 2026-12-12 or from the older capture page → no "±". */
  gps_accuracy_m: number | null;
  session_id: number | null;
  customer_link: boolean | null;
  link_requested_by: number | null;
  link_requested_by_username: string | null;
  link_requested_by_role: string | null;
  point_subdistrict: string | null;
  point_district: string | null;
  point_province: string | null;
  home_subdistrict: string | null;
  home_district: string | null;
  home_province: string | null;
  /** To the centre of the stated home sub-district (±~4 km); null = not enough data. */
  home_distance_km: number | null;
  work_subdistrict: string | null;
  work_district: string | null;
  work_province: string | null;
  work_distance_km: number | null;
  /** null while the shop has no coordinates (most don't yet). */
  branch_distance_m: number | null;
}

export const captureLinksKey = (contractId: number) => ['contract-capture-links', contractId] as const;
export const photoPointsKey = (contractId: number) => ['contract-photo-points', contractId] as const;

export function useContractCaptureLinks(contractId: number, enabled = true) {
  const { isDealPartner } = useAuth();
  return useQuery({
    queryKey: captureLinksKey(contractId),
    queryFn: () => apiClient.get<CaptureLink[]>(
      `/v_contract_capture_links?contract_id=eq.${contractId}&order=requested_at.desc`,
    ),
    enabled: enabled && !isDealPartner,
  });
}

export function useContractPhotoPoints(contractId: number) {
  const { isDealPartner } = useAuth();
  return useQuery({
    queryKey: photoPointsKey(contractId),
    // contract_id is always filtered — the view is not meant to be read whole.
    queryFn: () => apiClient.get<PhotoPoint[]>(
      `/v_contract_photo_points?contract_id=eq.${contractId}&order=uploaded_at.desc`,
    ),
    enabled: !isDealPartner,
  });
}
