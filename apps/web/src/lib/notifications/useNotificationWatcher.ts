'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notificationsApi, PaginatedNotificationsResponse } from '@/lib/api/notifications';
import { useToast } from '@/components/ui/Toast';
import { session } from '@/lib/auth/session';
import type { NotificationDto } from '@petals/types';

const BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';

export function useNotificationWatcher() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const isInitialLoadRef = useRef(true);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const hasConnectedOnceRef = useRef(false);
  const [isSseConnected, setIsSseConnected] = useState(false);

  // SSE-driven cache; only poll (60s) as a fallback if the SSE stream is disconnected
  const { data, isLoading } = useQuery<PaginatedNotificationsResponse>({
    queryKey: ['notifications', 'live'],
    queryFn: () => notificationsApi.getNotifications({ page: 1, pageSize: 20 }),
    staleTime: 60000,
    refetchInterval: isSseConnected ? false : 60000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });

  const notifications = data?.data ?? [];
  const unreadCount = data?.unreadCount ?? notifications.filter((n) => !n.readAt).length;

  // Real-time Server-Sent Events (SSE) Listener
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let active = true;
    let eventSource: EventSource | null = null;
    let retryTimer: any = null;

    const connect = () => {
      const token = session.getAccessToken();
      if (!token) {
        // Token might still be initializing/restoring; retry in 1s
        retryTimer = setTimeout(() => {
          if (active) connect();
        }, 1000);
        return;
      }

      const streamUrl = `${BASE_URL}/api/v1/notifications/stream?token=${encodeURIComponent(token)}`;
      try {
        eventSource = new EventSource(streamUrl);

        eventSource.onopen = () => {
          setIsSseConnected(true);
          if (hasConnectedOnceRef.current) {
            // Sync any notifications missed while SSE was disconnected
            queryClient.invalidateQueries({ queryKey: ['notifications'] });
          } else {
            hasConnectedOnceRef.current = true;
          }
        };

        eventSource.onmessage = (event) => {
          try {
            if (!event.data) return;
            const parsed = JSON.parse(event.data);

            // Heartbeat ping from server
            if (parsed.type === 'ping') return;

            // Prevent duplicate toasts if already processed
            if (seenIdsRef.current.has(parsed.id)) return;
            seenIdsRef.current.add(parsed.id);

            // Real-time instant popup toast!
            const toastType = parsed.type === 'CRITICAL_ALERT' ? 'error' : 'info';
            showToast(
              `${parsed.title}: ${parsed.body || 'New notification arrived'}`,
              toastType,
              6000,
            );

            // Immediately invalidate React Query cache to update Popover list and unread count badge
            queryClient.invalidateQueries({ queryKey: ['notifications'] });
          } catch (err) {
            console.error('[SSE] Failed to parse incoming notification event', err);
          }
        };

        eventSource.onerror = () => {
          setIsSseConnected(false);
          // EventSource will automatically attempt reconnection
        };
      } catch (err) {
        setIsSseConnected(false);
        console.warn('[SSE] Could not establish notification stream', err);
      }
    };

    connect();

    return () => {
      active = false;
      setIsSseConnected(false);
      if (retryTimer) clearTimeout(retryTimer);
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [queryClient, showToast]);

  // Fallback toast detection for any missed unread notifications on initial load or background refetch
  useEffect(() => {
    if (isLoading) return;

    if (isInitialLoadRef.current) {
      notifications.forEach((n) => seenIdsRef.current.add(n.id));
      isInitialLoadRef.current = false;
      return;
    }

    for (const item of notifications) {
      if (!seenIdsRef.current.has(item.id)) {
        seenIdsRef.current.add(item.id);

        if (!item.readAt) {
          showToast(
            `${item.title}: ${item.body || 'New notification arrived'}`,
            item.type === 'CRITICAL_ALERT' ? 'error' : 'info',
            6000,
          );
        }
      }
    }
  }, [notifications, isLoading, showToast]);

  const markAsRead = useCallback(
    async (id: string) => {
      // Optimistic update in cache
      queryClient.setQueryData<PaginatedNotificationsResponse>(
        ['notifications', 'live'],
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            data: prev.data.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
            unreadCount: Math.max(0, prev.unreadCount - 1),
          };
        },
      );

      try {
        await notificationsApi.markAsRead(id);
      } finally {
        queryClient.invalidateQueries({ queryKey: ['notifications'] });
      }
    },
    [queryClient],
  );

  const markAllAsRead = useCallback(async () => {
    // Optimistic update in cache
    queryClient.setQueryData<PaginatedNotificationsResponse>(
      ['notifications', 'live'],
      (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          data: prev.data.map((n) => ({ ...n, readAt: new Date().toISOString() })),
          unreadCount: 0,
        };
      },
    );

    try {
      await notificationsApi.markAllAsRead();
    } finally {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    }
  }, [queryClient]);

  return {
    notifications,
    unreadCount,
    isLoading,
    markAsRead,
    markAllAsRead,
  };
}
