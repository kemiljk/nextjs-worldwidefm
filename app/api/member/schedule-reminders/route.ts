import { NextResponse } from 'next/server';
import { getCurrentMemberData } from '@/cosmic/blocks/user-management/actions';
import { getWeeklySchedule } from '@/lib/schedule-service';
import { parseScheduleReminders } from '@/lib/schedule-reminders';

export async function GET() {
  const data = await getCurrentMemberData();
  if (!data) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const reminders = parseScheduleReminders(data.metadata?.schedule_reminders);
  const scheduleItems = reminders.length ? (await getWeeklySchedule()).scheduleItems : [];

  return NextResponse.json(
    {
      reminders,
      scheduleItems,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
