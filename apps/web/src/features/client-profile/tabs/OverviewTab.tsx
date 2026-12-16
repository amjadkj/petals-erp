'use client';

import React, { useState } from 'react';
import { Button, Modal, Input, Select, useToast } from '@/components/ui';
import { ClientOverviewData, clientsApi } from '@/lib/api/clients';
import { RoleKey } from '@petals/types';
import { User, Phone, Mail, MessageCircle, ShieldCheck, Plus } from 'lucide-react';

interface OverviewTabProps {
  clientId: string;
  data?: ClientOverviewData;
  role: RoleKey;
  onRefresh: () => void;
}

export function OverviewTab({
  clientId,
  data,
  role,
  onRefresh,
}: OverviewTabProps) {
  const { showToast } = useToast();
  const [isAddGuardianOpen, setIsAddGuardianOpen] = useState(false);
  const [guardianName, setGuardianName] = useState('');
  const [relation, setRelation] = useState('Mother');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const guardians = React.useMemo(() => {
    if (data?.guardians && data.guardians.length > 0) {
      return data.guardians;
    }
    if (data?.primaryGuardian) {
      return [
        {
          id: 'primary',
          name: data.primaryGuardian.name,
          relation: data.primaryGuardian.relation,
          phone: data.primaryGuardian.phone,
          email: data.primaryGuardian.email,
          isPrimary: true,
        },
      ];
    }
    return [];
  }, [data]);

  const therapists = React.useMemo(() => {
    if (data?.assignedTherapists && data.assignedTherapists.length > 0) {
      return data.assignedTherapists;
    }
    const plans = (data as any)?.plans as Array<any> | undefined;
    if (!plans || plans.length === 0) return [];

    const byKey = new Map<
      string,
      { id: string; name: string; designation?: string; department?: string }
    >();
    for (const plan of plans) {
      const tId = plan.therapist?.id;
      const tName = plan.therapist?.user?.name;
      if (!tId || !tName) continue;
      const deptName = plan.department?.name || plan.department?.code || 'Clinical';
      const key = `${tId}:${deptName}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          id: key,
          name: tName,
          designation: plan.therapist?.designation || 'Therapist',
          department: deptName,
        });
      }
    }
    return Array.from(byKey.values());
  }, [data]);

  const handleAddGuardian = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardianName.trim() || !phone.trim() || isSubmitting) return;

    setIsSubmitting(true);
    try {
      await clientsApi.addGuardian(clientId, {
        name: guardianName.trim(),
        relation,
        phone: phone.trim(),
        email: email.trim() || undefined,
        whatsappConsent: true,
        emailConsent: true,
      });

      showToast('Guardian added successfully!', 'success');
      onRefresh();
      setIsAddGuardianOpen(false);
      setGuardianName('');
      setPhone('');
      setEmail('');
    } catch (err: any) {
      showToast(err?.message || 'Failed to add guardian', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isManager = role === RoleKey.MANAGER;

  return (
    <div className="space-y-6">
      {/* 2-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column: Guardians */}
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E6D8F1]/40">
            <div>
              <h3 className="font-quicksand font-bold text-base text-ink">
                Parents & Guardians
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Primary contacts and portal login accounts
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsAddGuardianOpen(true)}
              className="h-8 px-2.5 text-xs flex items-center gap-1 border-purple-200 text-purple-800 hover:bg-purple-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </Button>
          </div>

          <div className="space-y-3">
            {guardians.length === 0 ? (
              <p className="text-xs text-gray-400 italic py-2">
                No parents or guardians linked yet.
              </p>
            ) : (
              guardians.map((g: any, index: number) => {
                const guardianKey =
                  g.id ||
                  g.guardianId ||
                  g.guardian?.id ||
                  `${g.relation || 'guardian'}-${g.phone || g.name || index}`;

                const gName = g.name || g.guardian?.name || 'Guardian';
                const gPhone =
                  g.phone ||
                  g.guardian?.whatsappNo ||
                  g.guardian?.user?.phone ||
                  g.guardian?.phone ||
                  'N/A';
                const gEmail = g.email || g.guardian?.user?.email || null;
                const hasWhatsappConsent =
                  g.whatsappConsent ?? g.guardian?.whatsappConsent ?? false;
                const hasEmailConsent =
                  g.emailConsent ?? g.guardian?.emailConsent ?? false;

                return (
                  <div
                    key={guardianKey}
                    className="p-4 bg-purple-50/40 rounded-card border border-[#E6D8F1]/50 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <User className="w-4 h-4 text-purple-600" />
                        <span className="font-bold text-sm text-ink">{gName}</span>
                        <span className="text-xs text-purple-800 bg-purple-100 px-2 py-0.5 rounded font-medium">
                          {g.relation}
                        </span>
                      </div>
                      {g.isPrimary && (
                        <span className="text-[11px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-chip">
                          Primary Contact
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-600 pt-1">
                      <div className="flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-gray-400" />
                        <span>{gPhone}</span>
                      </div>
                      {gEmail && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Mail className="w-3.5 h-3.5 text-gray-400" />
                          <span className="truncate">{gEmail}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-gray-500 pt-1 border-t border-[#E6D8F1]/30">
                      <span
                        className={`flex items-center gap-1 ${
                          hasWhatsappConsent ? 'text-success' : 'text-gray-400'
                        }`}
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>
                          {hasWhatsappConsent ? 'WhatsApp Opted In' : 'WhatsApp Not Opted In'}
                        </span>
                      </span>
                      <span
                        className={`flex items-center gap-1 ${
                          hasEmailConsent ? 'text-teal-700' : 'text-gray-400'
                        }`}
                      >
                        <ShieldCheck className="w-3 h-3" />
                        <span>
                          {hasEmailConsent ? 'Care Updates Consent' : 'Email Updates Off'}
                        </span>
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Assigned Therapists & Care Details */}
        <div className="space-y-6">
          <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-5 space-y-4">
            <div className="pb-3 border-b border-[#E6D8F1]/40">
              <h3 className="font-quicksand font-bold text-base text-ink">
                Assigned Clinical Team
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Therapists managing active care plans
              </p>
            </div>

            <div className="space-y-3">
              {therapists.length === 0 ? (
                <p className="text-xs text-gray-400 italic py-2">
                  No active treatment plans or assigned therapists yet.
                </p>
              ) : (
                therapists.map((therapist) => (
                  <div
                    key={therapist.id}
                    className="p-3 bg-white border border-[#E6D8F1]/40 rounded-btn flex items-center justify-between gap-3 hover:bg-purple-50/20 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-purple-100 text-purple-800 flex items-center justify-center font-bold text-xs shrink-0">
                        {therapist.name[0]}
                      </div>
                      <div>
                        <div className="font-semibold text-sm text-ink">{therapist.name}</div>
                        <div className="text-xs text-gray-500">{therapist.designation || 'Therapist'}</div>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                      {therapist.department || 'Clinical'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Case History (hidden from Manager per PRD 4.1.4) */}
          {!isManager && (
            <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-5 space-y-3">
              <div className="pb-2 border-b border-[#E6D8F1]/40">
                <h3 className="font-quicksand font-bold text-base text-ink">
                  Case History & Clinical Notes
                </h3>
              </div>
              {data?.caseHistory ? (
                <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">
                  {data.caseHistory}
                </p>
              ) : (
                <p className="text-xs text-gray-400 italic">
                  No case history recorded yet.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Add Guardian Modal */}
      <Modal
        isOpen={isAddGuardianOpen}
        onClose={() => setIsAddGuardianOpen(false)}
        title="Add Guardian"
        maxWidth="max-w-[480px]"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsAddGuardianOpen(false)}
              className="h-9 px-3 text-xs"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={handleAddGuardian}
              disabled={isSubmitting || !guardianName.trim() || !phone.trim()}
              className="h-9 px-4 text-xs font-semibold"
            >
              {isSubmitting ? 'Saving...' : 'Add Guardian'}
            </Button>
          </div>
        }
      >
        <form onSubmit={handleAddGuardian} className="space-y-3.5">
          <Input
            label="Guardian Full Name"
            required
            placeholder="e.g. Ramesh Nair"
            value={guardianName}
            onChange={(e) => setGuardianName(e.target.value)}
          />

          <Select
            label="Relation"
            value={relation}
            onChange={(e) => setRelation(e.target.value)}
            options={[
              { value: 'Father', label: 'Father' },
              { value: 'Mother', label: 'Mother' },
              { value: 'Guardian', label: 'Legal Guardian' },
              { value: 'Grandparent', label: 'Grandparent' },
              { value: 'Other', label: 'Other' },
            ]}
          />

          <Input
            label="Phone Number"
            required
            type="tel"
            placeholder="+91 9876543210"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />

          <Input
            label="Email Address"
            type="email"
            placeholder="parent@example.com"
            helperText="Used for parent portal invite and notifications"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </form>
      </Modal>
    </div>
  );
}
