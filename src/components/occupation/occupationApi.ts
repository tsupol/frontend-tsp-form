// Customer occupation + workplace contacts (BE UI 179, mig 1917/1918).
//
// The data belongs to the customer, not the contract: every screen reads it by
// customer_id, and an edit anywhere shows everywhere. Icons come from the two
// fields the view sends (`has_occupation`, `work_contact_count`) — never counted
// here. The occupation list comes from v_ref_occupations, never from code.
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';

export interface CustomerProfile {
  customer_id: number;
  occupation_code: string | null;
  occupation_detail: string | null;
  occupation_updated_at: string | null;
  has_occupation: boolean;
  work_contact_count: number;
}

export interface OccupationRef {
  code: string;
  name_th: string;
  name_en: string | null;
  hint_th: string | null;
  sort_order: number;
}

export interface ContactPerson {
  id: number;
  customer_id: number;
  kind: string;
  name: string;
  tel: string;
  note: string | null;
  created_at: string;
}

/** The ten occupations, read once per session (UI 179 §4). */
export function useOccupationRefs() {
  return useQuery({
    queryKey: ['ref-occupations'],
    queryFn: () => apiClient.get<OccupationRef[]>('/v_ref_occupations?order=sort_order'),
    staleTime: Infinity,
  });
}

/** Label of an occupation code, from the reference list (the DB sends codes). */
export function occupationName(refs: OccupationRef[] | undefined, code: string | null, lang: string): string | null {
  if (!code) return null;
  const r = refs?.find(x => x.code === code);
  if (!r) return code;
  return lang.startsWith('th') ? r.name_th : (r.name_en || r.name_th);
}

/**
 * Profiles of several customers in one request (`customer_id=in.(…)`).
 * A customer with no row is one this user may not see — not "not filled in"
 * (every visible customer has a row, even when empty).
 */
export function useCustomerProfiles(customerIds: number[]) {
  const ids = [...new Set(customerIds.filter(Boolean))].sort((a, b) => a - b);
  return useQuery({
    queryKey: ['customer-profiles', ids.join(',')],
    queryFn: async () => {
      const rows = await apiClient.get<CustomerProfile[]>(
        `/v_customer_profile?customer_id=in.(${ids.join(',')})&select=customer_id,occupation_code,occupation_detail,occupation_updated_at,has_occupation,work_contact_count`,
      );
      return new Map(rows.map(r => [r.customer_id, r]));
    },
    enabled: ids.length > 0,
  });
}

/** Live workplace contacts of one customer, oldest first. */
export function useContactPersons(customerId: number | null, enabled = true) {
  return useQuery({
    queryKey: ['customer-contact-persons', customerId],
    queryFn: () => apiClient.get<ContactPerson[]>(
      `/v_customer_contact_persons?customer_id=eq.${customerId}&order=created_at&select=id,customer_id,kind,name,tel,note,created_at`,
    ),
    enabled: enabled && customerId != null,
  });
}

/** Put the profile an RPC answered into every cached profile map holding that
 *  customer — the icons change at once, without a second GET (UI 179 §5). */
function applyProfile(qc: QueryClient, profile: CustomerProfile) {
  qc.setQueriesData<Map<number, CustomerProfile>>({ queryKey: ['customer-profiles'] }, (old) => {
    if (!old || !old.has(profile.customer_id)) return old;
    const next = new Map(old);
    next.set(profile.customer_id, { ...old.get(profile.customer_id)!, ...profile });
    return next;
  });
}

export function useOccupationWrites(customerId: number) {
  const qc = useQueryClient();
  const contactsKey = ['customer-contact-persons', customerId];

  return {
    async setProfile(changes: { occupation_code?: string | null; occupation_detail?: string | null }) {
      const data = await apiClient.rpc<CustomerProfile & { changed_fields: string[]; unchanged: boolean }>(
        'fn_customer_profile_set', { p_customer_id: customerId, p_changes: changes },
      );
      applyProfile(qc, data);
      return data;
    },
    async addContact(p: { name: string; tel: string; note: string | null }) {
      const data = await apiClient.rpc<{ contact_person: ContactPerson; profile: CustomerProfile }>(
        'fn_customer_contact_person_add',
        { p_customer_id: customerId, p_name: p.name, p_tel: p.tel, p_note: p.note },
      );
      applyProfile(qc, data.profile);
      qc.setQueryData<ContactPerson[]>(contactsKey, (old) => [...(old ?? []), data.contact_person]);
      return data;
    },
    /** An edit replaces the row: the answer carries a NEW id, which every later
     *  edit must use (UI 179 §5.2). */
    async updateContact(id: number, p: { name?: string; tel?: string; note?: string | null }) {
      const data = await apiClient.rpc<{ contact_person: ContactPerson; profile: CustomerProfile }>(
        'fn_customer_contact_person_update',
        { p_contact_person_id: id, ...(p.name !== undefined && { p_name: p.name }), ...(p.tel !== undefined && { p_tel: p.tel }), ...(p.note !== undefined && { p_note: p.note }) },
      );
      applyProfile(qc, data.profile);
      qc.setQueryData<ContactPerson[]>(contactsKey, (old) => (old ?? []).map(c => c.id === id ? data.contact_person : c));
      return data;
    },
    async endContact(id: number) {
      const data = await apiClient.rpc<{ ended_id: number; profile: CustomerProfile }>(
        'fn_customer_contact_person_end', { p_contact_person_id: id },
      );
      applyProfile(qc, data.profile);
      qc.setQueryData<ContactPerson[]>(contactsKey, (old) => (old ?? []).filter(c => c.id !== id));
      return data;
    },
    /** Someone else changed the list first (CONTACT_PERSON_ENDED / NOT_FOUND). */
    reloadContacts() {
      qc.invalidateQueries({ queryKey: contactsKey });
      qc.invalidateQueries({ queryKey: ['customer-profiles'] });
    },
  };
}
