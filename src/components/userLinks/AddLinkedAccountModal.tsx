import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input, Modal, FormErrorMessage } from 'tsp-form';
import { Eye, EyeOff } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { MY_USER_LINKS_KEY, workplaceLabel } from '../../lib/userLinks';
import { ModalErrorBand } from '../ModalErrorBand';
import { ActionDoneView } from '../../pages/contracts/ActionDoneView';
import { getRoleLabel } from '../../lib/roleLabel';

interface FormData {
  username: string;
  password: string;
}

interface LinkAddResult {
  link_id: number;
  linked_via: string;
  account: {
    user_id: number;
    username: string;
    role_code: string;
    holding_name: string | null;
    company_name: string | null;
    branch_name: string | null;
  };
}

/**
 * "Add account" (user_link_switch §4.4): the other account's username and
 * password, once. The password goes to the RPC and nowhere else — it lives
 * only in this form's state and is reset when the dialog closes. Linking does
 * not switch: the user stays on the current account.
 */
export function AddLinkedAccountModal({ open, onClose, initialUsername }: {
  open: boolean;
  onClose: () => void;
  /** Re-linking a link that ended: the other account's username, prefilled. */
  initialUsername?: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [result, setResult] = useState<LinkAddResult | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<FormData>({ defaultValues: { username: '', password: '' } });

  useEffect(() => {
    if (open) reset({ username: initialUsername ?? '', password: '' });
  }, [open, initialUsername, reset]);

  const onSubmit = async (data: FormData) => {
    setErrorMessage('');
    try {
      const res = await apiClient.rpc<LinkAddResult>('user_link_add', {
        p_username: data.username,
        p_password: data.password,
      });
      // Drop the typed password at once — the done view needs only the answer.
      reset({ username: '', password: '' });
      setResult(res);
      setView('done');
      queryClient.invalidateQueries({ queryKey: MY_USER_LINKS_KEY });
    } catch (err) {
      // Wrong password answers 422 (not 401), so this stays a form error and
      // never logs the user out.
      setErrorMessage(err instanceof ApiError ? translateApiError(err, t) : t('common.error'));
    }
  };

  const forceClose = () => {
    reset({ username: '', password: '' });
    setErrorMessage('');
    setShowPassword(false);
    setConfirmCloseOpen(false);
    setView('form');
    setResult(null);
    onClose();
  };

  const handleClose = () => {
    if (view === 'form' && isDirty) { setConfirmCloseOpen(true); return; }
    forceClose();
  };

  const account = result?.account;

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%" ariaLabel={t('userLinks.add.title')}>
        {view === 'done' && account ? (
          <div className="flex flex-col overflow-hidden">
            <div className="modal-header">
              <h2 className="modal-title">{t('userLinks.add.title')}</h2>
              <button type="button" className="modal-close-btn" onClick={forceClose} aria-label={t('common.close')}>×</button>
            </div>
            <ActionDoneView
              headline={t('userLinks.add.done')}
              contractCode={account.username}
              detailRows={[
                { label: t('userLinks.role'), value: getRoleLabel(t, account.role_code) },
                ...(workplaceLabel(account) ? [{ label: t('userLinks.workplace'), value: workplaceLabel(account) }] : []),
              ]}
              extras={<p className="text-sm text-subtle">{t('userLinks.add.doneHint')}</p>}
              onClose={forceClose}
            />
          </div>
        ) : (
          <form className="flex flex-col overflow-hidden" onSubmit={handleSubmit(onSubmit)}>
            <div className="modal-header">
              <h2 className="modal-title">{t('userLinks.add.title')}</h2>
              <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>×</button>
            </div>
            <div className="modal-content">
              <div className="form-grid">
                <p className="text-sm text-subtle">{t('userLinks.add.intro')}</p>
                <div className="flex flex-col">
                  <label className="form-label" htmlFor="ula-username">{t('userLinks.add.username')}</label>
                  <Input
                    id="ula-username"
                    autoComplete="off"
                    autoCapitalize="none"
                    error={!!errors.username}
                    {...register('username', { required: t('userLinks.add.usernameRequired') })}
                  />
                  <FormErrorMessage error={errors.username} />
                </div>
                <div className="flex flex-col">
                  <label className="form-label" htmlFor="ula-password">{t('userLinks.add.password')}</label>
                  <Input
                    id="ula-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="off"
                    error={!!errors.password}
                    endIcon={showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    onEndIconClick={() => setShowPassword(!showPassword)}
                    {...register('password', { required: t('userLinks.add.passwordRequired') })}
                  />
                  <FormErrorMessage error={errors.password} />
                </div>
              </div>
            </div>
            <ModalErrorBand message={errorMessage} onDismiss={() => setErrorMessage('')} />
            <div className="modal-footer">
              <Button type="button" variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
              <Button type="submit" color="primary" disabled={isSubmitting}>
                {isSubmitting ? t('common.loading') : t('userLinks.add.submit')}
              </Button>
            </div>
          </form>
        )}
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
