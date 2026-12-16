'use client';

import React from 'react';
import Link from 'next/link';
import { StatusChip, Button, useToast } from '@/components/ui';
import { ArrowLeft, Edit, MessageSquare, Calendar } from 'lucide-react';
import { ClientProfileHeader } from '@/lib/api/clients';
import { calculateAge, getInitials, getAvatarColorClass } from '@/lib/utils';
import { buildWhatsAppUrl, formatWhatsAppPhone } from '@/lib/whatsapp';

interface GuardianLinkItem {
  isPrimary?: boolean;
  guardian?: {
    name?: string;
    whatsappNo?: string | null;
    user?: { phone?: string | null; email?: string | null } | null;
  } | null;
}

interface ProfilePlanItem {
  id: string;
  department?: { id: string; name: string; code?: string } | null;
  therapist?: {
    id: string;
    designation?: string | null;
    user?: { name?: string | null } | null;
  } | null;
}

interface ProfileHeaderProps {
  client: ClientProfileHeader;
  branchName?: string;
  guardians?: GuardianLinkItem[];
  plans?: ProfilePlanItem[];
  onEdit: () => void;
}

export function ProfileHeader({
  client,
  branchName = 'Clinic Facility',
  guardians,
  plans,
  onEdit,
}: ProfileHeaderProps) {
  const { showToast } = useToast();
  const age = calculateAge(client.dob);
  const initials = getInitials(client.name);
  const avatarColor = getAvatarColorClass(client.name || client.id);

  const departments = React.useMemo(() => {
    if (client.departments && client.departments.length > 0) {
      return client.departments;
    }
    const map = new Map<string, { id: string; name: string; code: string }>();
    for (const plan of plans ?? []) {
      if (plan.department && !map.has(plan.department.id)) {
        map.set(plan.department.id, {
          id: plan.department.id,
          name: plan.department.name,
          code: plan.department.code || '',
        });
      }
    }
    return Array.from(map.values());
  }, [client.departments, plans]);

  const therapists = React.useMemo(() => {
    if (client.therapists && client.therapists.length > 0) {
      return client.therapists;
    }
    const map = new Map<string, { id: string; name: string; designation?: string }>();
    for (const plan of plans ?? []) {
      const name = plan.therapist?.user?.name;
      if (plan.therapist && name && !map.has(plan.therapist.id)) {
        map.set(plan.therapist.id, {
          id: plan.therapist.id,
          name,
          designation: plan.therapist.designation || undefined,
        });
      }
    }
    return Array.from(map.values());
  }, [client.therapists, plans]);

  const guardianPhone = React.useMemo(() => {
    const links = guardians ?? (client as any)?.guardians ?? [];
    const primary =
      links.find((g: GuardianLinkItem) => g.isPrimary) ||
      links.find(
        (g: GuardianLinkItem) =>
          g.guardian?.whatsappNo || g.guardian?.user?.phone,
      ) ||
      links[0];
    return primary?.guardian?.whatsappNo || primary?.guardian?.user?.phone || '';
  }, [guardians, client]);

  const handleOpenWhatsApp = () => {
    const normalized = formatWhatsAppPhone(guardianPhone);
    if (!normalized) {
      showToast('No guardian WhatsApp number found for this client', 'error');
      return;
    }
    window.open(buildWhatsAppUrl(guardianPhone), '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-xs md:text-sm text-gray-500 font-medium">
        <Link
          href="/clients"
          className="flex items-center gap-1 hover:text-purple-600 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Clients</span>
        </Link>
        <span>/</span>
        <span className="text-ink font-semibold">{client.name}</span>
      </div>

      {/* Main Profile Header Card */}
      <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-5 md:p-6 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          {/* Client Details */}
          <div className="flex items-start md:items-center gap-4">
            <div
              className={`w-14 h-14 md:w-16 md:h-16 rounded-full flex items-center justify-center font-quicksand font-bold text-lg md:text-xl shrink-0 ${avatarColor}`}
            >
              {initials}
            </div>

            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="font-quicksand font-bold text-xl md:text-2xl text-ink">
                  {client.name}
                </h1>
                {client.clientCode && (
                  <span className="text-xs md:text-sm font-semibold text-purple-800 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                    {client.clientCode}
                  </span>
                )}
                <StatusChip status={client.status || 'ACTIVE'} />
              </div>

              <div className="flex items-center gap-3 text-xs md:text-sm text-gray-500 font-medium mt-1.5 flex-wrap">
                <span>Age: <strong className="text-ink">{age}</strong></span>
                <span>·</span>
                <span>Branch: <strong className="text-ink">{branchName}</strong></span>
                {client.gender && (
                  <>
                    <span>·</span>
                    <span className="capitalize">{client.gender.toLowerCase()}</span>
                  </>
                )}
                {client.bloodGroup && (
                  <>
                    <span>·</span>
                    <span>Blood: <strong className="text-ink">{client.bloodGroup}</strong></span>
                  </>
                )}
              </div>

              {/* Department Chips */}
              <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                {departments.length > 0 ? (
                  departments.map((dept) => (
                    <span
                      key={dept.id}
                      className="inline-flex items-center px-2 py-0.5 rounded-chip text-[11px] font-semibold bg-teal-50 text-teal-700 border border-teal-200"
                    >
                      {dept.name}
                    </span>
                  ))
                ) : (
                  <span className="text-[11px] text-gray-400 italic">
                    No active departments
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right Section: Therapists Avatars & Actions */}
          <div className="flex flex-col sm:flex-row md:flex-col lg:flex-row items-start sm:items-center md:items-end lg:items-center gap-4">
            {/* Assigned Care Team */}
            <div className="flex flex-col items-start md:items-end">
              <span className="text-[11px] font-semibold uppercase text-gray-400 tracking-wider mb-1">
                Care Team
              </span>
              <div className="flex items-center -space-x-2">
                {therapists.length > 0 ? (
                  therapists.map((therapist) => (
                    <div
                      key={therapist.id}
                      className="w-8 h-8 rounded-full bg-purple-100 border-2 border-white text-purple-800 flex items-center justify-center font-bold text-xs shadow-sm"
                      title={`${therapist.name} (${therapist.designation || 'Therapist'})`}
                    >
                      {getInitials(therapist.name)}
                    </div>
                  ))
                ) : (
                  <span className="text-xs text-gray-400 italic">Unassigned</span>
                )}
              </div>
            </div>

            {/* Header Actions */}
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                type="button"
                variant="outline"
                onClick={onEdit}
                className="h-9 px-3 text-xs md:text-sm flex items-center gap-1.5 border-purple-200 text-purple-800 hover:bg-purple-50"
              >
                <Edit className="w-3.5 h-3.5" />
                <span>Edit</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={handleOpenWhatsApp}
                className="h-9 px-3 text-xs md:text-sm flex items-center gap-1.5 border-purple-200 text-purple-800 hover:bg-purple-50"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Send message</span>
              </Button>

              <Link href={`/appointments?clientId=${client.id}&openNew=true`}>
                <Button
                  type="button"
                  variant="primary"
                  className="h-9 px-3.5 text-xs md:text-sm flex items-center gap-1.5 font-semibold"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>Schedule session</span>
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
