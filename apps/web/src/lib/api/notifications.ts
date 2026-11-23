import { fetcher } from './fetcher';
import type { NotificationDto } from '@petals/types';

export interface PaginatedNotificationsResponse {
  data: NotificationDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    hasNext: boolean;
  };
  unreadCount: number;
}

export const notificationsApi = {
  getNotifications: (params?: { page?: number; pageSize?: number; unreadOnly?: boolean; type?: string; branchId?: string }) => {
    const qs = params ? '?' + new URLSearchParams(params as any).toString() : '';
    return fetcher<PaginatedNotificationsResponse>(`/notifications${qs}`, {}, { skipBranchId: true });
  },

  getUnreadCount: () => {
    return fetcher<{ unreadCount: number }>('/notifications/unread-count', {}, { skipBranchId: true });
  },

  markAsRead: (id: string) => {
    return fetcher<NotificationDto>(`/notifications/${id}/read`, {
      method: 'PATCH',
    }, { skipBranchId: true });
  },

  markAllAsRead: () => {
    return fetcher<{ message: string; markedCount: number }>('/notifications/read-all', {
      method: 'PATCH',
    }, { skipBranchId: true });
  },
};
