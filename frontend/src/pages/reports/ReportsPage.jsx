/**
 * ReportsPage — Reporting & Analytics UI (PRD module 19).
 *
 * Staff (REPORTS.READ / DASHBOARDS.READ): cross-module KPI dashboard,
 *   drill-down analytics per domain, report catalog with export logging.
 * Not reachable by STUDENT (nav-gated on REPORTS.READ, which STUDENT lacks).
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import {
  BarChart3, Users, FileClock, Wallet, GraduationCap, ArrowLeftRight,
  TrendingUp, AlertTriangle, FileSpreadsheet, FileText, Download, RefreshCw,
} from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useOrgTheme from '../../hooks/useOrgTheme';
import useTermContext from '../../hooks/useTermContext';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import DataAsOf from '../../components/common/DataAsOf';
import { exportToExcel, exportToPdf } from '../../utils/exportUtils';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

function fmtMoney(v) {
  return `$${Number(v ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

/* -------------------------------- Shared pieces -------------------------------- */

const KPI_STATUS_BADGE = {
  OnTrack: 'text-bg-success',
  AtRisk: 'text-bg-warning',
  OffTrack: 'text-bg-danger',
};

// RPT-F-04: every KPI card links to its underlying register — `onDrillDown`
// navigates to (or switches to, for the in-page Finance tab) the real
// staff-facing list/register this number is computed from.
function MetricCard({ icon: Icon, label, value, tone = 'primary', target, status, onDrillDown }) {
  const { t } = useTranslation();
  return (
    <div className="col-sm-6 col-lg-4 col-xl-2">
      <div
        className={`card h-100 shadow-sm border-0${onDrillDown ? ' sis-kpi-card-clickable' : ''}`}
        role={onDrillDown ? 'button' : undefined}
        tabIndex={onDrillDown ? 0 : undefined}
        onClick={onDrillDown}
        onKeyDown={onDrillDown ? (e) => { if (e.key === 'Enter' || e.key === ' ') onDrillDown(); } : undefined}
        title={onDrillDown ? t('reports.viewRegister') : undefined}
      >
        <div className="card-body">
          <div className="d-flex align-items-center justify-content-between mb-2">
            <div
              className="rounded-2 d-flex align-items-center justify-content-center"
              style={{ width: 32, height: 32, background: `var(--sis-${tone}-soft, var(--sis-primary-soft))`, color: `var(--sis-${tone}, var(--sis-primary))` }}
            >
              <Icon size={16} />
            </div>
            {status && (
              <span className={`badge ${KPI_STATUS_BADGE[status] ?? 'text-bg-secondary'}`}>
                {t(`reports.kpiStatus.${status}`)}
              </span>
            )}
          </div>
          <div className="h4 fw-bold mb-0">{value}</div>
          <div className="text-muted small">{label}</div>
          {target != null && <div className="text-muted" style={{ fontSize: '0.7rem' }}>{t('reports.kpiTarget', { target })}</div>}
        </div>
      </div>
    </div>
  );
}

/**
 * Small Excel/PDF export control pair. Exports exactly the rows/columns
 * already rendered on screen for the tab — no extra data is fetched.
 */
function ExportButtons({ columns, data, filename, title, className = '' }) {
  const { t } = useTranslation();
  const hasData = Boolean(data?.length);
  return (
    <div className={`d-flex gap-2 ${className}`}>
      <button
        type="button"
        className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
        disabled={!hasData}
        onClick={() => exportToExcel(columns, data, filename)}
      >
        <FileSpreadsheet size={12} /> {t('reports.exportExcel')}
      </button>
      <button
        type="button"
        className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
        disabled={!hasData}
        onClick={() => exportToPdf(columns, data, filename, { title })}
      >
        <FileText size={12} /> {t('reports.exportPdf')}
      </button>
    </div>
  );
}

function SimpleBarChart({ data, dataKey, nameKey, color = 'var(--sis-primary)', height = 260, valueFormatter }) {
  const { t } = useTranslation();
  if (!data?.length) return <div className="text-muted text-center py-5">{t('reports.noDataSelection')}</div>;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--sis-border)" vertical={false} />
        <XAxis dataKey={nameKey} tick={{ fontSize: 12, fill: 'var(--sis-text-muted)' }} interval={0} angle={-20} textAnchor="end" height={60} />
        <YAxis tick={{ fontSize: 12, fill: 'var(--sis-text-muted)' }} allowDecimals={false} />
        <Tooltip formatter={valueFormatter} contentStyle={{ fontSize: 13, borderRadius: 8 }} />
        <Bar dataKey={dataKey} fill={color} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/* -------------------------------- Dashboard tab -------------------------------- */

function DashboardTab({ onFinanceDrillDown }) {
  const { t } = useTranslation();
  const api = useApi();
  const navigate = useNavigate();
  const { data, isLoading, dataUpdatedAt, isFetching, refetch } = useQuery({
    queryKey: ['reports-dashboard'],
    queryFn: async () => (await api.get('/reports/dashboard')).data?.data,
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  const targets = data?.kpiTargets ?? {};
  const status = data?.kpiStatus ?? {};
  const cards = [
    { icon: Users, label: t('reports.activeStudents'), value: data?.ActiveStudents ?? 0, tone: 'primary', onDrillDown: () => navigate('/students?status=Active') },
    { icon: FileClock, label: t('reports.pendingApplications'), value: data?.PendingApplications ?? 0, tone: 'info', target: targets.PendingApplications, status: status.PendingApplications, onDrillDown: () => navigate('/admissions/applications?status=Submitted') },
    { icon: TrendingUp, label: t('reports.pendingApprovals'), value: data?.PendingWorkflowApprovals ?? 0, tone: 'warning', target: targets.PendingWorkflowApprovals, status: status.PendingWorkflowApprovals, onDrillDown: () => navigate('/admin/workflows?tab=approvals') },
    { icon: Wallet, label: t('reports.outstandingBalance'), value: fmtMoney(data?.TotalOutstanding), tone: 'danger', target: targets.TotalOutstanding != null ? fmtMoney(targets.TotalOutstanding) : null, status: status.TotalOutstanding, onDrillDown: onFinanceDrillDown },
    { icon: GraduationCap, label: t('reports.graduationPending'), value: data?.PendingGraduationApplications ?? 0, tone: 'secondary', target: targets.PendingGraduationApplications, status: status.PendingGraduationApplications, onDrillDown: () => navigate('/students/graduation') },
    { icon: ArrowLeftRight, label: t('reports.transfersPending'), value: data?.PendingCreditTransferRequests ?? 0, tone: 'secondary', target: targets.PendingCreditTransferRequests, status: status.PendingCreditTransferRequests, onDrillDown: () => navigate('/academic/credit-transfer?status=Submitted') },
  ];

  return (
    <div>
      <div className="d-flex justify-content-end mb-2">
        <DataAsOf timestamp={dataUpdatedAt} isFetching={isFetching} onRefresh={refetch} />
      </div>
      <div className="row g-3">
        {cards.map((c) => <MetricCard key={c.label} {...c} />)}
      </div>
    </div>
  );
}

/* -------------------------------- Enrollment tab -------------------------------- */

function EnrollmentTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data, isLoading, dataUpdatedAt, isFetching, refetch } = useQuery({
    queryKey: ['reports-enrollment', term.semesterId],
    queryFn: async () => (await api.get('/reports/analytics/enrollment', { params: { semesterId: term.semesterId } })).data?.data,
    enabled: Boolean(term.semesterId),
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  return (
    <div>
    <div className="d-flex justify-content-end mb-2">
      <DataAsOf timestamp={dataUpdatedAt} isFetching={isFetching} onRefresh={refetch} />
    </div>
    <div className="row g-3">
      <div className="col-lg-5">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <div className="d-flex justify-content-between align-items-start mb-3">
              <h6 className="card-title text-muted small text-uppercase mb-0">{t('reports.statusBreakdown')}</h6>
              <ExportButtons
                columns={[
                  { key: 'Status', label: t('common.statusColumn') },
                  { key: 'Total', label: t('reports.totalCol') },
                ]}
                data={data?.statusBreakdown ?? []}
                filename="enrollment-status-breakdown"
                title={t('reports.statusBreakdown')}
              />
            </div>
            <ul className="list-group list-group-flush">
              {(data?.statusBreakdown ?? []).map((s) => (
                <li key={s.Status} className="list-group-item d-flex justify-content-between align-items-center px-0">
                  <StatusBadge status={s.Status} />
                  <span className="fw-semibold">{s.Total}</span>
                </li>
              ))}
              {!data?.statusBreakdown?.length && <li className="list-group-item text-muted px-0">{t('reports.noEnrollmentsSemester')}</li>}
            </ul>
          </div>
        </div>
      </div>
      <div className="col-lg-7">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <h6 className="card-title text-muted small text-uppercase mb-3">{t('reports.enrolledByProgram')}</h6>
            <SimpleBarChart data={data?.byProgram ?? []} dataKey="StudentCount" nameKey="ProgramCode" />
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}

/* -------------------------------- Academic tab -------------------------------- */

function AcademicTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data, isLoading, dataUpdatedAt, isFetching, refetch } = useQuery({
    queryKey: ['reports-academic'],
    queryFn: async () => (await api.get('/reports/analytics/academic')).data?.data,
  });
  const { data: honorsList = [], isLoading: honorsLoading } = useQuery({
    queryKey: ['grades-honors-list', term?.semesterId],
    queryFn: async () => (await api.get('/grades/honors-list', { params: { semesterId: term.semesterId } })).data?.data ?? [],
    enabled: Boolean(term?.semesterId),
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  return (
    <>
    <div className="d-flex justify-content-end mb-2">
      <DataAsOf timestamp={dataUpdatedAt} isFetching={isFetching} onRefresh={refetch} />
    </div>
    <div className="row g-3">
      <div className="col-lg-6">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <h6 className="card-title text-muted small text-uppercase mb-3">{t('reports.cgpaDistribution')}</h6>
            <SimpleBarChart data={data?.gpaDistribution ?? []} dataKey="Total" nameKey="Bucket" color="var(--sis-secondary)" />
          </div>
        </div>
      </div>
      <div className="col-lg-6">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <h6 className="card-title text-muted small text-uppercase mb-3">{t('reports.studentStatus')}</h6>
            <SimpleBarChart data={data?.statusDistribution ?? []} dataKey="Total" nameKey="Status" color="var(--sis-info)" />
          </div>
        </div>
      </div>
      <div className="col-lg-6">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <div className="d-flex justify-content-between align-items-start mb-3">
              <h6 className="card-title d-flex align-items-center gap-2 text-danger small text-uppercase mb-0">
                <AlertTriangle size={14} /> {t('reports.atRiskStudents')}
              </h6>
              <ExportButtons
                columns={[
                  { key: 'StudentNumber', label: t('reports.studentNumberCol') },
                  { key: 'FullName', label: t('reports.nameCol') },
                  { key: 'CumulativeGPA', label: t('reports.gpaCol') },
                ]}
                data={data?.atRiskStudents ?? []}
                filename="at-risk-students"
                title={t('reports.atRiskStudents')}
              />
            </div>
            <ul className="list-group list-group-flush">
              {(data?.atRiskStudents ?? []).map((s) => (
                <li key={s.StudentId} className="list-group-item d-flex justify-content-between px-0">
                  <span>{s.StudentNumber} — {s.FullName}</span>
                  <span className="text-danger fw-semibold">{Number(s.CumulativeGPA).toFixed(2)}</span>
                </li>
              ))}
              {!data?.atRiskStudents?.length && <li className="list-group-item text-muted px-0">{t('reports.noAtRiskStudents')}</li>}
            </ul>
          </div>
        </div>
      </div>
      <div className="col-lg-6">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <div className="d-flex justify-content-between align-items-start mb-3">
              <h6 className="card-title text-muted small text-uppercase mb-0">{t('reports.topPerformers')}</h6>
              <ExportButtons
                columns={[
                  { key: 'StudentNumber', label: t('reports.studentNumberCol') },
                  { key: 'FullName', label: t('reports.nameCol') },
                  { key: 'CumulativeGPA', label: t('reports.gpaCol') },
                ]}
                data={data?.topPerformers ?? []}
                filename="top-performers"
                title={t('reports.topPerformers')}
              />
            </div>
            <ul className="list-group list-group-flush">
              {(data?.topPerformers ?? []).map((s) => (
                <li key={s.StudentId} className="list-group-item d-flex justify-content-between px-0">
                  <span>{s.StudentNumber} — {s.FullName}</span>
                  <span className="text-success fw-semibold">{Number(s.CumulativeGPA).toFixed(2)}</span>
                </li>
              ))}
              {!data?.topPerformers?.length && <li className="list-group-item text-muted px-0">{t('reports.noActiveStudentsYet')}</li>}
            </ul>
          </div>
        </div>
      </div>
      <div className="col-lg-6">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <div className="d-flex justify-content-between align-items-start mb-3">
              <h6 className="card-title text-muted small text-uppercase mb-0">{t('reports.honorsList')}</h6>
              <ExportButtons
                columns={[
                  { key: 'StudentNumber', label: t('reports.studentNumberCol') },
                  { key: 'FullName', label: t('reports.nameCol') },
                  { key: 'CumulativeGPA', label: t('reports.gpaCol') },
                  { key: 'AcademicStanding', label: t('reports.standingCol') },
                ]}
                data={honorsList}
                filename="honors-list"
                title={t('reports.honorsList')}
              />
            </div>
            {honorsLoading ? (
              <div className="text-muted text-center py-4">{t('common.loading')}</div>
            ) : (
              <ul className="list-group list-group-flush">
                {honorsList.map((s) => (
                  <li key={s.StudentId} className="list-group-item d-flex justify-content-between align-items-center px-0">
                    <span>{s.StudentNumber} — {s.FullName}</span>
                    <span className="d-flex align-items-center gap-2">
                      <span className="fw-semibold text-primary">{Number(s.CumulativeGPA).toFixed(2)}</span>
                      <StatusBadge status={s.AcademicStanding} />
                    </span>
                  </li>
                ))}
                {!honorsList.length && <li className="list-group-item text-muted px-0">{t('reports.noHonorsListStudents')}</li>}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
    </>
  );
}

/* -------------------------------- Attendance tab -------------------------------- */

function AttendanceTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data, isLoading, dataUpdatedAt, isFetching, refetch } = useQuery({
    queryKey: ['reports-attendance', term.semesterId],
    queryFn: async () => (await api.get('/reports/analytics/attendance', { params: { semesterId: term.semesterId } })).data?.data,
    enabled: Boolean(term.semesterId),
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  const columns = [
    { key: 'SectionCode', label: t('reports.section') },
    { key: 'SessionCount', label: t('reports.sessions') },
    { key: 'PresentCount', label: t('reports.present') },
    { key: 'AbsentCount', label: t('reports.absent') },
    { key: 'AttendancePercent', label: t('reports.percentCol'), render: (r) => `${Number(r.AttendancePercent).toFixed(1)}%` },
  ];

  return (
    <div>
    <div className="d-flex justify-content-end mb-2">
      <DataAsOf timestamp={dataUpdatedAt} isFetching={isFetching} onRefresh={refetch} />
    </div>
    <div className="row g-3">
      <div className="col-lg-5">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <h6 className="card-title text-muted small text-uppercase mb-3">{t('reports.avgAttendanceByDepartment')}</h6>
            <SimpleBarChart data={data?.byDepartment ?? []} dataKey="AvgAttendancePercent" nameKey="DepartmentName" color="var(--sis-success)" valueFormatter={(v) => `${v}%`} />
          </div>
        </div>
      </div>
      <div className="col-lg-7">
        <div className="d-flex justify-content-end mb-2">
          <ExportButtons
            columns={columns}
            data={data?.bySection ?? []}
            filename="attendance-by-section"
            title={t('reports.attendanceBySection')}
          />
        </div>
        <DataTable
          columns={columns}
          rows={data?.bySection ?? []}
          loading={false}
          total={data?.bySection?.length ?? 0}
          page={1}
          size={data?.bySection?.length || 20}
          rowKey="SectionId"
        />
      </div>
    </div>
    </div>
  );
}

/* -------------------------------- Finance tab -------------------------------- */

function FinanceTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);

  const { data, isLoading, dataUpdatedAt, isFetching, refetch } = useQuery({
    queryKey: ['reports-finance', term.semesterId],
    queryFn: async () => (await api.get('/reports/analytics/finance', { params: { semesterId: term.semesterId } })).data?.data,
    enabled: Boolean(term.semesterId),
  });

  const { data: overdue, isLoading: overdueLoading, isError: overdueIsError, error: overdueError, refetch: refetchOverdue } = useQuery({
    queryKey: ['reports-overdue', term.semesterId, page, size],
    queryFn: async () => (await api.get('/reports/analytics/finance/overdue-invoices', { params: { semesterId: term.semesterId, page, size } })).data,
    enabled: Boolean(term.semesterId),
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  if (overdueIsError) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {t('common.failedToLoad')}: {overdueError?.message ?? t('common.requestFailed')}
        <button className="btn btn-sm btn-outline-danger ms-3" onClick={() => refetchOverdue()}>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  const summary = data?.collectionSummary ?? {};
  const aging = data?.agingBuckets ?? {};
  const agingChartData = [
    { Bucket: t('reports.agingBuckets.0-30 days'), Amount: Number(aging.Bucket_0_30 ?? 0) },
    { Bucket: t('reports.agingBuckets.31-60 days'), Amount: Number(aging.Bucket_31_60 ?? 0) },
    { Bucket: t('reports.agingBuckets.61-90 days'), Amount: Number(aging.Bucket_61_90 ?? 0) },
    { Bucket: t('reports.agingBuckets.90+ days'), Amount: Number(aging.Bucket_90_Plus ?? 0) },
  ];

  const invoiceColumns = [
    { key: 'InvoiceNumber', label: t('reports.invoiceNumberCol') },
    { key: 'StudentNumber', label: t('reports.studentNumberCol') },
    { key: 'StudentName', label: t('reports.nameCol') },
    { key: 'Balance', label: t('reports.balanceCol'), render: (r) => fmtMoney(r.Balance) },
    { key: 'DaysOverdue', label: t('reports.daysOverdue') },
  ];

  return (
    <div>
      <div className="d-flex justify-content-end mb-2">
        <DataAsOf timestamp={dataUpdatedAt} isFetching={isFetching} onRefresh={refetch} />
      </div>
      <div className="row g-3 mb-3">
        <div className="col-sm-4">
          <div className="card shadow-sm h-100"><div className="card-body">
            <div className="text-muted small mb-1">{t('reports.totalBilled')}</div>
            <div className="h4 fw-bold mb-0">{fmtMoney(summary.TotalBilled)}</div>
          </div></div>
        </div>
        <div className="col-sm-4">
          <div className="card shadow-sm h-100"><div className="card-body">
            <div className="text-muted small mb-1">{t('reports.collected', { rate: Number(summary.CollectionRate ?? 0).toFixed(1) })}</div>
            <div className="h4 fw-bold mb-0 text-success">{fmtMoney(summary.TotalCollected)}</div>
          </div></div>
        </div>
        <div className="col-sm-4">
          <div className="card shadow-sm h-100"><div className="card-body">
            <div className="text-muted small mb-1">{t('reports.outstanding')}</div>
            <div className="h4 fw-bold mb-0 text-danger">{fmtMoney(summary.TotalOutstanding)}</div>
          </div></div>
        </div>
      </div>

      <div className="card shadow-sm mb-3">
        <div className="card-body">
          <h6 className="card-title text-muted small text-uppercase mb-3">{t('reports.outstandingAging')}</h6>
          <SimpleBarChart data={agingChartData} dataKey="Amount" nameKey="Bucket" color="var(--sis-warning)" height={200} valueFormatter={fmtMoney} />
        </div>
      </div>

      <div className="d-flex justify-content-between align-items-center mb-2">
        <h6 className="text-muted small text-uppercase mb-0">{t('reports.overdueInvoices')}</h6>
        <ExportButtons
          columns={invoiceColumns}
          data={overdue?.data ?? []}
          filename="overdue-invoices"
          title={t('reports.overdueInvoices')}
        />
      </div>
      <DataTable
        columns={invoiceColumns}
        rows={overdue?.data ?? []}
        loading={overdueLoading}
        total={overdue?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="InvoiceId"
        onPageChange={setPage}
        onSizeChange={setSize}
      />
    </div>
  );
}

/* -------------------------------- Admissions tab -------------------------------- */

function AdmissionsTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data, isLoading, dataUpdatedAt, isFetching, refetch } = useQuery({
    queryKey: ['reports-admissions', term.semesterId],
    queryFn: async () => (await api.get('/reports/analytics/admissions', { params: term.semesterId ? { semesterId: term.semesterId } : {} })).data?.data,
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  const funnel = data?.funnel ?? {};

  return (
    <div>
    <div className="d-flex justify-content-end mb-2">
      <DataAsOf timestamp={dataUpdatedAt} isFetching={isFetching} onRefresh={refetch} />
    </div>
    <div className="row g-3">
      <div className="col-12">
        <div className="row g-3">
          {[
            { label: t('reports.funnelSubmitted'), value: funnel.Submitted },
            { label: t('reports.funnelApproved'), value: funnel.Approved },
            { label: t('reports.funnelRejected'), value: funnel.Rejected },
            { label: t('reports.funnelEnrolled'), value: funnel.Enrolled },
            { label: t('reports.funnelConversion'), value: `${Number(funnel.ConversionRate ?? 0).toFixed(1)}%` },
          ].map((f) => (
            <div className="col-sm-4 col-lg-2" key={f.label}>
              <div className="card shadow-sm h-100"><div className="card-body">
                <div className="h5 fw-bold mb-0">{f.value ?? 0}</div>
                <div className="text-muted small">{f.label}</div>
              </div></div>
            </div>
          ))}
        </div>
      </div>
      <div className="col-lg-6">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <div className="d-flex justify-content-between align-items-start mb-3">
              <h6 className="card-title text-muted small text-uppercase mb-0">{t('reports.byNationality')}</h6>
              <ExportButtons
                columns={[
                  { key: 'NationalityName', label: t('reports.nationalityCol') },
                  { key: 'Total', label: t('reports.totalCol') },
                ]}
                data={data?.byNationality ?? []}
                filename="admissions-by-nationality"
                title={t('reports.byNationality')}
              />
            </div>
            <SimpleBarChart data={data?.byNationality ?? []} dataKey="Total" nameKey="NationalityName" color="var(--sis-info)" />
          </div>
        </div>
      </div>
      <div className="col-lg-6">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <h6 className="card-title text-muted small text-uppercase mb-3">{t('reports.byStatus')}</h6>
            <ul className="list-group list-group-flush">
              {(data?.byStatus ?? []).map((s) => (
                <li key={s.Status} className="list-group-item d-flex justify-content-between align-items-center px-0">
                  <StatusBadge status={s.Status} />
                  <span className="fw-semibold">{s.Total}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}

/* -------------------------------- Workflow tab -------------------------------- */

function WorkflowTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { data, isLoading, dataUpdatedAt, isFetching, refetch } = useQuery({
    queryKey: ['reports-workflow'],
    queryFn: async () => (await api.get('/reports/analytics/workflow')).data?.data,
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  const pending = data?.myPending?.rows ?? [];

  return (
    <div>
    <div className="d-flex justify-content-end mb-2">
      <DataAsOf timestamp={dataUpdatedAt} isFetching={isFetching} onRefresh={refetch} />
    </div>
    <div className="row g-3">
      <div className="col-lg-6">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <div className="d-flex justify-content-between align-items-start mb-3">
              <h6 className="card-title text-muted small text-uppercase mb-0">{t('reports.myPendingApprovals')}</h6>
              <ExportButtons
                columns={[
                  { key: 'WorkflowName', label: t('reports.workflowCol'), exportValue: (r) => r.WorkflowName ?? r.WorkflowCode },
                  { key: 'Module', label: t('reports.moduleCol') },
                  { key: 'StepName', label: t('reports.stepCol') },
                  { key: 'PendingHours', label: t('reports.pendingHoursCol') },
                ]}
                data={pending}
                filename="my-pending-approvals"
                title={t('reports.myPendingApprovals')}
              />
            </div>
            <ul className="list-group list-group-flush">
              {pending.map((p) => (
                <li key={p.InstanceId} className="list-group-item px-0">
                  <div className="d-flex justify-content-between">
                    <span className="fw-semibold">{p.WorkflowName ?? p.WorkflowCode}</span>
                    {p.IsSLABreached ? <span className="badge text-bg-danger">{t('reports.slaBreached')}</span> : <span className="text-muted small">{t('reports.pendingHours', { hours: p.PendingHours })}</span>}
                  </div>
                  <div className="text-muted small">{p.Module} · {p.StepName}</div>
                </li>
              ))}
              {!pending.length && <li className="list-group-item text-muted px-0">{t('reports.nothingPending')}</li>}
            </ul>
          </div>
        </div>
      </div>
      <div className="col-lg-6">
        <div className="card shadow-sm h-100">
          <div className="card-body">
            <h6 className="card-title d-flex align-items-center gap-2 text-danger small text-uppercase mb-3">
              <AlertTriangle size={14} /> {t('reports.slaBreachesAll')}
            </h6>
            <ul className="list-group list-group-flush">
              {(data?.slaBreaches ?? []).map((b) => (
                <li key={b.WorkflowCode} className="list-group-item d-flex justify-content-between px-0">
                  <span>{b.WorkflowName} <span className="text-muted small">({b.Module})</span></span>
                  <span className="text-danger fw-semibold">{t('reports.breachCountMax', { count: b.BreachCount, hours: b.MaxPendingHours })}</span>
                </li>
              ))}
              {!data?.slaBreaches?.length && <li className="list-group-item text-muted px-0">{t('reports.noSlaBreaches')}</li>}
            </ul>
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}

/* -------------------------------- Catalog tab -------------------------------- */

function CatalogTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canExport = hasPermission('REPORTS', 'EXPORT');
  const [moduleFilter, setModuleFilter] = useState('');

  const { data: reports = [], isLoading } = useQuery({
    queryKey: ['reports-catalog', moduleFilter],
    queryFn: async () => (await api.get('/reports/catalog', { params: moduleFilter ? { module: moduleFilter } : {} })).data?.data ?? [],
  });

  const exportReport = useMutation({
    mutationFn: async ({ reportCode, format }) => (await api.post(`/reports/catalog/${reportCode}/export`, { format })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reports-catalog'] });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('reports.exportFailed'), text: errText(err, t) }),
  });

  // Catalog entries are report *definitions* — the catalog endpoint has no
  // per-report data source, so the downloadable file carries the catalog
  // metadata for the selected report (still a real, generated file) while
  // the audit-logging POST records the export attempt as before.
  const catalogColumns = [
    { key: 'ReportCode', label: t('reports.reportCodeCol') },
    { key: 'ReportName', label: t('reports.reportNameCol') },
    { key: 'Module', label: t('reports.moduleCol') },
    { key: 'ReportType', label: t('reports.typeCol') },
    { key: 'Description', label: t('reports.descriptionCol') },
  ];

  function handleCatalogExport(report, format) {
    exportReport.mutate({ reportCode: report.ReportCode, format: format === 'excel' ? 'Excel' : 'PDF' });
    const filename = `catalog-${report.ReportCode}`;
    if (format === 'excel') {
      exportToExcel(catalogColumns, [report], filename);
    } else {
      exportToPdf(catalogColumns, [report], filename, { title: report.ReportName });
    }
    Swal.fire({ icon: 'success', title: t('reports.exportLogged'), text: t('reports.exportLoggedText'), timer: 1800, showConfirmButton: false });
  }

  const modules = [...new Set(reports.map((r) => r.Module))].sort();
  const grouped = reports.reduce((acc, r) => {
    (acc[r.Module] ??= []).push(r);
    return acc;
  }, {});

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  return (
    <div>
      <div className="d-flex justify-content-end mb-3">
        <select className="form-select form-select-sm" style={{ width: 200 }} value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)}>
          <option value="">{t('reports.allModules')}</option>
          {modules.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>
      {Object.entries(grouped).map(([mod, items]) => (
        <div key={mod} className="mb-4">
          <h6 className="text-muted small text-uppercase mb-2">{mod}</h6>
          <div className="row g-2">
            {items.map((r) => (
              <div className="col-md-6 col-lg-4" key={r.ReportCode}>
                <div className="card shadow-sm h-100">
                  <div className="card-body d-flex flex-column">
                    <div className="d-flex justify-content-between align-items-start mb-1">
                      <span className="badge text-bg-light">{r.ReportType}</span>
                      {canExport && (
                        <div className="d-flex gap-1">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
                            disabled={exportReport.isPending}
                            title={t('reports.exportExcel')}
                            onClick={() => handleCatalogExport(r, 'excel')}
                          >
                            <FileSpreadsheet size={12} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
                            disabled={exportReport.isPending}
                            title={t('reports.exportPdf')}
                            onClick={() => handleCatalogExport(r, 'pdf')}
                          >
                            <FileText size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="fw-semibold small">{r.ReportName}</div>
                    <div className="text-muted small">{r.Description}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
      {!reports.length && <div className="text-muted text-center py-5">{t('reports.noReportsInCatalog')}</div>}
    </div>
  );
}

/* -------------------------------- Download Center tab (W8-1) -------------------------------- */

const DATASETS_NEEDING_SEMESTER = new Set(['ENROLLMENT_BY_PROGRAM', 'ATTENDANCE_BY_SECTION']);
const IN_FLIGHT_STATUSES = new Set(['Queued', 'Processing']);

function fmtBytes(n) {
  if (n === null || n === undefined) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function DownloadCenterTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [datasetCode, setDatasetCode] = useState('');
  const [format, setFormat] = useState('CSV');
  const [threshold, setThreshold] = useState(2.0);

  const { data: datasets = [] } = useQuery({
    queryKey: ['export-datasets'],
    queryFn: async () => (await api.get('/exports/datasets')).data?.data ?? [],
  });

  const { data: jobs = [] } = useQuery({
    queryKey: ['my-exports'],
    queryFn: async () => (await api.get('/exports/my')).data?.data ?? [],
    refetchInterval: (query) => ((query.state.data ?? []).some((j) => IN_FLIGHT_STATUSES.has(j.Status)) ? 2000 : false),
  });

  const requestExport = useMutation({
    mutationFn: async () => {
      const needsSemester = DATASETS_NEEDING_SEMESTER.has(datasetCode);
      const parameters = {};
      if (needsSemester) parameters.semesterId = Number(term.semesterId);
      if (datasetCode === 'AT_RISK_STUDENTS') parameters.threshold = Number(threshold);
      return (await api.post('/exports', { datasetCode, format, parameters })).data?.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-exports'] });
      Swal.fire({ icon: 'success', title: t('reports.downloadCenter.requested'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('reports.downloadCenter.requestFailed'), text: errText(err, t) }),
  });

  async function handleDownload(job) {
    try {
      const res = await api.get(`/exports/${job.ExportJobId}/download`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = job.FileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('reports.downloadCenter.downloadFailed'), text: errText(err, t) });
    }
  }

  const selectedDataset = datasets.find((d) => d.code === datasetCode);
  const needsSemester = DATASETS_NEEDING_SEMESTER.has(datasetCode);
  const canRequest = datasetCode && (!needsSemester || term.semesterId);

  const columns = [
    { key: 'DatasetCode', label: t('reports.downloadCenter.dataset'), render: (r) => datasets.find((d) => d.code === r.DatasetCode)?.label ?? r.DatasetCode },
    { key: 'Format', label: t('reports.downloadCenter.format') },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
    { key: 'RecordCount', label: t('reports.downloadCenter.records'), render: (r) => r.RecordCount ?? '—' },
    { key: 'FileSizeBytes', label: t('reports.downloadCenter.size'), render: (r) => fmtBytes(r.FileSizeBytes) },
    { key: 'CreatedDate', label: t('reports.downloadCenter.requestedAt'), render: (r) => new Date(r.CreatedDate).toLocaleString() },
    {
      key: 'actions',
      label: '',
      render: (r) => {
        if (r.Status === 'Completed') {
          return (
            <button type="button" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1" onClick={() => handleDownload(r)}>
              <Download size={14} /> {t('reports.downloadCenter.download')}
            </button>
          );
        }
        if (r.Status === 'Failed') {
          return <span className="text-danger small" title={r.ErrorMessage}>{t('reports.downloadCenter.failed')}</span>;
        }
        return <span className="text-muted small d-flex align-items-center gap-1"><RefreshCw size={12} className="sis-spin" /> {t('reports.downloadCenter.inProgress')}</span>;
      },
    },
  ];

  return (
    <div>
      <div className="card shadow-sm mb-4">
        <div className="card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-4">
              <label className="form-label small">{t('reports.downloadCenter.dataset')}</label>
              <select className="form-select form-select-sm" value={datasetCode} onChange={(e) => setDatasetCode(e.target.value)}>
                <option value="">{t('reports.downloadCenter.selectDataset')}</option>
                {datasets.map((d) => <option key={d.code} value={d.code}>{d.label}</option>)}
              </select>
            </div>
            <div className="col-md-2">
              <label className="form-label small">{t('reports.downloadCenter.format')}</label>
              <select className="form-select form-select-sm" value={format} onChange={(e) => setFormat(e.target.value)}>
                <option value="CSV">CSV</option>
                <option value="Excel">Excel</option>
              </select>
            </div>
            {needsSemester && (
              <div className="col-md-3">
                <label className="form-label small">{t('reports.downloadCenter.semester')}</label>
                <select className="form-select form-select-sm" value={term.semesterId} onChange={(e) => term.setSemesterId(e.target.value)}>
                  {term.semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterCode ?? s.SemesterName}</option>)}
                </select>
              </div>
            )}
            {datasetCode === 'AT_RISK_STUDENTS' && (
              <div className="col-md-2">
                <label className="form-label small">{t('reports.downloadCenter.gpaThreshold')}</label>
                <input type="number" step="0.1" className="form-control form-control-sm" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
              </div>
            )}
            <div className="col-md-2">
              <button type="button" className="btn btn-sm btn-primary w-100" disabled={!canRequest || requestExport.isPending} onClick={() => requestExport.mutate()}>
                {t('reports.downloadCenter.requestExport')}
              </button>
            </div>
          </div>
          {selectedDataset && <div className="text-muted small mt-2">{t('reports.downloadCenter.hint')}</div>}
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={jobs}
        loading={false}
        total={jobs.length}
        page={1}
        size={jobs.length || 20}
        rowKey="ExportJobId"
      />

      <SubscriptionsPanel datasets={datasets} term={term} />
    </div>
  );
}

const WEEKDAY_KEYS = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday', 7: 'Sunday' };

function SubscriptionsPanel({ datasets, term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [datasetCode, setDatasetCode] = useState('');
  const [format, setFormat] = useState('CSV');
  const [frequency, setFrequency] = useState('Weekly');
  const [dayOfWeek, setDayOfWeek] = useState(1);
  const [dayOfMonth, setDayOfMonth] = useState(1);
  const [timeOfDay, setTimeOfDay] = useState('06:00');
  const [threshold, setThreshold] = useState(2.0);

  const { data: subscriptions = [] } = useQuery({
    queryKey: ['my-report-subscriptions'],
    queryFn: async () => (await api.get('/exports/subscriptions/my')).data?.data ?? [],
  });

  const needsSemester = DATASETS_NEEDING_SEMESTER.has(datasetCode);

  const subscribe = useMutation({
    mutationFn: async () => {
      const parameters = {};
      if (needsSemester) parameters.semesterId = Number(term.semesterId);
      if (datasetCode === 'AT_RISK_STUDENTS') parameters.threshold = Number(threshold);
      return (await api.post('/exports/subscriptions', {
        datasetCode,
        format,
        parameters,
        frequency,
        dayOfWeek: frequency === 'Weekly' ? Number(dayOfWeek) : undefined,
        dayOfMonth: frequency === 'Monthly' ? Number(dayOfMonth) : undefined,
        timeOfDay,
      })).data?.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-report-subscriptions'] });
      Swal.fire({ icon: 'success', title: t('reports.downloadCenter.subscribed'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('reports.downloadCenter.subscribeFailed'), text: errText(err, t) }),
  });

  const unsubscribe = useMutation({
    mutationFn: async (id) => (await api.delete(`/exports/subscriptions/${id}`)).data?.data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['my-report-subscriptions'] }),
    onError: (err) => Swal.fire({ icon: 'error', title: t('reports.downloadCenter.unsubscribeFailed'), text: errText(err, t) }),
  });

  const canSubscribe = datasetCode && (!needsSemester || term.semesterId);

  return (
    <div className="card shadow-sm mt-4">
      <div className="card-header fw-semibold">{t('reports.downloadCenter.subscriptionsHeading')}</div>
      <div className="card-body">
        <div className="row g-2 align-items-end mb-3">
          <div className="col-md-3">
            <label className="form-label small">{t('reports.downloadCenter.dataset')}</label>
            <select className="form-select form-select-sm" value={datasetCode} onChange={(e) => setDatasetCode(e.target.value)}>
              <option value="">{t('reports.downloadCenter.selectDataset')}</option>
              {datasets.map((d) => <option key={d.code} value={d.code}>{d.label}</option>)}
            </select>
          </div>
          <div className="col-md-2">
            <label className="form-label small">{t('reports.downloadCenter.format')}</label>
            <select className="form-select form-select-sm" value={format} onChange={(e) => setFormat(e.target.value)}>
              <option value="CSV">CSV</option>
              <option value="Excel">Excel</option>
            </select>
          </div>
          <div className="col-md-2">
            <label className="form-label small">{t('reports.downloadCenter.frequency')}</label>
            <select className="form-select form-select-sm" value={frequency} onChange={(e) => setFrequency(e.target.value)}>
              <option value="Daily">{t('reports.downloadCenter.daily')}</option>
              <option value="Weekly">{t('reports.downloadCenter.weekly')}</option>
              <option value="Monthly">{t('reports.downloadCenter.monthly')}</option>
            </select>
          </div>
          {frequency === 'Weekly' && (
            <div className="col-md-2">
              <label className="form-label small">{t('reports.downloadCenter.dayOfWeek')}</label>
              <select className="form-select form-select-sm" value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value)}>
                {Object.entries(WEEKDAY_KEYS).map(([v, key]) => <option key={v} value={v}>{t(`appointments.weekdays.${key}`)}</option>)}
              </select>
            </div>
          )}
          {frequency === 'Monthly' && (
            <div className="col-md-2">
              <label className="form-label small">{t('reports.downloadCenter.dayOfMonth')}</label>
              <input type="number" min={1} max={28} className="form-control form-control-sm" value={dayOfMonth} onChange={(e) => setDayOfMonth(e.target.value)} />
            </div>
          )}
          <div className="col-md-2">
            <label className="form-label small">{t('reports.downloadCenter.timeUtc')}</label>
            <input type="time" className="form-control form-control-sm" value={timeOfDay} onChange={(e) => setTimeOfDay(e.target.value)} />
          </div>
          {needsSemester && (
            <div className="col-md-2">
              <label className="form-label small">{t('reports.downloadCenter.semester')}</label>
              <select className="form-select form-select-sm" value={term.semesterId} onChange={(e) => term.setSemesterId(e.target.value)}>
                {term.semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterCode ?? s.SemesterName}</option>)}
              </select>
            </div>
          )}
          {datasetCode === 'AT_RISK_STUDENTS' && (
            <div className="col-md-2">
              <label className="form-label small">{t('reports.downloadCenter.gpaThreshold')}</label>
              <input type="number" step="0.1" className="form-control form-control-sm" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
            </div>
          )}
          <div className="col-md-2">
            <button type="button" className="btn btn-sm btn-outline-primary w-100" disabled={!canSubscribe || subscribe.isPending} onClick={() => subscribe.mutate()}>
              {t('reports.downloadCenter.subscribe')}
            </button>
          </div>
        </div>

        <table className="table table-sm mb-0">
          <thead className="sis-datatable-head">
            <tr>
              <th>{t('reports.downloadCenter.dataset')}</th>
              <th>{t('reports.downloadCenter.format')}</th>
              <th>{t('reports.downloadCenter.frequency')}</th>
              <th>{t('reports.downloadCenter.nextRun')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {subscriptions.length === 0 && (
              <tr><td colSpan={5} className="text-center py-3 text-muted">{t('reports.downloadCenter.noSubscriptions')}</td></tr>
            )}
            {subscriptions.map((s) => (
              <tr key={s.SubscriptionId}>
                <td>{datasets.find((d) => d.code === s.DatasetCode)?.label ?? s.DatasetCode}</td>
                <td>{s.Format}</td>
                <td>
                  {t(`reports.downloadCenter.${s.Frequency.toLowerCase()}`)}
                  {s.Frequency === 'Weekly' && ` — ${t(`appointments.weekdays.${WEEKDAY_KEYS[s.DayOfWeek]}`)}`}
                  {s.Frequency === 'Monthly' && ` — ${s.DayOfMonth}`}
                  {' '}{s.TimeOfDay} UTC
                </td>
                <td>{new Date(s.NextRunDate).toLocaleString()}</td>
                <td className="text-end">
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => unsubscribe.mutate(s.SubscriptionId)}>
                    {t('reports.downloadCenter.unsubscribe')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* -------------------------------- Page shell -------------------------------- */

const TABS = [
  { id: 'dashboard', key: 'dashboard', needsTerm: false },
  { id: 'enrollment', key: 'enrollment', needsTerm: true },
  { id: 'academic', key: 'academic', needsTerm: true },
  { id: 'attendance', key: 'attendance', needsTerm: true },
  { id: 'finance', key: 'finance', needsTerm: true },
  { id: 'admissions', key: 'admissions', needsTerm: false },
  { id: 'workflow', key: 'workflow', needsTerm: false },
  { id: 'catalog', key: 'catalog', needsTerm: false },
  { id: 'downloads', key: 'downloads', needsTerm: false },
];

export default function ReportsPage() {
  const { t } = useTranslation();
  const term = useTermContext();
  const branding = useOrgTheme();
  const [tab, setTab] = useState('dashboard');
  const activeTab = TABS.find((tabItem) => tabItem.id === tab);

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          {branding?.logoUrl ? (
            <img src={branding.logoUrl} alt={branding?.name ?? 'Logo'} style={{ width: 22, height: 22, objectFit: 'contain' }} />
          ) : (
            <BarChart3 size={22} />
          )}
          {t('reports.title')}
        </h4>
        {activeTab?.needsTerm && (
          <select className="form-select form-select-sm" style={{ width: 200 }} value={term.semesterId} onChange={(e) => term.setSemesterId(e.target.value)}>
            {term.semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterCode ?? s.SemesterName}</option>)}
          </select>
        )}
      </div>

      <ul className="nav nav-tabs mb-4 flex-nowrap overflow-auto">
        {TABS.map((tabItem) => (
          <li className="nav-item" key={tabItem.id}>
            <button type="button" className={`nav-link text-nowrap ${tab === tabItem.id ? 'active' : ''}`} onClick={() => setTab(tabItem.id)}>
              {t(`reports.tabs.${tabItem.key}`)}
            </button>
          </li>
        ))}
      </ul>

      {tab === 'dashboard' && <DashboardTab onFinanceDrillDown={() => setTab('finance')} />}
      {tab === 'enrollment' && (term.semesterId ? <EnrollmentTab term={term} /> : <div className="text-muted text-center py-5">{t('reports.loadingSemesters')}</div>)}
      {tab === 'academic' && <AcademicTab term={term} />}
      {tab === 'attendance' && (term.semesterId ? <AttendanceTab term={term} /> : <div className="text-muted text-center py-5">{t('reports.loadingSemesters')}</div>)}
      {tab === 'finance' && (term.semesterId ? <FinanceTab term={term} /> : <div className="text-muted text-center py-5">{t('reports.loadingSemesters')}</div>)}
      {tab === 'admissions' && <AdmissionsTab term={term} />}
      {tab === 'workflow' && <WorkflowTab />}
      {tab === 'catalog' && <CatalogTab />}
      {tab === 'downloads' && <DownloadCenterTab term={term} />}
    </div>
  );
}
