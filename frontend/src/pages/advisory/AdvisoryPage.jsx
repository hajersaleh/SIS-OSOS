/**
 * AdvisoryPage — Phase 16 Advisory Management UI.
 *
 * Student (ADVISORY.READ): view assigned advisors and session history.
 * Faculty/Admin (ADVISORY.*): view advisees, log sessions, track recommendations.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Handshake, UserRound, Plus, ClipboardList, Users, Gavel, Trash2, Layers, X, CheckCheck, AlertTriangle } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import StudentPicker from '../../components/common/StudentPicker';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

function fmtDate(v) {
  if (!v) return '—';
  return new Date(v).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/* -------------------------------- Student view -------------------------------- */

function MyAdvisorsCards() {
  const { t } = useTranslation();
  const api = useApi();
  const { data: advisors = [], isLoading } = useQuery({
    queryKey: ['adv-my-advisors'],
    queryFn: async () => (await api.get('/advisory/my/advisors')).data?.data ?? [],
  });

  if (isLoading) return <div className="text-muted text-center py-4">{t('common.loading')}</div>;
  if (advisors.length === 0) return <div className="text-muted text-center py-4">{t('advisory.noAdvisorYet')}</div>;

  return (
    <div className="row g-3 mb-4">
      {advisors.map((a) => (
        <div className="col-md-4" key={a.AssignmentId}>
          <div className="card shadow-sm h-100 border-0" style={{ borderLeft: '4px solid var(--sis-secondary)' }}>
            <div className="card-body d-flex gap-3 align-items-start">
              <div
                className="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
                style={{ width: 44, height: 44, background: 'var(--sis-primary-soft)', color: 'var(--sis-primary)' }}
              >
                <UserRound size={22} />
              </div>
              <div>
                <div className="fw-semibold">{a.FullName}</div>
                <div className="text-muted small">{a.Role.replace(/([a-z])([A-Z])/g, '$1 $2')}</div>
                <div className="text-muted small">{a.Email}</div>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The one deliberate designed moment for this page: a vertical session timeline. */
function MySessionsTimeline() {
  const { t } = useTranslation();
  const api = useApi();
  const { data: sessions = [], isLoading } = useQuery({
    queryKey: ['adv-my-sessions'],
    queryFn: async () => (await api.get('/advisory/my/sessions')).data?.data ?? [],
  });

  if (isLoading) return <div className="text-muted text-center py-4">{t('common.loading')}</div>;
  if (sessions.length === 0) return <div className="text-muted text-center py-4">{t('advisory.noSessionsYet')}</div>;

  return (
    <div className="card shadow-sm">
      <div className="card-body">
        <div className="position-relative ps-4">
          <div
            className="position-absolute top-0 bottom-0"
            style={{ left: 7, width: 2, background: 'var(--sis-border-strong)' }}
          />
          {sessions.map((s) => (
            <div key={s.SessionId} className="position-relative mb-4 pb-1">
              <div
                className="position-absolute rounded-circle"
                style={{ left: -25, top: 4, width: 14, height: 14, background: 'var(--sis-secondary)', border: '2px solid var(--sis-surface)' }}
              />
              <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                <div>
                  <span className="fw-semibold">{t(`advisory.sessionTypes.${s.SessionType}`, s.SessionType)}</span>{' '}
                  <span className="text-muted small">{t('advisory.withAdvisor', { advisor: s.AdvisorName, mode: t(`advisory.modes.${s.Mode}`, s.Mode) })}</span>
                </div>
                <span className="text-muted small">{fmtDate(s.SessionDate)}</span>
              </div>
              {s.Notes && <div className="small mt-1">{s.Notes}</div>}
              {s.Recommendations && (
                <div className="small mt-1 text-muted fst-italic">{t('advisory.recommendation', { text: s.Recommendations })}</div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Student-facing recommendation list with a self-acknowledgement action (W7-5). */
function MyRecommendations() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: recommendations = [], isLoading } = useQuery({
    queryKey: ['adv-my-recommendations'],
    queryFn: async () => (await api.get('/advisory/my/recommendations')).data?.data ?? [],
  });

  const acknowledge = useMutation({
    mutationFn: async (id) => (await api.post(`/advisory/recommendations/${id}/acknowledge`)).data?.data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['adv-my-recommendations'] }),
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.acknowledgeFailed'), text: errText(err, t) }),
  });

  if (isLoading) return <div className="text-muted text-center py-4">{t('common.loading')}</div>;

  return (
    <div className="card shadow-sm mb-4">
      <div className="card-header fw-semibold">{t('advisory.myRecommendationsHeading')}</div>
      {recommendations.length === 0 ? (
        <div className="card-body text-muted small">{t('advisory.noRecommendationsYet')}</div>
      ) : (
        <ul className="list-group list-group-flush">
          {recommendations.map((r) => (
            <li key={r.RecommendationId} className="list-group-item d-flex justify-content-between align-items-start flex-wrap gap-2">
              <div className="small" style={{ minWidth: 0 }}>
                <div><strong>{r.RecommendationType}</strong> <span className="text-muted">— {r.AdvisorName}</span></div>
                <div>{r.Details}</div>
                {r.DueDate && <div className="text-muted">{t('advisory.due')}: {fmtDate(r.DueDate)}</div>}
              </div>
              {r.AcknowledgedDate ? (
                <span className="badge text-bg-light d-flex align-items-center gap-1">
                  <CheckCheck size={12} /> {t('advisory.acknowledgedOn', { date: fmtDate(r.AcknowledgedDate) })}
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1"
                  disabled={acknowledge.isPending}
                  onClick={() => acknowledge.mutate(r.RecommendationId)}
                >
                  <CheckCheck size={13} /> {t('advisory.acknowledge')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* -------------------------------- Faculty/Admin view -------------------------------- */

const SESSION_TYPES = ['Academic', 'Financial', 'Personal', 'Career'];
const MODES = ['InPerson', 'Online', 'Phone'];
const REC_STATUSES = ['Open', 'InProgress', 'Completed', 'Dismissed'];

function AdviseesTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const [sessionModal, setSessionModal] = useState(null); // advisee row
  const canLog = hasPermission('ADVISORY', 'CREATE');

  const { data: advisees = [], isLoading } = useQuery({
    queryKey: ['adv-my-advisees'],
    queryFn: async () => (await api.get('/advisory/my/advisees')).data?.data ?? [],
  });

  const columns = [
    { key: 'StudentNumber', label: t('advisory.studentNumber') },
    { key: 'FullName', label: t('advisory.name') },
    { key: 'Role', label: t('advisory.role') },
    { key: 'CumulativeGPA', label: t('advisory.cgpa'), render: (r) => (r.CumulativeGPA != null ? Number(r.CumulativeGPA).toFixed(2) : '—') },
    { key: 'AssignedDate', label: t('advisory.assigned'), render: (r) => fmtDate(r.AssignedDate) },
  ];

  return (
    <div>
      <DataTable
        columns={columns}
        rows={advisees}
        loading={isLoading}
        total={advisees.length}
        page={1}
        size={advisees.length || 20}
        rowKey="AssignmentId"
        actions={canLog ? [{ label: t('advisory.logSession'), onClick: (row) => setSessionModal(row) }] : []}
      />
      {sessionModal && <LogSessionModal advisee={sessionModal} onClose={() => setSessionModal(null)} />}
    </div>
  );
}

function LogSessionModal({ advisee, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    sessionDate: new Date().toISOString().slice(0, 16),
    duration: 30,
    sessionType: 'Academic',
    mode: 'InPerson',
    notes: '',
    recommendations: '',
    privateNotes: '',
  });

  const { data: history = [] } = useQuery({
    queryKey: ['adv-sessions', advisee.StudentId],
    queryFn: async () => (await api.get('/advisory/sessions', { params: { studentId: advisee.StudentId } })).data?.data ?? [],
  });

  const logSession = useMutation({
    mutationFn: async () => (await api.post('/advisory/sessions', {
      studentId: advisee.StudentId,
      sessionDate: new Date(form.sessionDate).toISOString(),
      duration: Number(form.duration) || null,
      sessionType: form.sessionType,
      mode: form.mode,
      notes: form.notes || null,
      recommendations: form.recommendations || null,
      privateNotes: form.privateNotes || null,
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adv-sessions', advisee.StudentId] });
      setForm({ ...form, notes: '', recommendations: '', privateNotes: '' });
      Swal.fire({ icon: 'success', title: t('advisory.sessionLogged'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.couldNotLogSession'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={t('advisory.advisingTitle', { name: advisee.FullName })}
      size="lg"
      onClose={onClose}
      footer={<button type="button" className="btn btn-secondary" onClick={onClose}>{t('advisory.close')}</button>}
    >
      <div className="row g-2 mb-4">
        <div className="col-4">
          <label className="form-label small">{t('advisory.dateTime')}</label>
          <input type="datetime-local" className="form-control form-control-sm" value={form.sessionDate} onChange={(e) => setForm({ ...form, sessionDate: e.target.value })} />
        </div>
        <div className="col-2">
          <label className="form-label small">{t('advisory.minutes')}</label>
          <input type="number" className="form-control form-control-sm" value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })} />
        </div>
        <div className="col-3">
          <label className="form-label small">{t('advisory.type')}</label>
          <select className="form-select form-select-sm" value={form.sessionType} onChange={(e) => setForm({ ...form, sessionType: e.target.value })}>
            {SESSION_TYPES.map((type) => <option key={type} value={type}>{t(`advisory.sessionTypes.${type}`)}</option>)}
          </select>
        </div>
        <div className="col-3">
          <label className="form-label small">{t('advisory.mode')}</label>
          <select className="form-select form-select-sm" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
            {MODES.map((m) => <option key={m} value={m}>{t(`advisory.modes.${m}`)}</option>)}
          </select>
        </div>
        <div className="col-12">
          <label className="form-label small">{t('advisory.notes')}</label>
          <textarea className="form-control form-control-sm" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
        <div className="col-12">
          <label className="form-label small">{t('advisory.recommendations')}</label>
          <textarea className="form-control form-control-sm" rows={2} value={form.recommendations} onChange={(e) => setForm({ ...form, recommendations: e.target.value })} />
        </div>
        <div className="col-12">
          <label className="form-label small">{t('advisory.privateNotes')} <span className="text-muted">({t('advisory.privateNotesHint')})</span></label>
          <textarea className="form-control form-control-sm" rows={2} value={form.privateNotes} onChange={(e) => setForm({ ...form, privateNotes: e.target.value })} />
        </div>
        <div className="col-12 text-end">
          <button type="button" className="btn btn-sm btn-primary" disabled={logSession.isPending} onClick={() => logSession.mutate()}>
            {t('advisory.logSession')}
          </button>
        </div>
      </div>

      <h6 className="text-muted small text-uppercase mb-2">{t('advisory.sessionHistory')}</h6>
      <ul className="list-group list-group-flush">
        {history.length === 0 && <li className="list-group-item text-muted small">{t('advisory.noSessions')}</li>}
        {history.map((s) => (
          <li key={s.SessionId} className="list-group-item">
            <div className="d-flex justify-content-between">
              <span className="fw-semibold">{t(`advisory.sessionTypes.${s.SessionType}`, s.SessionType)} ({t(`advisory.modes.${s.Mode}`, s.Mode)})</span>
              <span className="text-muted small">{fmtDate(s.SessionDate)}</span>
            </div>
            {s.Notes && <div className="small text-muted">{s.Notes}</div>}
            {s.PrivateNotes && (
              <div className="small text-warning-emphasis fst-italic">
                {t('advisory.privateNotes')}: {s.PrivateNotes}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function RecommendationsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission('ADVISORY', 'UPDATE');
  const canCreate = hasPermission('ADVISORY', 'CREATE');
  const [statusFilter, setStatusFilter] = useState('');
  const [createModal, setCreateModal] = useState(false);
  const [form, setForm] = useState({ studentId: '', recommendationType: '', details: '', dueDate: '' });

  const { data: recommendations = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['adv-recommendations', statusFilter],
    queryFn: async () => (await api.get('/advisory/recommendations', { params: statusFilter ? { status: statusFilter } : {} })).data?.data ?? [],
  });

  const updateStatus = useMutation({
    mutationFn: async ({ id, status }) => (await api.post(`/advisory/recommendations/${id}/status`, { status })).data?.data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['adv-recommendations'] }),
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.couldNotUpdate'), text: errText(err, t) }),
  });

  const create = useMutation({
    mutationFn: async () => (await api.post('/advisory/recommendations', {
      studentId: Number(form.studentId),
      recommendationType: form.recommendationType,
      details: form.details,
      dueDate: form.dueDate || null,
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adv-recommendations'] });
      setCreateModal(false);
      setForm({ studentId: '', recommendationType: '', details: '', dueDate: '' });
      Swal.fire({ icon: 'success', title: t('advisory.recommendationAdded'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.couldNotCreate'), text: errText(err, t) }),
  });

  const columns = [
    { key: 'StudentNumber', label: t('advisory.recStudentNumber') },
    { key: 'StudentName', label: t('advisory.recName') },
    { key: 'RecommendationType', label: t('advisory.recType') },
    { key: 'Details', label: t('advisory.details') },
    { key: 'AdvisorName', label: t('advisory.advisor') },
    { key: 'DueDate', label: t('advisory.due'), render: (r) => fmtDate(r.DueDate) },
    {
      key: 'Status',
      label: t('common.statusColumn'),
      render: (r) =>
        canManage ? (
          <select
            className="form-select form-select-sm"
            style={{ width: 130 }}
            value={r.Status}
            onChange={(e) => updateStatus.mutate({ id: r.RecommendationId, status: e.target.value })}
          >
            {REC_STATUSES.map((s) => <option key={s} value={s}>{t(`advisory.recStatuses.${s}`)}</option>)}
          </select>
        ) : (
          <StatusBadge status={r.Status} />
        ),
    },
  ];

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
    <div>
      <div className="d-flex justify-content-between mb-3">
        <select className="form-select form-select-sm" style={{ width: 160 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">{t('advisory.allStatuses')}</option>
          {REC_STATUSES.map((s) => <option key={s} value={s}>{t(`advisory.recStatuses.${s}`)}</option>)}
        </select>
        {canCreate && (
          <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => setCreateModal(true)}>
            <Plus size={14} /> {t('advisory.newRecommendation')}
          </button>
        )}
      </div>
      <DataTable
        columns={columns}
        rows={recommendations}
        loading={isLoading}
        total={recommendations.length}
        page={1}
        size={recommendations.length || 20}
        rowKey="RecommendationId"
      />

      {createModal && (
        <Modal
          title={t('advisory.newRecommendationTitle')}
          onClose={() => setCreateModal(false)}
          footer={<>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateModal(false)}>{t('advisory.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={!form.studentId || !form.recommendationType || !form.details || create.isPending} onClick={() => create.mutate()}>{t('advisory.create')}</button>
          </>}
        >
          <div className="row g-2">
            <div className="col-6"><StudentPicker label={t('advisory.student')} onResolve={(studentId) => setForm({ ...form, studentId })} /></div>
            <div className="col-6"><label className="form-label small">{t('advisory.dueDate')}</label><input type="date" className="form-control form-control-sm" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></div>
            <div className="col-12"><label className="form-label small">{t('advisory.type')}</label><input className="form-control form-control-sm" placeholder={t('advisory.typePlaceholder')} value={form.recommendationType} onChange={(e) => setForm({ ...form, recommendationType: e.target.value })} /></div>
            <div className="col-12"><label className="form-label small">{t('advisory.details')}</label><textarea className="form-control form-control-sm" rows={3} value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} /></div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * RiskDashboardTab (W7-6) — one row per advisee consolidating every risk
 * signal the system already tracks: academic standing, an active attendance
 * warning, an open dismissal-risk committee case, and unacknowledged
 * recommendations. RiskLevel is computed server-side; this just renders it.
 */
const RISK_BADGE_CLASS = { High: 'text-bg-danger', Medium: 'text-bg-warning', Low: 'text-bg-secondary' };

function RiskDashboardTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['adv-risk-dashboard'],
    queryFn: async () => (await api.get('/advisory/my/risk-dashboard')).data?.data ?? [],
  });

  const columns = [
    {
      key: 'RiskLevel', label: t('advisory.risk.level'),
      render: (r) => <span className={`badge d-flex align-items-center gap-1 ${RISK_BADGE_CLASS[r.RiskLevel] ?? 'text-bg-secondary'}`} style={{ width: 'fit-content' }}>
        {r.RiskLevel === 'High' && <AlertTriangle size={12} />} {t(`advisory.risk.levels.${r.RiskLevel}`, r.RiskLevel)}
      </span>,
    },
    { key: 'StudentNumber', label: t('advisory.studentNumber') },
    { key: 'FullName', label: t('advisory.name') },
    { key: 'CumulativeGPA', label: t('advisory.cgpa'), render: (r) => (r.CumulativeGPA != null ? Number(r.CumulativeGPA).toFixed(2) : '—') },
    { key: 'LatestStanding', label: t('advisory.risk.standing'), render: (r) => r.LatestStanding ?? '—' },
    {
      key: 'ActiveWarningLevel', label: t('advisory.risk.attendance'),
      render: (r) => (r.ActiveWarningLevel != null ? t('advisory.risk.warningLevel', { level: r.ActiveWarningLevel, percent: Number(r.ActiveWarningPercent).toFixed(0) }) : '—'),
    },
    {
      key: 'OpenCaseType', label: t('advisory.risk.openCase'),
      render: (r) => (r.OpenCaseNumber ? `${r.OpenCaseNumber} (${t(`advisory.caseTypes.${r.OpenCaseType}`, r.OpenCaseType)})` : '—'),
    },
    {
      key: 'UnacknowledgedCount', label: t('advisory.risk.unacknowledged'),
      render: (r) => (r.UnacknowledgedCount > 0 ? <span className="text-warning-emphasis fw-semibold">{r.UnacknowledgedCount}</span> : '—'),
    },
  ];

  return (
    <DataTable
      columns={columns}
      rows={rows}
      loading={isLoading}
      total={rows.length}
      page={1}
      size={rows.length || 20}
      rowKey="StudentId"
    />
  );
}

/* -------------------------------- Advisory Committees (WP-3.2) -------------------------------- */

const COMMITTEE_TYPES = ['Academic', 'Career', 'Disciplinary'];
const MEMBER_ROLES = ['Chair', 'Member'];
const CASE_TYPES = ['AcademicProbation', 'DismissalRisk', 'AppealReview', 'Other'];
const CASE_STATUSES = ['Open', 'UnderReview', 'Decided', 'Closed'];
const STUDENT_STATUSES = ['Active', 'OnLeave', 'Suspended', 'Withdrawn', 'Dismissed', 'GraduationPending', 'Graduated', 'Alumni'];

/** Search-and-resolve staff field, mirroring StudentPicker but over /masters/staff. */
function StaffPicker({ label, required = false, onResolve }) {
  const { t } = useTranslation();
  const api = useApi();
  const [query, setQuery] = useState('');
  const [resolvedLabel, setResolvedLabel] = useState('');

  async function find() {
    if (!query.trim()) return;
    try {
      const res = await api.get('/masters/staff', { params: { search: query, size: 1 } });
      const s = res.data?.data?.[0];
      if (!s) {
        Swal.fire({ icon: 'warning', title: t('advisory.staffNotFound'), text: t('advisory.staffNotFoundText', { query }) });
        return;
      }
      setResolvedLabel(`${s.FullName} (${s.StaffNumber})`);
      onResolve(s.StaffId, s);
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('advisory.lookupFailed'), text: err?.message || t('common.requestFailed') });
    }
  }

  return (
    <div>
      {label && (
        <label className="form-label">
          {label}
          {required && <span className="text-danger"> *</span>}
        </label>
      )}
      <div className="input-group">
        <input
          className="form-control"
          placeholder={t('advisory.staffSearchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } }}
        />
        <button type="button" className="btn btn-outline-secondary" onClick={find}>{t('advisory.find')}</button>
      </div>
      {resolvedLabel && <div className="form-text text-success">{resolvedLabel}</div>}
    </div>
  );
}

function NewCommitteeModal({ onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ committeeCode: '', committeeName: '', type: 'Academic' });

  const create = useMutation({
    mutationFn: async () => (await api.post('/advisory/committees', form)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adv-committees'] });
      Swal.fire({ icon: 'success', title: t('advisory.committeeCreated'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.couldNotCreate'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={t('advisory.newCommitteeTitle')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('advisory.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!form.committeeCode || !form.committeeName || create.isPending} onClick={() => create.mutate()}>{t('advisory.create')}</button>
      </>}
    >
      <div className="row g-2">
        <div className="col-6"><label className="form-label small">{t('advisory.committeeCode')}</label><input className="form-control form-control-sm" value={form.committeeCode} onChange={(e) => setForm({ ...form, committeeCode: e.target.value })} /></div>
        <div className="col-6">
          <label className="form-label small">{t('advisory.committeeType')}</label>
          <select className="form-select form-select-sm" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {COMMITTEE_TYPES.map((ty) => <option key={ty} value={ty}>{t(`advisory.committeeTypes.${ty}`)}</option>)}
          </select>
        </div>
        <div className="col-12"><label className="form-label small">{t('advisory.committeeName')}</label><input className="form-control form-control-sm" value={form.committeeName} onChange={(e) => setForm({ ...form, committeeName: e.target.value })} /></div>
      </div>
    </Modal>
  );
}

function CommitteeMembersModal({ committeeId, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission('ADVISORY', 'CREATE');
  const [newStaffId, setNewStaffId] = useState(null);
  const [newRole, setNewRole] = useState('Member');

  const { data: committee, isLoading } = useQuery({
    queryKey: ['adv-committee', committeeId],
    queryFn: async () => (await api.get(`/advisory/committees/${committeeId}`)).data?.data,
  });

  const addMember = useMutation({
    mutationFn: async () => (await api.post(`/advisory/committees/${committeeId}/members`, { staffId: newStaffId, role: newRole })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adv-committee', committeeId] });
      queryClient.invalidateQueries({ queryKey: ['adv-committees'] });
      setNewStaffId(null);
      Swal.fire({ icon: 'success', title: t('advisory.memberAdded'), timer: 1200, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.couldNotAddMember'), text: errText(err, t) }),
  });

  const removeMember = useMutation({
    mutationFn: async (memberId) => (await api.delete(`/advisory/committees/${committeeId}/members/${memberId}`)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adv-committee', committeeId] });
      queryClient.invalidateQueries({ queryKey: ['adv-committees'] });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.couldNotRemoveMember'), text: errText(err, t) }),
  });

  return (
    <Modal title={t('advisory.membersTitle', { name: committee?.CommitteeName ?? '' })} size="lg" onClose={onClose} footer={<button type="button" className="btn btn-secondary" onClick={onClose}>{t('advisory.close')}</button>}>
      {isLoading ? (
        <div className="text-muted text-center py-4">{t('common.loading')}</div>
      ) : (
        <>
          {canManage && (
            <div className="row g-2 align-items-end mb-3 pb-3 border-bottom">
              <div className="col-6"><StaffPicker label={t('advisory.staff')} onResolve={(staffId) => setNewStaffId(staffId)} /></div>
              <div className="col-3">
                <label className="form-label small">{t('advisory.role')}</label>
                <select className="form-select form-select-sm" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                  {MEMBER_ROLES.map((r) => <option key={r} value={r}>{t(`advisory.memberRoles.${r}`)}</option>)}
                </select>
              </div>
              <div className="col-3">
                <button type="button" className="btn btn-sm btn-primary w-100" disabled={!newStaffId || addMember.isPending} onClick={() => addMember.mutate()}>
                  <Plus size={14} /> {t('advisory.addMember')}
                </button>
              </div>
            </div>
          )}
          <ul className="list-group list-group-flush">
            {(committee?.members ?? []).length === 0 && <li className="list-group-item text-muted small">{t('advisory.noMembers')}</li>}
            {(committee?.members ?? []).map((m) => (
              <li key={m.MemberId} className="list-group-item d-flex justify-content-between align-items-center">
                <div>
                  <span className="fw-semibold">{m.FullName}</span>{' '}
                  <span className="badge text-bg-light">{t(`advisory.memberRoles.${m.Role}`)}</span>
                  {m.EffectiveTo && <span className="badge text-bg-secondary ms-1">{t('advisory.inactive')}</span>}
                  <div className="text-muted small">{m.StaffNumber} · {m.Email}</div>
                </div>
                {canManage && !m.EffectiveTo && (
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => removeMember.mutate(m.MemberId)}>
                    <Trash2 size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}

function CommitteesSection() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('ADVISORY', 'CREATE');
  const [newModal, setNewModal] = useState(false);
  const [membersModal, setMembersModal] = useState(null); // committeeId

  const { data: committees = [], isLoading } = useQuery({
    queryKey: ['adv-committees'],
    queryFn: async () => (await api.get('/advisory/committees')).data?.data ?? [],
  });

  const columns = [
    { key: 'CommitteeCode', label: t('advisory.committeeCode') },
    { key: 'CommitteeName', label: t('advisory.committeeName') },
    { key: 'Type', label: t('advisory.committeeType'), render: (r) => t(`advisory.committeeTypes.${r.Type}`) },
    { key: 'ActiveMemberCount', label: t('advisory.memberCount') },
    { key: 'CaseCount', label: t('advisory.caseCount') },
  ];

  return (
    <div>
      <div className="d-flex justify-content-between mb-3">
        <h6 className="text-muted text-uppercase small mb-0 align-self-center">{t('advisory.committeesHeading')}</h6>
        {canCreate && (
          <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => setNewModal(true)}>
            <Plus size={14} /> {t('advisory.newCommittee')}
          </button>
        )}
      </div>
      <DataTable
        columns={columns}
        rows={committees}
        loading={isLoading}
        total={committees.length}
        page={1}
        size={committees.length || 20}
        rowKey="CommitteeId"
        actions={[{ label: t('advisory.manageMembers'), onClick: (row) => setMembersModal(row.CommitteeId) }]}
      />
      {newModal && <NewCommitteeModal onClose={() => setNewModal(false)} />}
      {membersModal && <CommitteeMembersModal committeeId={membersModal} onClose={() => setMembersModal(null)} />}
    </div>
  );
}

function OpenCaseModal({ committees, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ committeeId: committees[0]?.CommitteeId ?? '', studentId: '', caseType: 'AcademicProbation', summary: '' });

  const create = useMutation({
    mutationFn: async () => (await api.post('/advisory/cases', {
      committeeId: Number(form.committeeId),
      studentId: Number(form.studentId),
      caseType: form.caseType,
      summary: form.summary || null,
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adv-cases'] });
      Swal.fire({ icon: 'success', title: t('advisory.caseOpened'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.couldNotOpenCase'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={t('advisory.openCaseTitle')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('advisory.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!form.committeeId || !form.studentId || create.isPending} onClick={() => create.mutate()}>{t('advisory.openCase')}</button>
      </>}
    >
      <div className="row g-2">
        <div className="col-6">
          <label className="form-label small">{t('advisory.committee')}</label>
          <select className="form-select form-select-sm" value={form.committeeId} onChange={(e) => setForm({ ...form, committeeId: e.target.value })}>
            {committees.map((c) => <option key={c.CommitteeId} value={c.CommitteeId}>{c.CommitteeName}</option>)}
          </select>
        </div>
        <div className="col-6">
          <label className="form-label small">{t('advisory.caseType')}</label>
          <select className="form-select form-select-sm" value={form.caseType} onChange={(e) => setForm({ ...form, caseType: e.target.value })}>
            {CASE_TYPES.map((ty) => <option key={ty} value={ty}>{t(`advisory.caseTypes.${ty}`)}</option>)}
          </select>
        </div>
        <div className="col-12"><StudentPicker label={t('advisory.student')} required onResolve={(studentId) => setForm({ ...form, studentId })} /></div>
        <div className="col-12"><label className="form-label small">{t('advisory.summary')}</label><textarea className="form-control form-control-sm" rows={3} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></div>
      </div>
    </Modal>
  );
}

function CaseDetailModal({ caseId, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canDecide = hasPermission('ADVISORY', 'UPDATE');
  const [form, setForm] = useState({ decisionText: '', statusChangeRequired: false, newStatus: 'Active', statusChangeReason: '' });

  const { data: committeeCase, isLoading } = useQuery({
    queryKey: ['adv-case', caseId],
    queryFn: async () => (await api.get(`/advisory/cases/${caseId}`)).data?.data,
  });

  const recordDecision = useMutation({
    mutationFn: async () => (await api.post(`/advisory/cases/${caseId}/decisions`, {
      decisionText: form.decisionText,
      statusChangeRequired: form.statusChangeRequired,
      newStatus: form.statusChangeRequired ? form.newStatus : null,
      statusChangeReason: form.statusChangeReason || null,
    })).data?.data,
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['adv-case', caseId] });
      queryClient.invalidateQueries({ queryKey: ['adv-cases'] });
      setForm({ decisionText: '', statusChangeRequired: false, newStatus: 'Active', statusChangeReason: '' });
      Swal.fire({
        icon: 'success',
        title: t('advisory.decisionRecorded'),
        text: result?.studentStatusChange ? t('advisory.statusChangedTo', { status: result.studentStatusChange.CurrentStatus }) : undefined,
        timer: 2000,
        showConfirmButton: false,
      });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.couldNotRecordDecision'), text: errText(err, t) }),
  });

  return (
    <Modal title={t('advisory.caseTitle', { number: committeeCase?.CaseNumber ?? '' })} size="lg" onClose={onClose} footer={<button type="button" className="btn btn-secondary" onClick={onClose}>{t('advisory.close')}</button>}>
      {isLoading || !committeeCase ? (
        <div className="text-muted text-center py-4">{t('common.loading')}</div>
      ) : (
        <>
          <div className="row g-2 mb-3 pb-3 border-bottom">
            <div className="col-6"><div className="text-muted small">{t('advisory.student')}</div><div>{committeeCase.StudentName} ({committeeCase.StudentNumber})</div></div>
            <div className="col-6"><div className="text-muted small">{t('advisory.committee')}</div><div>{committeeCase.CommitteeName}</div></div>
            <div className="col-6"><div className="text-muted small">{t('advisory.caseType')}</div><div>{t(`advisory.caseTypes.${committeeCase.CaseType}`)}</div></div>
            <div className="col-6"><div className="text-muted small">{t('common.statusColumn')}</div><StatusBadge status={committeeCase.Status} /></div>
            {committeeCase.Summary && <div className="col-12"><div className="text-muted small">{t('advisory.summary')}</div><div className="small">{committeeCase.Summary}</div></div>}
          </div>

          {canDecide && committeeCase.Status !== 'Closed' && (
            <div className="mb-3 pb-3 border-bottom">
              <h6 className="text-muted text-uppercase small mb-2">{t('advisory.recordDecision')}</h6>
              <div className="row g-2">
                <div className="col-12">
                  <textarea className="form-control form-control-sm" rows={2} placeholder={t('advisory.decisionText')} value={form.decisionText} onChange={(e) => setForm({ ...form, decisionText: e.target.value })} />
                </div>
                <div className="col-12 form-check">
                  <input type="checkbox" className="form-check-input" id={`sc-${caseId}`} checked={form.statusChangeRequired} onChange={(e) => setForm({ ...form, statusChangeRequired: e.target.checked })} />
                  <label className="form-check-label small" htmlFor={`sc-${caseId}`}>{t('advisory.statusChangeRequired')}</label>
                </div>
                {form.statusChangeRequired && (
                  <>
                    <div className="col-6">
                      <label className="form-label small">{t('advisory.newStatus')}</label>
                      <select className="form-select form-select-sm" value={form.newStatus} onChange={(e) => setForm({ ...form, newStatus: e.target.value })}>
                        {STUDENT_STATUSES.map((s) => <option key={s} value={s}>{t(`common.status.${s}`, s)}</option>)}
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small">{t('advisory.statusChangeReason')}</label>
                      <input className="form-control form-control-sm" value={form.statusChangeReason} onChange={(e) => setForm({ ...form, statusChangeReason: e.target.value })} />
                    </div>
                  </>
                )}
                <div className="col-12 text-end">
                  <button type="button" className="btn btn-sm btn-primary" disabled={!form.decisionText || recordDecision.isPending} onClick={() => recordDecision.mutate()}>
                    <Gavel size={14} /> {t('advisory.recordDecision')}
                  </button>
                </div>
              </div>
            </div>
          )}

          <h6 className="text-muted text-uppercase small mb-2">{t('advisory.decisionHistory')}</h6>
          <ul className="list-group list-group-flush">
            {(committeeCase.decisions ?? []).length === 0 && <li className="list-group-item text-muted small">{t('advisory.noDecisions')}</li>}
            {(committeeCase.decisions ?? []).map((d) => (
              <li key={d.DecisionId} className="list-group-item">
                <div className="d-flex justify-content-between">
                  <span className="fw-semibold small">{d.DecidedBy}</span>
                  <span className="text-muted small">{fmtDate(d.DecidedDate)}</span>
                </div>
                <div className="small">{d.DecisionText}</div>
                {d.StatusChangeRequired && (
                  <div className="small text-success mt-1">{t('advisory.statusChangedTo', { status: d.NewStatus })}</div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}

function CasesSection() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('ADVISORY', 'CREATE');
  const [statusFilter, setStatusFilter] = useState('');
  const [openModal, setOpenModal] = useState(false);
  const [detailCaseId, setDetailCaseId] = useState(null);

  const { data: committees = [] } = useQuery({
    queryKey: ['adv-committees'],
    queryFn: async () => (await api.get('/advisory/committees')).data?.data ?? [],
  });

  const { data: cases = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['adv-cases', statusFilter],
    queryFn: async () => (await api.get('/advisory/cases', { params: statusFilter ? { status: statusFilter } : {} })).data?.data ?? [],
  });

  const columns = [
    { key: 'CaseNumber', label: t('advisory.caseNumber') },
    { key: 'StudentName', label: t('advisory.student'), render: (r) => `${r.StudentName} (${r.StudentNumber})` },
    { key: 'CommitteeName', label: t('advisory.committee') },
    { key: 'CaseType', label: t('advisory.caseType'), render: (r) => t(`advisory.caseTypes.${r.CaseType}`) },
    { key: 'OpenedDate', label: t('advisory.opened'), render: (r) => fmtDate(r.OpenedDate) },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
  ];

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
    <div>
      <div className="d-flex justify-content-between mb-3">
        <select className="form-select form-select-sm" style={{ width: 160 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">{t('advisory.allStatuses')}</option>
          {CASE_STATUSES.map((s) => <option key={s} value={s}>{t(`advisory.caseStatuses.${s}`)}</option>)}
        </select>
        {canCreate && (
          <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1" disabled={committees.length === 0} onClick={() => setOpenModal(true)}>
            <Plus size={14} /> {t('advisory.openCase')}
          </button>
        )}
      </div>
      <DataTable
        columns={columns}
        rows={cases}
        loading={isLoading}
        total={cases.length}
        page={1}
        size={cases.length || 20}
        rowKey="CaseId"
        actions={[{ label: t('advisory.viewCase'), onClick: (row) => setDetailCaseId(row.CaseId) }]}
      />
      {openModal && <OpenCaseModal committees={committees} onClose={() => setOpenModal(false)} />}
      {detailCaseId && <CaseDetailModal caseId={detailCaseId} onClose={() => setDetailCaseId(null)} />}
    </div>
  );
}

function CommitteesTab() {
  return (
    <div>
      <CommitteesSection />
      <hr className="my-4" />
      <CasesSection />
    </div>
  );
}

/** Bulk auto-assign advisors to many students at once (W7-4). */
const ASSIGN_ROLES = ['PrimaryAdvisor', 'Secondary', 'Counselor'];

function BulkAssignModal({ onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [role, setRole] = useState('PrimaryAdvisor');
  const [students, setStudents] = useState([]); // [{studentId, label}]

  const run = useMutation({
    mutationFn: async () => (await api.post('/advisory/assignments/bulk-auto', {
      studentIds: students.map((s) => s.studentId),
      role,
    })).data?.data,
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['adv-my-advisees'] });
      onClose();
      Swal.fire({
        icon: result.summary.failed === 0 ? 'success' : 'warning',
        title: t('advisory.assignmentComplete'),
        text: t('advisory.assignmentSummary', result.summary),
      });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('advisory.couldNotAssign'), text: errText(err, t) }),
  });

  function addStudent(studentId, student) {
    if (students.some((s) => s.studentId === studentId)) return;
    setStudents((prev) => [...prev, { studentId, label: `${student.FullName} (${student.StudentNumber})` }]);
  }

  function removeStudent(studentId) {
    setStudents((prev) => prev.filter((s) => s.studentId !== studentId));
  }

  return (
    <Modal
      title={t('advisory.bulkAssignTitle')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('advisory.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={students.length === 0 || run.isPending} onClick={() => run.mutate()}>
          {t('advisory.runAssignment')}
        </button>
      </>}
    >
      <p className="small text-muted">{t('advisory.bulkAssignHint')}</p>
      <div className="mb-3">
        <label className="form-label small">{t('advisory.role')}</label>
        <select className="form-select form-select-sm" value={role} onChange={(e) => setRole(e.target.value)}>
          {ASSIGN_ROLES.map((r) => <option key={r} value={r}>{r.replace(/([a-z])([A-Z])/g, '$1 $2')}</option>)}
        </select>
      </div>
      <div className="mb-2">
        <StudentPicker label={t('advisory.student')} onResolve={addStudent} />
      </div>
      <div className="d-flex flex-wrap gap-2 mb-2">
        {students.length === 0 && <span className="text-muted small">{t('advisory.noStudentsAdded')}</span>}
        {students.map((s) => (
          <span key={s.studentId} className="badge text-bg-light d-flex align-items-center gap-1 py-2 px-2">
            {s.label}
            <button type="button" className="btn btn-sm p-0 border-0 d-flex align-items-center" onClick={() => removeStudent(s.studentId)}>
              <X size={12} />
            </button>
          </span>
        ))}
      </div>
    </Modal>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function AdvisoryPage() {
  const { t } = useTranslation();
  const { user, hasPermission } = useAuth();
  const isStudent = user?.userType === 'Student';
  const [tab, setTab] = useState('advisees');
  const [bulkAssignOpen, setBulkAssignOpen] = useState(false);

  const STAFF_TABS = [
    { id: 'advisees', label: t('advisory.tabAdvisees'), icon: UserRound },
    { id: 'risk', label: t('advisory.tabRisk'), icon: AlertTriangle },
    { id: 'recommendations', label: t('advisory.tabRecommendations'), icon: ClipboardList },
    { id: 'committees', label: t('advisory.tabCommittees'), icon: Users },
  ];

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <Handshake size={22} /> {t('advisory.title')}
        </h4>
        {!isStudent && hasPermission('ADVISORY', 'CREATE') && (
          <button type="button" className="btn btn-outline-primary d-flex align-items-center gap-1" onClick={() => setBulkAssignOpen(true)}>
            <Layers size={15} /> {t('advisory.bulkAssign')}
          </button>
        )}
      </div>
      {bulkAssignOpen && <BulkAssignModal onClose={() => setBulkAssignOpen(false)} />}

      {isStudent ? (
        <>
          <MyAdvisorsCards />
          <MyRecommendations />
          <MySessionsTimeline />
        </>
      ) : (
        <>
          <ul className="nav nav-tabs mb-3">
            {STAFF_TABS.map((tabItem) => (
              <li className="nav-item" key={tabItem.id}>
                <button
                  type="button"
                  className={`nav-link d-flex align-items-center gap-1 ${tab === tabItem.id ? 'active' : ''}`}
                  onClick={() => setTab(tabItem.id)}
                >
                  <tabItem.icon size={14} /> {tabItem.label}
                </button>
              </li>
            ))}
          </ul>
          {tab === 'advisees' && <AdviseesTab />}
          {tab === 'risk' && <RiskDashboardTab />}
          {tab === 'recommendations' && <RecommendationsTab />}
          {tab === 'committees' && <CommitteesTab />}
        </>
      )}
    </div>
  );
}
