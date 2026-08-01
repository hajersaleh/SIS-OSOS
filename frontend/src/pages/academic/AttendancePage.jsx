/**
 * AttendancePage — Phase 7 Attendance UI.
 *
 * Staff (ATTENDANCE.MANAGE): pick a section, open/manage sessions (QR shown on
 *   open), mark attendance manually, post a session; separate Excuse Review
 *   queue (ATTENDANCE_EXCUSE.APPROVE).
 * Student: own per-section summary + warnings, submit/view own excuses.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { CalendarPlus, CheckCircle2, XCircle, Clock, FileWarning, QrCode, ShieldAlert, ShieldX, AlertTriangle } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useTermContext from '../../hooks/useTermContext';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

const MARK_OPTIONS = ['Present', 'Absent', 'Late', 'Excused'];

/* -------------------------------- Sections picker (staff) -------------------------------- */

function useSectionOptions(term) {
  const api = useApi();
  return useQuery({
    queryKey: ['att-sections', term.semesterId, term.campusId],
    queryFn: async () =>
      (await api.get('/registration/catalog', { params: { semesterId: term.semesterId, campusId: term.campusId || undefined, size: 200 } })).data?.data ?? [],
    enabled: Boolean(term.semesterId),
  });
}

/* -------------------------------- Staff: Sessions -------------------------------- */

function SessionsTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: sections = [] } = useSectionOptions(term);
  const [sectionId, setSectionId] = useState('');
  const [openModal, setOpenModal] = useState(false);
  const [form, setForm] = useState({ sessionDate: '', startTime: '', endTime: '', sessionType: 'Lecture' });
  const [activeSession, setActiveSession] = useState(null);

  const { data: sessions = [], isLoading } = useQuery({
    queryKey: ['att-sessions', sectionId],
    queryFn: async () => (await api.get('/attendance/sessions', { params: { sectionId } })).data?.data ?? [],
    enabled: Boolean(sectionId),
  });

  const openSession = useMutation({
    mutationFn: async () => (await api.post('/attendance/sessions', { sectionId, ...form })).data?.data,
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['att-sessions', sectionId] });
      setOpenModal(false);
      setForm({ sessionDate: '', startTime: '', endTime: '', sessionType: 'Lecture' });
      setActiveSession(created);
      Swal.fire({ icon: 'success', title: t('academic.attendance.sessionOpened'), text: t('academic.attendance.qrToken', { token: created.qr?.token ?? created.QRCode }), timer: 3000 });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.attendance.couldNotOpenSession'), text: errText(err, t) }),
  });

  return (
    <div>
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
        <select className="form-select form-select-sm" style={{ width: 320 }} value={sectionId} onChange={(e) => { setSectionId(e.target.value); setActiveSession(null); }}>
          <option value="">{t('academic.attendance.selectSection')}</option>
          {sections.map((s) => (
            <option key={s.SectionId} value={s.SectionId}>{s.CourseCode} {s.SectionCode} — {s.CourseName}</option>
          ))}
        </select>
        {sectionId && (
          <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => setOpenModal(true)}>
            <CalendarPlus size={14} /> {t('academic.attendance.openSession')}
          </button>
        )}
      </div>

      {!sectionId && <div className="text-muted text-center py-5">{t('academic.attendance.selectSectionSessionsHint')}</div>}

      {sectionId && (
        <div className="row g-3">
          <div className="col-md-5">
            <div className="card shadow-sm">
              <div className="card-header fw-semibold">{t('academic.attendance.sessions')}</div>
              <div className="list-group list-group-flush">
                {isLoading && <div className="p-3 text-muted">{t('common.loading')}</div>}
                {!isLoading && sessions.length === 0 && <div className="p-3 text-muted">{t('academic.attendance.noSessionsYet')}</div>}
                {sessions.map((s) => (
                  <button
                    key={s.SessionId}
                    type="button"
                    className={`list-group-item list-group-item-action d-flex justify-content-between align-items-center ${activeSession?.SessionId === s.SessionId ? 'active' : ''}`}
                    onClick={() => setActiveSession(s)}
                  >
                    <span>{new Date(s.SessionDate).toLocaleDateString()} · {s.StartTime?.slice(11, 16) ?? s.StartTime} ({t(`academic.attendance.sessionTypes.${s.SessionType}`, s.SessionType)})</span>
                    <StatusBadge status={s.IsPosted ? 'Published' : 'Draft'} />
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="col-md-7">
            {activeSession ? (
              <SessionDetail session={activeSession} sectionId={sectionId} onChanged={() => queryClient.invalidateQueries({ queryKey: ['att-sessions', sectionId] })} />
            ) : (
              <div className="text-muted text-center py-5">{t('academic.attendance.selectSessionHint')}</div>
            )}
          </div>
        </div>
      )}

      {openModal && (
        <Modal
          title={t('academic.attendance.openAttendanceSession')}
          onClose={() => setOpenModal(false)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setOpenModal(false)}>{t('academic.attendance.cancel')}</button>
              <button type="button" className="btn btn-primary" disabled={openSession.isPending} onClick={() => openSession.mutate()}>{t('academic.attendance.open')}</button>
            </>
          }
        >
          <div className="mb-2">
            <label className="form-label">{t('academic.attendance.date')}</label>
            <input type="date" className="form-control" value={form.sessionDate} onChange={(e) => setForm({ ...form, sessionDate: e.target.value })} />
          </div>
          <div className="row g-2 mb-2">
            <div className="col">
              <label className="form-label">{t('academic.attendance.startTime')}</label>
              <input type="time" className="form-control" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
            </div>
            <div className="col">
              <label className="form-label">{t('academic.attendance.endTime')}</label>
              <input type="time" className="form-control" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="form-label">{t('academic.attendance.type')}</label>
            <select className="form-select" value={form.sessionType} onChange={(e) => setForm({ ...form, sessionType: e.target.value })}>
              {['Lecture', 'Lab', 'Tutorial', 'Exam', 'Field'].map((type) => <option key={type} value={type}>{t(`academic.attendance.sessionTypes.${type}`)}</option>)}
            </select>
          </div>
        </Modal>
      )}
    </div>
  );
}

function SessionDetail({ session, onChanged }) {
  const { t } = useTranslation();
  const api = useApi();
  const [marks, setMarks] = useState({});

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['att-session-records', session.SessionId],
    queryFn: async () => (await api.get(`/attendance/sessions/${session.SessionId}/records`)).data?.data,
  });

  const mark = useMutation({
    mutationFn: async () => {
      const records = Object.entries(marks).map(([studentId, status]) => ({ studentId: Number(studentId), status }));
      return (await api.post(`/attendance/sessions/${session.SessionId}/mark`, { records })).data?.data;
    },
    onSuccess: () => {
      setMarks({});
      refetch();
      Swal.fire({ icon: 'success', title: t('academic.attendance.attendanceSaved'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.attendance.saveFailed'), text: errText(err, t) }),
  });

  const post = useMutation({
    mutationFn: async () => (await api.post(`/attendance/sessions/${session.SessionId}/post`)).data?.data,
    onSuccess: (res) => {
      refetch();
      onChanged?.();
      Swal.fire({ icon: 'success', title: t('academic.attendance.sessionPosted'), text: t('academic.attendance.warningsIssued', { count: res.warningsIssued }), timer: 2000 });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.attendance.postFailed'), text: errText(err, t) }),
  });

  if (isLoading) return <div className="text-muted py-4">{t('academic.attendance.loadingRoster')}</div>;
  const records = data?.records ?? [];
  const isPosted = data?.session?.IsPosted;

  return (
    <div className="card shadow-sm">
      <div className="card-header d-flex justify-content-between align-items-center">
        <span className="fw-semibold d-flex align-items-center gap-2">
          {data?.session?.QRCode && <QrCode size={16} title={data.session.QRCode} />} {t('academic.attendance.roster')}
        </span>
        {!isPosted && (
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-sm btn-outline-primary" disabled={Object.keys(marks).length === 0 || mark.isPending} onClick={() => mark.mutate()}>
              {t('academic.attendance.saveMarks')}
            </button>
            <button type="button" className="btn btn-sm btn-success" disabled={post.isPending} onClick={() => post.mutate()}>
              {t('academic.attendance.postSession')}
            </button>
          </div>
        )}
        {isPosted && <StatusBadge status="Published" />}
      </div>
      <div className="table-responsive">
        <table className="table table-sm mb-0">
          <thead className="sis-datatable-head"><tr><th>{t('academic.attendance.student')}</th><th>{t('academic.attendance.currentColumn')}</th><th>{t('academic.attendance.set')}</th></tr></thead>
          <tbody>
            {records.map((r) => (
              <tr key={r.StudentId}>
                <td>{r.StudentNumber} — {r.FullName}</td>
                <td><StatusBadge status={marks[r.StudentId] ?? r.Status ?? 'NotApplicable'} /></td>
                <td>
                  {!isPosted && (
                    <div className="btn-group btn-group-sm">
                      {MARK_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={`btn ${(marks[r.StudentId] ?? r.Status) === opt ? 'btn-primary' : 'btn-outline-secondary'}`}
                          onClick={() => setMarks({ ...marks, [r.StudentId]: opt })}
                        >
                          {t(`common.status.${opt}`)}
                        </button>
                      ))}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* -------------------------------- Staff: Excuse Review -------------------------------- */

function ExcuseReviewTab() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: excuses = [], isLoading } = useQuery({
    queryKey: ['att-excuse-queue'],
    queryFn: async () => (await api.get('/attendance/excuses', { params: { status: 'Pending' } })).data?.data ?? [],
  });

  const review = useMutation({
    mutationFn: async ({ id, action }) => (await api.post(`/attendance/excuses/${id}/review`, { action })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['att-excuse-queue'] });
      Swal.fire({ icon: 'success', title: t('academic.attendance.excuseReviewed'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.attendance.reviewFailed'), text: errText(err, t) }),
  });

  return (
    <div className="card shadow-sm">
      <div className="table-responsive">
        <table className="table table-hover mb-0">
          <thead className="sis-datatable-head"><tr><th>{t('academic.attendance.student')}</th><th>{t('academic.attendance.type')}</th><th>{t('academic.attendance.dates')}</th><th>{t('common.statusColumn')}</th><th /></tr></thead>
          <tbody>
            {isLoading && <tr><td colSpan={5} className="text-center py-4 text-muted">{t('common.loading')}</td></tr>}
            {!isLoading && excuses.length === 0 && <tr><td colSpan={5} className="text-center py-4 text-muted">{t('academic.attendance.noPendingExcuses')}</td></tr>}
            {excuses.map((e) => (
              <tr key={e.ExcuseId}>
                <td>{e.StudentNumber} — {e.FullName}</td>
                <td>{t(`academic.attendance.excuseTypes.${e.ExcuseType}`, e.ExcuseType)}</td>
                <td>{new Date(e.DateFrom).toLocaleDateString()} – {new Date(e.DateTo).toLocaleDateString()}</td>
                <td><StatusBadge status={e.Status} /></td>
                <td className="text-end">
                  <button type="button" className="btn btn-sm btn-success me-1" onClick={() => review.mutate({ id: e.ExcuseId, action: 'Approve' })}><CheckCircle2 size={14} /></button>
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => review.mutate({ id: e.ExcuseId, action: 'Reject' })}><XCircle size={14} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* -------------------------------- Staff: Denial Management (WP-3.4) -------------------------------- */

function DenialManagementTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: sections = [] } = useSectionOptions(term);
  const [sectionId, setSectionId] = useState('');
  const [notesById, setNotesById] = useState({});

  const { data: denials = [], isLoading } = useQuery({
    queryKey: ['att-denials', sectionId, term.semesterId],
    queryFn: async () =>
      (await api.get('/attendance/denials', { params: { sectionId, semesterId: term.semesterId } })).data?.data ?? [],
    enabled: Boolean(sectionId && term.semesterId),
  });

  const confirmDenial = useMutation({
    mutationFn: async ({ id, reviewNotes }) => (await api.post(`/attendance/denials/${id}/confirm`, { reviewNotes })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['att-denials', sectionId, term.semesterId] });
      Swal.fire({ icon: 'success', title: t('academic.attendance.denialConfirmed'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.attendance.denialActionFailed'), text: errText(err, t) }),
  });

  const overturnDenial = useMutation({
    mutationFn: async ({ id, reviewNotes }) => (await api.post(`/attendance/denials/${id}/overturn`, { reviewNotes })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['att-denials', sectionId, term.semesterId] });
      Swal.fire({ icon: 'success', title: t('academic.attendance.denialOverturned'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.attendance.denialActionFailed'), text: errText(err, t) }),
  });

  const pendingCount = denials.filter((d) => d.Status === 'Candidate').length;

  return (
    <div>
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
        <select className="form-select form-select-sm" style={{ width: 320 }} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
          <option value="">{t('academic.attendance.selectSection')}</option>
          {sections.map((s) => (
            <option key={s.SectionId} value={s.SectionId}>{s.CourseCode} {s.SectionCode} — {s.CourseName}</option>
          ))}
        </select>
        {pendingCount > 0 && (
          <span className="badge text-bg-warning d-flex align-items-center gap-1">
            <ShieldAlert size={14} /> {t('academic.attendance.candidatesAwaitingReview', { count: pendingCount })}
          </span>
        )}
      </div>

      {!sectionId && <div className="text-muted text-center py-5">{t('academic.attendance.selectSectionDenialsHint')}</div>}

      {sectionId && (
        <div className="card shadow-sm">
          <div className="table-responsive">
            <table className="table table-hover mb-0 align-middle">
              <thead className="sis-datatable-head">
                <tr>
                  <th>{t('academic.attendance.student')}</th>
                  <th>{t('academic.attendance.attendancePercentAtIssue')}</th>
                  <th>{t('common.statusColumn')}</th>
                  <th>{t('academic.attendance.pendingExcuseColumn')}</th>
                  <th>{t('academic.attendance.appealDeadline')}</th>
                  <th>{t('academic.attendance.reviewNotesColumn')}</th>
                  <th className="text-end">{t('academic.attendance.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {isLoading && <tr><td colSpan={7} className="text-center py-4 text-muted">{t('common.loading')}</td></tr>}
                {!isLoading && denials.length === 0 && (
                  <tr><td colSpan={7} className="text-center py-4 text-muted">{t('academic.attendance.noDenialsForSection')}</td></tr>
                )}
                {denials.map((d) => {
                  const isCandidate = d.Status === 'Candidate';
                  const isConfirmed = d.Status === 'Confirmed';
                  const canAct = isCandidate || isConfirmed;
                  return (
                    <tr key={d.DenialId}>
                      <td>{d.StudentNumber} — {d.FullName}</td>
                      <td>{Number(d.AttendancePercentAtIssue).toFixed(1)}%</td>
                      <td><StatusBadge status={d.Status} /></td>
                      <td>
                        {d.HasPendingExcuse ? (
                          <span className="badge text-bg-warning d-flex align-items-center gap-1" style={{ width: 'fit-content' }} title={t('academic.attendance.pendingExcuseWarning')}>
                            <AlertTriangle size={12} /> {t('academic.attendance.pendingExcuseColumn')}
                          </span>
                        ) : (
                          <span className="text-muted small">—</span>
                        )}
                      </td>
                      <td>{d.AppealDeadline ? new Date(d.AppealDeadline).toLocaleDateString() : '—'}</td>
                      <td style={{ minWidth: 180 }}>
                        {isCandidate ? (
                          <input
                            type="text"
                            className="form-control form-control-sm"
                            placeholder={t('academic.attendance.reviewNotesPlaceholder')}
                            value={notesById[d.DenialId] ?? ''}
                            onChange={(e) => setNotesById({ ...notesById, [d.DenialId]: e.target.value })}
                          />
                        ) : (
                          <span className="text-muted small">{d.ReviewNotes || '—'}</span>
                        )}
                      </td>
                      <td className="text-end">
                        {canAct && (
                          <div className="btn-group btn-group-sm">
                            {isCandidate && (
                              <button
                                type="button"
                                className="btn btn-outline-danger d-flex align-items-center gap-1"
                                disabled={d.HasPendingExcuse || confirmDenial.isPending}
                                title={d.HasPendingExcuse ? t('academic.attendance.pendingExcuseWarning') : ''}
                                onClick={() => confirmDenial.mutate({ id: d.DenialId, reviewNotes: notesById[d.DenialId] || undefined })}
                              >
                                <ShieldX size={14} /> {t('academic.attendance.confirmDenial')}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-outline-secondary d-flex align-items-center gap-1"
                              disabled={overturnDenial.isPending}
                              onClick={() => overturnDenial.mutate({ id: d.DenialId, reviewNotes: notesById[d.DenialId] || undefined })}
                            >
                              <CheckCircle2 size={14} /> {t('academic.attendance.overturnDenial')}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- Staff: Analytics (W7-8) -------------------------------- */

function MetricCard({ label, value, tone = 'primary' }) {
  return (
    <div className="col-sm-6 col-lg-3">
      <div className="card sis-card-hover h-100 border-0">
        <div className="card-body">
          <div className="h4 fw-bold mb-0" style={{ color: `var(--sis-${tone}, var(--sis-primary))` }}>{value}</div>
          <div className="text-muted text-uppercase" style={{ fontSize: '0.68rem', letterSpacing: '0.04em' }}>{label}</div>
        </div>
      </div>
    </div>
  );
}

function TrendChart({ data }) {
  const { t } = useTranslation();
  if (!data?.length) return <div className="text-muted text-center py-5">{t('academic.attendance.noTrendData')}</div>;
  const chartData = data.map((r) => ({ ...r, WeekLabel: new Date(r.WeekStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) }));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--sis-border)" vertical={false} />
        <XAxis dataKey="WeekLabel" tick={{ fontSize: 12, fill: 'var(--sis-text-muted)' }} />
        <YAxis tick={{ fontSize: 12, fill: 'var(--sis-text-muted)' }} domain={[0, 100]} />
        <Tooltip formatter={(v) => `${v}%`} contentStyle={{ fontSize: 13, borderRadius: 8 }} />
        <Bar dataKey="AttendancePercent" fill="var(--sis-success)" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function AnalyticsTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data: sections = [] } = useSectionOptions(term);
  const [threshold, setThreshold] = useState(75);
  const [trendSectionId, setTrendSectionId] = useState('');
  const [trendWeeks, setTrendWeeks] = useState(12);

  const { data, isLoading } = useQuery({
    queryKey: ['att-analytics', term.semesterId, threshold, trendSectionId, trendWeeks],
    queryFn: async () =>
      (await api.get('/attendance/analytics', {
        params: {
          semesterId: term.semesterId,
          threshold,
          trendSectionId: trendSectionId || undefined,
          trendWeeks,
        },
      })).data?.data,
    enabled: Boolean(term.semesterId),
  });

  if (!term.semesterId) return <div className="text-muted text-center py-5">{t('academic.attendance.selectSectionSessionsHint')}</div>;
  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  const atRiskStudents = data?.atRiskStudents ?? [];
  const warningsByLevel = data?.warningsByLevel ?? [];

  return (
    <div>
      <div className="row g-3 mb-4">
        <MetricCard label={t('academic.attendance.avgAttendance')} value={`${Number(data?.avgAttendancePercent ?? 0).toFixed(1)}%`} tone="success" />
        <MetricCard label={t('academic.attendance.studentSectionRecords')} value={data?.studentSectionCount ?? 0} tone="info" />
        <MetricCard label={t('academic.attendance.atRiskCount')} value={data?.atRiskCount ?? 0} tone="warning" />
        <MetricCard label={t('academic.attendance.sessionsPostedToday')} value={data?.sessionsPostedToday ?? 0} tone="primary" />
      </div>

      {warningsByLevel.length > 0 && (
        <div className="d-flex flex-wrap gap-2 align-items-center mb-4">
          <span className="text-muted small fw-semibold">{t('academic.attendance.warningsByLevel')}:</span>
          {warningsByLevel.map((w) => (
            <span key={w.WarningLevel} className={`badge ${w.WarningLevel >= 3 ? 'text-bg-danger' : w.WarningLevel === 2 ? 'text-bg-warning' : 'text-bg-secondary'}`}>
              {t('academic.attendance.warningLevelN', { level: w.WarningLevel })}: {w.Cnt}
            </span>
          ))}
        </div>
      )}

      <div className="row g-3">
        <div className="col-lg-6">
          <div className="card shadow-sm h-100">
            <div className="card-header d-flex justify-content-between align-items-center">
              <span className="fw-semibold">{t('academic.attendance.atRiskStudentsHeading')}</span>
              <div className="d-flex align-items-center gap-2">
                <label className="small text-muted mb-0">{t('academic.attendance.threshold')}</label>
                <input
                  type="number"
                  className="form-control form-control-sm"
                  style={{ width: 70 }}
                  value={threshold}
                  min={0}
                  max={100}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                />
              </div>
            </div>
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead className="sis-datatable-head">
                  <tr>
                    <th>{t('academic.attendance.student')}</th>
                    <th>{t('academic.attendance.section')}</th>
                    <th>{t('academic.attendance.currentColumn')}</th>
                    <th>{t('academic.attendance.absences')}</th>
                  </tr>
                </thead>
                <tbody>
                  {atRiskStudents.length === 0 && (
                    <tr><td colSpan={4} className="text-center py-4 text-muted">{t('academic.attendance.noAtRiskStudents')}</td></tr>
                  )}
                  {atRiskStudents.map((s) => (
                    <tr key={`${s.StudentId}-${s.SectionId}`}>
                      <td>{s.StudentNumber} — {s.FullName}</td>
                      <td>{s.CourseCode} {s.SectionCode}</td>
                      <td><span className="badge text-bg-danger">{Number(s.AttendancePercent).toFixed(1)}%</span></td>
                      <td>{s.AbsentCount} / {s.TotalSessions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="card shadow-sm h-100">
            <div className="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
              <span className="fw-semibold">{t('academic.attendance.attendanceTrend')}</span>
              <div className="d-flex align-items-center gap-2">
                <select className="form-select form-select-sm" style={{ width: 220 }} value={trendSectionId} onChange={(e) => setTrendSectionId(e.target.value)}>
                  <option value="">{t('academic.attendance.selectSection')}</option>
                  {sections.map((s) => (
                    <option key={s.SectionId} value={s.SectionId}>{s.CourseCode} {s.SectionCode}</option>
                  ))}
                </select>
                <select className="form-select form-select-sm" style={{ width: 90 }} value={trendWeeks} onChange={(e) => setTrendWeeks(Number(e.target.value))}>
                  {[4, 8, 12, 26, 52].map((w) => <option key={w} value={w}>{w}w</option>)}
                </select>
              </div>
            </div>
            <div className="card-body">
              {trendSectionId ? <TrendChart data={data?.trend ?? []} /> : (
                <div className="text-muted text-center py-5">{t('academic.attendance.trendSectionHint')}</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------- Student: My Attendance -------------------------------- */

function MyAttendanceTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data: summary = [], isLoading } = useQuery({
    queryKey: ['att-my-summary', term.semesterId],
    queryFn: async () => (await api.get('/attendance/my/summary', { params: { semesterId: term.semesterId } })).data?.data ?? [],
    enabled: Boolean(term.semesterId),
  });
  const { data: warnings = [] } = useQuery({
    queryKey: ['att-my-warnings'],
    queryFn: async () => (await api.get('/attendance/my/warnings')).data?.data ?? [],
  });

  if (isLoading) return <div className="text-muted py-5 text-center">{t('common.loading')}</div>;

  return (
    <div>
      {warnings.length > 0 && (
        <div className="alert alert-warning d-flex align-items-center gap-2">
          <FileWarning size={18} />
          <span>{t('academic.attendance.activeWarningsNote', { count: warnings.length })}</span>
        </div>
      )}
      <div className="row g-3">
        {summary.length === 0 && <div className="text-muted text-center py-5">{t('academic.attendance.noAttendanceRecordsYet')}</div>}
        {summary.map((s) => (
          <div className="col-md-4" key={s.SectionId}>
            <div className="card shadow-sm h-100">
              <div className="card-body">
                <h6 className="card-title">{s.CourseCode} — {s.SectionCode}</h6>
                <div className="display-6 fw-bold">{Number(s.AttendancePercent).toFixed(1)}%</div>
                <div className="small text-muted mb-2">
                  {t('academic.attendance.presentCount', { count: s.PresentCount })} · {t('academic.attendance.absentCount', { count: s.AbsentCount })} · {t('academic.attendance.lateCount', { count: s.LateCount })} · {t('academic.attendance.excusedCount', { count: s.ExcusedCount })}
                </div>
                {s.WarningLevel && <StatusBadge status={s.WarningLevel >= 3 ? 'Probation' : s.WarningLevel === 2 ? 'Suspension' : 'Warning'} />}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------- Student: My Excuses -------------------------------- */

function MyExcusesTab() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ dateFrom: '', dateTo: '', excuseType: 'Medical' });

  const { data: excuses = [], isLoading } = useQuery({
    queryKey: ['att-my-excuses'],
    queryFn: async () => (await api.get('/attendance/excuses')).data?.data ?? [],
  });

  const submit = useMutation({
    mutationFn: async () => (await api.post('/attendance/excuses', form)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['att-my-excuses'] });
      setForm({ dateFrom: '', dateTo: '', excuseType: 'Medical' });
      Swal.fire({ icon: 'success', title: t('academic.attendance.excuseSubmitted'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.attendance.submissionFailed'), text: errText(err, t) }),
  });

  return (
    <div className="row g-3">
      <div className="col-md-4">
        <div className="card shadow-sm">
          <div className="card-header fw-semibold">{t('academic.attendance.submitAnExcuse')}</div>
          <div className="card-body">
            <div className="mb-2">
              <label className="form-label">{t('academic.attendance.from')}</label>
              <input type="date" className="form-control" value={form.dateFrom} onChange={(e) => setForm({ ...form, dateFrom: e.target.value })} />
            </div>
            <div className="mb-2">
              <label className="form-label">{t('academic.attendance.to')}</label>
              <input type="date" className="form-control" value={form.dateTo} onChange={(e) => setForm({ ...form, dateTo: e.target.value })} />
            </div>
            <div className="mb-3">
              <label className="form-label">{t('academic.attendance.type')}</label>
              <select className="form-select" value={form.excuseType} onChange={(e) => setForm({ ...form, excuseType: e.target.value })}>
                {['Medical', 'Family', 'University Activity', 'Other'].map((type) => <option key={type} value={type}>{t(`academic.attendance.excuseTypes.${type}`)}</option>)}
              </select>
            </div>
            <button type="button" className="btn btn-primary w-100" disabled={!form.dateFrom || !form.dateTo || submit.isPending} onClick={() => submit.mutate()}>
              {t('academic.attendance.submit')}
            </button>
          </div>
        </div>
      </div>
      <div className="col-md-8">
        <div className="card shadow-sm">
          <div className="table-responsive">
            <table className="table mb-0">
              <thead className="sis-datatable-head"><tr><th>{t('academic.attendance.type')}</th><th>{t('academic.attendance.dates')}</th><th>{t('common.statusColumn')}</th></tr></thead>
              <tbody>
                {isLoading && <tr><td colSpan={3} className="text-center py-4 text-muted">{t('common.loading')}</td></tr>}
                {!isLoading && excuses.length === 0 && <tr><td colSpan={3} className="text-center py-4 text-muted">{t('academic.attendance.noExcusesSubmitted')}</td></tr>}
                {excuses.map((e) => (
                  <tr key={e.ExcuseId}>
                    <td>{t(`academic.attendance.excuseTypes.${e.ExcuseType}`, e.ExcuseType)}</td>
                    <td>{new Date(e.DateFrom).toLocaleDateString()} – {new Date(e.DateTo).toLocaleDateString()}</td>
                    <td><StatusBadge status={e.Status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function AttendancePage() {
  const { t } = useTranslation();
  const { hasPermission, user } = useAuth();
  const term = useTermContext();
  const isStudent = user?.userType === 'Student';
  const canManage = hasPermission('ATTENDANCE', 'UPDATE');
  const canReview = hasPermission('ATTENDANCE_EXCUSE', 'APPROVE');
  const canRead = hasPermission('ATTENDANCE', 'READ');

  const tabs = isStudent
    ? ['My Attendance', 'My Excuses']
    : [...(canManage ? ['Sessions', 'Denial Management'] : []), ...(canReview ? ['Excuse Review'] : []), ...(canRead ? ['Analytics'] : [])];
  const [tab, setTab] = useState(tabs[0]);

  const TAB_LABELS = {
    Sessions: t('academic.attendance.tabSessions'),
    'Denial Management': t('academic.attendance.tabDenialManagement'),
    'Excuse Review': t('academic.attendance.tabExcuseReview'),
    Analytics: t('academic.attendance.tabAnalytics'),
    'My Attendance': t('academic.attendance.tabMyAttendance'),
    'My Excuses': t('academic.attendance.tabMyExcuses'),
  };

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2"><Clock size={22} /> {t('academic.attendance.title')}</h4>
        {!isStudent && (
          <select className="form-select form-select-sm" style={{ width: 200 }} value={term.semesterId} onChange={(e) => term.setSemesterId(e.target.value)}>
            {term.semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterName}{s.IsCurrent ? t('academic.attendance.current') : ''}</option>)}
          </select>
        )}
      </div>

      <ul className="nav nav-tabs mb-4">
        {tabs.map((tabName) => (
          <li className="nav-item" key={tabName}>
            <button type="button" className={`nav-link ${tab === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>{TAB_LABELS[tabName]}</button>
          </li>
        ))}
      </ul>

      {tab === 'Sessions' && <SessionsTab term={term} />}
      {tab === 'Denial Management' && <DenialManagementTab term={term} />}
      {tab === 'Excuse Review' && <ExcuseReviewTab />}
      {tab === 'Analytics' && <AnalyticsTab term={term} />}
      {tab === 'My Attendance' && <MyAttendanceTab term={term} />}
      {tab === 'My Excuses' && <MyExcusesTab />}
    </div>
  );
}
