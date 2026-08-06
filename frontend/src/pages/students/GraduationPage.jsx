/**
 * GraduationPage — Phase 9 Graduation Management UI.
 *
 * Staff (GRADUATION.READ/APPROVE): review queue (filter by status/semester),
 *   inspect an application's eligibility snapshot, Approve/Reject, and Confer
 *   an Approved application (degree + honors + certificate number).
 * Student (GRADUATION.CREATE/READ): live eligibility checklist, apply for
 *   graduation, track application status, and — once Conferred — a certificate
 *   summary card using the SIS's existing academic-gold (--sis-secondary) accent.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Award, CheckCircle2, XCircle, GraduationCap, ScrollText } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useTermContext from '../../hooks/useTermContext';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

const HONORS_OPTIONS = ['Cum Laude', 'Magna Cum Laude', 'Summa Cum Laude'];

/* -------------------------------- Eligibility checklist -------------------------------- */

function EligibilityChecklist({ eligibility }) {
  const { t } = useTranslation();
  if (!eligibility) return null;
  const rows = [
    {
      label: t('graduation.cumulativeGpaCriterion'),
      ok: eligibility.gpaOk,
      detail: eligibility.program.minGPA > 0
        ? `${eligibility.student.cumulativeGPA} / ${eligibility.program.minGPA} ${t('graduation.minSuffix')}`
        : `${eligibility.student.cumulativeGPA} ${t('graduation.noMinimumSet')}`,
    },
    { label: t('graduation.creditHours'), ok: eligibility.creditsOk, detail: `${eligibility.student.totalCreditHoursEarned} / ${eligibility.program.creditHoursRequired} ${t('graduation.required')}` },
    { label: t('graduation.noBlockingHolds'), ok: eligibility.noBlockingHolds, detail: eligibility.blockingHolds.length ? t('graduation.activeHolds', { count: eligibility.blockingHolds.length }) : t('graduation.clear') },
    { label: t('graduation.noOpenIncompletes'), ok: eligibility.noOpenIncompletes, detail: eligibility.openIncompletes?.length ? t('graduation.openIncompletes', { count: eligibility.openIncompletes.length }) : t('graduation.clear') },
  ];
  return (
    <ul className="list-group list-group-flush">
      {rows.map((r) => (
        <li key={r.label} className="list-group-item d-flex justify-content-between align-items-center px-0">
          <span className="d-flex align-items-center gap-2">
            {r.ok ? <CheckCircle2 size={16} className="text-success" /> : <XCircle size={16} className="text-danger" />}
            {r.label}
          </span>
          <span className="text-muted small">{r.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/* -------------------------------- Student view -------------------------------- */

function MyGraduationTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [semesterId, setSemesterId] = useState('');

  const { data: eligibility, isLoading: l1 } = useQuery({
    queryKey: ['grad-my-eligibility'],
    queryFn: async () => (await api.get('/graduation/my/eligibility')).data?.data,
  });
  const { data: applications = [], isLoading: l2 } = useQuery({
    queryKey: ['grad-my-applications'],
    queryFn: async () => (await api.get('/graduation/my/applications')).data?.data ?? [],
  });

  const submit = useMutation({
    mutationFn: async () => (await api.post('/graduation/applications', { semesterId })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['grad-my-applications'] });
      Swal.fire({ icon: 'success', title: t('graduation.applicationSubmitted'), timer: 1800, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('graduation.couldNotSubmit'), text: errText(err, t) }),
  });

  if (l1 || l2) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  const current = applications[0];

  return (
    <div className="row g-4">
      <div className="col-lg-5">
        <div className="card shadow-sm h-100">
          <div className="card-header fw-semibold d-flex align-items-center gap-2">
            <GraduationCap size={16} /> {t('graduation.eligibility')}
          </div>
          <div className="card-body">
            <EligibilityChecklist eligibility={eligibility} />
          </div>
        </div>
      </div>

      <div className="col-lg-7">
        {!current && (
          <div className="card shadow-sm">
            <div className="card-body">
              <h6 className="card-title">{t('graduation.applyForGraduation')}</h6>
              <p className="text-muted small">
                {t('graduation.applyHint')}
              </p>
              <div className="d-flex gap-2">
                <select className="form-select" style={{ maxWidth: 260 }} value={semesterId} onChange={(e) => setSemesterId(e.target.value)}>
                  <option value="">{t('graduation.selectIntendedTerm')}</option>
                  {term.semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterName}</option>)}
                </select>
                <button type="button" className="btn btn-primary" disabled={!semesterId || submit.isPending} onClick={() => submit.mutate()}>
                  {t('graduation.submitApplication')}
                </button>
              </div>
            </div>
          </div>
        )}

        {current && current.Status !== 'Conferred' && (
          <div className="card shadow-sm">
            <div className="card-body">
              <div className="d-flex justify-content-between align-items-start mb-3">
                <div>
                  <h6 className="card-title mb-1">{current.ApplicationNumber}</h6>
                  <span className="text-muted small">{t('graduation.submittedOn', { date: new Date(current.ApplicationDate).toLocaleDateString() })}</span>
                </div>
                <StatusBadge status={current.Status} />
              </div>
              <GraduationStepper status={current.Status} />
              {current.Status === 'Rejected' && current.RejectionReason && (
                <div className="alert alert-danger mt-3 mb-0 small">{current.RejectionReason}</div>
              )}
              {current.Status !== 'Rejected' && <ClearancesChecklist applicationId={current.ApplicationId} canManage={false} />}
            </div>
          </div>
        )}

        {current && current.Status === 'Conferred' && <CertificateCard application={current} />}
      </div>
    </div>
  );
}

function GraduationStepper({ status }) {
  const steps = ['Submitted', 'UnderReview', 'Approved', 'Conferred'];
  const activeIdx = status === 'Rejected' ? -1 : steps.indexOf(status === 'Submitted' ? 'Submitted' : status);
  return (
    <div className="d-flex align-items-center">
      {steps.map((s, i) => (
        <div key={s} className="d-flex align-items-center flex-grow-1">
          <div
            className={`rounded-circle d-flex align-items-center justify-content-center flex-shrink-0 ${i <= activeIdx ? 'bg-primary text-white' : 'bg-body-tertiary text-muted border'}`}
            style={{ width: 28, height: 28, fontSize: '0.75rem' }}
          >
            {i + 1}
          </div>
          {i < steps.length - 1 && <div className={`flex-grow-1 ${i < activeIdx ? 'bg-primary' : 'bg-body-tertiary border-top'}`} style={{ height: 2 }} />}
        </div>
      ))}
    </div>
  );
}

/** Certificate summary — the one deliberately "designed" moment on this page. */
function CertificateCard({ application }) {
  const { t } = useTranslation();
  return (
    <div
      className="card shadow-sm border-0 overflow-hidden"
      style={{ background: 'linear-gradient(155deg, var(--sis-primary) 0%, var(--sis-primary-dark) 100%)', color: 'var(--sis-text-inverse)' }}
    >
      <div className="card-body p-4 position-relative">
        <div className="d-flex align-items-center gap-2 mb-3" style={{ color: 'var(--sis-secondary-light)' }}>
          <Award size={20} />
          <span className="text-uppercase small fw-semibold" style={{ letterSpacing: '0.08em' }}>{t('graduation.degreeConferred')}</span>
        </div>
        <h4 className="fw-bold mb-1">{application.DegreeAwarded}</h4>
        {application.Honors && (
          <div className="mb-3">
            <span
              className="badge rounded-pill px-3 py-2"
              style={{ background: 'var(--sis-secondary)', color: 'var(--sis-primary-dark)', fontWeight: 600 }}
            >
              {application.Honors}
            </span>
          </div>
        )}
        <div className="row g-3 mt-2 pt-3" style={{ borderTop: '1px solid rgba(255,255,255,0.15)' }}>
          <div className="col-6">
            <div className="small text-uppercase" style={{ color: 'var(--sis-secondary-light)', letterSpacing: '0.05em', fontSize: '0.7rem' }}>{t('graduation.certificateNo')}</div>
            <div className="fw-semibold">{application.CertificateNumber}</div>
          </div>
          <div className="col-6">
            <div className="small text-uppercase" style={{ color: 'var(--sis-secondary-light)', letterSpacing: '0.05em', fontSize: '0.7rem' }}>{t('graduation.conferred')}</div>
            <div className="fw-semibold">{new Date(application.ConferredDate).toLocaleDateString()}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------- Staff view -------------------------------- */

const CLEARANCE_STATUS_TONE = { Pending: 'text-bg-secondary', Cleared: 'text-bg-success', Denied: 'text-bg-danger' };

function ClearancesChecklist({ applicationId, canManage }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();

  const { data: clearances = [], isLoading } = useQuery({
    queryKey: ['grad-clearances', applicationId],
    queryFn: async () => (await api.get(`/graduation/applications/${applicationId}/clearances`)).data?.data ?? [],
    enabled: Boolean(applicationId),
  });

  const update = useMutation({
    mutationFn: async ({ clearanceId, status }) =>
      (await api.patch(`/graduation/applications/${applicationId}/clearances/${clearanceId}`, { status })).data?.data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['grad-clearances', applicationId] }),
    onError: (err) => Swal.fire({ icon: 'error', title: t('graduation.clearanceUpdateFailed'), text: errText(err, t) }),
  });

  if (isLoading) return null;

  return (
    <div className="mt-3">
      <div className="fw-semibold small mb-2">{t('graduation.clearances')}</div>
      <ul className="list-group list-group-flush">
        {clearances.map((c) => (
          <li key={c.ClearanceId} className="list-group-item d-flex justify-content-between align-items-center px-0">
            <span>{t(`graduation.clearanceTypes.${c.ClearanceType}`, c.ClearanceType)}</span>
            <div className="d-flex align-items-center gap-2">
              <span className={`badge ${CLEARANCE_STATUS_TONE[c.Status]}`}>{t(`common.status.${c.Status}`, c.Status)}</span>
              {canManage && c.Status !== 'Cleared' && (
                <button type="button" className="btn btn-sm btn-outline-success" disabled={update.isPending} onClick={() => update.mutate({ clearanceId: c.ClearanceId, status: 'Cleared' })}>
                  {t('graduation.clearAction')}
                </button>
              )}
              {canManage && c.Status !== 'Denied' && (
                <button type="button" className="btn btn-sm btn-outline-danger" disabled={update.isPending} onClick={() => update.mutate({ clearanceId: c.ClearanceId, status: 'Denied' })}>
                  {t('graduation.deny')}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReviewQueueTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('Submitted');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [detail, setDetail] = useState(null);
  const [conferModal, setConferModal] = useState(null);
  const [conferForm, setConferForm] = useState({ degreeAwarded: '', honors: '' });

  const canApprove = hasPermission('GRADUATION', 'APPROVE');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['grad-queue', status, page, size],
    queryFn: async () => (await api.get('/graduation/applications', { params: { status: status || undefined, page, size } })).data,
  });

  const { data: eligibility } = useQuery({
    queryKey: ['grad-eligibility', detail?.StudentId],
    queryFn: async () => (await api.get(`/graduation/students/${detail.StudentId}/eligibility`)).data?.data,
    enabled: Boolean(detail?.StudentId),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['grad-queue'] });

  const review = useMutation({
    mutationFn: async (action) => (await api.post(`/graduation/applications/${detail.ApplicationId}/review`, { action })).data?.data,
    onSuccess: () => {
      invalidate();
      setDetail(null);
      Swal.fire({ icon: 'success', title: t('graduation.applicationReviewed'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('graduation.reviewFailed'), text: errText(err, t) }),
  });

  const confer = useMutation({
    mutationFn: async () => (await api.post(`/graduation/applications/${conferModal.ApplicationId}/confer`, {
      degreeAwarded: conferForm.degreeAwarded,
      honors: conferForm.honors || null,
    })).data?.data,
    onSuccess: () => {
      invalidate();
      setConferModal(null);
      setConferForm({ degreeAwarded: '', honors: '' });
      Swal.fire({ icon: 'success', title: t('graduation.degreeConferredSuccess'), timer: 1800, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('graduation.conferFailed'), text: errText(err, t) }),
  });

  const columns = [
    { key: 'ApplicationNumber', label: t('graduation.applicationNumber') },
    { key: 'Student', label: t('graduation.student'), render: (r) => `${r.StudentNumber} — ${r.FullName}` },
    { key: 'ProgramCode', label: t('students.program') },
    { key: 'SemesterName', label: t('students.term') },
    { key: 'CumulativeGPASnapshot', label: t('students.gpa') },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
  ];

  const actions = [
    { label: t('students.view'), onClick: (row) => setDetail(row) },
    ...(canApprove ? [{ label: t('graduation.confer'), onClick: (row) => row.Status === 'Approved' && setConferModal(row) }] : []),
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
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
        <select className="form-select form-select-sm" style={{ width: 200 }} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">{t('graduation.allStatuses')}</option>
          {['Submitted', 'UnderReview', 'Approved', 'Rejected', 'Conferred'].map((s) => <option key={s} value={s}>{t(`common.status.${s}`)}</option>)}
        </select>
      </div>

      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="ApplicationId"
        onPageChange={setPage}
        onSizeChange={setSize}
        actions={actions}
      />

      {detail && (
        <Modal
          title={`${detail.ApplicationNumber} — ${detail.FullName}`}
          onClose={() => setDetail(null)}
          footer={
            (detail.Status === 'Submitted' || detail.Status === 'UnderReview') && canApprove ? (
              <>
                <button type="button" className="btn btn-outline-danger" disabled={review.isPending} onClick={() => review.mutate('Reject')}>{t('graduation.reject')}</button>
                <button type="button" className="btn btn-success" disabled={review.isPending} onClick={() => review.mutate('Approve')}>{t('graduation.approve')}</button>
              </>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={() => setDetail(null)}>{t('graduation.close')}</button>
            )
          }
        >
          <div className="mb-3 d-flex justify-content-between">
            <StatusBadge status={detail.Status} />
            <span className="text-muted small">{detail.ProgramName} · {detail.SemesterName}</span>
          </div>
          <EligibilityChecklist eligibility={eligibility} />
          {detail.EligibilityNotes && (
            <div className="alert alert-warning mt-3 mb-0 small">{detail.EligibilityNotes}</div>
          )}
          {detail.Status !== 'Draft' && detail.Status !== 'Rejected' && (
            <ClearancesChecklist applicationId={detail.ApplicationId} canManage={canApprove && detail.Status !== 'Conferred'} />
          )}
        </Modal>
      )}

      {conferModal && (
        <Modal
          title={t('graduation.conferDegree', { number: conferModal.ApplicationNumber })}
          onClose={() => setConferModal(null)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setConferModal(null)}>{t('graduation.cancel')}</button>
              <button type="button" className="btn btn-primary" disabled={!conferForm.degreeAwarded || confer.isPending} onClick={() => confer.mutate()}>
                {t('graduation.confer')}
              </button>
            </>
          }
        >
          <div className="mb-2">
            <label className="form-label">{t('graduation.degreeAwarded')}</label>
            <input className="form-control" placeholder={t('graduation.degreeAwardedPlaceholder')} value={conferForm.degreeAwarded} onChange={(e) => setConferForm({ ...conferForm, degreeAwarded: e.target.value })} />
          </div>
          <div>
            <label className="form-label">{t('graduation.honorsOptional')}</label>
            <select className="form-select" value={conferForm.honors} onChange={(e) => setConferForm({ ...conferForm, honors: e.target.value })}>
              <option value="">{t('graduation.autoCompute')}</option>
              {HONORS_OPTIONS.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
            <div className="form-text">{t('graduation.honorsAutoHint')}</div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function GraduationPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const term = useTermContext();
  const isStudent = user?.userType === 'Student';

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <ScrollText size={22} /> {t('graduation.title')}
        </h4>
      </div>

      {isStudent ? <MyGraduationTab term={term} /> : <ReviewQueueTab term={term} />}
    </div>
  );
}
