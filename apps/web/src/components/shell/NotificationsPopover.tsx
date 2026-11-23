'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { Popover } from '@/components/ui/Popover';
import { Badge } from '@/components/ui/Badge';
import { useNotificationWatcher } from '@/lib/notifications/useNotificationWatcher';
import { NotificationType } from '@petals/types';
import {
  Bell,
  Check,
  Clock,
  FileText,
  CreditCard,
  Calendar,
  UserCheck,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';

function formatTimeAgo(isoDate: string): string {
  try {
    const diffMs = Date.now() - new Date(isoDate).getTime();
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHrs = Math.floor(diffMin / 60);
    const diffDays = Math.floor(diffHrs / 24);

    if (diffMin < 1) return 'Just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHrs < 24) return `${diffHrs}h ago`;
    if (diffDays === 1) return 'Yesterday';
    return `${diffDays}d ago`;
  } catch {
    return 'Recent';
  }
}

export function NotificationsPopover() {
  const router = useRouter();
  const { notifications, unreadCount, markAsRead, markAllAsRead, isLoading } =
    useNotificationWatcher();

  const getIcon = (type: string) => {
    switch (type) {
      case NotificationType.CLIENT_ASSIGNED:
        return <UserCheck className="w-4 h-4 text-purple-600" />;
      case NotificationType.REPORT_DUE:
      case 'OVERDUE_REPORTS_REMINDER':
      case 'report-due':
        return <FileText className="w-4 h-4 text-warning" />;
      case NotificationType.LEAVE_REQUESTED:
      case 'leave':
        return <Clock className="w-4 h-4 text-warning" />;
      case NotificationType.LEAVE_APPROVED:
        return <CheckCircle2 className="w-4 h-4 text-teal-600" />;
      case NotificationType.LEAVE_REJECTED:
        return <XCircle className="w-4 h-4 text-danger" />;
      case NotificationType.BACKUP_APPROVAL_DELEGATED:
        return <ShieldAlert className="w-4 h-4 text-warning" />;
      case NotificationType.BACKUP_APPROVAL_REVOKED:
        return <ShieldCheck className="w-4 h-4 text-purple-600" />;
      case NotificationType.PAYMENT_RECEIVED:
      case 'payment-due':
        return <CreditCard className="w-4 h-4 text-teal-700" />;
      case NotificationType.APPOINTMENT_SCHEDULED:
      case NotificationType.APPOINTMENT_CANCELLED:
      case 'session-reminder':
        return <Calendar className="w-4 h-4 text-purple-600" />;
      case NotificationType.LEAD_INTAKE:
      case 'LEAD_FOLLOW_UP':
        return <UserPlus className="w-4 h-4 text-purple-600" />;
      default:
        return <Bell className="w-4 h-4 text-purple-600" />;
    }
  };

  const handleNotificationClick = (item: { id: string; type: string; readAt: string | null; data?: any }) => {
    if (!item.readAt) {
      markAsRead(item.id);
    }

    // Contextual routing based on notification type
    if (item.type.includes('LEAVE')) {
      router.push('/hrms');
    } else if (item.type.includes('CLIENT')) {
      if (item.data?.clientId) {
        router.push(`/clients/${item.data.clientId}`);
      } else {
        router.push('/clients');
      }
    } else if (item.type.includes('REPORT')) {
      router.push('/reports');
    } else if (item.type.includes('PAYMENT')) {
      router.push('/financial');
    } else if (item.type.includes('APPOINTMENT')) {
      router.push('/appointments');
    } else if (item.type.includes('LEAD')) {
      router.push('/leads');
    }
  };

  return (
    <Popover
      trigger={
        <button
          type="button"
          aria-label="Open notifications"
          className="relative p-2 rounded-btn text-gray-500 hover:text-ink hover:bg-purple-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-200"
        >
          <Badge count={unreadCount}>
            <Bell className="w-5 h-5" />
          </Badge>
        </button>
      }
      align="right"
    >
      <div className="w-80 md:w-96 flex flex-col max-h-[460px]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E6D8F1]/40 bg-purple-50/30">
          <div className="flex items-center gap-2">
            <span className="font-quicksand font-bold text-sm text-purple-600">
              Notifications
            </span>
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-bold bg-teal-500 text-white rounded-full">
                {unreadCount} new
              </span>
            )}
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllAsRead}
              className="text-xs text-purple-600 hover:text-purple-800 font-medium flex items-center gap-1 transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Mark all read</span>
            </button>
          )}
        </div>

        {/* List */}
        <div className="overflow-y-auto divide-y divide-[#E6D8F1]/30">
          {isLoading && notifications.length === 0 ? (
            <div className="p-8 text-center text-xs text-gray-400 animate-pulse">
              Loading notifications…
            </div>
          ) : notifications.length === 0 ? (
            <div className="p-8 text-center text-xs text-gray-500 space-y-1">
              <p className="font-semibold text-ink">All caught up!</p>
              <p>No new notifications right now.</p>
            </div>
          ) : (
            notifications.map((item) => {
              const isUnread = !item.readAt;
              return (
                <div
                  key={item.id}
                  onClick={() => handleNotificationClick(item)}
                  className={`p-3.5 flex items-start gap-3 hover:bg-purple-50/50 cursor-pointer transition-colors ${
                    isUnread ? 'bg-purple-50/25' : ''
                  }`}
                >
                  <div className="mt-0.5 p-1.5 bg-white border border-[#E6D8F1]/60 rounded-btn shrink-0 shadow-sm">
                    {getIcon(item.type)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1 mb-0.5">
                      <p
                        className={`text-xs ${
                          isUnread ? 'font-bold text-ink' : 'font-medium text-gray-700'
                        } truncate`}
                      >
                        {item.title}
                      </p>
                      <span className="text-[10px] text-gray-400 shrink-0">
                        {formatTimeAgo(item.createdAt)}
                      </span>
                    </div>
                    {item.body && (
                      <p className="text-xs text-gray-500 line-clamp-2 leading-relaxed">
                        {item.body}
                      </p>
                    )}
                  </div>
                  {isUnread && (
                    <span className="w-2 h-2 mt-1.5 rounded-full bg-purple-600 shrink-0" />
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </Popover>
  );
}
