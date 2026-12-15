import { getT } from '@/lib/i18n';
import { AttendancePage } from '@/components/center/attendance';

export default async function Attendance() {
  const { t } = await getT();
  return <AttendancePage text={t.c} />;
}
