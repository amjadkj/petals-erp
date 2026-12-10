'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Modal, Input, Select, Button, useToast } from '@/components/ui';
import {
  clientsApi,
  ClientSessionItem,
  GoalItem,
  SubgoalItem,
  ProgressEntryItem,
} from '@/lib/api/clients';
import { GoalTerm, ProgressLevel, SubgoalFrequency } from '@petals/types';
import { Plus, Calendar, Clock, User, AlertCircle } from 'lucide-react';

interface SessionReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientId: string;
  session: ClientSessionItem | null;
  goals: GoalItem[];
  existingEntry?: ProgressEntryItem | null;
  onSuccess: () => void;
}

const FREQUENCY_OPTIONS = [
  { value: SubgoalFrequency.DAILY, label: 'Daily' },
  { value: SubgoalFrequency.WEEKLY, label: 'Weekly' },
  { value: SubgoalFrequency.MONTHLY, label: 'Monthly' },
];

const LEVEL_OPTIONS = [
  { value: ProgressLevel.NO_CHANGE, label: 'No Change' },
  { value: ProgressLevel.EMERGING, label: 'Emerging' },
  { value: ProgressLevel.PROGRESSING, label: 'Progressing' },
  { value: ProgressLevel.ACHIEVED, label: 'Achieved' },
  { value: ProgressLevel.REGRESSED, label: 'Regressed' },
];

function formatSessionDateTime(startsAt: string, endsAt?: string) {
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) {
    return { dateLabel: startsAt, timeLabel: '' };
  }
  const dateLabel = start.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const startTime = start.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  if (!endsAt) return { dateLabel, timeLabel: startTime };
  const end = new Date(endsAt);
  if (Number.isNaN(end.getTime())) return { dateLabel, timeLabel: startTime };
  const endTime = end.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return { dateLabel, timeLabel: `${startTime} – ${endTime}` };
}

export function SessionReportModal({
  isOpen,
  onClose,
  clientId,
  session,
  goals = [],
  existingEntry = null,
  onSuccess,
}: SessionReportModalProps) {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const sortedGoals = useMemo(() => {
    const longGoals = goals.filter((g) => g.term === GoalTerm.LONG);
    const otherGoals = goals.filter((g) => g.term !== GoalTerm.LONG);
    return [...longGoals, ...otherGoals];
  }, [goals]);

  const [selectedGoalId, setSelectedGoalId] = useState('');
  const [selectedSubgoalId, setSelectedSubgoalId] = useState('');
  const [extraSubgoalsByGoal, setExtraSubgoalsByGoal] = useState<
    Record<string, SubgoalItem[]>
  >({});

  const [isCreatingSubgoal, setIsCreatingSubgoal] = useState(false);
  const [newSubgoalDesc, setNewSubgoalDesc] = useState('');
  const [newSubgoalFreq, setNewSubgoalFreq] = useState<SubgoalFrequency>(
    SubgoalFrequency.DAILY,
  );
  const [isSavingSubgoal, setIsSavingSubgoal] = useState(false);

  const [level, setLevel] = useState<ProgressLevel>(ProgressLevel.PROGRESSING);
  const [description, setDescription] = useState('');
  const [response, setResponse] = useState('');
  const [remarks, setRemarks] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const availableSubgoals = useMemo(() => {
    if (!selectedGoalId) return [];
    const goal = sortedGoals.find((g) => g.id === selectedGoalId);
    const serverSubgoals = goal?.subgoals ?? [];
    const localSubgoals = extraSubgoalsByGoal[selectedGoalId] ?? [];
    const seen = new Set(serverSubgoals.map((sg) => sg.id));
    return [
      ...serverSubgoals,
      ...localSubgoals.filter((sg) => !seen.has(sg.id)),
    ];
  }, [sortedGoals, selectedGoalId, extraSubgoalsByGoal]);

  useEffect(() => {
    if (!isOpen) return;

    setExtraSubgoalsByGoal({});
    setIsCreatingSubgoal(false);
    setNewSubgoalDesc('');
    setNewSubgoalFreq(SubgoalFrequency.DAILY);

    if (existingEntry) {
      const entryGoalId =
        existingEntry.subgoal?.goal?.id ||
        sortedGoals.find((g) =>
          g.subgoals?.some((sg) => sg.id === existingEntry.subgoalId),
        )?.id ||
        sortedGoals[0]?.id ||
        '';
      setSelectedGoalId(entryGoalId);
      setSelectedSubgoalId(existingEntry.subgoalId || '');
      setLevel(
        (existingEntry.level as ProgressLevel) || ProgressLevel.PROGRESSING,
      );
      setDescription(existingEntry.description || '');
      setResponse(existingEntry.response ?? existingEntry.clientResponse ?? '');
      setRemarks(existingEntry.remarks || '');
    } else {
      const firstGoal = sortedGoals[0];
      setSelectedGoalId(firstGoal?.id || '');
      setSelectedSubgoalId(firstGoal?.subgoals?.[0]?.id || '');
      setLevel(ProgressLevel.PROGRESSING);
      setDescription('');
      setResponse('');
      setRemarks('');
    }
  }, [isOpen, existingEntry, sortedGoals]);

  const handleGoalChange = (goalId: string) => {
    setSelectedGoalId(goalId);
    setIsCreatingSubgoal(false);
    const goal = sortedGoals.find((g) => g.id === goalId);
    const merged = [
      ...(goal?.subgoals ?? []),
      ...(extraSubgoalsByGoal[goalId] ?? []),
    ];
    setSelectedSubgoalId(merged[0]?.id || '');
  };

  const handleCreateSubgoal = async () => {
    if (!selectedGoalId) {
      showToast('Please select a Long-Term Goal first', 'error');
      return;
    }
    if (!newSubgoalDesc.trim()) {
      showToast('Subgoal description is required', 'error');
      return;
    }

    setIsSavingSubgoal(true);
    try {
      const res = await clientsApi.createSubgoal(selectedGoalId, {
        description: newSubgoalDesc.trim(),
        frequency: newSubgoalFreq,
      });
      const created = (res?.data || res) as SubgoalItem;
      if (created?.id) {
        setExtraSubgoalsByGoal((prev) => ({
          ...prev,
          [selectedGoalId]: [...(prev[selectedGoalId] ?? []), created],
        }));
        setSelectedSubgoalId(created.id);
      }
      setNewSubgoalDesc('');
      setNewSubgoalFreq(SubgoalFrequency.DAILY);
      setIsCreatingSubgoal(false);
      await queryClient.invalidateQueries({ queryKey: ['client-goals', clientId] });
      showToast('Subgoal created', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to create subgoal',
        'error',
      );
    } finally {
      setIsSavingSubgoal(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;

    if (!selectedGoalId) {
      showToast('Please select a Long-Term Goal', 'error');
      return;
    }
    if (!selectedSubgoalId) {
      showToast('Please select or create a Subgoal', 'error');
      return;
    }
    if (!description.trim()) {
      showToast('Description / activity is required', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      if (existingEntry) {
        await clientsApi.updateProgressEntry(existingEntry.id, {
          subgoalId: selectedSubgoalId,
          level,
          description: description.trim(),
          response: response.trim() || undefined,
          remarks: remarks.trim() || undefined,
        });
        showToast('Session report updated successfully', 'success');
      } else {
        await clientsApi.createProgressEntry(selectedSubgoalId, {
          entryDate: session.startsAt,
          appointmentId: session.id,
          level,
          description: description.trim(),
          response: response.trim() || undefined,
          remarks: remarks.trim() || undefined,
        });
        showToast('Session report added successfully', 'success');
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['client-sessions', clientId] }),
        queryClient.invalidateQueries({ queryKey: ['client-goals', clientId] }),
      ]);
      onSuccess();
      onClose();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to save session report',
        'error',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const { dateLabel, timeLabel } = session
    ? formatSessionDateTime(session.startsAt, session.endsAt)
    : { dateLabel: '', timeLabel: '' };

  const goalOptions = sortedGoals.map((g) => {
    const labelBase = g.title || g.description || 'Untitled Goal';
    const domainPrefix = g.domain ? `[${g.domain}] ` : '';
    const termSuffix = g.term !== GoalTerm.LONG ? ' (Short-Term)' : '';
    return {
      value: g.id,
      label: `${domainPrefix}${labelBase}${termSuffix}`,
    };
  });

  const subgoalOptions = availableSubgoals.map((sg) => ({
    value: sg.id,
    label: `${sg.description} (${sg.frequency})`,
  }));

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={existingEntry ? 'Edit Session Report' : 'Add Session Report'}
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {session && (
          <div className="rounded-lg border border-border bg-neutral-50 p-3 text-xs text-ink-secondary flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
              <Calendar className="w-3.5 h-3.5 text-primary" />
              {dateLabel}
            </span>
            {timeLabel && (
              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-primary" />
                {timeLabel}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-primary" />
              {session.therapist?.user?.name || 'Assigned Therapist'}
              {session.therapist?.department?.name
                ? ` · ${session.therapist.department.name}`
                : ''}
            </span>
          </div>
        )}

        {sortedGoals.length === 0 ? (
          <div className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning-bg/50 p-3 text-sm text-ink">
            <AlertCircle className="w-4 h-4 text-warning mt-0.5 shrink-0" />
            <div>
              No Long-Term Goals exist for this client yet. Create a Long-Term
              Goal first from the <strong>Progress &amp; Goals</strong> tab.
            </div>
          </div>
        ) : (
          <Select
            label="Long-Term Goal"
            value={selectedGoalId}
            onChange={(e) => handleGoalChange(e.target.value)}
            options={goalOptions}
            required
          />
        )}

        <div className="space-y-2">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Select
                label="Subgoal"
                value={selectedSubgoalId}
                onChange={(e) => setSelectedSubgoalId(e.target.value)}
                options={
                  subgoalOptions.length > 0
                    ? subgoalOptions
                    : [{ value: '', label: 'No subgoals yet for this goal', disabled: true }]
                }
                disabled={!selectedGoalId || subgoalOptions.length === 0}
                required
              />
            </div>
            <Button
              type="button"
              variant="outline"
              className="h-10 px-3 text-xs mb-0.5 shrink-0"
              disabled={!selectedGoalId}
              onClick={() => setIsCreatingSubgoal((prev) => !prev)}
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              {isCreatingSubgoal ? 'Close' : 'Create New Subgoal'}
            </Button>
          </div>

          {isCreatingSubgoal && (
            <div className="rounded-lg border border-primary/25 bg-primary/5 p-3 space-y-3">
              <div className="text-xs font-semibold text-primary">
                New Subgoal under Selected Long-Term Goal
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                <div className="md:col-span-2">
                  <Input
                    label="New Subgoal Description"
                    value={newSubgoalDesc}
                    onChange={(e) => setNewSubgoalDesc(e.target.value)}
                    placeholder="e.g., Maintain eye contact during 5-minute turn taking"
                  />
                </div>
                <Select
                  label="Frequency"
                  value={newSubgoalFreq}
                  onChange={(e) =>
                    setNewSubgoalFreq(e.target.value as SubgoalFrequency)
                  }
                  options={FREQUENCY_OPTIONS}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="h-8 px-3 text-xs"
                  onClick={() => {
                    setIsCreatingSubgoal(false);
                    setNewSubgoalDesc('');
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  className="h-8 px-3 text-xs"
                  onClick={handleCreateSubgoal}
                  disabled={isSavingSubgoal}
                >
                  {isSavingSubgoal ? 'Saving...' : 'Save Subgoal'}
                </Button>
              </div>
            </div>
          )}
        </div>

        <Select
          label="Progress Level"
          value={level}
          onChange={(e) => setLevel(e.target.value as ProgressLevel)}
          options={LEVEL_OPTIONS}
        />

        <div>
          <label
            htmlFor="session-report-description"
            className="block text-sm font-medium text-ink mb-1.5"
          >
            Description / Activity <span className="text-danger">*</span>
          </label>
          <textarea
            id="session-report-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            placeholder="Describe the therapy activities, prompts, and interventions used during this session..."
            required
          />
        </div>

        <div>
          <label
            htmlFor="session-report-response"
            className="block text-sm font-medium text-ink mb-1.5"
          >
            Response
          </label>
          <textarea
            id="session-report-response"
            value={response}
            onChange={(e) => setResponse(e.target.value)}
            rows={2}
            className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            placeholder="How did the child respond to the session activities?"
          />
        </div>

        <div>
          <label
            htmlFor="session-report-remarks"
            className="block text-sm font-medium text-ink mb-1.5"
          >
            Remark
          </label>
          <textarea
            id="session-report-remarks"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            rows={2}
            className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            placeholder="Additional clinical remarks, home practice notes, or follow-up items..."
          />
        </div>

        <div className="flex justify-end gap-3 pt-4 border-t border-border">
          <Button
            type="button"
            variant="outline"
            className="h-9 px-4 text-xs"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            className="h-9 px-4 text-xs font-semibold"
            disabled={isSubmitting || !selectedGoalId || !selectedSubgoalId}
          >
            {isSubmitting
              ? 'Saving...'
              : existingEntry
                ? 'Update Report'
                : 'Save Session Report'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
