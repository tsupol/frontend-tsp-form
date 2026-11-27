import { useState, useEffect, useCallback, useMemo, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useForm, Controller } from 'react-hook-form';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { DataTable, DataTableColumnHeader, DataTableFooter, Button, Input, Select, PopOver, MenuItem, MenuSeparator, Badge, Modal, Switch, LabeledCheckbox, createSelectColumn, useSnackbarContext, MobileHeader, type ColumnDef, type RowSelectionState, type SortingState } from 'tsp-form';
import { Plus, MoreHorizontal, Link2, Pencil, ShieldCheck, ShieldOff, KeyRound, KeySquare, Trash2, Ban, XCircle, CheckCircle, Eye, EyeOff, Copy, SlidersHorizontal, ArrowRightFromLine, AlertTriangle } from 'lucide-react';
import { apiClient, ApiError } from '../lib/api';
import { FormErrorMessage } from 'tsp-form';
import { getRoleLabel } from '../lib/roleLabel';
import { translateApiError } from '../lib/apiErrors';
import { SearchInput } from '../components/SearchInput';
import { useAuth } from '../contexts/AuthContext';
import { UserPermissionGrantsModal } from './users/UserPermissionGrantsModal';
import { UserLinksAdminModal } from './users/UserLinksAdminModal';
import { canGrantTo as canGrantToShared } from './users/permissionGrants';
import { ModalErrorBand } from '../components/ModalErrorBand';

interface VUser {
  id: number;
  username: string;
  role_code: string;
  role_scope: string;
  holding_id: number | null;
  holding_code: string | null;
  holding_name: string | null;
  company_id: number | null;
  company_code: string | null;
  company_name: string | null;
  branch_id: number | null;
  branch_code: string | null;
  branch_name: string | null;
  is_active: boolean;
  must_change_password: boolean;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

interface VRole {
  code: string;
  name: string;
  description: string;
  scope: string;
}

interface VCompany {
  id: number;
  holding_id: number;
  code: string;
  name: string;
  is_active: boolean;
}

interface VHolding {
  id: number;
  code: string;
  name: string;
  is_active: boolean;
}

interface VBranch {
  id: number;
  holding_id: number;
  company_id: number;
  code: string;
  name: string;
  is_active: boolean;
}

function useHoldings() {
  return useQuery({
    queryKey: ['holdings'],
    queryFn: () => apiClient.get<VHolding[]>('/v_holdings?is_active=is.true&order=name'),
    staleTime: 5 * 60 * 1000,
  });
}

function useRoles() {
  return useQuery({
    queryKey: ['roles'],
    queryFn: () => apiClient.get<VRole[]>('/v_roles?order=code'),
    staleTime: 5 * 60 * 1000,
  });
}

// Own level first, then widest to narrowest. Scope values come from v_roles.
const ROLE_SCOPE_ORDER = ['GLOBAL', 'HOLDING', 'COMPANY', 'BRANCH'];

/**
 * Options for the role pickers on the create, edit and change-role windows: only
 * the roles this user may assign (v_role_assign_rules), grouped by scope. The
 * database still enforces the rule, but user_change_role refuses with a generic
 * code, so a role that would fail must not be offered. `keepCode` keeps the edited
 * user's current role showing when this user could not assign it themselves.
 */
function useRoleOptions(keepCode?: string) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const actor = user?.role_code;
  const { data: roles = [], isLoading: rolesLoading } = useRoles();
  const { data: rules, isLoading: rulesLoading } = useQuery({
    queryKey: ['role-assign-rules', actor],
    queryFn: () => apiClient.get<{ target_role_code: string }[]>(
      `/v_role_assign_rules?actor_role_code=eq.${actor}&select=target_role_code&order=target_role_code`,
    ),
    staleTime: 5 * 60 * 1000,
  });

  const roleOptions = useMemo(() => {
    const allowed = rules ? new Set(rules.map((r) => r.target_role_code)) : null;
    const visible = roles.filter((r) => !allowed || allowed.has(r.code) || r.code === keepCode);
    const ownScope = roles.find((r) => r.code === actor)?.scope;
    const rank = (scope: string) => (scope === ownScope ? -1 : ROLE_SCOPE_ORDER.indexOf(scope));
    const scopes = [...new Set(visible.map((r) => r.scope))].sort((a, b) => rank(a) - rank(b));
    return scopes.flatMap((scope) => [
      { type: 'group' as const, label: t(`users.roleScope.${scope}`, { defaultValue: scope }) },
      ...visible
        .filter((r) => r.scope === scope)
        .map((r) => ({ value: r.code, label: getRoleLabel(t, r.code) })),
    ]);
  }, [roles, rules, keepCode, actor, t]);

  return { roles, roleOptions, rolesLoading: rolesLoading || rulesLoading };
}

function useCompanies(holdingId?: string) {
  const filter = holdingId ? `&holding_id=eq.${holdingId}` : '';
  return useQuery({
    queryKey: ['companies', holdingId ?? 'all'],
    queryFn: () => apiClient.get<VCompany[]>(`/v_companies?is_active=is.true${filter}&order=name`),
    staleTime: 5 * 60 * 1000,
  });
}

function useBranches(companyId: string | null) {
  return useQuery({
    queryKey: ['branches', companyId],
    queryFn: () => apiClient.get<VBranch[]>(`/v_branches?is_active=is.true&company_id=eq.${companyId}&order=name`),
    enabled: !!companyId,
    staleTime: 5 * 60 * 1000,
  });
}

// Row actions menu
function RowActions({ user, onEdit, onChangeRole, onPasswordManage, onLinks, onGrants, onToggleActive, onDelete }: { user: VUser; onEdit: (user: VUser) => void; onChangeRole: (user: VUser) => void; onPasswordManage: (user: VUser) => void; onLinks: (user: VUser) => void; onGrants: ((user: VUser) => void) | null; onToggleActive: (user: VUser) => void; onDelete: (user: VUser) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <PopOver
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom"
      align="end"
      offset={4}
      openDelay={0}
      trigger={
        <button
          className="p-1 rounded hover:bg-surface-hover transition-colors cursor-pointer"
          onClick={(e: MouseEvent) => { e.stopPropagation(); setOpen(!open); }}
        >
          <MoreHorizontal size={16} className="opacity-50" />
        </button>
      }
    >
      <div className="py-1 min-w-[160px]">
        <MenuItem
          icon={<Pencil size={14} />}
          label={t('common.edit')}
          onClick={() => { setOpen(false); onEdit(user); }}
        />
        <MenuItem
          icon={<KeyRound size={14} />}
          label={t('users.passwordManage')}
          onClick={() => { setOpen(false); onPasswordManage(user); }}
        />
        {/* user_link_switch §4.7: beside password management — the backend
            ties link rights to the right to reset this account's password. */}
        <MenuItem
          icon={<Link2 size={14} />}
          label={t('userLinks.admin.menuItem')}
          onClick={() => { setOpen(false); onLinks(user); }}
        />
        <MenuItem
          icon={<ShieldCheck size={14} />}
          label={t('users.changeRole')}
          onClick={() => { setOpen(false); onChangeRole(user); }}
        />
        {/* Holding admins only — granting is their call to make (§3). */}
        {onGrants && (
          <MenuItem
            icon={<KeySquare size={14} />}
            label={t('users.permissionGrants')}
            onClick={() => { setOpen(false); onGrants(user); }}
          />
        )}
        <MenuSeparator />
        <MenuItem
          icon={user.is_active ? <ShieldOff size={14} /> : <ShieldCheck size={14} />}
          label={user.is_active ? t('users.deactivate') : t('users.activate')}
          onClick={() => { setOpen(false); onToggleActive(user); }}
        />
        <MenuItem
          icon={<Trash2 size={14} />}
          label={t('common.delete')}
          onClick={() => { setOpen(false); onDelete(user); }}
          danger
        />
      </div>
    </PopOver>
  );
}

// Toggle active confirmation modal
function ToggleActiveModal({ user, open, onClose }: { user: VUser | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const isDeactivating = user?.is_active ?? true;

  const handleConfirm = async () => {
    if (!user) return;
    setIsPending(true);
    const start = Date.now();
    try {
      await apiClient.rpc('user_set_active', {
        p_user_id: user.id,
        p_is_active: !user.is_active,
      });
      addSnackbar({
        message: (
          <div className="alert alert-success">
            <CheckCircle size={18} />
            <div><div className="alert-title">{t(isDeactivating ? 'users.deactivateSuccess' : 'users.activateSuccess')}</div></div>
          </div>
        ),
        type: 'success',
        duration: 3000,
      });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 300) await new Promise(r => setTimeout(r, 300 - elapsed));
      setIsPending(false);
    }
  };

  const handleClose = () => {
    setErrorMessage('');
    onClose();
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="24rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t(isDeactivating ? 'users.deactivateUser' : 'users.activateUser')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
        </div>
        <div className="modal-content">
          <p
            className="text-sm"
            dangerouslySetInnerHTML={{
              __html: t(isDeactivating ? 'users.confirmDeactivate' : 'users.confirmActivate', { username: user?.username ?? '' }),
            }}
          />
        </div>
        <ModalErrorBand message={errorMessage} onDismiss={() => setErrorMessage('')} />
        <div className="modal-footer">
          <Button type="button" variant="ghost" onClick={handleClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            color={isDeactivating ? 'danger' : 'primary'}
            disabled={isPending}
            onClick={handleConfirm}
          >
            {isPending ? t('common.loading') : t(isDeactivating ? 'users.deactivate' : 'users.activate')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// Delete user placeholder modal
function DeleteUserModal({ open, onClose }: { user: VUser | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();

  return (
    <Modal open={open} onClose={onClose} maxWidth="24rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t('users.deleteUser')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-content">
          <div className="alert alert-warning">
            <XCircle size={18} />
            <div>
              <div className="alert-description">{t('users.deleteNotImplemented')}</div>
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// Bulk action confirmation modal
function BulkActionModal({ action, users, open, onClose }: { action: 'deactivate' | 'activate'; users: VUser[]; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [errorKey, setErrorKey] = useState(0);

  const isDeactivating = action === 'deactivate';
  const count = users.length;

  const handleConfirm = async () => {
    setIsPending(true);
    const start = Date.now();
    try {
      const results = await Promise.allSettled(
        users.map((u) =>
          apiClient.rpc('user_set_active', { p_user_id: u.id, p_is_active: !isDeactivating })
        )
      );
      const success = results.filter((r) => r.status === 'fulfilled').length;
      const failed = results.filter((r) => r.status === 'rejected').length;

      if (failed === 0) {
        addSnackbar({
          message: (
            <div className="alert alert-success">
              <CheckCircle size={18} />
              <div><div className="alert-title">{t(isDeactivating ? 'users.bulkDeactivateSuccess' : 'users.bulkActivateSuccess', { success, total: count })}</div></div>
            </div>
          ),
          type: 'success',
          duration: 3000,
        });
      } else {
        addSnackbar({
          message: (
            <div className="alert alert-warning">
              <XCircle size={18} />
              <div><div className="alert-title">{t('users.bulkPartialError', { success, total: count, failed })}</div></div>
            </div>
          ),
          type: 'warning',
          duration: 5000,
        });
      }
      queryClient.invalidateQueries({ queryKey: ['users'] });
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
      setErrorKey(k => k + 1);
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 300) await new Promise(r => setTimeout(r, 300 - elapsed));
      setIsPending(false);
    }
  };

  const handleClose = () => {
    setErrorMessage('');
    onClose();
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="24rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t(isDeactivating ? 'users.bulkDeactivate' : 'users.bulkActivate', { count })}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
        </div>
        <div className="modal-content">
          {errorMessage && (
            <div key={errorKey} className="alert alert-danger mb-4 animate-pop-in">
              <XCircle size={18} />
              <div>
                <div className="alert-description">{errorMessage}</div>
              </div>
            </div>
          )}
          <p
            className="text-sm"
            dangerouslySetInnerHTML={{
              __html: t(isDeactivating ? 'users.confirmBulkDeactivate' : 'users.confirmBulkActivate', { count }),
            }}
          />
        </div>
        <div className="modal-footer">
          <Button type="button" variant="ghost" onClick={handleClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            color={isDeactivating ? 'danger' : 'primary'}
            disabled={isPending}
            onClick={handleConfirm}
          >
            {isPending ? t('common.loading') : t(isDeactivating ? 'users.deactivate' : 'users.activate')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// Create user form
interface CreateUserFormData {
  username: string;
  email: string;
  password: string;
  role_code: string;
  company_id: string;
  branch_id: string;
}

function CreateUserModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    reset,
    formState: { errors, isDirty },
  } = useForm<CreateUserFormData>({
    defaultValues: { username: '', email: '', password: '', role_code: '', company_id: '', branch_id: '' },
  });

  const roleCode = watch('role_code');
  const companyId = watch('company_id');

  const { roles, roleOptions, rolesLoading } = useRoleOptions();
  const selectedRole = roles.find((r) => r.code === roleCode);
  const needsCompany = selectedRole ? ['COMPANY', 'BRANCH'].includes(selectedRole.scope) : false;
  const needsBranch = selectedRole?.scope === 'BRANCH';

  const { data: companies = [], isLoading: companiesLoading } = useCompanies();
  const { data: branches = [], isLoading: branchesLoading } = useBranches(needsBranch && companyId ? companyId : null);

  const companyOptions = companies.map((c) => ({ value: String(c.id), label: c.name }));
  const branchOptions = branches.map((b) => ({ value: String(b.id), label: b.name }));

  const onSubmit = async (data: CreateUserFormData) => {
    setIsPending(true);
    const start = Date.now();
    try {
      await apiClient.rpc('user_create', {
        p_username: data.username,
        p_password: data.password,
        p_email: data.email.trim(),
        p_role_code: data.role_code,
        p_company_id: needsCompany ? Number(data.company_id) : null,
        p_branch_id: needsBranch ? Number(data.branch_id) : null,
      });
      addSnackbar({
        message: (
          <div className="alert alert-success">
            <CheckCircle size={18} />
            <div><div className="alert-title">{t('users.createSuccess')}</div></div>
          </div>
        ),
        type: 'success',
        duration: 3000,
      });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      reset();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 300) await new Promise(r => setTimeout(r, 300 - elapsed));
      setIsPending(false);
    }
  };

  const handleClose = () => {
    if (isDirty) { setConfirmCloseOpen(true); return; }
    forceClose();
  };

  const forceClose = () => {
    reset();
    setErrorMessage('');
    setShowPassword(false);
    setConfirmCloseOpen(false);
    onClose();
  };

  return (
    <>
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <form className="flex flex-col overflow-hidden" onSubmit={handleSubmit(onSubmit)}>
        <div className="modal-header">
          <h2 className="modal-title">{t('users.createUser')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
        </div>
        <div className="modal-content">
          <div className="form-grid">
            <div className="flex flex-col">
              <label className="form-label" htmlFor="cu-username">{t('users.username')}</label>
              <Input
                id="cu-username"
                placeholder={t('auth.enterUsername')}
                error={!!errors.username}
                {...register('username', { required: t('auth.usernameRequired') })}
              />
              <FormErrorMessage error={errors.username} />
            </div>

            <div className="flex flex-col">
              <label className="form-label" htmlFor="cu-email">{t('users.email')}</label>
              <Input
                id="cu-email"
                type="email"
                placeholder={t('users.enterEmail')}
                error={!!errors.email}
                {...register('email', {
                  required: t('users.emailRequired'),
                  pattern: { value: /^[^@\s]+@[^@\s]+\.[^@\s]+$/, message: t('users.emailInvalid') },
                })}
              />
              <FormErrorMessage error={errors.email} />
            </div>

            <div className="flex flex-col">
              <label className="form-label" htmlFor="cu-password">{t('auth.password')}</label>
              <Input
                id="cu-password"
                type={showPassword ? 'text' : 'password'}
                placeholder={t('auth.passwordHint')}
                error={!!errors.password}
                endIcon={showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                onEndIconClick={() => setShowPassword(!showPassword)}
                {...register('password', {
                  required: t('auth.passwordRequired'),
                  minLength: { value: 8, message: t('auth.passwordMinLength') },
                  validate: (v) => {
                    if (!/[A-Za-z]/.test(v)) return t('auth.passwordNeedLetter');
                    if (!/[0-9]/.test(v)) return t('auth.passwordNeedNumber');
                    return true;
                  },
                })}
              />
              <FormErrorMessage error={errors.password} />
            </div>

            <div className="flex flex-col">
              <label className="form-label">{t('users.roleCode')}</label>
              <Select
                options={roleOptions}
                value={roleCode}
                onChange={(val) => {
                  setValue('role_code', val as string, { shouldValidate: true });
                  setValue('company_id', '');
                  setValue('branch_id', '');
                }}
                placeholder={t('users.selectRole')}
                showChevron
                loading={rolesLoading}
                error={!!errors.role_code}
              />
              <input type="hidden" {...register('role_code', { required: t('users.selectRole') })} />
              <FormErrorMessage error={errors.role_code} />
            </div>

            {needsCompany && (
              <div className="flex flex-col">
                <label className="form-label">{t('users.companyId')}</label>
                <Select
                  options={companyOptions}
                  value={companyId}
                  onChange={(val) => {
                    setValue('company_id', val as string);
                    setValue('branch_id', '');
                  }}
                  placeholder={t('users.selectCompany')}
                  showChevron
                  loading={companiesLoading}
                />
              </div>
            )}

            {needsBranch && (
              <div className="flex flex-col">
                <label className="form-label">{t('users.branchId')}</label>
                <Select
                  options={branchOptions}
                  value={watch('branch_id')}
                  onChange={(val) => setValue('branch_id', val as string)}
                  placeholder={t('users.selectBranch')}
                  showChevron
                  loading={branchesLoading}
                  disabled={!companyId}
                />
              </div>
            )}
          </div>
        </div>
        <ModalErrorBand message={errorMessage} onDismiss={() => setErrorMessage('')} />
        <div className="modal-footer">
          <Button type="button" variant="ghost" onClick={handleClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" color="primary" disabled={isPending}>
            {isPending ? t('common.loading') : t('common.create')}
          </Button>
        </div>
      </form>
    </Modal>

    <Modal open={confirmCloseOpen} onClose={() => setConfirmCloseOpen(false)} maxWidth="24rem" width="100%">
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={() => setConfirmCloseOpen(false)}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
      </div>
    </Modal>
    </>
  );
}

// Edit user form
interface EditUserFormData {
  username: string;
  role_code: string;
  company_id: string;
  branch_id: string;
  is_active: boolean;
}

function EditUserModal({ user, open, onClose }: { user: VUser | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    watch,
    reset,
    formState: { errors, isDirty },
  } = useForm<EditUserFormData>({
    defaultValues: { username: '', role_code: '', company_id: '', branch_id: '', is_active: true },
  });

  useEffect(() => {
    if (user && open) {
      reset({
        username: user.username,
        role_code: user.role_code,
        company_id: user.company_id ? String(user.company_id) : '',
        branch_id: user.branch_id ? String(user.branch_id) : '',
        is_active: user.is_active,
      });
      setErrorMessage('');
    }
  }, [user, open, reset]);

  const roleCode = watch('role_code');
  const companyId = watch('company_id');

  const { roles, roleOptions, rolesLoading } = useRoleOptions(user?.role_code);
  const selectedRole = roles.find((r) => r.code === roleCode);
  const needsCompany = selectedRole ? ['COMPANY', 'BRANCH'].includes(selectedRole.scope) : false;
  const needsBranch = selectedRole?.scope === 'BRANCH';

  const { data: companies = [], isLoading: companiesLoading } = useCompanies();
  const { data: branches = [], isLoading: branchesLoading } = useBranches(needsBranch && companyId ? companyId : null);

  const companyOptions = companies.map((c) => ({ value: String(c.id), label: c.name }));
  const branchOptions = branches.map((b) => ({ value: String(b.id), label: b.name }));

  const onSubmit = async (data: EditUserFormData) => {
    if (!user) return;
    setIsPending(true);
    const start = Date.now();
    try {
      await apiClient.rpc('user_update', {
        p_user_id: user.id,
        p_username: data.username,
        p_company_id: needsCompany ? Number(data.company_id) : null,
        p_branch_id: needsBranch ? Number(data.branch_id) : null,
        p_role_code: data.role_code,
        p_is_active: data.is_active,
      });
      addSnackbar({
        message: (
          <div className="alert alert-success">
            <CheckCircle size={18} />
            <div><div className="alert-title">{t('users.updateSuccess')}</div></div>
          </div>
        ),
        type: 'success',
        duration: 3000,
      });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 300) await new Promise(r => setTimeout(r, 300 - elapsed));
      setIsPending(false);
    }
  };

  const handleClose = () => {
    if (isDirty) { setConfirmCloseOpen(true); return; }
    forceClose();
  };

  const forceClose = () => {
    setErrorMessage('');
    setConfirmCloseOpen(false);
    onClose();
  };

  return (
    <>
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <form className="flex flex-col overflow-hidden" onSubmit={handleSubmit(onSubmit)}>
        <div className="modal-header">
          <h2 className="modal-title">{t('users.editUser')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
        </div>
        <div className="modal-content">
          <div className="form-grid">
            <div className="flex flex-col">
              <label className="form-label" htmlFor="eu-username">{t('users.username')}</label>
              <Input
                id="eu-username"
                placeholder={t('auth.enterUsername')}
                error={!!errors.username}
                {...register('username', { required: t('auth.usernameRequired') })}
              />
              <FormErrorMessage error={errors.username} />
            </div>

            <div className="flex flex-col">
              <label className="form-label">{t('users.roleCode')}</label>
              <Select
                options={roleOptions}
                value={roleCode}
                onChange={(val) => {
                  setValue('role_code', val as string, { shouldValidate: true });
                  setValue('company_id', '');
                  setValue('branch_id', '');
                }}
                placeholder={t('users.selectRole')}
                showChevron
                loading={rolesLoading}
                error={!!errors.role_code}
              />
              <input type="hidden" {...register('role_code', { required: t('users.selectRole') })} />
              <FormErrorMessage error={errors.role_code} />
            </div>

            {needsCompany && (
              <div className="flex flex-col">
                <label className="form-label">{t('users.companyId')}</label>
                <Select
                  options={companyOptions}
                  value={companyId}
                  onChange={(val) => {
                    setValue('company_id', val as string);
                    setValue('branch_id', '');
                  }}
                  placeholder={t('users.selectCompany')}
                  showChevron
                  loading={companiesLoading}
                />
              </div>
            )}

            {needsBranch && (
              <div className="flex flex-col">
                <label className="form-label">{t('users.branchId')}</label>
                <Select
                  options={branchOptions}
                  value={watch('branch_id')}
                  onChange={(val) => setValue('branch_id', val as string)}
                  placeholder={t('users.selectBranch')}
                  showChevron
                  loading={branchesLoading}
                  disabled={!companyId}
                />
              </div>
            )}

            <div className="flex items-center justify-between">
              <label className="form-label mb-0" htmlFor="eu-is-active">{t('users.isActive')}</label>
              <Controller
                name="is_active"
                control={control}
                render={({ field: { onChange, value, ref } }) => (
                  <Switch
                    ref={ref}
                    id="eu-is-active"
                    checked={value}
                    onChange={(e) => onChange(e.target.checked)}
                  />
                )}
              />
            </div>
          </div>
        </div>
        <ModalErrorBand message={errorMessage} onDismiss={() => setErrorMessage('')} />
        <div className="modal-footer">
          <Button type="button" variant="ghost" onClick={handleClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" color="primary" disabled={isPending}>
            {isPending ? t('common.loading') : t('common.save')}
          </Button>
        </div>
      </form>
    </Modal>

    <Modal open={confirmCloseOpen} onClose={() => setConfirmCloseOpen(false)} maxWidth="24rem" width="100%">
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={() => setConfirmCloseOpen(false)}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
      </div>
    </Modal>
    </>
  );
}

// Password management modal (set password / reset password)
interface SetPasswordFormData {
  password: string;
  confirmPassword: string;
}

// Admin pastes the password from chat/notes — a stray leading/trailing space or a
// newline silently becomes part of the password, and the staff member is then
// locked out with no way to see why. Strip edge whitespace + control chars before
// sending. Inner spaces are legal (backend policy allows them) so keep those.
function sanitizePassword(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
}

// Matches auth.require_password_ok: >= 8 chars, at least one letter and one digit.
function passwordRuleError(t: (k: string) => string, v: string): string | true {
  if (v.length < 8) return t('users.passwordRules');
  if (!/[A-Za-z]/.test(v)) return t('users.passwordRules');
  if (!/[0-9]/.test(v)) return t('users.passwordRules');
  return true;
}

function PasswordModal({ user, open, onClose }: { user: VUser | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [mode, setMode] = useState<'set' | 'reset'>('set');
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [errorKey, setErrorKey] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [forceChange, setForceChange] = useState(true);
  const [tempPassword, setTempPassword] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    reset: resetForm,
    formState: { errors },
  } = useForm<SetPasswordFormData>({
    defaultValues: { password: '', confirmPassword: '' },
  });

  const switchMode = (newMode: 'set' | 'reset') => {
    setMode(newMode);
    resetForm();
    setErrorMessage('');
    setShowPassword(false);
    setShowConfirm(false);
    setForceChange(true);
  };

  const handleClose = () => {
    setMode('set');
    setForceChange(true);
    resetForm();
    setErrorMessage('');
    setShowPassword(false);
    setShowConfirm(false);
    setTempPassword(null);
    onClose();
  };

  const onSetPassword = async (data: SetPasswordFormData) => {
    if (!user) return;
    setIsPending(true);
    const start = Date.now();
    try {
      // Send the sanitized value — the same string we validated, never the raw
      // paste with a trailing newline the admin can't see.
      await apiClient.rpc('user_set_password', {
        p_user_id: user.id,
        p_new_password: sanitizePassword(data.password),
        p_force_change: forceChange,
      });
      addSnackbar({
        message: (
          <div className="alert alert-success">
            <CheckCircle size={18} />
            <div>
              <div className="alert-title">{t('users.setPasswordSuccess', { username: user.username })}</div>
              <div className="alert-description mt-0.5">{t('users.setPasswordSignedOutNote')}</div>
            </div>
          </div>
        ),
        type: 'success',
        duration: 5000,
      });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      handleClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
      setErrorKey(k => k + 1);
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 300) await new Promise(r => setTimeout(r, 300 - elapsed));
      setIsPending(false);
    }
  };

  const onResetPassword = async () => {
    if (!user) return;
    setIsPending(true);
    const start = Date.now();
    try {
      const result = await apiClient.rpc<{ temp_password: string }>('user_reset_password', {
        p_user_id: user.id,
      });
      setTempPassword(result.temp_password);
      addSnackbar({
        message: (
          <div className="alert alert-success">
            <CheckCircle size={18} />
            <div><div className="alert-title">{t('users.resetPasswordSuccess', { username: user.username })}</div></div>
          </div>
        ),
        type: 'success',
        duration: 3000,
      });
      queryClient.invalidateQueries({ queryKey: ['users'] });
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
      setErrorKey(k => k + 1);
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 300) await new Promise(r => setTimeout(r, 300 - elapsed));
      setIsPending(false);
    }
  };

  const copyTempPassword = async () => {
    if (!tempPassword) return;
    await navigator.clipboard.writeText(tempPassword);
    addSnackbar({
      message: (
        <div className="alert alert-success">
          <CheckCircle size={18} />
          <div><div className="alert-title">{t('users.tempPasswordCopied')}</div></div>
        </div>
      ),
      type: 'success',
      duration: 2000,
    });
  };

  // After reset success: show temp password
  if (tempPassword) {
    return (
      <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
        <div className="flex flex-col overflow-hidden">
          <div className="modal-header">
            <h2 className="modal-title">{t('users.resetPassword')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>
          <div className="modal-content">
            <div className="alert alert-success mb-4">
              <CheckCircle size={18} />
              <div><div className="alert-description">{t('users.resetPasswordSuccess', { username: user?.username })}</div></div>
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('users.tempPasswordLabel')}</label>
              {/* Big + monospace + copyable — this string is shown ONCE and is the
                  only way anyone learns the new password. */}
              <div className="flex gap-2 items-stretch">
                <div className="flex-1 min-w-0 flex items-center px-3 py-2 rounded-md bg-surface-shallow border border-line font-mono text-lg tracking-wide select-all break-all">
                  {tempPassword}
                </div>
                <Button type="button" variant="outline" startIcon={<Copy size={16} />} onClick={copyTempPassword} aria-label={t('users.copyTempPassword')} />
              </div>
              <div className="alert alert-warning mt-3">
                <AlertTriangle size={16} />
                <div>
                  <div className="alert-description">{t('users.tempPasswordSeenOnce')}</div>
                  <div className="alert-description mt-1">{t('users.tempPasswordFirstLogin')}</div>
                </div>
              </div>
            </div>
          </div>
          <div className="modal-footer">
            <Button type="button" color="primary" onClick={handleClose}>
              {t('common.done')}
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  const modeButtonClass = (active: boolean) =>
    `flex-1 py-1.5 text-sm font-medium rounded transition-colors cursor-pointer ${
      active
        ? 'bg-primary text-primary-contrast'
        : 'text-subtle hover:bg-surface-hover'
    }`;

  return (
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t('users.passwordManage')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
        </div>
        <div className="modal-content">
          {/* Mode toggle */}
          <div className="flex gap-1 p-1 bg-surface-sunken rounded mb-4">
            <button type="button" className={modeButtonClass(mode === 'set')} onClick={() => switchMode('set')}>
              {t('users.setPassword')}
            </button>
            <button type="button" className={modeButtonClass(mode === 'reset')} onClick={() => switchMode('reset')}>
              {t('users.resetPassword')}
            </button>
          </div>

          {errorMessage && (
            <div key={errorKey} className="alert alert-danger mb-4 animate-pop-in">
              <XCircle size={18} />
              <div><div className="alert-description">{errorMessage}</div></div>
            </div>
          )}

          {mode === 'set' ? (
            <form id="set-password-form" onSubmit={handleSubmit(onSetPassword)}>
              <div className="form-grid">
                <div className="flex flex-col">
                  <label className="form-label" htmlFor="pm-password">{t('users.newPassword')}</label>
                  <Input
                    id="pm-password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder={t('users.enterNewPassword')}
                    error={!!errors.password}
                    endIcon={showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    onEndIconClick={() => setShowPassword(!showPassword)}
                    {...register('password', {
                      required: t('users.passwordRequired'),
                      validate: (v) => passwordRuleError(t, sanitizePassword(v)),
                    })}
                  />
                  {errors.password ? (
                    <FormErrorMessage error={errors.password} />
                  ) : (
                    <p className="text-xs text-subtle mt-1">{t('users.passwordRules')}</p>
                  )}
                </div>
                <div className="flex flex-col">
                  <label className="form-label" htmlFor="pm-confirm">{t('users.confirmPassword')}</label>
                  <Input
                    id="pm-confirm"
                    type={showConfirm ? 'text' : 'password'}
                    placeholder={t('users.enterConfirmPassword')}
                    error={!!errors.confirmPassword}
                    endIcon={showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
                    onEndIconClick={() => setShowConfirm(!showConfirm)}
                    {...register('confirmPassword', {
                      required: t('users.passwordRequired'),
                      // Compare sanitized-vs-sanitized so a stray edge space in one
                      // field but not the other doesn't cause a confusing mismatch.
                      validate: (v) => sanitizePassword(v) === sanitizePassword(watch('password')) || t('users.passwordMismatch'),
                    })}
                  />
                  <FormErrorMessage error={errors.confirmPassword} />
                </div>
                <LabeledCheckbox
                  label={t('users.forceChangeOnFirstLogin')}
                  checked={forceChange}
                  onChange={(e) => setForceChange(e.target.checked)}
                />
              </div>
            </form>
          ) : (
            <p
              className="text-sm"
              dangerouslySetInnerHTML={{
                __html: t('users.confirmResetPassword', { username: user?.username ?? '' }),
              }}
            />
          )}
        </div>
        <div className="modal-footer">
          <Button type="button" variant="ghost" onClick={handleClose}>
            {t('common.cancel')}
          </Button>
          {mode === 'set' ? (
            <Button type="submit" form="set-password-form" color="primary" disabled={isPending}>
              {isPending ? t('common.loading') : t('users.setPassword')}
            </Button>
          ) : (
            <Button type="button" color="primary" disabled={isPending} onClick={onResetPassword}>
              {isPending ? t('common.loading') : t('users.resetPassword')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

// Change role modal
interface ChangeRoleFormData {
  role_code: string;
}

function ChangeRoleModal({ user, open, onClose }: { user: VUser | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [isPending, setIsPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    reset,
    formState: { errors, isDirty },
  } = useForm<ChangeRoleFormData>({
    defaultValues: { role_code: '' },
  });

  useEffect(() => {
    if (user && open) {
      reset({ role_code: user.role_code });
      setErrorMessage('');
    }
  }, [user, open, reset]);

  const roleCode = watch('role_code');

  const { roleOptions, rolesLoading } = useRoleOptions(user?.role_code);
  const { data: roles = [] } = useRoles();

  const onSubmit = async (data: ChangeRoleFormData) => {
    if (!user) return;
    setIsPending(true);
    const start = Date.now();
    try {
      // A role above branch level carries no branch (and a holding/global one no company).
      // user_change_role keeps the user's current branch, which the database refuses for
      // such a role ("Role scope does not match the user org scope") — so those go through
      // user_change_role_and_scope with the levels below the role cleared (NOTICE 1631 §3.1).
      // A branch role keeps the plain call: the user's own branch stays.
      const scope = roles.find(r => r.code === data.role_code)?.scope;
      if (scope && scope !== 'BRANCH') {
        await apiClient.rpc('user_change_role_and_scope', {
          p_user_id: user.id,
          p_new_role_code: data.role_code,
          p_holding_id: user.holding_id,
          p_company_id: scope === 'COMPANY' ? user.company_id : null,
          p_branch_id: null,
        });
      } else {
        await apiClient.rpc('user_change_role', {
          p_user_id: user.id,
          p_new_role_code: data.role_code,
        });
      }
      addSnackbar({
        message: (
          <div className="alert alert-success">
            <CheckCircle size={18} />
            <div><div className="alert-title">{t('users.changeRoleSuccess', { username: user.username })}</div></div>
          </div>
        ),
        type: 'success',
        duration: 3000,
      });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 300) await new Promise(r => setTimeout(r, 300 - elapsed));
      setIsPending(false);
    }
  };

  const handleClose = () => {
    if (isDirty) { setConfirmCloseOpen(true); return; }
    forceClose();
  };

  const forceClose = () => {
    setErrorMessage('');
    setConfirmCloseOpen(false);
    onClose();
  };

  return (
    <>
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <form className="flex flex-col overflow-hidden" onSubmit={handleSubmit(onSubmit)}>
        <div className="modal-header">
          <h2 className="modal-title">{t('users.changeRole')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
        </div>
        <div className="modal-content">
          <div className="form-grid">
            <div className="flex flex-col">
              <label className="form-label">{t('users.roleCode')}</label>
              <Select
                options={roleOptions}
                value={roleCode}
                onChange={(val) => setValue('role_code', val as string, { shouldValidate: true })}
                placeholder={t('users.selectRole')}
                showChevron
                loading={rolesLoading}
                error={!!errors.role_code}
              />
              <input type="hidden" {...register('role_code', { required: t('users.selectRole') })} />
              <FormErrorMessage error={errors.role_code} />
            </div>
          </div>
        </div>
        <ModalErrorBand message={errorMessage} onDismiss={() => setErrorMessage('')} />
        <div className="modal-footer">
          <Button type="button" variant="ghost" onClick={handleClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" color="primary" disabled={isPending}>
            {isPending ? t('common.loading') : t('common.save')}
          </Button>
        </div>
      </form>
    </Modal>

    <Modal open={confirmCloseOpen} onClose={() => setConfirmCloseOpen(false)} maxWidth="24rem" width="100%">
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={() => setConfirmCloseOpen(false)}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
      </div>
    </Modal>
    </>
  );
}

export function UsersPage() {
  const { t } = useTranslation();
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filterHolding, setFilterHolding] = useState('');
  const [filterCompany, setFilterCompany] = useState('');
  const [filterBranch, setFilterBranch] = useState('');
  const [filterRole, setFilterRole] = useState('');
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [createOpen, setCreateOpen] = useState(false);
  const [editUser, setEditUser] = useState<VUser | null>(null);
  const [toggleActiveUser, setToggleActiveUser] = useState<VUser | null>(null);
  const [deleteUser, setDeleteUser] = useState<VUser | null>(null);
  const [passwordUser, setPasswordUser] = useState<VUser | null>(null);
  const [changeRoleUser, setChangeRoleUser] = useState<VUser | null>(null);
  const [grantsUser, setGrantsUser] = useState<VUser | null>(null);
  const [linksUser, setLinksUser] = useState<VUser | null>(null);
  const [bulkAction, setBulkAction] = useState<{ action: 'deactivate' | 'activate'; users: VUser[] } | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);

  // Granting used to be a holding-admin act alone. Since mig 1305 a company
  // admin grants within their own company, so they get the action for their own
  // people — the call refuses anyone else's, naming the reason, and the list of
  // permissions is filtered to the ones they may actually hand out.
  // Visibility only — the RPC enforces all of it regardless of what we render.
  const { user: currentUser } = useAuth();
  const isHoldingWide = ['HOLDING_ADMIN', 'SYSTEM_DEV'].includes(currentUser?.role_code ?? '');
  const isCompanyAdmin = currentUser?.role_code === 'COMPANY_ADMIN';
  const canGrant = isHoldingWide || isCompanyAdmin;

  /**
   * Whether this particular person can be granted to by the viewer.
   *
   * A company admin reaches only their own company's people: someone at another
   * company, or at holding level with no company at all, is refused with an
   * out-of-scope error. Hiding the action for those rows keeps the refusal off
   * the screen entirely.
   */
  const canGrantTo = (row: VUser) => canGrantToShared(currentUser, row);

  const activeFilterCount = [filterRole, filterHolding, filterCompany, filterBranch].filter(Boolean).length + (sorting.length > 0 ? 1 : 0);

  // Filter dropdown data
  const { data: holdings = [], isLoading: holdingsLoading } = useHoldings();
  const { data: roles = [], isLoading: rolesLoading } = useRoles();
  const { data: filterCompanies = [], isLoading: filterCompaniesLoading } = useCompanies(filterHolding || undefined);
  const { data: filterBranches = [], isLoading: filterBranchesLoading } = useBranches(filterCompany || null);

  const holdingOptions = holdings.map((h) => ({ value: String(h.id), label: h.name }));
  const roleFilterOptions = roles.map((r) => ({ value: r.code, label: getRoleLabel(t, r.code) }));
  const roleMap = useMemo(() => new Map(roles.map(r => [r.code, getRoleLabel(t, r.code)])), [roles, t]);
  const companyFilterOptions = filterCompanies.map((c) => ({ value: String(c.id), label: c.name }));
  const branchFilterOptions = filterBranches.map((b) => ({ value: String(b.id), label: b.name }));

  const buildEndpoint = useCallback(() => {
    const params: string[] = [];
    if (search.trim()) {
      params.push(`username=ilike.*${encodeURIComponent(search.trim())}*`);
    }
    if (filterHolding) params.push(`holding_id=eq.${filterHolding}`);
    if (filterCompany) params.push(`company_id=eq.${filterCompany}`);
    if (filterBranch) params.push(`branch_id=eq.${filterBranch}`);
    if (filterRole) params.push(`role_code=eq.${filterRole}`);
    // Sorting
    if (sorting.length > 0) {
      const order = sorting.map((s) => `${s.id}.${s.desc ? 'desc' : 'asc'}`).join(',');
      params.push(`order=${order}`);
    }
    const qs = params.length > 0 ? `?${params.join('&')}` : '';
    return `/v_users${qs}`;
  }, [search, filterHolding, filterCompany, filterBranch, filterRole, sorting]);

  const { data, isError, error, isFetching } = useQuery({
    queryKey: ['users', pageIndex, pageSize, search, filterHolding, filterCompany, filterBranch, filterRole, sorting],
    queryFn: () => apiClient.getPaginated<VUser>(buildEndpoint(), { page: pageIndex + 1, pageSize }),
    placeholderData: keepPreviousData,
  });

  const users = data?.data ?? [];
  const totalCount = data?.totalCount ?? 0;
  const selectedCount = Object.keys(rowSelection).length;
  const getSelectedUsers = () => Object.keys(rowSelection).map((i) => users[Number(i)]).filter(Boolean);

  const handleDebouncedSearch = (value: string) => {
    setSearch(value);
    setPageIndex(0);
    setRowSelection({});
  };

  const resetFilters = () => {
    setPageIndex(0);
    setRowSelection({});
  };

  const columns: ColumnDef<VUser>[] = [
    createSelectColumn<VUser>(),
    {
      accessorKey: 'username',
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('users.username')} />,
      cell: ({ row }) => (
        <div>
          <div className="text-xs font-medium">{row.getValue('username')}</div>
          <div className="text-[11px] text-subtle">{roleMap.get(row.original.role_code) ?? row.original.role_code}</div>
        </div>
      ),
    },
    {
      accessorKey: 'role_scope',
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('users.scope')} />,
      cell: ({ row }) => (
        <Badge size="sm" className="capitalize">
          {row.getValue('role_scope')}
        </Badge>
      ),
    },
    {
      accessorKey: 'company_name',
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('users.company')} />,
      cell: ({ row }) => {
        const company = row.getValue('company_name') as string | null;
        const branch = row.original.branch_name;
        if (!company) return <span className="opacity-30">—</span>;
        return (
          <div>
            <div className="text-xs">{company}</div>
            {branch && <div className="text-[11px] text-subtle">{branch}</div>}
          </div>
        );
      },
    },
    {
      accessorKey: 'is_active',
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('users.status')} />,
      cell: ({ row }) => {
        const active = row.getValue('is_active') as boolean;
        return (
          <Badge size="sm" color={active ? 'success' : 'danger'}>
            {active ? t('users.active') : t('users.inactive')}
          </Badge>
        );
      },
    },
    {
      id: 'actions',
      header: () => null,
      cell: ({ row }) => <RowActions user={row.original} onEdit={setEditUser} onChangeRole={setChangeRoleUser} onPasswordManage={setPasswordUser} onLinks={setLinksUser} onGrants={canGrant && canGrantTo(row.original) ? setGrantsUser : null} onToggleActive={setToggleActiveUser} onDelete={setDeleteUser} />,
      enableSorting: false,
      className: 'w-10',
    },
  ];

  return (
    <>
      {/* Mobile header */}
      <MobileHeader className="mobile-header-bordered md:hidden">
        <div className="mobile-header-start">
          <button
            className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
            aria-label="Open menu"
            onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
          >
            <ArrowRightFromLine size={18} />
          </button>
        </div>
        <div className="mobile-header-title mobile-header-title-truncate">
          {t('users.title')}
        </div>
        <div className="mobile-header-end px-2">
          <button
            className="flex items-center justify-center w-8 h-8 rounded hover:bg-surface-hover cursor-pointer text-current"
            aria-label={t('common.create')}
            onClick={() => setCreateOpen(true)}
          >
            <Plus size={18} />
          </button>
        </div>
      </MobileHeader>

      <div className="page-content responsive-dvh-mobile-header">
        {/* Desktop header */}
        <div className="flex items-center justify-between mb-4 flex-none max-md:hidden">
          <h1 className="heading-2">{t('users.title')}</h1>
          <Button color="primary" size="sm" startIcon={<Plus size={16} />} onClick={() => setCreateOpen(true)}>
            {t('common.create')}
          </Button>
        </div>

        {/* Filters bar */}
        <div className="flex-none pb-4 space-y-3">
          <div className="flex items-center gap-2">
            {/* Search — always visible */}
            <div className="flex-1 min-w-0">
              <SearchInput
                value={searchInput}
                onChange={setSearchInput}
                onDebouncedChange={handleDebouncedSearch}
                size="sm"
                className="w-full"
              />
            </div>
            {/* Role — visible ≥sm */}
            <div className="hidden sm:block flex-1 min-w-0">
              <Select
                options={roleFilterOptions}
                value={filterRole || null}
                onChange={(val) => {
                  setFilterRole((val as string) ?? '');
                  resetFilters();
                }}
                placeholder={t('users.allRoles')}
                size="sm"
                showChevron
                clearable
                searchable={false}
                loading={rolesLoading}
              />
            </div>
            {/* Holding — visible ≥md */}
            <div className="hidden md:block flex-1 min-w-0">
              <Select
                options={holdingOptions}
                value={filterHolding || null}
                onChange={(val) => {
                  setFilterHolding((val as string) ?? '');
                  setFilterCompany('');
                  setFilterBranch('');
                  resetFilters();
                }}
                placeholder={t('users.allHoldings')}
                size="sm"
                showChevron
                clearable
                loading={holdingsLoading}
              />
            </div>
            {/* Company — visible ≥lg */}
            <div className="hidden lg:block flex-1 min-w-0">
              <Select
                options={companyFilterOptions}
                value={filterCompany || null}
                onChange={(val) => {
                  setFilterCompany((val as string) ?? '');
                  setFilterBranch('');
                  resetFilters();
                }}
                placeholder={t('users.allCompanies')}
                size="sm"
                showChevron
                clearable
                loading={filterCompaniesLoading}
              />
            </div>
            {/* Branch — visible ≥xl */}
            <div className="hidden xl:block flex-1 min-w-0">
              <Select
                options={branchFilterOptions}
                value={filterBranch || null}
                onChange={(val) => {
                  setFilterBranch((val as string) ?? '');
                  resetFilters();
                }}
                placeholder={t('users.allBranches')}
                size="sm"
                showChevron
                clearable
                loading={filterBranchesLoading}
                disabled={!filterCompany}
              />
            </div>
            {/* Filter popover — visible <xl (when not all filters are inline) */}
            <div className="xl:hidden shrink-0">
              <PopOver
                isOpen={filterOpen}
                onClose={() => setFilterOpen(false)}
                placement="bottom"
                align="end"
                maxWidth="300px"
                maxHeight="400px"
                trigger={
                  <div className="relative inline-flex">
                    <Button
                      variant="outline"
                      size="sm"
                      startIcon={<SlidersHorizontal size={16} />}
                      onClick={() => setFilterOpen(!filterOpen)}
                    />
                    {activeFilterCount > 0 && (
                      <span className="absolute -top-1 -right-1 bg-primary text-white text-[10px] rounded-full w-3.5 h-3.5 flex items-center justify-center leading-none pointer-events-none">
                        {activeFilterCount}
                      </span>
                    )}
                  </div>
                }
              >
                <div className="flex flex-col gap-3 p-3">
                  <div className="text-xs font-medium text-subtle uppercase tracking-wide">{t('common.filters')}</div>
                  {/* Only show filters that are hidden at current breakpoint — but since
                      we can't detect breakpoint in JS, show all filters in the popover.
                      Duplicate state is fine since they share the same state variables. */}
                  <Select
                    options={roleFilterOptions}
                    value={filterRole || null}
                    onChange={(val) => {
                      setFilterRole((val as string) ?? '');
                      resetFilters();
                    }}
                    placeholder={t('users.allRoles')}
                    size="sm"
                    showChevron
                    clearable
                    searchable={false}
                    loading={rolesLoading}
                  />
                  <Select
                    options={holdingOptions}
                    value={filterHolding || null}
                    onChange={(val) => {
                      setFilterHolding((val as string) ?? '');
                      setFilterCompany('');
                      setFilterBranch('');
                      resetFilters();
                    }}
                    placeholder={t('users.allHoldings')}
                    size="sm"
                    showChevron
                    clearable
                    loading={holdingsLoading}
                  />
                  <Select
                    options={companyFilterOptions}
                    value={filterCompany || null}
                    onChange={(val) => {
                      setFilterCompany((val as string) ?? '');
                      setFilterBranch('');
                      resetFilters();
                    }}
                    placeholder={t('users.allCompanies')}
                    size="sm"
                    showChevron
                    clearable
                    loading={filterCompaniesLoading}
                  />
                  <Select
                    options={branchFilterOptions}
                    value={filterBranch || null}
                    onChange={(val) => {
                      setFilterBranch((val as string) ?? '');
                      resetFilters();
                    }}
                    placeholder={t('users.allBranches')}
                    size="sm"
                    showChevron
                    clearable
                    loading={filterBranchesLoading}
                    disabled={!filterCompany}
                  />
                  <div className="text-xs font-medium text-subtle uppercase tracking-wide mt-1">{t('common.sortBy')}</div>
                  <Select
                    options={[
                      { value: 'username', label: t('users.username') },
                      { value: 'role_scope', label: t('users.scope') },
                      { value: 'company_name', label: t('users.company') },
                      { value: 'is_active', label: t('users.status') },
                    ]}
                    value={sorting[0]?.id ?? null}
                    onChange={(val) => {
                      if (val) setSorting([{ id: val as string, desc: sorting[0]?.desc ?? false }]);
                      else setSorting([]);
                      setPageIndex(0);
                    }}
                    placeholder={t('common.sortBy')}
                    size="sm"
                    showChevron
                    clearable
                    searchable={false}
                  />
                  {sorting.length > 0 && (
                    <Select
                      options={[
                        { value: 'asc', label: t('common.ascending') },
                        { value: 'desc', label: t('common.descending') },
                      ]}
                      value={sorting[0]?.desc ? 'desc' : 'asc'}
                      onChange={(val) => {
                        setSorting([{ id: sorting[0].id, desc: (val as string) === 'desc' }]);
                        setPageIndex(0);
                      }}
                      size="sm"
                      showChevron
                      searchable={false}
                    />
                  )}
                </div>
              </PopOver>
            </div>
          </div>
          {selectedCount > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-subtle">
                {t('users.selectedCount', { count: selectedCount })}
              </span>
              <Button variant="outline" size="sm" startIcon={<Ban size={14} />} onClick={() => setBulkAction({ action: 'deactivate', users: getSelectedUsers() })}>
                {t('users.deactivate')}
              </Button>
              <Button variant="outline" size="sm" color="danger" startIcon={<ShieldCheck size={14} />} onClick={() => setBulkAction({ action: 'activate', users: getSelectedUsers() })}>
                {t('users.activate')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setRowSelection({})}>
                {t('users.clearSelection')}
              </Button>
            </div>
          )}
        </div>

        {isError && (
          <div className="px-6">
            <div className="border border-line bg-surface p-6 rounded-lg text-center">
              <div className="text-danger mb-4">{error instanceof Error ? error.message : t('common.error')}</div>
            </div>
          </div>
        )}

        {/* Desktop: DataTable */}
        {!isError && (
          <DataTable
            data={users}
            columns={columns}
            enableSorting
            manualSorting
            sorting={sorting}
            onSortingChange={(updater) => {
              const next = typeof updater === 'function' ? updater(sorting) : updater;
              setSorting(next);
              setPageIndex(0);
            }}
            enablePagination
            pageIndex={pageIndex}
            pageSize={pageSize}
            pageSizeOptions={[10, 25, 50]}
            rowCount={totalCount}
            onPageChange={({ pageIndex: pi, pageSize: ps }) => {
              setPageIndex(pi);
              setPageSize(ps);
              setRowSelection({});
            }}
            enableRowSelection
            rowSelection={rowSelection}
            onRowSelectionChange={setRowSelection}
            outlined
            className={`flex-1 min-h-0 hidden md:flex ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}
            noResults={
              <div className="p-8 text-center text-subtle">
                {t('users.empty')}
              </div>
            }
          />
        )}

        {/* Mobile: Card list */}
        {!isError && (
          <div className={`flex-1 min-h-0 flex flex-col md:hidden ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
            <div className="flex-1 overflow-auto better-scroll pb-8">
              {users.length === 0 ? (
                <div className="p-8 text-center text-subtle">
                  {t('users.empty')}
                </div>
              ) : (
                <div className="flex flex-col divide-y divide-line">
                  {users.map((user) => (
                    <div key={user.id} className="flex items-center gap-3 px-1 py-3">
                      <div className="flex-1 min-w-0">
                        <div className="font-medium truncate">{user.username}</div>
                        <div className="text-sm text-subtle truncate">{roleMap.get(user.role_code) ?? user.role_code}</div>
                        <div className="flex items-center gap-2 mt-1">
                          <Badge size="sm" className="capitalize">{user.role_scope}</Badge>
                          {user.company_name && (
                            <span className="text-xs text-subtle truncate">{user.company_name}</span>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0">
                        <Badge size="sm" color={user.is_active ? 'success' : 'danger'}>
                          {user.is_active ? t('users.active') : t('users.inactive')}
                        </Badge>
                      </div>
                      <RowActions
                        user={user}
                        onEdit={setEditUser}
                        onChangeRole={setChangeRoleUser}
                        onPasswordManage={setPasswordUser}
                        onLinks={setLinksUser}
                        onGrants={canGrant && canGrantTo(user) ? setGrantsUser : null}
                        onToggleActive={setToggleActiveUser}
                        onDelete={setDeleteUser}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
            <DataTableFooter
              currentPage={pageIndex + 1}
              totalPages={Math.ceil(totalCount / pageSize)}
              onPageChange={(p) => { setPageIndex(p - 1); setRowSelection({}); }}
              pageSize={pageSize}
              pageSizeOptions={[10, 25, 50]}
              onPageSizeChange={(ps) => { setPageSize(ps); setPageIndex(0); setRowSelection({}); }}
              totalRows={totalCount}
            />
          </div>
        )}
      </div>

      <CreateUserModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <EditUserModal user={editUser} open={!!editUser} onClose={() => setEditUser(null)} />
      <ToggleActiveModal user={toggleActiveUser} open={!!toggleActiveUser} onClose={() => setToggleActiveUser(null)} />
      <DeleteUserModal user={deleteUser} open={!!deleteUser} onClose={() => setDeleteUser(null)} />
      <PasswordModal user={passwordUser} open={!!passwordUser} onClose={() => setPasswordUser(null)} />
      <ChangeRoleModal user={changeRoleUser} open={!!changeRoleUser} onClose={() => setChangeRoleUser(null)} />
      <UserPermissionGrantsModal user={grantsUser} open={!!grantsUser} onClose={() => setGrantsUser(null)} />
      <UserLinksAdminModal user={linksUser} open={!!linksUser} onClose={() => setLinksUser(null)} />
      <BulkActionModal
        action={bulkAction?.action ?? 'deactivate'}
        users={bulkAction?.users ?? []}
        open={!!bulkAction}
        onClose={() => { setBulkAction(null); setRowSelection({}); }}
      />
    </>
  );
}
