import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../contexts/AuthContext';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { MY_USER_LINKS_KEY } from '../../lib/userLinks';

/**
 * Switch to a linked account. On success the page reloads (AuthContext); on
 * failure the current account is untouched, the error is translated, and a
 * 404 (the link ended a moment ago) refetches the list so the row shows why.
 */
export function useSwitchUser() {
  const { t } = useTranslation();
  const { switchUser } = useAuth();
  const queryClient = useQueryClient();
  const [pendingUserId, setPendingUserId] = useState<number | null>(null);
  const [error, setError] = useState('');

  const switchTo = async (targetUserId: number, landing?: string) => {
    if (pendingUserId !== null) return;
    setError('');
    setPendingUserId(targetUserId);
    try {
      await switchUser(targetUserId, landing);
      // The reload is under way — keep the pending state until the page goes.
    } catch (err) {
      setPendingUserId(null);
      setError(err instanceof ApiError ? translateApiError(err, t) : t('common.error'));
      if (err instanceof ApiError && (err.httpStatus === 404 || err.httpStatus === 409)) {
        queryClient.invalidateQueries({ queryKey: MY_USER_LINKS_KEY });
      }
    }
  };

  return { switchTo, pendingUserId, error, clearError: () => setError('') };
}
