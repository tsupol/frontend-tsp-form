import { useState, useCallback, useRef } from 'react';
import { apiClient } from '../../../lib/api';

/*
 * Dedupe check before opening a contract / attaching a customer (migs 623/624).
 * Doc: UI_FEEDBACK/2026-07-14_DELIVERY_fn_customer_match_dedupe.md
 *
 * The old "check customer" did `id_number.ilike` on v_customers — but that view
 * MASKS the CID (1-****-****0-00-0), so an ID search always returned 0 rows and
 * staff silently created duplicates. Worse, fn_customer_register_or_update keys
 * purely on id_number: a mistyped CID that collides with a real customer
 * OVERWRITES that person's name+phone and returns ok:true.
 *
 * fn_customer_match searches holding-wide on the UNMASKED id, returns a verdict
 * and full (unmasked) CIDs so staff can compare against the physical card.
 * ID_MATCH_NAME_MISMATCH must block the register call entirely.
 */
export type MatchVerdict =
  | 'ID_EXACT_MATCH'
  | 'ID_MATCH_NAME_MISMATCH'
  | 'NAME_EXACT_MATCH'
  | 'PARTIAL_MATCH'
  | 'NO_MATCH';

export interface MatchedCustomer {
  id: number;
  prefix: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  id_type: 'CITIZEN_ID' | 'PASSPORT';
  id_number: string;                 // full, unmasked
  tel: string | null;
  tel2: string | null;
  branch_id: number | null;
  is_active: boolean;
  match_tier: 'ID_EXACT' | 'NAME_EXACT' | 'PARTIAL';
  matched: { id_number: boolean; first_name: boolean; last_name: boolean };
  name_mismatch: boolean;
  contracts: { count: number; active_count: number };
}

export interface MatchResult {
  verdict: MatchVerdict;
  count: number;
  customers: MatchedCustomer[];
}

export interface MatchInput { idType?: string; idNumber?: string; firstName?: string; lastName?: string }

/** The values a check was made with — register only with the same set (BUG 2026-11-30 §5). */
const matchKey = (v: MatchInput) => JSON.stringify([
  v.idType ?? '', (v.idNumber ?? '').replace(/[\s-]/g, ''), (v.firstName ?? '').trim(), (v.lastName ?? '').trim(),
]);

export function useCustomerMatch() {
  const [result, setResult] = useState<MatchResult | null>(null);
  const [matching, setMatching] = useState(false);
  const [error, setError] = useState('');
  // The caught error itself, so a caller can run it through translateApiError.
  // A failed call is NOT "no customer found" — never show noMatch for it.
  const [errorObj, setErrorObj] = useState<unknown>(null);
  // Each run / reset bumps this; a reply that comes back after a newer run or a
  // reset (fields edited, modal closed) is dropped instead of shown.
  const seqRef = useRef(0);
  // The value set whose result list the user has already seen.
  const shownKeyRef = useRef<string | null>(null);

  const runMatch = useCallback(async (input: MatchInput) => {
    const seq = ++seqRef.current;
    setMatching(true);
    setError('');
    setErrorObj(null);
    try {
      const res = await apiClient.rpc<MatchResult>('fn_customer_match', {
        p_id_number: input.idNumber?.trim() || null,
        p_first_name: input.firstName?.trim() || null,
        p_last_name: input.lastName?.trim() || null,
      });
      if (seq !== seqRef.current) return null;
      setResult(res);
      shownKeyRef.current = matchKey(input);
      return res;
    } catch (err) {
      if (seq !== seqRef.current) return null;
      setResult(null);
      setError(err instanceof Error ? err.message : String(err));
      setErrorObj(err);
      return null;
    } finally {
      if (seq === seqRef.current) setMatching(false);
    }
  }, []);

  /**
   * Run before EVERY fn_customer_register_or_update (no existing customer picked),
   * even right after "check customer": that RPC keys on the ID number alone and
   * silently overwrites the name + phone of whoever owns it.
   *  - call failed / ID_MATCH_NAME_MISMATCH / ID_EXACT_MATCH → 'stop' (result is shown)
   *  - NAME_EXACT_MATCH / PARTIAL_MATCH → 'stop' the first time this value set is
   *    shown; pressing register again with the same values confirms a new person
   *  - NO_MATCH → 'register'
   */
  const checkBeforeRegister = useCallback(async (input: MatchInput): Promise<'register' | 'stop'> => {
    const shownBefore = shownKeyRef.current;
    const res = await runMatch(input);
    if (!res) return 'stop';
    if (res.verdict === 'NO_MATCH') return 'register';
    if (res.verdict === 'NAME_EXACT_MATCH' || res.verdict === 'PARTIAL_MATCH') {
      return shownBefore === matchKey(input) ? 'register' : 'stop';
    }
    return 'stop';
  }, [runMatch]);

  const reset = useCallback(() => {
    seqRef.current++;
    shownKeyRef.current = null;
    setResult(null); setError(''); setErrorObj(null); setMatching(false);
  }, []);

  // The CID collides with a different-named customer — must not register/overwrite.
  const blocked = result?.verdict === 'ID_MATCH_NAME_MISMATCH';

  return { result, matching, error, errorObj, runMatch, checkBeforeRegister, reset, blocked };
}
