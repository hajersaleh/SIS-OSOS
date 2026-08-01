/**
 * EligibilityBadge — tone-coded pill for the admission requirement-evaluation
 * vocabulary (PRD ADM-F-04): per-requirement Meets / DoesNotMeet / NeedsReview
 * and overall Eligible / NotEligible / NeedsReview. Kept separate from the
 * shared StatusBadge because these are evaluation outcomes, not entity
 * lifecycle statuses.
 */

import { useTranslation } from 'react-i18next';

const TONE = {
  Eligible: 'success',
  Meets: 'success',
  NotEligible: 'danger',
  DoesNotMeet: 'danger',
  NeedsReview: 'warning',
};

export default function EligibilityBadge({ status }) {
  const { t } = useTranslation();
  if (!status) return <span className="text-muted small">—</span>;
  return (
    <span className={`badge text-bg-${TONE[status] ?? 'secondary'}`}>
      {t(`admissions.evaluation.results.${status}`, status)}
    </span>
  );
}
