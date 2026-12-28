// "ตอนนี้เกิดอะไรขึ้น" outside the device's own MDM tab — the same MdmStoryBox,
// read from the same view, so the three places always say the same thing:
//
//   <DeviceMdmStoryBoxes>  contract → device tab (IMPLEMENT 2026-11-28
//                          contract_device_tab_mdm_story_box): one box per device
//                          the tab shows (the contract's phone, and a loaner if out).
//   <ChatMdmStatusButton>  the chat header (IMPLEMENT 2026-11-28 chat_mdm_status_chip_523):
//                          a button labelled with status_th that opens the box in a window.
//
// None of them for a deal-partner shop, which is neither shown the story nor asks
// for it (IMPLEMENT 2026-12-28 partner_hide_mdm_status).
//
// Every word is a *_th of the view, never built here. These screens send no device
// command, so they never poll; they read again when the tab / chat is opened.

import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Modal, IconText } from 'tsp-form';
import { ExternalLink, Loader2, ShieldOff } from 'lucide-react';
import { apiClient } from '../../../lib/api';
import { useAuth } from '../../../contexts/AuthContext';
import { MdmStoryBox, mdmStoryStyle } from './MdmStoryBox';
import type { AssetMdmStory } from './mdmApi';

/** Read fresh every time the tab opens — never kept from one visit to the next (§6). */
const FRESH = { staleTime: 0, gcTime: 0, refetchOnMount: 'always' as const, refetchOnWindowFocus: false, retry: false };

function MdmTabLink({ assetId, onNavigate }: { assetId: number; onNavigate?: () => void }) {
  const { t } = useTranslation();
  return (
    <Link
      to={`/admin/inventory/assets/${assetId}?tab=mdm`}
      onClick={onNavigate}
      className="mt-2 text-sm font-medium text-primary-fg hover:underline inline-flex"
    >
      <IconText endIcon={<ExternalLink />}>{t('mdmStory.goToMdmTab')}</IconText>
    </Link>
  );
}

export function DeviceMdmStoryBoxes({ devices, className = '' }: {
  /** The devices the tab shows; a null id is skipped. */
  devices: { assetId: number | null; isLoaner?: boolean }[];
  className?: string;
}) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  const shown = devices.filter(d => d.assetId != null);
  const ids = shown.map(d => d.assetId as number);
  const q = useQuery({
    queryKey: ['contract-device-mdm-story', ids.join(',')],
    queryFn: () => apiClient.get<AssetMdmStory[]>(
      ids.length === 1 ? `/v_asset_mdm_story?asset_id=eq.${ids[0]}` : `/v_asset_mdm_story?asset_id=in.(${ids.join(',')})`,
    ),
    enabled: !isDealPartner && ids.length > 0,
    ...FRESH,
  });
  // No row (not allowed to see the device) or a failed read: no box, and the tab
  // carries on — this is an extra, never a reason for the tab to break (§4).
  const rows = q.data ?? [];
  if (isDealPartner || rows.length === 0) return null;
  return (
    <div className={`flex flex-col gap-2 ${className}`} data-testid="contract-mdm-story">
      {shown.map(d => {
        const story = rows.find(r => r.asset_id === d.assetId);
        if (!story) return null;
        return (
          <div key={story.asset_id} className="flex flex-col gap-1">
            {/* Which device, only when the tab shows two (contract + loaner). */}
            {shown.length > 1 && (
              <span className="text-xs text-subtle">{d.isLoaner ? t('mdmStory.loanerDevice') : t('mdmStory.contractDevice')}</span>
            )}
            <MdmStoryBox
              story={story}
              footer={story.action_code !== 'NONE' && story.action_th ? <MdmTabLink assetId={story.asset_id} /> : undefined}
            />
          </div>
        );
      })}
    </div>
  );
}

/** v_contract_mdm_story (nnf-mdm 523): the story of the phone the customer holds
 *  (a loaner when one is out — the database picks), asked by contract. */
type ContractMdmStory = AssetMdmStory & { contract_id: number; device_is_loaner: boolean };

export function ChatMdmStatusButton({ contractId }: { contractId: number | null }) {
  const [open, setOpen] = useState(false);
  const { isDealPartner } = useAuth();

  // One request for the chat that is open — never for the chat list (§4.1).
  // Keyed on the contract, so a late answer for the previous chat is never shown
  // on this one (§4 switching chats fast).
  const q = useQuery({
    queryKey: ['chat-contract-mdm-story', contractId],
    queryFn: () => apiClient.get<ContractMdmStory[]>(`/v_contract_mdm_story?contract_id=eq.${contractId}`)
      .then(r => r[0] ?? null),
    enabled: !isDealPartner && contractId != null,
    ...FRESH,
  });
  // Opening the window reads again, so it shows the state at the moment of looking (§4).
  const openWindow = () => { setOpen(true); void q.refetch(); };

  const story = q.data && q.data.contract_id === contractId ? q.data : null;
  if (isDealPartner || !story) return null;

  // Not in MDM: a grey label that explains why nothing is locked — nothing to open (§3).
  if (story.status_code === 'NOT_IN_MDM') {
    return (
      <Badge size="sm" color="default" startIcon={<ShieldOff />} data-testid="chat-mdm-status" data-status={story.status_code}>
        {story.status_th}
      </Badge>
    );
  }

  return (
    <>
      <MdmStatusButton
        code={story.status_code}
        label={story.status_th}
        size="sm"
        loading={q.isFetching && open}
        onClick={openWindow}
        data-testid="chat-mdm-status"
        className="max-w-60"
      />
      <MdmStoryWindow open={open} onClose={() => setOpen(false)} story={story} />
    </>
  );
}

/** The status as a button: icon + outline from the status' tone (red when the
 *  phone is being held back, grey otherwise). The chat header and the rows of
 *  เก็บค่างวด(รายวัน) share it, so the same status looks the same in both. */
export function MdmStatusButton({ code, label, size, loading, onClick, className = '', ...rest }: {
  code: string;
  label: string;
  size: 'xs' | 'sm';
  loading?: boolean;
  onClick: (e: React.MouseEvent) => void;
  className?: string;
  'data-testid'?: string;
}) {
  const s = mdmStoryStyle(code as AssetMdmStory['status_code']);
  const Icon = s.icon;
  return (
    <Button
      size={size}
      variant="outline"
      color={s.tone === 'danger' ? 'danger' : undefined}
      startIcon={loading ? <Loader2 className="animate-spin" /> : <Icon className={s.spin ? 'animate-spin' : undefined} />}
      onClick={onClick}
      data-status={code}
      className={className}
      truncate
      {...rest}
    >
      {label}
    </Button>
  );
}

/** The "ตอนนี้เกิดอะไรขึ้น" window. Always mounted; `story` null with `open`
 *  shows a wait line (`loading`) or a quiet "no device data" — never a red error. */
function MdmStoryWindow({ open, onClose, story, loading = false }: {
  open: boolean;
  onClose: () => void;
  story: ContractMdmStory | null;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onClose} maxWidth="32rem" width="100%" ariaLabel={t('mdmStory.windowTitle')}>
      <div className="modal-header">
        <h2 className="modal-title">
          {t('mdmStory.windowTitle')}
          {story?.device_is_loaner && <Badge size="sm" color="warning" className="ml-2">{t('mdmStory.loanerDevice')}</Badge>}
        </h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
      </div>
      <div className="modal-content min-w-0">
        {story ? (
          <MdmStoryBox story={story} />
        ) : (
          <div className="text-sm text-subtle py-2" data-testid="mdm-story-window-empty">
            {loading ? t('common.loading') : t('mdmStory.noDeviceData')}
          </div>
        )}
      </div>
      <div className="modal-footer flex-wrap">
        {story && (
          <>
            <Link to={`/admin/contracts/search/${story.contract_id}?tab=device`} onClick={onClose}
              className="text-sm font-medium text-primary-fg hover:underline inline-flex mr-auto">
              <IconText endIcon={<ExternalLink />}>{t('mdmStory.goToContractDevice')}</IconText>
            </Link>
            <Link to={`/admin/inventory/assets/${story.asset_id}?tab=mdm`} onClick={onClose}
              className="text-sm font-medium text-primary-fg hover:underline inline-flex">
              <IconText endIcon={<ExternalLink />}>{t('mdmStory.goToMdmTab')}</IconText>
            </Link>
          </>
        )}
        <Button variant="outline" onClick={onClose}>{t('common.close')}</Button>
      </div>
    </Modal>
  );
}

/** The window for a list that already knows each row's status code (เก็บค่างวด
 *  (รายวัน), mig 1860): one mounted window for the whole list, and the story is
 *  read only when a row's status is pressed — one request per press, never one
 *  per row on load (§1, §5). `contractId` null = closed; the last story stays on
 *  screen while the window animates away. */
export function ContractMdmStoryWindow({ contractId, onClose }: { contractId: number | null; onClose: () => void }) {
  const { isDealPartner } = useAuth();
  const lastId = useRef(contractId);
  if (contractId != null) lastId.current = contractId;
  const id = lastId.current;
  const q = useQuery({
    queryKey: ['contract-mdm-story-window', id],
    queryFn: () => apiClient.get<ContractMdmStory[]>(`/v_contract_mdm_story?contract_id=eq.${id}`)
      .then(r => r[0] ?? null),
    enabled: !isDealPartner && contractId != null,
    ...FRESH,
  });
  // 0 rows (not allowed / no phone) or a failed read → "no device data", not an error (§4).
  const story = q.data && q.data.contract_id === id ? q.data : null;
  return <MdmStoryWindow open={contractId != null} onClose={onClose} story={story} loading={q.isFetching} />;
}
