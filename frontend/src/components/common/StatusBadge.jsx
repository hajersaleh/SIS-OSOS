import { useTranslation } from 'react-i18next';

const STATUS_STYLES = {
  Active: 'text-bg-success',
  OnLeave: 'text-bg-warning',
  Suspended: 'text-bg-danger',
  Withdrawn: 'text-bg-secondary',
  Dismissed: 'text-bg-dark',
  GraduationPending: 'text-bg-info',
  Graduated: 'text-bg-primary',
  Alumni: 'text-bg-secondary',
  Draft: 'text-bg-secondary',
  Submitted: 'text-bg-info',
  UnderReview: 'text-bg-warning',
  Approved: 'text-bg-success',
  Rejected: 'text-bg-danger',
  Cancelled: 'text-bg-secondary',
  Inactive: 'text-bg-secondary',
  Published: 'text-bg-success',
  Locked: 'text-bg-danger',
  PendingPasswordChange: 'text-bg-warning',
  Present: 'text-bg-success',
  Absent: 'text-bg-danger',
  Excused: 'text-bg-info',
  Late: 'text-bg-warning',
  NotApplicable: 'text-bg-secondary',
  GoodStanding: 'text-bg-success',
  Honors: 'text-bg-primary',
  Reinstated: 'text-bg-info',
  Warning: 'text-bg-warning',
  Probation: 'text-bg-danger',
  Suspension: 'text-bg-danger',
  Pending: 'text-bg-warning',
  Verified: 'text-bg-success',
  Scheduled: 'text-bg-info',
  Completed: 'text-bg-success',
  Postponed: 'text-bg-warning',
  Conferred: 'text-bg-primary',
  Confirmed: 'text-bg-success',
  NoShow: 'text-bg-danger',
  Open: 'text-bg-info',
  InProgress: 'text-bg-warning',
  Normal: 'text-bg-success',
  Overload: 'text-bg-danger',
  Underload: 'text-bg-secondary',
  Candidate: 'text-bg-warning',
  Overturned: 'text-bg-secondary',
  Queued: 'text-bg-secondary',
  Processing: 'text-bg-info',
  Failed: 'text-bg-danger',
};

/** Renders a status string as a colored Bootstrap badge; unknown statuses fall back to neutral.
 * Translated via common.status.* — any status value not in that catalogue (e.g. a workflow's
 * free-text custom state) falls back to an auto-spaced version of the raw value. */
export default function StatusBadge({ status }) {
  const { t } = useTranslation();
  if (!status) return <span className="badge text-bg-light">—</span>;
  const cls = STATUS_STYLES[status] ?? 'text-bg-light';
  const fallback = status.replace(/([a-z])([A-Z])/g, '$1 $2');
  const label = t(`common.status.${status}`, fallback);
  return <span className={`badge ${cls}`}>{label}</span>;
}
