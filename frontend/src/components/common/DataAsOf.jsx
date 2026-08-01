import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';

/**
 * Staleness indicator for live-queried dashboards/analytics (PRD RPT-F-05).
 * This app computes dashboard data live on each request rather than from
 * batch-refreshed aggregate tables, so "staleness" here means "how long ago
 * this screen's own last fetch resolved" — still the useful signal the PRD
 * asks for (is what I'm looking at current?), just sourced from React Query's
 * own `dataUpdatedAt` instead of a server-side aggregate-refresh timestamp.
 */
export default function DataAsOf({ timestamp, onRefresh, isFetching = false, className = '' }) {
  const { t } = useTranslation();
  if (!timestamp) return null;

  const time = new Date(timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  return (
    <div className={`d-flex align-items-center gap-2 text-muted small ${className}`}>
      <span>{t('common.dataAsOf', { time })}</span>
      {onRefresh && (
        <button
          type="button"
          className="btn btn-sm btn-link text-muted p-0"
          onClick={onRefresh}
          disabled={isFetching}
          title={t('common.refresh')}
        >
          <RefreshCw size={14} className={isFetching ? 'sis-spin' : ''} />
        </button>
      )}
    </div>
  );
}
