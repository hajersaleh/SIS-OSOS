/**
 * IntegrityExceptionsPage — Nightly Integrity Checks viewer (WP-3.8).
 *
 * Read-only findings from the nightly cross-module data-quality job
 * (backend/src/modules/system/integrityChecks.job.js) with a Resolve action.
 * Gated by AUDIT:READ (no dedicated INTEGRITY resource — see integrity.routes.js).
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { ShieldAlert, CheckCircle2 } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import DataTable from '../../components/common/DataTable';

const STATUSES = ['Open', 'Acknowledged', 'Resolved'];
const SEVERITIES = ['Low', 'Medium', 'High'];
const CHECK_CODES = [
  'STUDENT_NO_ADVISOR',
  'INVOICE_NEGATIVE_BALANCE',
  'STUDENT_NO_CURRENT_ENROLLMENT',
  'SECTION_ENROLLED_COUNT_MISMATCH',
  'OFFER_ACCEPTED_NO_STUDENT',
];

const SEVERITY_BADGE = {
  Low: 'text-bg-secondary',
  Medium: 'text-bg-warning',
  High: 'text-bg-danger',
};

const STATUS_BADGE = {
  Open: 'text-bg-danger',
  Acknowledged: 'text-bg-warning',
  Resolved: 'text-bg-success',
};

function fmtWhen(v) {
  if (!v) return '—';
  return new Date(v).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function IntegrityExceptionsPage() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [filters, setFilters] = useState({ status: 'Open', severity: '', checkCode: '' });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['integrity-exceptions', page, size, filters],
    queryFn: async () => (await api.get('/admin/integrity/exceptions', {
      params: {
        page, size,
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.severity ? { severity: filters.severity } : {}),
        ...(filters.checkCode ? { checkCode: filters.checkCode } : {}),
      },
    })).data,
  });

  const resolve = useMutation({
    mutationFn: async (id) => (await api.post(`/admin/integrity/exceptions/${id}/resolve`)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['integrity-exceptions'] });
      Swal.fire({ icon: 'success', title: t('admin.integrityExceptions.resolved'), timer: 1800, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.integrityExceptions.resolveFailed'), text: err?.message ?? t('common.requestFailed') }),
  });

  function confirmResolve(row) {
    Swal.fire({
      icon: 'question',
      title: t('admin.integrityExceptions.resolveConfirm', { id: row.ExceptionId }),
      showCancelButton: true,
      confirmButtonText: t('admin.integrityExceptions.confirm'),
      cancelButtonText: t('admin.integrityExceptions.cancel'),
    }).then((result) => {
      if (result.isConfirmed) resolve.mutate(row.ExceptionId);
    });
  }

  const canResolve = hasPermission('AUDIT', 'READ');

  const columns = [
    { key: 'DetectedDate', label: t('admin.integrityExceptions.detected'), render: (r) => <span className="text-nowrap small">{fmtWhen(r.DetectedDate)}</span> },
    {
      key: 'Severity',
      label: t('admin.integrityExceptions.severity'),
      render: (r) => <span className={`badge ${SEVERITY_BADGE[r.Severity] ?? 'text-bg-secondary'}`}>{t(`admin.integrityExceptions.severities.${r.Severity}`, r.Severity)}</span>,
    },
    {
      key: 'CheckCode',
      label: t('admin.integrityExceptions.checkCode'),
      render: (r) => <span className="small">{t(`admin.integrityExceptions.checks.${r.CheckCode}`, r.CheckCode)}</span>,
    },
    { key: 'EntityType', label: t('admin.integrityExceptions.entity'), render: (r) => <span>{r.EntityType}{r.EntityId != null ? ` #${r.EntityId}` : ''}</span> },
    { key: 'Description', label: t('admin.integrityExceptions.description'), render: (r) => <span className="small">{r.Description}</span> },
    {
      key: 'Status',
      label: t('admin.integrityExceptions.status'),
      render: (r) => <span className={`badge ${STATUS_BADGE[r.Status] ?? 'text-bg-secondary'}`}>{t(`admin.integrityExceptions.statuses.${r.Status}`, r.Status)}</span>,
    },
  ];

  const actions = canResolve
    ? [
        {
          label: t('admin.integrityExceptions.resolve'),
          icon: <CheckCircle2 size={14} />,
          onClick: (row) => {
            if (row.Status !== 'Resolved') confirmResolve(row);
          },
        },
      ]
    : [];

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
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-2 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <ShieldAlert size={22} /> {t('admin.integrityExceptions.title')}
        </h4>
      </div>
      <p className="text-muted small mb-3">{t('admin.integrityExceptions.subtitle')}</p>

      <div className="card shadow-sm mb-3">
        <div className="card-body d-flex flex-wrap gap-2 align-items-end">
          <div>
            <label className="form-label small mb-1">{t('admin.integrityExceptions.status')}</label>
            <select
              className="form-select form-select-sm"
              style={{ width: 150 }}
              value={filters.status}
              onChange={(e) => { setFilters({ ...filters, status: e.target.value }); setPage(1); }}
            >
              <option value="">{t('admin.integrityExceptions.all')}</option>
              {STATUSES.map((s) => <option key={s} value={s}>{t(`admin.integrityExceptions.statuses.${s}`)}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label small mb-1">{t('admin.integrityExceptions.severity')}</label>
            <select
              className="form-select form-select-sm"
              style={{ width: 140 }}
              value={filters.severity}
              onChange={(e) => { setFilters({ ...filters, severity: e.target.value }); setPage(1); }}
            >
              <option value="">{t('admin.integrityExceptions.all')}</option>
              {SEVERITIES.map((s) => <option key={s} value={s}>{t(`admin.integrityExceptions.severities.${s}`)}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label small mb-1">{t('admin.integrityExceptions.checkCode')}</label>
            <select
              className="form-select form-select-sm"
              style={{ width: 260 }}
              value={filters.checkCode}
              onChange={(e) => { setFilters({ ...filters, checkCode: e.target.value }); setPage(1); }}
            >
              <option value="">{t('admin.integrityExceptions.all')}</option>
              {CHECK_CODES.map((c) => <option key={c} value={c}>{t(`admin.integrityExceptions.checks.${c}`)}</option>)}
            </select>
          </div>
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="ExceptionId"
        onPageChange={setPage}
        onSizeChange={setSize}
        actions={actions}
      />
    </div>
  );
}
