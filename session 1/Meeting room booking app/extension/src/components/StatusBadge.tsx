import type { DisplayStatus } from '../types';

const LABELS: Record<DisplayStatus, string> = {
  upcoming: 'Upcoming',
  active: 'Active',
  completed: 'Completed',
  cancelled: 'Cancelled',
  released: 'Released early',
};

export function StatusBadge({ status }: { status: DisplayStatus }) {
  return <span className={`badge badge-${status}`}>{LABELS[status]}</span>;
}
