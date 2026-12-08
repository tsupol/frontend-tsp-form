import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';
import { Button, IconText, Tooltip } from 'tsp-form';
import { Briefcase, Phone } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatTel } from '../../lib/format';
import { OccupationModal } from './OccupationModal';
import {
  occupationName, useContactPersons, useCustomerProfiles, useOccupationRefs, type CustomerProfile,
} from './occupationApi';

export interface OccupationPerson {
  customerId: number;
  name: string | null;
  /** e.g. "ผู้เช่าหลัก" / "ผู้เช่าร่วม" — shown when the list has more than one person. */
  role?: string | null;
}

/** Who may add/edit: whoever may edit a customer today (UI 179 §6). */
export function useCanEditOccupation() {
  const { can } = useAuth();
  return can('CUSTOMER.UPDATE') || can('CUSTOMER.CREATE');
}

/** True when anyone on the list has no occupation yet (UI 179 §2 B). Undefined while loading. */
export function useOccupationMissing(customerIds: number[]): boolean | undefined {
  const { data } = useCustomerProfiles(customerIds);
  if (!data) return undefined;
  return [...data.values()].some(p => !p.has_occupation);
}

/**
 * 💼 occupation · 📞 workplace contacts, one block per person (UI 179 §2 A/D).
 * Always visible, never folded; [เพิ่ม]/[แก้] opens the edit window for that
 * person. A person with no profile row is one this user may not see: skipped.
 *  - `rows` (default): two lines per person.
 *  - `line`: one line per person — icons, occupation, detail — for the funder's
 *    case screen (UI 179 §2 E); the contacts open from the 📞 count.
 */
export function OccupationRows({ people, variant = 'rows', readOnly = false, queryIds }: {
  people: OccupationPerson[];
  variant?: 'rows' | 'line';
  readOnly?: boolean;
  /** Everyone on the same contract, when each person's rows are drawn in a
   *  separate place: one request for all of them (UI 179 §3). */
  queryIds?: number[];
}) {
  const canEditPerm = useCanEditOccupation();
  const canEdit = canEditPerm && !readOnly;
  const { data: profiles } = useCustomerProfiles(queryIds ?? people.map(p => p.customerId));
  const [editing, setEditing] = useState<OccupationPerson | null>(null);

  const shown = people.filter(p => profiles?.has(p.customerId));
  if (shown.length === 0) return null;
  const many = shown.length > 1;

  return (
    <div className="flex flex-col gap-2" data-testid="occupation-rows"
         onClick={(e) => e.stopPropagation()}
         // A row that is itself clickable (the wizard's cards) must not see keys
         // typed in the window, but Escape has to reach the window's own handler.
         onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}>
      {shown.map(p => (
        <PersonBlock
          key={p.customerId}
          person={p}
          profile={profiles!.get(p.customerId)!}
          showName={many}
          canEdit={canEdit}
          variant={variant}
          onOpen={() => setEditing(p)}
        />
      ))}
      <OccupationModal
        open={editing !== null}
        customerId={editing?.customerId ?? null}
        customerName={editing?.name ?? null}
        canEdit={canEdit}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}

function PersonBlock({ person, profile, showName, canEdit, variant, onOpen }: {
  person: OccupationPerson;
  profile: CustomerProfile;
  showName: boolean;
  canEdit: boolean;
  variant: 'rows' | 'line';
  onOpen: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { data: refs } = useOccupationRefs();
  const hasContacts = profile.work_contact_count > 0;
  const { data: contacts } = useContactPersons(person.customerId, hasContacts);
  const occ = occupationName(refs, profile.occupation_code, i18n.language);
  const occText = profile.has_occupation
    ? [occ, profile.occupation_detail].filter(Boolean).join(' · ')
    : t('occupation.notSet');
  const first = contacts?.[0];
  const contactText = !hasContacts
    ? t('occupation.noWorkContacts')
    : first
      ? `${first.name} ${formatTel(first.tel)}${profile.work_contact_count > 1 ? ` (+${profile.work_contact_count - 1})` : ''}`
      : t('occupation.contactCount', { count: profile.work_contact_count });

  const briefcase = <Briefcase className={profile.has_occupation ? 'text-primary-fg' : 'text-subtler'} />;
  const phone = <Phone className={hasContacts ? 'text-success-fg' : 'text-subtler'} />;
  const action = (has: boolean) => canEdit && (
    <Button size="xs" variant="ghost" color="primary" className="shrink-0" onClick={onOpen} data-testid="occupation-open">
      {has ? t('common.edit') : t('occupation.add')}
    </Button>
  );

  if (variant === 'line') {
    return (
      <div className="flex items-center gap-2 min-w-0 text-sm" data-customer-id={person.customerId}>
        {showName && <span className="text-subtle shrink-0">{person.role ?? person.name}</span>}
        <IconText className={`min-w-0 ${profile.has_occupation ? '' : 'text-subtle'}`} startIcon={briefcase} truncate>
          {occText}
        </IconText>
        <Tooltip content={t('occupation.workContacts')}>
          <Button size="xs" variant="ghost" className="shrink-0" startIcon={phone} onClick={onOpen}
                  disabled={!canEdit && !hasContacts} aria-label={t('occupation.workContacts')}
                  data-testid="occupation-contacts-open">
            {profile.work_contact_count}
          </Button>
        </Tooltip>
        {action(profile.has_occupation)}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0.5 min-w-0" data-customer-id={person.customerId}>
      {showName && (
        <div className="text-xs text-subtle truncate">
          {person.role ? `${person.role} · ` : ''}{person.name}
        </div>
      )}
      <div className="flex items-center gap-2 min-w-0 text-sm">
        <IconText className={`min-w-0 ${profile.has_occupation ? '' : 'text-subtle'}`} startIcon={briefcase} truncate>
          <span className="text-subtle">{t('occupation.occupation')}:</span> {occText}
        </IconText>
        {action(profile.has_occupation)}
      </div>
      <div className="flex items-center gap-2 min-w-0 text-sm">
        <IconText className={`min-w-0 ${hasContacts ? '' : 'text-subtle'}`} startIcon={phone} truncate>
          <span className="text-subtle">{t('occupation.workContacts')}:</span> {contactText}
        </IconText>
        {action(hasContacts)}
      </div>
    </div>
  );
}

/** Everyone on a contract (lessee first, then co-lessees), with their role. */
export function useContractPeople(contractId: number | null) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['contract-people', contractId],
    queryFn: () => apiClient.get<{ customer_id: number; customer_name: string | null; role: string }[]>(
      `/v_contract_customers?contract_id=eq.${contractId}&select=customer_id,customer_name,role&order=created_at`,
    ),
    enabled: contractId != null,
  });
  if (!data) return undefined;
  const rank = (r: string) => (r === 'PRIMARY' ? 0 : 1);
  return [...data]
    .sort((a, b) => rank(a.role) - rank(b.role))
    .map((r): OccupationPerson => ({
      customerId: r.customer_id,
      name: r.customer_name,
      role: t(`lesseeRole.${r.role}`, { defaultValue: r.role }),
    }));
}

/** The 💼📞 rows of everyone on a contract (UI 179 §2 D). */
export function ContractOccupationRows({ contractId, readOnly }: { contractId: number; readOnly?: boolean }) {
  const people = useContractPeople(contractId);
  if (!people?.length) return null;
  return <OccupationRows people={people} readOnly={readOnly} />;
}

/**
 * "เพิ่มข้อมูลอาชีพ" — one line above a send/open button while anyone on the
 * contract has no occupation (UI 179 §2 B). Never blocks: the button next to it
 * still works. Hidden once everyone has one, and for users who may not edit.
 */
export function OccupationMissingLine({ people }: { people: OccupationPerson[] }) {
  const { t } = useTranslation();
  const canEdit = useCanEditOccupation();
  const { data: profiles } = useCustomerProfiles(people.map(p => p.customerId));
  const [editing, setEditing] = useState<OccupationPerson | null>(null);
  const missing = people.filter(p => profiles?.get(p.customerId)?.has_occupation === false);
  // Keep the modal mounted while it is open, even after the save fills the gap.
  if (!canEdit || (missing.length === 0 && editing === null)) return null;
  const many = people.length > 1;

  return (
    <div className="flex items-center gap-2 flex-wrap text-sm" data-testid="occupation-missing"
         onClick={(e) => e.stopPropagation()}>
      {missing.length > 0 && (
        <>
          <IconText startIcon={<Briefcase className="text-subtler" />}>{t('occupation.missingLine')}</IconText>
          {missing.map(p => (
            <Button key={p.customerId} size="xs" variant="outline" onClick={() => setEditing(p)}
                    data-testid="occupation-missing-open">
              {many ? (p.name ?? p.role ?? t('occupation.add')) : t('occupation.add')}
            </Button>
          ))}
        </>
      )}
      <OccupationModal
        open={editing !== null}
        customerId={editing?.customerId ?? null}
        customerName={editing?.name ?? null}
        canEdit
        onClose={() => setEditing(null)}
      />
    </div>
  );
}

/** OccupationMissingLine for everyone on a contract. */
export function ContractOccupationMissingLine({ contractId }: { contractId: number }) {
  const people = useContractPeople(contractId);
  if (!people?.length) return null;
  return <OccupationMissingLine people={people} />;
}
