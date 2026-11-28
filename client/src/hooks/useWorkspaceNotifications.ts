import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiAuditLog, fetchMyAuditLogs } from '../lib/api';

const storageKey = (userId: string) => `sapes_workspace_notifications_read_${userId}`;

const readStoredIds = (userId: string): string[] => {
  try {
    const stored = localStorage.getItem(storageKey(userId));
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed) && parsed.every((id) => typeof id === 'string') ? parsed : [];
  } catch {
    return [];
  }
};

export const getWorkspaceNotificationId = (notification: ApiAuditLog) =>
  notification._id || `${notification.timestamp}:${notification.action}:${notification.targetId || ''}`;

export function useWorkspaceNotifications(userId: string | undefined, role: string | undefined) {
  const [notifications, setNotifications] = useState<ApiAuditLog[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!userId || (role !== 'student' && role !== 'faculty')) {
      setNotifications([]);
      setReadIds([]);
      setError('');
      return;
    }

    let active = true;
    let refreshing = false;
    setNotifications([]);
    setReadIds(readStoredIds(userId));

    const refresh = async () => {
      if (!active || refreshing || document.visibilityState !== 'visible') return;
      refreshing = true;
      try {
        const result = await fetchMyAuditLogs(1, 20, 'academic');
        if (!active) return;
        setNotifications(result.auditLogs);
        setError('');
      } catch (requestError) {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : 'Unable to load notifications.');
        }
      } finally {
        refreshing = false;
      }
    };

    void refresh();
    const intervalId = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [role, userId]);

  useEffect(() => {
    if (!userId) return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key === storageKey(userId)) setReadIds(readStoredIds(userId));
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [userId]);

  const unreadCount = useMemo(
    () => notifications.filter((notification) => !readIds.includes(getWorkspaceNotificationId(notification))).length,
    [notifications, readIds],
  );

  const markAllRead = useCallback(() => {
    if (!userId) return;
    const nextReadIds = [...new Set([
      ...readIds,
      ...notifications.map(getWorkspaceNotificationId),
    ])];
    setReadIds(nextReadIds);
    try {
      localStorage.setItem(storageKey(userId), JSON.stringify(nextReadIds));
    } catch (storageError) {
      setError(storageError instanceof Error ? storageError.message : 'Unable to save notification read status.');
    }
  }, [notifications, readIds, userId]);

  return { notifications, unreadCount, notificationError: error, markAllRead };
}
