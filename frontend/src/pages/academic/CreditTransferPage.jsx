/**
 * CreditTransferPage — Credit Transfer Management UI.
 *
 * Student (CREDIT_TRANSFER.CREATE/READ): submit an external-course transfer
 *   request, track its status.
 * Staff (CREDIT_TRANSFER.APPROVE): review queue, map to an internal course
 *   and an approved credit value, approve/reject.
 */

import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { ArrowLeftRight, Plus, ArrowRight } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useMasterOptions from '../../hooks/useMasterOptions';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

/* -------------------------------- Student view -------------------------------- */

function SubmitRequestForm({ onCreated }) {
  const { t } = useTranslation();
  const api = useApi();
  const [form, setForm] = useState({
    sourceInstitution: '', sourceCourseCode: '', sourceCourseName: '', sourceCredits: '', sourceGrade: '', notes: '',
  });

  const submit = useMutation({
    mutationFn: async () => (await api.post('/credit-transfer/requests', {
      ...form,
      sourceCredits: Number(form.sourceCredits),
      sourceGrade: form.sourceGrade || null,
      notes: form.notes || null,
    })).data?.data,
    onSuccess: () => {
      setForm({ sourceInstitution: '', sourceCourseCode: '', sourceCourseName: '', sourceCredits: '', sourceGrade: '', notes: '' });
      onCreated();
      Swal.fire({ icon: 'success', title: t('academic.creditTransfer.requestSubmitted'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.creditTransfer.couldNotSubmit'), text: errText(err, t) }),
  });

  const valid = form.sourceInstitution && form.sourceCourseCode && form.sourceCourseName && form.sourceCredits;

  return (
    <div className="card shadow-sm mb-4">
      <div className="card-body">
        <h6 className="card-title mb-3">{t('academic.creditTransfer.requestTitle')}</h6>
        <div className="row g-2">
          <div className="col-md-6">
            <label className="form-label small">{t('academic.creditTransfer.sourceInstitution')}</label>
            <input className="form-control form-control-sm" value={form.sourceInstitution} onChange={(e) => setForm({ ...form, sourceInstitution: e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label small">{t('academic.creditTransfer.courseCode')}</label>
            <input className="form-control form-control-sm" value={form.sourceCourseCode} onChange={(e) => setForm({ ...form, sourceCourseCode: e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label small">{t('academic.creditTransfer.gradeEarned')}</label>
            <input className="form-control form-control-sm" value={form.sourceGrade} onChange={(e) => setForm({ ...form, sourceGrade: e.target.value })} />
          </div>
          <div className="col-md-8">
            <label className="form-label small">{t('academic.creditTransfer.courseName')}</label>
            <input className="form-control form-control-sm" value={form.sourceCourseName} onChange={(e) => setForm({ ...form, sourceCourseName: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label small">{t('academic.creditTransfer.credits')}</label>
            <input type="number" step="0.5" className="form-control form-control-sm" value={form.sourceCredits} onChange={(e) => setForm({ ...form, sourceCredits: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label small">{t('academic.creditTransfer.notesOptional')}</label>
            <textarea className="form-control form-control-sm" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="col-12 text-end">
            <button type="button" className="btn btn-sm btn-primary" disabled={!valid || submit.isPending} onClick={() => submit.mutate()}>
              <Plus size={14} className="me-1" /> {t('academic.creditTransfer.submitRequest')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The designed moment: a source-to-target mapping card once decided. */
function RequestCard({ r }) {
  const { t } = useTranslation();
  return (
    <div className="col-md-6">
      <div className="card shadow-sm h-100">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-start mb-2">
            <span className="text-muted small">{r.RequestNumber}</span>
            <StatusBadge status={r.Status} />
          </div>
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <div className="p-2 rounded" style={{ background: 'var(--sis-bg)', border: '1px solid var(--sis-border)' }}>
              <div className="fw-semibold small">{r.SourceCourseCode} — {r.SourceCourseName}</div>
              <div className="text-muted small">{r.SourceInstitution} · {r.SourceCredits} cr{r.SourceGrade ? ` · ${r.SourceGrade}` : ''}</div>
            </div>
            {r.Status === 'Approved' && (
              <>
                <ArrowRight size={16} className="text-muted" />
                <div className="p-2 rounded" style={{ background: 'var(--sis-primary-soft)', border: '1px solid var(--sis-primary)' }}>
                  <div className="fw-semibold small" style={{ color: 'var(--sis-primary)' }}>
                    {r.TargetCourseCode ? `${r.TargetCourseCode} — ${r.TargetCourseName}` : t('academic.creditTransfer.directCredit')}
                  </div>
                  <div className="small" style={{ color: 'var(--sis-primary)' }}>{t('academic.creditTransfer.creditsGranted', { count: r.EquivalentCredits })}</div>
                </div>
              </>
            )}
          </div>
          {r.Status === 'Rejected' && r.RejectionReason && (
            <div className="text-danger small mt-2">{r.RejectionReason}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function MyRequestsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { data: requests = [], isLoading, refetch } = useQuery({
    queryKey: ['xfer-my-requests'],
    queryFn: async () => (await api.get('/credit-transfer/my/requests')).data?.data ?? [],
  });

  return (
    <div>
      <SubmitRequestForm onCreated={refetch} />
      {isLoading && <div className="text-muted text-center py-4">{t('common.loading')}</div>}
      {!isLoading && requests.length === 0 && <div className="text-muted text-center py-4">{t('academic.creditTransfer.noRequestsYet')}</div>}
      <div className="row g-3">
        {requests.map((r) => <RequestCard key={r.RequestId} r={r} />)}
      </div>
    </div>
  );
}

/* -------------------------------- Staff view -------------------------------- */

function ReviewQueueTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canApprove = hasPermission('CREDIT_TRANSFER', 'APPROVE');
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  // RPT-F-04: a dashboard KPI-card drill-down link
  // (/academic/credit-transfer?status=Submitted) pre-seeds this filter.
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') ?? '');
  const [decideModal, setDecideModal] = useState(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['xfer-queue', page, size, statusFilter],
    queryFn: async () => (await api.get('/credit-transfer/requests', { params: { page, size, status: statusFilter || undefined } })).data,
  });

  const columns = [
    { key: 'RequestNumber', label: t('academic.creditTransfer.number') },
    { key: 'StudentNumber', label: t('academic.creditTransfer.studentNumber') },
    { key: 'StudentName', label: t('academic.creditTransfer.name') },
    { key: 'SourceCourseCode', label: t('academic.creditTransfer.sourceCourse') },
    { key: 'SourceCredits', label: t('academic.creditTransfer.credits') },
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
      <div className="d-flex justify-content-end mb-3">
        <select className="form-select form-select-sm" style={{ width: 160 }} value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">{t('academic.creditTransfer.allStatuses')}</option>
          {['Submitted', 'UnderReview', 'Approved', 'Rejected'].map((s) => <option key={s} value={s}>{t(`common.status.${s}`, s)}</option>)}
        </select>
      </div>

      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="RequestId"
        onPageChange={setPage}
        onSizeChange={setSize}
        actions={canApprove ? [{ label: t('academic.creditTransfer.review'), onClick: (row) => setDecideModal(row) }] : []}
      />

      {decideModal && (
        <DecideModal
          request={decideModal}
          onClose={() => setDecideModal(null)}
          onDecided={() => queryClient.invalidateQueries({ queryKey: ['xfer-queue'] })}
        />
      )}
    </div>
  );
}

function DecideModal({ request, onClose, onDecided }) {
  const { t } = useTranslation();
  const api = useApi();
  const [equivalentCredits, setEquivalentCredits] = useState(String(request.SourceCredits ?? ''));
  const [targetCourseId, setTargetCourseId] = useState(request.TargetCourseId ? String(request.TargetCourseId) : '');
  const { options: courses } = useMasterOptions('/masters/courses?size=200');
  const [rejectionReason, setRejectionReason] = useState('');

  const decide = useMutation({
    mutationFn: async (status) => (await api.post(`/credit-transfer/requests/${request.RequestId}/decide`, {
      status,
      equivalentCredits: status === 'Approved' ? Number(equivalentCredits) : null,
      targetCourseId: targetCourseId ? Number(targetCourseId) : null,
      rejectionReason: status === 'Rejected' ? rejectionReason : null,
    })).data?.data,
    onSuccess: () => {
      onDecided();
      onClose();
      Swal.fire({ icon: 'success', title: t('academic.creditTransfer.requestUpdated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.creditTransfer.couldNotUpdate'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={t('academic.creditTransfer.reviewTitle', { number: request.RequestNumber })}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-outline-danger" disabled={!rejectionReason || decide.isPending} onClick={() => decide.mutate('Rejected')}>{t('academic.creditTransfer.reject')}</button>
        <button type="button" className="btn btn-primary" disabled={!equivalentCredits || decide.isPending} onClick={() => decide.mutate('Approved')}>{t('academic.creditTransfer.approve')}</button>
      </>}
    >
      <div className="mb-3 p-2 rounded" style={{ background: 'var(--sis-bg)' }}>
        <div className="fw-semibold small">{request.SourceCourseCode} — {request.SourceCourseName}</div>
        <div className="text-muted small">{request.SourceInstitution} · {request.SourceCredits} cr{request.SourceGrade ? ` · ${t('academic.creditTransfer.gradeSuffix', { grade: request.SourceGrade })}` : ''}</div>
        {request.Notes && <div className="small mt-1">{request.Notes}</div>}
      </div>
      <div className="row g-2">
        <div className="col-6">
          <label className="form-label small">{t('academic.creditTransfer.equivalentCreditsLabel')}</label>
          <input type="number" step="0.5" className="form-control form-control-sm" value={equivalentCredits} onChange={(e) => setEquivalentCredits(e.target.value)} />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('academic.creditTransfer.targetCourseOptional')}</label>
          <select className="form-select form-select-sm" value={targetCourseId} onChange={(e) => setTargetCourseId(e.target.value)}>
            <option value="">{t('academic.creditTransfer.selectDash')}</option>
            {courses.map((c) => <option key={c.CourseId} value={c.CourseId}>{c.CourseCode} — {c.CourseName}</option>)}
          </select>
        </div>
        <div className="col-12">
          <label className="form-label small">{t('academic.creditTransfer.rejectionReasonLabel')}</label>
          <textarea className="form-control form-control-sm" rows={2} value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function CreditTransferPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isStudent = user?.userType === 'Student';

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <ArrowLeftRight size={22} /> {t('academic.creditTransfer.title')}
        </h4>
      </div>

      {isStudent ? <MyRequestsTab /> : <ReviewQueueTab />}
    </div>
  );
}
