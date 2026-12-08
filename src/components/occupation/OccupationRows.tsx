import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';
import { Button, IconText, Tooltip } from 'tsp-form';
import { Briefcase, Phone } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatTel } from '../../lib/format';
import { OccupationModal, type OccupationPart } from './OccupationModal';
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
 * Always visible, never folded; each line's [เพิ่ม]/[แก้] opens the window of
 * its own part (occupation or contacts) for that person. A person with no profile row is one this user may not see: skipped.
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
  // Not cleared on close, so the window keeps its content while it animates out.
  const [part, setPart] = useState<OccupationPart>('occupation');
  const open = (p: OccupationPerson, which: OccupationPart) => { setPart(which); setEditing(p); };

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
          onOpen={(which) => open(p, which)}
        />
      ))}
      <OccupationModal
        open={editing !== null}
        part={part}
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
  onOpen: (part: OccupationPart) => void;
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
  const action = (has: boolean, which: OccupationPart) => canEdit && (
    <Button size="xs" variant="ghost" color="primary" className="shrink-0" onClick={() => onOpen(which)}
            data-testid={which === 'occupation' ? 'occupation-open' : 'contacts-open'}>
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
          <Button size="xs" variant="ghost" className="shrink-0" startIcon={phone} onClick={() => onOpen('contacts')}
                  disabled={!canEdit && !hasContacts} aria-label={t('occupation.workContacts')}
                  data-testid="occupation-contacts-open">
            {profile.work_contact_count}
          </Button>
        </Tooltip>
        {action(profile.has_occupation, 'occupation')}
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
      {/* Icon + "label:" small and muted, the value at body size. */}
      <div className="flex items-center gap-2 min-w-0">
        <IconText className="text-xs text-subtle shrink-0" startIcon={briefcase}>{t('occupation.occupation')}:</IconText>
        <span className={`text-sm truncate min-w-0 ${profile.has_occupation ? '' : 'text-subtle'}`}>{occText}</span>
        {action(profile.has_occupation, 'occupation')}
      </div>
      <div className="flex items-center gap-2 min-w-0">
        <IconText className="text-xs text-subtle shrink-0" startIcon={phone}>{t('occupation.workContacts')}:</IconText>
        <span className={`text-sm truncate min-w-0 ${hasContacts ? '' : 'text-subtle'}`}>{contactText}</span>
        {action(hasContacts, 'contacts')}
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
 * "เพิ่มข้อมูลอาชีพ" — an outline button beside a send/open button while anyone
 * on the contract has no occupation (UI 179 §2 B). Never blocks: the button next
 * to it still works. Hidden once everyone has one, and for users who may not edit.
 */
export function OccupationMissingLine({ people, size }: {
  people: OccupationPerson[];
  /** Match the button it sits beside. */
  size?: 'xs' | 'sm';
}) {
  const { t } = useTranslation();
  const canEdit = useCanEditOccupation();
  const { data: profiles } = useCustomerProfiles(people.map(p => p.customerId));
  const [editing, setEditing] = useState<OccupationPerson | null>(null);
  const missing = people.filter(p => profiles?.get(p.customerId)?.has_occupation === false);
  // Keep the modal mounted while it is open, even after the save fills the gap.
  if (!canEdit || (missing.length === 0 && editing === null)) return null;
  const many = people.length > 1;

  // One secondary button per person still missing, beside the send/open button:
  // the label is the nudge itself, so it adds no row of its own.
  return (
    <div className="contents" data-testid="occupation-missing" onClick={(e) => e.stopPropagation()}>
      {missing.map(p => (
        <Button key={p.customerId} size={size} variant="outline" startIcon={<Briefcase />}
                onClick={() => setEditing(p)} data-testid="occupation-missing-open">
          {many ? `${t('occupation.missingLine')} · ${p.name ?? p.role ?? ''}` : t('occupation.missingLine')}
        </Button>
      ))}
      <OccupationModal
        open={editing !== null}
        part="occupation"
        customerId={editing?.customerId ?? null}
        customerName={editing?.name ?? null}
        canEdit
        onClose={() => setEditing(null)}
      />
    </div>
  );
}

/** OccupationMissingLine for everyone on a contract. */
export function ContractOccupationMissingLine({ contractId, size }: { contractId: number; size?: 'xs' | 'sm' }) {
  const people = useContractPeople(contractId);
  if (!people?.length) return null;
  return <OccupationMissingLine people={people} size={size} />;
}
