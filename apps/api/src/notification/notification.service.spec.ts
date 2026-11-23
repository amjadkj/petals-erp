import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { NotificationService } from './notification.service';
import { PrismaService } from '../common/prisma';
import { NotificationType } from '@petals/types';

describe('NotificationService (Unit)', () => {
  let service: NotificationService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      unscopedClient: {
        notification: {
          create: jest.fn(),
          findMany: jest.fn(),
          count: jest.fn(),
          findFirst: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<NotificationService>(NotificationService);
  });

  describe('createNotification', () => {
    it('creates and returns a notification row', async () => {
      const mockCreated = {
        id: 'notif-1',
        userId: 'user-1',
        type: NotificationType.LEAVE_APPROVED,
        title: 'Leave Request Approved',
        body: 'Your leave from 2026-11-26 to 2026-11-27 has been approved.',
        data: { leaveId: 'leave-1' },
        readAt: null,
        createdAt: new Date(),
      };

      prisma.unscopedClient.notification.create.mockResolvedValue(mockCreated);

      const result = await service.createNotification(
        'user-1',
        NotificationType.LEAVE_APPROVED,
        'Leave Request Approved',
        'Your leave from 2026-11-26 to 2026-11-27 has been approved.',
        { leaveId: 'leave-1' },
      );

      expect(prisma.unscopedClient.notification.create).toHaveBeenCalledWith({
        data: {
          userId: 'user-1',
          type: NotificationType.LEAVE_APPROVED,
          title: 'Leave Request Approved',
          body: 'Your leave from 2026-11-26 to 2026-11-27 has been approved.',
          data: { leaveId: 'leave-1' },
        },
      });
      expect(result).toEqual(mockCreated);
    });
  });

  describe('getUserNotifications', () => {
    it('returns paginated notifications and accurate unreadCount', async () => {
      const mockNotifications = [
        {
          id: 'n-1',
          userId: 'user-1',
          type: NotificationType.CLIENT_ASSIGNED,
          title: 'New Client Assigned',
          body: 'Assigned to Kabir Verma',
          readAt: null,
          createdAt: new Date(),
        },
      ];

      prisma.unscopedClient.notification.findMany.mockResolvedValue(mockNotifications);
      prisma.unscopedClient.notification.count
        .mockResolvedValueOnce(1) // total
        .mockResolvedValueOnce(1); // unreadCount

      const res = await service.getUserNotifications('user-1', { page: 1, pageSize: 10 });

      expect(res.data).toEqual(mockNotifications);
      expect(res.meta.total).toBe(1);
      expect(res.unreadCount).toBe(1);
    });
  });

  describe('markAsRead', () => {
    it('marks a single notification as read', async () => {
      prisma.unscopedClient.notification.findFirst.mockResolvedValue({
        id: 'n-1',
        userId: 'user-1',
        readAt: null,
      });

      const updated = { id: 'n-1', readAt: new Date() };
      prisma.unscopedClient.notification.update.mockResolvedValue(updated);

      const res = await service.markAsRead('n-1', 'user-1');
      expect(res).toEqual(updated);
      expect(prisma.unscopedClient.notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'n-1' },
          data: expect.objectContaining({ readAt: expect.any(Date) }),
        }),
      );
    });

    it('throws NotFoundException if notification does not exist', async () => {
      prisma.unscopedClient.notification.findFirst.mockResolvedValue(null);

      await expect(service.markAsRead('non-existent', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('markAllAsRead', () => {
    it('updates all unread notifications for user', async () => {
      prisma.unscopedClient.notification.updateMany.mockResolvedValue({ count: 3 });

      const res = await service.markAllAsRead('user-1');
      expect(res.markedCount).toBe(3);
      expect(prisma.unscopedClient.notification.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', readAt: null },
        data: expect.objectContaining({ readAt: expect.any(Date) }),
      });
    });
  });

  describe('getUnreadCount', () => {
    it('returns unread count for user', async () => {
      prisma.unscopedClient.notification.count.mockResolvedValue(4);

      const res = await service.getUnreadCount('user-1');
      expect(res.unreadCount).toBe(4);
    });
  });

  describe('getNotificationStream', () => {
    it('emits real-time notification to matching user stream', (done) => {
      const mockCreated = {
        id: 'notif-stream-1',
        userId: 'user-stream',
        type: NotificationType.CLIENT_ASSIGNED,
        title: 'New Client Assigned',
        body: 'Assigned to child Aarav',
      };

      prisma.unscopedClient.notification.create.mockResolvedValue(mockCreated);

      const stream$ = service.getNotificationStream('user-stream');
      const subscription = stream$.subscribe((event) => {
        const payload = event.data as any;
        if (payload && payload.id === 'notif-stream-1') {
          expect(payload).toEqual(mockCreated);
          subscription.unsubscribe();
          done();
        }
      });

      service.createNotification(
        'user-stream',
        NotificationType.CLIENT_ASSIGNED,
        'New Client Assigned',
        'Assigned to child Aarav',
      );
    });

    it('does not emit notifications intended for other users', (done) => {
      const mockCreated = {
        id: 'notif-stream-2',
        userId: 'user-other',
        type: NotificationType.LEAVE_APPROVED,
        title: 'Leave Approved',
      };

      prisma.unscopedClient.notification.create.mockResolvedValue(mockCreated);

      let otherReceived = false;
      const stream$ = service.getNotificationStream('user-current');
      const subscription = stream$.subscribe((event) => {
        const payload = event.data as any;
        if (payload && payload.id === 'notif-stream-2') {
          otherReceived = true;
        }
      });

      service.createNotification(
        'user-other',
        NotificationType.LEAVE_APPROVED,
        'Leave Approved',
      ).then(() => {
        setTimeout(() => {
          expect(otherReceived).toBe(false);
          subscription.unsubscribe();
          done();
        }, 50);
      });
    });
  });
});
