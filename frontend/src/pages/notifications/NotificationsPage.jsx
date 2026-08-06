/**
 * NotificationsPage — Notification Center inbox (PRD module 18).
 *
 * Self-scoped: every role sees only their own inbox (the backend filters by
 * the acting UserId — /notifications endpoints take no userId parameter at
 * all). Data has been flowing into UserNotification since Phase 2; this page
 * finally surfaces it.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Bell, CheckCheck, MailOpen } from 'lucide-react';

import useApi from '../../hooks/useApi';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

function fmtWhen(v) {
  if (!v) return '';
  const d = new Date(v);
  const now = new Date();
  const diffH = (now - d) / 36e5;
  if (diffH < 24 && d.getDate() === now.getDate()) {
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const CATEGORY_COLORS = {
  Advisory: 'text-bg-info',
  Appointments: 'text-bg-primary',
  Scholarship: 'text-bg-warning',
  Graduation: 'text-bg-success',
  CreditTransfer: 'text-bg-secondary',
  Finance: 'text-bg-danger',
  Registration: 'text-bg-primary',
  Admissions: 'text-bg-info',
  Attendance: 'text-bg-secondary',
};

export default function NotificationsPage() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const size = 20;

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['notif-inbox', unreadOnly, page],
    queryFn: async () => (await api.get('/notifications', { params: { page, size, ...(unreadOnly ? { unreadOnly: true } : {}) } })).data,
  });

  const { data: unread } = useQuery({
    queryKey: ['notif-unread-count'],
    queryFn: async () => (await api.get('/notifications/unread-count')).data?.data,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['notif-inbox'] });
    queryClient.invalidateQueries({ queryKey: ['notif-unread-count'] });
  };

  const markRead = useMutation({
    mutationFn: async (id) => (await api.patch(`/notifications/${id}/read`)).data?.data,
    onSuccess: invalidate,
    onError: (err) => Swal.fire({ icon: 'error', title: t('notificationsPage.couldNotUpdate'), text: errText(err, t) }),
  });

  const markAllRead = useMutation({
    mutationFn: async () => (await api.post('/notifications/read-all')).data?.data,
    onSuccess: invalidate,
    onError: (err) => Swal.fire({ icon: 'error', title: t('notificationsPage.couldNotUpdate'), text: errText(err, t) }),
  });

  const rows = data?.data ?? [];
  const meta = data?.meta ?? {};
  const totalPages = Math.max(1, Math.ceil((meta.total ?? 0) / size));

  if (isError) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {t('common.failedToLoad')}: {error?.message ?? t('common.requestFailed')}
        <button className="btn btn-sm btn-outline-danger ms-3" onClick={() => refetch()}>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  return (
    <div className="container-fluid py-3" style={{ maxWidth: 860 }}>
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <Bell size={22} /> {t('notificationsPage.title')}
          {unread?.count > 0 && <span className="badge text-bg-danger">{unread.count}</span>}
        </h4>
        <div className="d-flex align-items-center gap-2">
          <div className="form-check form-switch mb-0">
            <input
              className="form-check-input"
              type="checkbox"
              id="unreadOnly"
              checked={unreadOnly}
              onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }}
            />
            <label className="form-check-label small" htmlFor="unreadOnly">{t('notificationsPage.unreadOnly')}</label>
          </div>
          {unread?.count > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
              disabled={markAllRead.isPending}
              onClick={() => markAllRead.mutate()}
            >
              <CheckCheck size={14} /> {t('notificationsPage.markAllRead')}
            </button>
          )}
        </div>
      </div>

      {isLoading && <div className="text-muted text-center py-5">{t('common.loading')}</div>}
      {!isLoading && rows.length === 0 && (
        <div className="text-center py-5 text-muted">
          <MailOpen size={40} className="mb-2 opacity-50" />
          <div>{unreadOnly ? t('notificationsPage.noUnread') : t('notificationsPage.inboxEmpty')}</div>
        </div>
      )}

      <div className="list-group shadow-sm">
        {rows.map((n) => (
          <div
            key={n.NotificationId}
            className={`list-group-item list-group-item-action d-flex gap-3 ${n.IsRead ? '' : 'bg-opacity-10'}`}
            style={n.IsRead ? {} : { background: 'var(--sis-primary-soft)', borderLeft: '3px solid var(--sis-primary)' }}
            role="button"
            tabIndex={0}
            onClick={() => { if (!n.IsRead) markRead.mutate(n.NotificationId); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !n.IsRead) markRead.mutate(n.NotificationId); }}
          >
            <div className="flex-grow-1">
              <div className="d-flex justify-content-between align-items-start gap-2">
                <span className={n.IsRead ? '' : 'fw-semibold'}>{n.Title}</span>
                <span className="text-muted small text-nowrap">{fmtWhen(n.CreatedDate)}</span>
              </div>
              <div className="text-muted small mt-1">{n.Body}</div>
              {n.Category && (
                <span className={`badge mt-2 ${CATEGORY_COLORS[n.Category] ?? 'text-bg-light'}`}>{t(`notificationsPage.categories.${n.Category}`, n.Category)}</span>
              )}
            </div>
          </div>
        ))}
      </div>

      {totalPages > 1 && (
        <div className="d-flex justify-content-center align-items-center gap-2 mt-3">
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('notificationsPage.prev')}</button>
          <span className="small text-muted">{t('notificationsPage.pageOf', { page, total: totalPages })}</span>
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>{t('notificationsPage.next')}</button>
        </div>
      )}
    </div>
  );
}
