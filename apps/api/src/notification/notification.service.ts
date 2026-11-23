import { Injectable, Logger, NotFoundException, MessageEvent } from '@nestjs/common';
import { Subject, Observable, interval, merge } from 'rxjs';
import { filter, map } from 'rxjs/operators';
import { PrismaService } from '../common/prisma';
import { buildOffsetPagination, buildOffsetMeta } from '../common/pagination';
import { NotificationQueryDto } from './dto';

export interface StreamNotificationEvent {
  userId: string;
  data: any;
}

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private readonly streamSubject = new Subject<StreamNotificationEvent>();

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Create and persist a notification for a user.
   */
  async createNotification(
    userId: string,
    type: string,
    title: string,
    body?: string | null,
    data?: Record<string, any> | null,
  ) {
    try {
      const notification = await this.prisma.unscopedClient.notification.create({
        data: {
          userId,
          type,
          title,
          body,
          data: data ?? undefined,
        },
      });

      this.logger.log(`Created notification "${title}" for user ${userId} [type: ${type}]`);

      // Real-time SSE dispatch
      this.streamSubject.next({
        userId,
        data: notification,
      });

      return notification;
    } catch (err: any) {
      this.logger.error(`Failed to create notification for user ${userId}: ${err?.message}`);
      return null;
    }
  }

  /**
   * Get paginated notifications for a user.
   */
  async getUserNotifications(userId: string, query: NotificationQueryDto) {
    const where: any = { userId };

    if (query.unreadOnly) {
      where.readAt = null;
    }
    if (query.type) {
      where.type = query.type;
    }

    const pagination = buildOffsetPagination(query.page, query.pageSize);

    const [items, total, unreadCount] = await Promise.all([
      this.prisma.unscopedClient.notification.findMany({
        where,
        ...pagination,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.unscopedClient.notification.count({ where }),
      this.prisma.unscopedClient.notification.count({
        where: { userId, readAt: null },
      }),
    ]);

    return {
      data: items,
      meta: buildOffsetMeta(total, query.page, query.pageSize),
      unreadCount,
    };
  }

  /**
   * Fast unread count for badge.
   */
  async getUnreadCount(userId: string) {
    const unreadCount = await this.prisma.unscopedClient.notification.count({
      where: { userId, readAt: null },
    });
    return { unreadCount };
  }

  /**
   * Mark a single notification as read.
   */
  async markAsRead(id: string, userId: string) {
    const notification = await this.prisma.unscopedClient.notification.findFirst({
      where: { id, userId },
    });

    if (!notification) {
      throw new NotFoundException(`Notification "${id}" not found`);
    }

    if (notification.readAt) {
      return notification;
    }

    return this.prisma.unscopedClient.notification.update({
      where: { id },
      data: { readAt: new Date() },
    });
  }

  /**
   * Mark all unread notifications as read for a user.
   */
  async markAllAsRead(userId: string) {
    const now = new Date();
    const result = await this.prisma.unscopedClient.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: now },
    });

    return {
      message: 'All notifications marked as read',
      markedCount: result.count,
    };
  }

  /**
   * SSE Stream for real-time notification push to connected clients.
   * Emits user-specific notifications and 30s heartbeat pings.
   */
  getNotificationStream(userId: string): Observable<MessageEvent> {
    const userEvents$ = this.streamSubject.asObservable().pipe(
      filter((e) => e.userId === userId),
      map((e) => ({ data: e.data } as MessageEvent)),
    );

    const heartbeat$ = interval(30000).pipe(
      map(() => ({ data: { type: 'ping' } } as MessageEvent)),
    );

    return merge(userEvents$, heartbeat$);
  }
}
