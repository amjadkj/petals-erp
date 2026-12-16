export function formatWhatsAppPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export function buildWhatsAppUrl(phone: string, text = ''): string {
  const normalized = formatWhatsAppPhone(phone);
  if (!text) return `https://wa.me/${normalized}`;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`;
}

export interface AppointmentReminderParams {
  guardianName?: string;
  clientName: string;
  therapistName: string;
  dateLabel: string;
  timeLabel: string;
  templateBody?: string;
}

export function buildAppointmentReminderMessage({
  guardianName,
  clientName,
  therapistName,
  dateLabel,
  timeLabel,
  templateBody,
}: AppointmentReminderParams): string {
  const greetingName = guardianName?.trim() || 'Parent/Guardian';
  if (templateBody) {
    return templateBody
      .replace(/\{\{1\}\}/g, greetingName)
      .replace(/\{\{2\}\}/g, clientName)
      .replace(/\{\{3\}\}/g, therapistName)
      .replace(/\{\{4\}\}/g, dateLabel)
      .replace(/\{\{5\}\}/g, timeLabel);
  }

  return `Hello ${greetingName}, this is a reminder for ${clientName}'s therapy session with ${therapistName} on ${dateLabel} at ${timeLabel}. Please reach out if you need to reschedule. - Petals CDC`;
}
