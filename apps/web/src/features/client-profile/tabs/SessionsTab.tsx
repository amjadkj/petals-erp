'use client';

import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, Clock, FileText, Pencil, Plus, Target, CheckCircle2 } from 'lucide-react';
import {
  clientsApi,
  ClientSessionItem,
  GoalItem,
  ProgressEntryItem,
} from '@/lib/api/clients';
import { usePermissions } from '@/lib/permissions/usePermissions';
import { Button, StatusChip, EmptyState } from '@/components/ui';
import { AppModule, AppointmentStatus, PermissionAction, RoleKey } from '@petals/types';
import { SessionReportModal } from '../modals/SessionReportModal';

interface SessionsTabProps {
  clientId: string;
  role?: string;
}

const LEVEL_STYLES: Record<string, string> = {
  ACHIEVED: 'bg-success-bg text-success',
  PROGRESSING: 'bg-primary/10 text-primary',
  EMERGING: 'bg-warning-bg text-warning',
  NO_CHANGE: 'bg-neutral-100 text-ink-secondary',
  REGRESSED: 'bg-danger-bg text-danger',
};

function formatSessionDate(startsAt: string) {
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return startsAt;
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatTimeRange(startsAt: string, endsAt?: string) {
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) return '';
  const startLabel = start.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  if (!endsAt) return startLabel;
  const end = new Date(endsAt);
  if (Number.isNaN(end.getTime())) return startLabel;
  const endLabel = end.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${startLabel} – ${endLabel}`;
}

export function SessionsTab({ clientId, role }: SessionsTabProps) {
  const queryClient = useQueryClient();
  const { myRole, can } = usePermissions();
  const effectiveRole = role ?? myRole;

  const canWriteReport =
    effectiveRole === RoleKey.DIRECTOR ||
    effectiveRole === RoleKey.THERAPIST ||
    can(AppModule.PROFILE_PROGRESS, PermissionAction.CREATE) ||
    can(AppModule.PROFILE_PROGRESS, PermissionAction.UPDATE);

  const [modalSession, setModalSession] = useState<ClientSessionItem | null>(null);
  const [modalEntry, setModalEntry] = useState<ProgressEntryItem | null>(null);

  const {
    data: sessions = [],
    isLoading: sessionsLoading,
    refetch: refetchSessions,
  } = useQuery<ClientSessionItem[]>({
    queryKey: ['client-sessions', clientId],
    queryFn: async () => {
      const res = await clientsApi.getClientSessions(clientId);
      return res?.data ?? [];
    },
    enabled: !!clientId,
  });

  const { data: goals = [] } = useQuery<GoalItem[]>({
    queryKey: ['client-goals', clientId],
    queryFn: async () => {
      const res = await clientsApi.getGoals(clientId);
      return res?.data ?? [];
    },
    enabled: !!clientId,
  });

  const openReportModal = (
    session: ClientSessionItem,
    existingEntry?: ProgressEntryItem | null,
  ) => {
    setModalSession(session);
    setModalEntry(existingEntry ?? null);
  };

  const closeReportModal = () => {
    setModalSession(null);
    setModalEntry(null);
  };

  const handleReportSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ['client-sessions', clientId] });
    queryClient.invalidateQueries({ queryKey: ['client-goals', clientId] });
    refetchSessions();
  };

  if (sessionsLoading) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-28 bg-white rounded-card animate-pulse border border-border" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink">
          Session History ({sessions.length})
        </h2>
      </div>

      {sessions.length === 0 ? (
        <div className="bg-white rounded-card border border-border p-8">
          <EmptyState
            icon={<Calendar className="w-8 h-8 text-ink-muted" />}
            headline="No sessions found"
            hint="Scheduled and attended therapy sessions for this client will appear here."
          />
        </div>
      ) : (
        <div className="space-y-4">
          {sessions.map((session) => {
            const report = session.progressEntries?.[0] ?? null;
            const isAttended = session.status === AppointmentStatus.ATTENDED;
            const therapistName = session.therapist?.user?.name || 'Unassigned Therapist';
            const departmentName = session.therapist?.department?.name;
            const responseText = report?.response ?? report?.clientResponse;

            return (
              <div
                key={session.id}
                className="bg-white rounded-card border border-border p-5 transition-shadow hover:shadow-card space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary-light/20 flex items-center justify-center shrink-0 mt-0.5">
                      <Calendar className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">
                          {formatSessionDate(session.startsAt)}
                        </span>
                        <StatusChip status={session.status} />
                        {session.type && (
                          <span className="text-xs px-2 py-0.5 rounded-full bg-neutral-100 text-ink-secondary">
                            {session.type}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-secondary">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {formatTimeRange(session.startsAt, session.endsAt)}
                        </span>
                        <span>•</span>
                        <span className="font-medium text-ink">{therapistName}</span>
                        {departmentName && (
                          <>
                            <span>•</span>
                            <span>{departmentName}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {isAttended && canWriteReport && (
                    <Button
                      variant={report ? 'outline' : 'primary'}
                      className="h-9 px-3.5 text-xs font-semibold shrink-0"
                      onClick={() => openReportModal(session, report)}
                    >
                      {report ? (
                        <>
                          <Pencil className="w-3.5 h-3.5 mr-1.5" />
                          Edit Report
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5 mr-1.5" />
                          Add Session Report
                        </>
                      )}
                    </Button>
                  )}
                </div>

                {report ? (
                  <div className="rounded-lg border border-border bg-neutral-50/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
                      <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                        <FileText className="w-3.5 h-3.5 text-primary" />
                        <span>Session Report</span>
                        {report.author?.user?.name && (
                          <span className="font-normal text-ink-secondary">
                            by {report.author.user.name}
                          </span>
                        )}
                      </div>
                      <span
                        className={`text-xs font-medium px-2.5 py-0.5 rounded-full ${
                          LEVEL_STYLES[report.level] || 'bg-neutral-100 text-ink-secondary'
                        }`}
                      >
                        {report.level.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                      <div>
                        <span className="text-xs font-medium text-ink-secondary flex items-center gap-1">
                          <Target className="w-3.5 h-3.5 text-primary" />
                          Long-Term Goal
                        </span>
                        <p className="text-ink font-medium mt-0.5">
                          {report.subgoal?.goal?.title ||
                            report.subgoal?.goal?.description ||
                            '—'}
                        </p>
                      </div>
                      <div>
                        <span className="text-xs font-medium text-ink-secondary flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
                          Subgoal
                        </span>
                        <p className="text-ink mt-0.5">
                          {report.subgoal?.description || '—'}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2 text-sm">
                      {report.description && (
                        <div>
                          <span className="text-xs font-medium text-ink-secondary">
                            Description / Activity
                          </span>
                          <p className="text-ink mt-0.5 whitespace-pre-line">
                            {report.description}
                          </p>
                        </div>
                      )}
                      {responseText && (
                        <div>
                          <span className="text-xs font-medium text-ink-secondary">
                            Response
                          </span>
                          <p className="text-ink mt-0.5 whitespace-pre-line">
                            {responseText}
                          </p>
                        </div>
                      )}
                      {report.remarks && (
                        <div>
                          <span className="text-xs font-medium text-ink-secondary">
                            Remark
                          </span>
                          <p className="text-ink-secondary mt-0.5 italic whitespace-pre-line">
                            {report.remarks}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  isAttended && (
                    <p className="text-xs text-ink-muted italic">
                      No session report logged yet.
                    </p>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}

      <SessionReportModal
        isOpen={!!modalSession}
        onClose={closeReportModal}
        clientId={clientId}
        session={modalSession}
        goals={goals}
        existingEntry={modalEntry}
        onSuccess={handleReportSuccess}
      />
    </div>
  );
}
