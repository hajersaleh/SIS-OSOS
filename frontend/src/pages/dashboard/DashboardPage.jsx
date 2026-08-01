import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import {
  Users, FileClock, TrendingUp, Wallet, GraduationCap, ArrowLeftRight,
  Clock, MapPin, Video, Bell, CalendarDays, ChevronRight,
} from 'lucide-react';

import { useAuth } from '../../hooks/useAuth.jsx';
import useApi from '../../hooks/useApi.js';
import useTermContext from '../../hooks/useTermContext.js';
import { PERMISSIONS } from '../../config/permissions.js';
import StatusBadge from '../../components/common/StatusBadge';
import { parseSlotSummary } from '../../utils/timetable.js';
import './DashboardPage.css';

function fmtDate(d) {
  return d ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
}

function fmtMoney(v) {
  return `$${Number(v ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

function MetricCard({ icon: Icon, label, value, tone = 'primary' }) {
  return (
    <div className="col-sm-6 col-lg-4 col-xl-2">
      <div className="card sis-card-hover h-100 border-0">
        <div className="card-body">
          <span
            className="sis-icon-badge mb-3"
            style={{ background: `var(--sis-${tone}-soft, var(--sis-primary-soft))`, color: `var(--sis-${tone}, var(--sis-primary))` }}
          >
            <Icon size={18} />
          </span>
          <div className="h4 fw-bold mb-0">{value}</div>
          <div className="text-muted text-uppercase" style={{ fontSize: '0.68rem', letterSpacing: '0.04em' }}>{label}</div>
        </div>
      </div>
    </div>
  );
}

function DashChart({ data, dataKey, nameKey, color = 'var(--sis-primary)' }) {
  const { t } = useTranslation();
  if (!data?.length) return <div className="text-muted text-center py-5">{t('dashboard.noData')}</div>;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--sis-border)" vertical={false} />
        <XAxis dataKey={nameKey} tick={{ fontSize: 12, fill: 'var(--sis-text-muted)' }} interval={0} angle={-20} textAnchor="end" height={50} />
        <YAxis tick={{ fontSize: 12, fill: 'var(--sis-text-muted)' }} allowDecimals={false} />
        <Tooltip contentStyle={{ fontSize: 13, borderRadius: 8 }} />
        <Bar dataKey={dataKey} fill={color} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/* -------------------------------- Staff / Admin overview -------------------------------- */

function StaffOverview() {
  const { t } = useTranslation();
  const api = useApi();
  const term = useTermContext();

  const { data: kpi, isLoading: kpiLoading } = useQuery({
    queryKey: ['dash-kpi'],
    queryFn: async () => (await api.get('/reports/dashboard')).data?.data,
  });
  const { data: enrollment } = useQuery({
    queryKey: ['dash-enrollment', term.semesterId],
    queryFn: async () => (await api.get('/reports/analytics/enrollment', { params: { semesterId: term.semesterId } })).data?.data,
    enabled: Boolean(term.semesterId),
  });
  const { data: academic } = useQuery({
    queryKey: ['dash-academic'],
    queryFn: async () => (await api.get('/reports/analytics/academic')).data?.data,
  });

  const cards = [
    { icon: Users, label: t('dashboard.activeStudents'), value: kpi?.ActiveStudents ?? 0, tone: 'primary' },
    { icon: FileClock, label: t('dashboard.pendingApplications'), value: kpi?.PendingApplications ?? 0, tone: 'info' },
    { icon: TrendingUp, label: t('dashboard.pendingApprovals'), value: kpi?.PendingWorkflowApprovals ?? 0, tone: 'warning' },
    { icon: Wallet, label: t('dashboard.outstandingBalance'), value: fmtMoney(kpi?.TotalOutstanding), tone: 'danger' },
    { icon: GraduationCap, label: t('dashboard.graduationPending'), value: kpi?.PendingGraduationApplications ?? 0, tone: 'secondary' },
    { icon: ArrowLeftRight, label: t('dashboard.transfersPending'), value: kpi?.PendingCreditTransferRequests ?? 0, tone: 'secondary' },
  ];

  return (
    <>
      <div className="row g-3 mb-4">
        {kpiLoading
          ? <div className="col-12 text-muted text-center py-4">{t('common.loading')}</div>
          : cards.map((c) => <MetricCard key={c.label} {...c} />)}
      </div>
      <div className="row g-3">
        <div className="col-lg-6">
          <div className="card shadow-sm h-100">
            <div className="card-body">
              <h6 className="card-title text-muted small text-uppercase mb-3">{t('dashboard.enrollmentByProgram')}</h6>
              <DashChart data={enrollment?.byProgram ?? []} dataKey="StudentCount" nameKey="ProgramCode" />
            </div>
          </div>
        </div>
        <div className="col-lg-6">
          <div className="card shadow-sm h-100">
            <div className="card-body">
              <h6 className="card-title text-muted small text-uppercase mb-3">{t('dashboard.cgpaDistribution')}</h6>
              <DashChart data={academic?.gpaDistribution ?? []} dataKey="Total" nameKey="Bucket" color="var(--sis-secondary)" />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/* -------------------------------- Student overview -------------------------------- */

/** Today's meeting times across all enrolled sections, soonest first. */
function useTodaysClasses(schedule) {
  const todayDow = new Date().getDay() + 1; // JS 0=Sun..6=Sat -> scheme 1=Sun..7=Sat
  return schedule
    .filter((e) => e.Status === 'Enrolled')
    .flatMap((e) => parseSlotSummary(e.SlotSummary).map((slot) => ({ ...slot, course: e })))
    .filter((s) => s.day === todayDow)
    .sort((a, b) => a.start.localeCompare(b.start));
}

function StudentOverview() {
  const { t } = useTranslation();
  const api = useApi();
  const term = useTermContext();

  const { data: gpaHistory = [] } = useQuery({
    queryKey: ['dash-my-gpa'],
    queryFn: async () => (await api.get('/grades/my/gpa-history')).data?.data ?? [],
  });
  const { data: standing = [] } = useQuery({
    queryKey: ['dash-my-standing'],
    queryFn: async () => (await api.get('/grades/my/standing')).data?.data ?? [],
  });
  const { data: attendance = [] } = useQuery({
    queryKey: ['dash-my-attendance', term.semesterId],
    queryFn: async () => (await api.get('/attendance/my/summary', { params: { semesterId: term.semesterId } })).data?.data ?? [],
    enabled: Boolean(term.semesterId),
  });
  const { data: invoices = [] } = useQuery({
    queryKey: ['dash-my-invoices'],
    queryFn: async () => (await api.get('/finance/invoices', { params: { size: 100 } })).data?.data ?? [],
  });
  const { data: schedule = [] } = useQuery({
    queryKey: ['dash-my-schedule', term.semesterId],
    queryFn: async () => (await api.get('/registration/schedule', { params: { semesterId: term.semesterId } })).data?.data?.enrollments ?? [],
    enabled: Boolean(term.semesterId),
  });
  const { data: appointments = [] } = useQuery({
    queryKey: ['dash-my-appointments'],
    queryFn: async () => (await api.get('/appointments/my')).data?.data ?? [],
  });
  const { data: unread } = useQuery({
    queryKey: ['dash-my-unread'],
    queryFn: async () => (await api.get('/notifications/unread-count')).data?.data,
  });

  const latestGpa = gpaHistory[gpaHistory.length - 1];
  const currentStanding = standing[standing.length - 1];
  const avgAttendance = attendance.length
    ? attendance.reduce((sum, s) => sum + Number(s.AttendancePercent ?? 0), 0) / attendance.length
    : null;
  const outstanding = invoices.reduce((sum, i) => sum + Number(i.Balance ?? 0), 0);
  const todaysClasses = useTodaysClasses(schedule);
  const today = new Date().toISOString().slice(0, 10);
  const upcomingAppointments = appointments
    .filter((a) => ['Pending', 'Confirmed'].includes(a.Status) && a.AppointmentDate >= today)
    .sort((a, b) => a.AppointmentDate.localeCompare(b.AppointmentDate) || a.StartTime.localeCompare(b.StartTime))
    .slice(0, 4);

  return (
    <>
      {unread?.count > 0 && (
        <Link to="/notifications" className="sis-notify-banner mb-3" role="alert">
          <span className="sis-notify-icon-wrap">
            <Bell size={18} />
            <span className="sis-notify-badge">{unread.count > 9 ? '9+' : unread.count}</span>
          </span>
          <span className="sis-notify-text">{t('dashboard.unreadNotifications', { count: unread.count })}</span>
          <span className="sis-notify-cta">
            {t('dashboard.viewNotifications')} <ChevronRight size={15} className="sis-notify-cta-arrow" />
          </span>
        </Link>
      )}

      <div className="row g-3 mb-3">
        <div className="col-sm-6 col-lg-3">
          <div className="card h-100 shadow-sm text-center">
            <div className="card-body">
              <div className="text-muted small">{t('dashboard.cumulativeGpa')}</div>
              <div className="display-6 fw-bold">{latestGpa?.CumulativeGPA ?? '—'}</div>
            </div>
          </div>
        </div>
        <div className="col-sm-6 col-lg-3">
          <div className="card h-100 shadow-sm text-center">
            <div className="card-body">
              <div className="text-muted small">{t('dashboard.academicStanding')}</div>
              <div className="mt-2"><StatusBadge status={currentStanding?.AcademicStanding ?? 'GoodStanding'} /></div>
            </div>
          </div>
        </div>
        <div className="col-sm-6 col-lg-3">
          <div className="card h-100 shadow-sm text-center">
            <div className="card-body">
              <div className="text-muted small">{t('dashboard.attendanceThisTerm')}</div>
              <div className="display-6 fw-bold">{avgAttendance != null ? `${avgAttendance.toFixed(0)}%` : '—'}</div>
            </div>
          </div>
        </div>
        <div className="col-sm-6 col-lg-3">
          <div className="card h-100 shadow-sm text-center">
            <div className="card-body">
              <div className="text-muted small">{t('dashboard.outstandingBalance')}</div>
              <div className="display-6 fw-bold">{fmtMoney(outstanding)}</div>
            </div>
          </div>
        </div>
      </div>

      <div className="row g-3 mb-3">
        <div className="col-lg-4">
          <div className="card shadow-sm h-100">
            <div className="card-header d-flex align-items-center gap-2">
              <CalendarDays size={16} /> <span className="fw-semibold small text-uppercase text-muted">{t('dashboard.todaysClasses')}</span>
            </div>
            <ul className="list-group list-group-flush">
              {todaysClasses.length === 0 && <li className="list-group-item text-muted small">{t('dashboard.noClassesToday')}</li>}
              {todaysClasses.map((s, i) => (
                <li key={i} className="list-group-item d-flex justify-content-between align-items-center">
                  <div>
                    <div className="fw-semibold small">{s.course.CourseCode}</div>
                    <div className="text-muted small">{s.course.CourseName}</div>
                  </div>
                  <span className="text-muted small text-nowrap"><Clock size={12} className="me-1" />{s.start}–{s.end}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="col-lg-4">
          <div className="card shadow-sm h-100">
            <div className="card-header d-flex align-items-center gap-2">
              <Clock size={16} /> <span className="fw-semibold small text-uppercase text-muted">{t('dashboard.upcomingAppointments')}</span>
            </div>
            <ul className="list-group list-group-flush">
              {upcomingAppointments.length === 0 && <li className="list-group-item text-muted small">{t('dashboard.noUpcomingAppointments')}</li>}
              {upcomingAppointments.map((a) => (
                <li key={a.AppointmentId} className="list-group-item">
                  <div className="d-flex justify-content-between align-items-start">
                    <div>
                      <div className="fw-semibold small">{a.StaffName}</div>
                      <div className="text-muted small">{fmtDate(a.AppointmentDate)}, {a.StartTime}–{a.EndTime}</div>
                    </div>
                    {a.Mode === 'Online' ? <Video size={14} className="text-info" /> : <MapPin size={14} className="text-secondary" />}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="col-lg-4">
          <div className="card shadow-sm h-100">
            <div className="card-header d-flex align-items-center gap-2">
              <span className="fw-semibold small text-uppercase text-muted">{t('dashboard.attendanceByCourse')}</span>
            </div>
            <ul className="list-group list-group-flush">
              {attendance.length === 0 && <li className="list-group-item text-muted small">{t('dashboard.noAttendanceYet')}</li>}
              {attendance.map((s) => (
                <li key={s.SectionId} className="list-group-item d-flex justify-content-between align-items-center">
                  <span className="small">{s.CourseCode}</span>
                  <span className="fw-semibold small">{Number(s.AttendancePercent).toFixed(0)}%</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </>
  );
}

export default function DashboardPage() {
  const { t } = useTranslation();
  const { user, hasPermission } = useAuth();
  const isStudent = user?.userType === 'Student';
  const canSeeStaffOverview = hasPermission(PERMISSIONS.DASHBOARD_READ);

  return (
    <div className="p-3 p-md-4">
      <div className="mb-4">
        <h1 className="h4 fw-bold mb-1">
          {t('dashboard.welcome')}
          {user?.fullName && user?.username
            ? `, ${user.fullName} (${user.username})`
            : user?.username
              ? `, ${user.username}`
              : ''}
        </h1>
        <p className="text-muted mb-0">{t('dashboard.subtitle')}</p>
      </div>

      {canSeeStaffOverview ? <StaffOverview /> : isStudent ? <StudentOverview /> : null}
    </div>
  );
}
