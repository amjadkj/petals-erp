'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Modal, Input, Select, DatePicker, Button, useToast } from '@/components/ui';
import { clientsApi, TreatmentPlanItem } from '@/lib/api/clients';
import { GoalStatus, GoalTerm, SubgoalFrequency } from '@petals/types';
import { Plus, Trash2, AlertCircle } from 'lucide-react';

interface SubgoalDraft {
  key: string;
  description: string;
  frequency: SubgoalFrequency;
}

interface AddLongTermGoalModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientId: string;
  treatmentPlans: TreatmentPlanItem[];
  onSuccess: () => void;
}

export function AddLongTermGoalModal({
  isOpen,
  onClose,
  clientId,
  treatmentPlans = [],
  onSuccess,
}: AddLongTermGoalModalProps) {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const sortedPlans = useMemo(() => {
    const active = treatmentPlans.filter((p) => p.status === 'ACTIVE');
    return active.length > 0 ? active : treatmentPlans;
  }, [treatmentPlans]);

  const [planId, setPlanId] = useState('');
  const [title, setTitle] = useState('');
  const [baseline, setBaseline] = useState('');
  const [description, setDescription] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [status, setStatus] = useState<GoalStatus>(GoalStatus.NOT_STARTED);
  const [subgoals, setSubgoals] = useState<SubgoalDraft[]>([
    { key: 'sg-1', description: '', frequency: SubgoalFrequency.WEEKLY },
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen && sortedPlans.length > 0 && !planId) {
      setPlanId(sortedPlans[0].id);
    }
  }, [isOpen, sortedPlans, planId]);

  const resetForm = () => {
    setTitle('');
    setBaseline('');
    setDescription('');
    setTargetDate('');
    setStatus(GoalStatus.NOT_STARTED);
    setSubgoals([{ key: `sg-${Date.now()}`, description: '', frequency: SubgoalFrequency.WEEKLY }]);
  };

  const handleAddSubgoalRow = () => {
    setSubgoals((prev) => [
      ...prev,
      { key: `sg-${Date.now()}-${prev.length}`, description: '', frequency: SubgoalFrequency.WEEKLY },
    ]);
  };

  const handleRemoveSubgoalRow = (key: string) => {
    setSubgoals((prev) => (prev.length > 1 ? prev.filter((item) => item.key !== key) : prev));
  };

  const handleUpdateSubgoal = (key: string, patch: Partial<SubgoalDraft>) => {
    setSubgoals((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planId || !title.trim() || isSubmitting) return;

    const validSubgoals = subgoals
      .filter((s) => s.description.trim().length > 0)
      .map((s) => ({
        description: s.description.trim(),
        frequency: s.frequency,
        status: GoalStatus.NOT_STARTED,
      }));

    setIsSubmitting(true);
    try {
      await clientsApi.createGoal(planId, {
        term: GoalTerm.LONG,
        title: title.trim(),
        baseline: baseline.trim() || undefined,
        description: description.trim() || undefined,
        targetDate: targetDate || undefined,
        status,
        ...(validSubgoals.length > 0 ? { subgoals: validSubgoals } : {}),
      });

      showToast(
        validSubgoals.length > 0
          ? `Long-term goal added with ${validSubgoals.length} subgoal${validSubgoals.length > 1 ? 's' : ''}`
          : 'Long-term goal added',
        'success',
      );
      queryClient.invalidateQueries({ queryKey: ['client-goals', clientId] });
      queryClient.invalidateQueries({ queryKey: ['client-sessions', clientId] });
      onSuccess();
      resetForm();
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Failed to create long-term goal', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const planOptions = sortedPlans.map((p) => ({
    value: p.id,
    label: `${p.department?.name || 'Therapy'} — ${p.therapist?.user?.name || 'Assigned Therapist'} (${p.status})`,
  }));

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Add Long-Term Goal"
      maxWidth="max-w-[580px]"
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 px-3 text-xs">
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={handleSubmit}
            disabled={!planId || !title.trim() || isSubmitting}
            className="h-9 px-4 text-xs font-semibold"
          >
            {isSubmitting ? 'Saving...' : 'Save Long-Term Goal'}
          </Button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {sortedPlans.length === 0 ? (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-btn text-xs text-amber-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Please create an active Treatment Plan in the <strong>Treatment & Plans</strong> tab before adding clinical goals.
            </span>
          </div>
        ) : (
          <Select
            label="Treatment Plan"
            required
            value={planId}
            onChange={(e) => setPlanId(e.target.value)}
            options={planOptions}
          />
        )}

        <Input
          label="Long-Term Goal Title"
          required
          placeholder="e.g. Improve expressive language & two-word phrases"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Select
            label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as GoalStatus)}
            options={[
              { value: GoalStatus.NOT_STARTED, label: 'Not Started' },
              { value: GoalStatus.IN_PROGRESS, label: 'In Progress' },
              { value: GoalStatus.ACHIEVED, label: 'Achieved' },
            ]}
          />

          <DatePicker
            label="Target Date (Optional)"
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
          />
        </div>

        <Input
          label="Baseline (Optional)"
          placeholder="e.g. Currently communicates mostly with gestures"
          value={baseline}
          onChange={(e) => setBaseline(e.target.value)}
        />

        <div className="flex flex-col gap-1.5">
          <label className="text-xs md:text-sm font-medium text-ink">
            Goal Description (Optional)
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            className="w-full text-ink text-sm rounded-btn border border-[#D9D4DE] p-2.5 focus:border-purple-600 focus:outline-none focus:ring-2 focus:ring-purple-200"
            placeholder="Additional clinical objective notes..."
          />
        </div>

        {/* Subgoals 1-to-Many Section */}
        <div className="pt-2 border-t border-[#E6D8F1]/60 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-xs md:text-sm font-semibold text-ink">Subgoals</span>
              <span className="block text-[11px] text-gray-500">
                Add one or more subgoals under this long-term goal
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={handleAddSubgoalRow}
              className="h-7 px-2.5 text-xs flex items-center gap-1 border-purple-200 text-purple-800 hover:bg-purple-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add subgoal</span>
            </Button>
          </div>

          <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
            {subgoals.map((sg, idx) => (
              <div
                key={sg.key}
                className="p-3 bg-purple-50/40 border border-[#E6D8F1]/60 rounded-btn grid grid-cols-1 sm:grid-cols-[1fr_130px_auto] gap-2 items-end"
              >
                <Input
                  label={`Subgoal ${idx + 1}`}
                  placeholder="e.g. Combine noun + verb during play"
                  value={sg.description}
                  onChange={(e) => handleUpdateSubgoal(sg.key, { description: e.target.value })}
                />

                <Select
                  label="Frequency"
                  value={sg.frequency}
                  onChange={(e) =>
                    handleUpdateSubgoal(sg.key, { frequency: e.target.value as SubgoalFrequency })
                  }
                  options={[
                    { value: SubgoalFrequency.DAILY, label: 'Daily' },
                    { value: SubgoalFrequency.WEEKLY, label: 'Weekly' },
                    { value: SubgoalFrequency.MONTHLY, label: 'Monthly' },
                  ]}
                />

                <button
                  type="button"
                  onClick={() => handleRemoveSubgoalRow(sg.key)}
                  disabled={subgoals.length <= 1}
                  aria-label={`Remove subgoal ${idx + 1}`}
                  className="h-10 px-2 text-gray-400 hover:text-danger disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}
