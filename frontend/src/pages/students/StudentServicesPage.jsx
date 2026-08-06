/**
 * StudentServicesPage — Student Services UI (PRD Phase 5 §12).
 *
 * Student (SERVICE_REQUEST.CREATE/READ): request an enrollment letter, GPA
 *   certificate, name-change, ID replacement, etc. from the ServiceType
 *   catalogue; fee-bearing types attach an invoice, paid through the
 *   existing Finance checkout — this page does not reinvent payment.
 * Staff (SERVICE_REQUEST.APPROVE): fulfillment queue — start processing,
 *   complete (attaches a document reference — no auto-generated PDF in this
 *   environment, see the PRD gap-analysis matrix), or cancel.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { FileText, Plus, Clock, CheckCircle2, XCircle } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

function fmtMoney(v) {
  return v == null ? '' : new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(Number(v));
}

/* -------------------------------- Student view -------------------------------- */

function SubmitRequestForm({ serviceTypes, onCreated }) {
  const { t } = useTranslation();
  const api = useApi();
  const [serviceTypeId, setServiceTypeId] = useState('');
  const [requiredDate, setRequiredDate] = useState('');
  const [notes, setNotes] = useState('');

  const selected = serviceTypes.find((s) => String(s.ServiceTypeId) === serviceTypeId);

  const submit = useMutation({
    mutationFn: async () => (await api.post('/service-requests/requests', {
      serviceTypeId: Number(serviceTypeId),
      requiredDate: requiredDate || null,
      notes: notes || null,
    })).data?.data,
    onSuccess: () => {
      setServiceTypeId(''); setRequiredDate(''); setNotes('');
      onCreated();
      Swal.fire({ icon: 'success', title: t('studentServices.requestSubmitted'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('studentServices.couldNotSubmit'), text: errText(err, t) }),
  });

  return (
    <div className="card shadow-sm mb-4">
      <div className="card-body">
        <h6 className="card-title mb-3">{t('studentServices.requestTitle')}</h6>
        <div className="row g-2">
          <div className="col-md-5">
            <label className="form-label small">{t('studentServices.serviceType')}</label>
            <select className="form-select form-select-sm" value={serviceTypeId} onChange={(e) => setServiceTypeId(e.target.value)}>
              <option value="">{t('studentServices.selectDash')}</option>
              {serviceTypes.map((s) => <option key={s.ServiceTypeId} value={s.ServiceTypeId}>{s.Name}{s.HasFee ? ` (${fmtMoney(s.Amount)})` : ''}</option>)}
            </select>
            {selected?.RequiredDocumentsNote && (
              <div className="form-text">{selected.RequiredDocumentsNote}</div>
            )}
          </div>
          <div className="col-md-3">
            <label className="form-label small">{t('studentServices.requiredDateOptional')}</label>
            <input type="date" className="form-control form-control-sm" value={requiredDate} onChange={(e) => setRequiredDate(e.target.value)} />
          </div>
          <div className="col-12">
            <label className="form-label small">{t('studentServices.notesOptional')}</label>
            <textarea className="form-control form-control-sm" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="col-12 text-end">
            <button type="button" className="btn btn-sm btn-primary" disabled={!serviceTypeId || submit.isPending} onClick={() => submit.mutate()}>
              <Plus size={14} className="me-1" /> {t('studentServices.submitRequest')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const STATUS_ICON = { Open: Clock, InProgress: Clock, Completed: CheckCircle2, Cancelled: XCircle };

function RequestCard({ r }) {
  const { t } = useTranslation();
  const Icon = STATUS_ICON[r.Status] ?? Clock;
  return (
    <div className="col-md-6">
      <div className="card shadow-sm h-100">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-start mb-2">
            <span className="text-muted small">{r.RequestNumber}</span>
            <StatusBadge status={r.Status} />
          </div>
          <div className="d-flex align-items-center gap-2">
            <Icon size={18} className="text-muted" />
            <div>
              <div className="fw-semibold small">{r.ServiceTypeName}</div>
              {r.HasFee && (
                <div className="text-muted small">
                  {fmtMoney(r.Amount)} · {t('studentServices.invoiceCol')} {r.InvoiceNumber} ({r.InvoiceStatus})
                </div>
              )}
            </div>
          </div>
          {r.Notes && <div className="small mt-2 text-muted">{r.Notes}</div>}
          {r.Status === 'Completed' && r.FulfilledDocumentRef && (
            <div className="small mt-2">
              <strong>{t('studentServices.fulfilledRef')}:</strong> {r.FulfilledDocumentRef}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MyRequestsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { data: serviceTypes = [] } = useQuery({
    queryKey: ['svcreq-types'],
    queryFn: async () => (await api.get('/service-requests/types')).data?.data ?? [],
  });
  const { data: requests = [], isLoading, refetch } = useQuery({
    queryKey: ['svcreq-my-requests'],
    queryFn: async () => (await api.get('/service-requests/my/requests')).data?.data ?? [],
  });

  return (
    <div>
      <SubmitRequestForm serviceTypes={serviceTypes} onCreated={refetch} />
      {isLoading && <div className="text-muted text-center py-4">{t('common.loading')}</div>}
      {!isLoading && requests.length === 0 && <div className="text-muted text-center py-4">{t('studentServices.noRequestsYet')}</div>}
      <div className="row g-3">
        {requests.map((r) => <RequestCard key={r.ServiceRequestId} r={r} />)}
      </div>
    </div>
  );
}

/* -------------------------------- Staff view -------------------------------- */

const STATUSES = ['Open', 'InProgress', 'Completed', 'Cancelled'];

function ReviewQueueTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission('SERVICE_REQUEST', 'APPROVE');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [statusFilter, setStatusFilter] = useState('');
  const [manageModal, setManageModal] = useState(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['svcreq-queue', page, size, statusFilter],
    queryFn: async () => (await api.get('/service-requests/requests', { params: { page, size, status: statusFilter || undefined } })).data,
  });

  const columns = [
    { key: 'RequestNumber', label: t('studentServices.number') },
    { key: 'StudentNumber', label: t('studentServices.studentNumber') },
    { key: 'StudentName', label: t('studentServices.name') },
    { key: 'ServiceTypeName', label: t('studentServices.serviceType') },
    { key: 'HasFee', label: t('studentServices.feeCol'), render: (r) => (r.HasFee ? `${fmtMoney(r.Amount)} (${r.InvoiceStatus})` : t('studentServices.noFee')) },
    { key: 'SLADueAt', label: t('studentServices.slaDueCol'), render: (r) => (r.SLADueAt ? new Date(r.SLADueAt).toLocaleDateString() : '') },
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
          <option value="">{t('studentServices.allStatuses')}</option>
          {STATUSES.map((s) => <option key={s} value={s}>{t(`common.status.${s}`, s)}</option>)}
        </select>
      </div>

      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="ServiceRequestId"
        onPageChange={setPage}
        onSizeChange={setSize}
        actions={canManage ? [{
          label: t('studentServices.manage'),
          onClick: (row) => {
            if (['Completed', 'Cancelled'].includes(row.Status)) {
              Swal.fire({ icon: 'info', title: t('studentServices.alreadyClosed') });
              return;
            }
            setManageModal(row);
          },
        }] : []}
      />

      {manageModal && (
        <ManageModal
          request={manageModal}
          onClose={() => setManageModal(null)}
          onUpdated={() => queryClient.invalidateQueries({ queryKey: ['svcreq-queue'] })}
        />
      )}
    </div>
  );
}

function ManageModal({ request, onClose, onUpdated }) {
  const { t } = useTranslation();
  const api = useApi();
  const [fulfilledDocumentRef, setFulfilledDocumentRef] = useState('');

  const paidBlock = request.HasFee && request.InvoiceStatus && request.InvoiceStatus !== 'Paid';

  const updateStatus = useMutation({
    mutationFn: async (status) => (await api.post(`/service-requests/requests/${request.ServiceRequestId}/status`, {
      status,
      fulfilledDocumentRef: status === 'Completed' ? fulfilledDocumentRef : null,
    })).data?.data,
    onSuccess: () => {
      onUpdated();
      onClose();
      Swal.fire({ icon: 'success', title: t('studentServices.requestUpdated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('studentServices.couldNotUpdate'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={t('studentServices.manageTitle', { number: request.RequestNumber })}
      onClose={onClose}
      footer={<>
        {request.Status === 'Open' && (
          <button type="button" className="btn btn-outline-secondary" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate('InProgress')}>
            {t('studentServices.startProcessing')}
          </button>
        )}
        <button type="button" className="btn btn-outline-danger" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate('Cancelled')}>
          {t('studentServices.cancel')}
        </button>
        <button type="button" className="btn btn-primary" disabled={!fulfilledDocumentRef || paidBlock || updateStatus.isPending} onClick={() => updateStatus.mutate('Completed')}>
          {t('studentServices.complete')}
        </button>
      </>}
    >
      <div className="mb-3 p-2 rounded" style={{ background: 'var(--sis-bg)' }}>
        <div className="fw-semibold small">{request.ServiceTypeName}</div>
        <div className="text-muted small">{request.StudentNumber} · {request.StudentName}</div>
        {request.Notes && <div className="small mt-1">{request.Notes}</div>}
      </div>
      {paidBlock && (
        <div className="alert alert-warning small py-2">{t('studentServices.invoiceNotPaid', { number: request.InvoiceNumber })}</div>
      )}
      <label className="form-label small">{t('studentServices.fulfilledRefLabel')}</label>
      <input
        className="form-control form-control-sm"
        placeholder={t('studentServices.fulfilledRefPlaceholder')}
        value={fulfilledDocumentRef}
        onChange={(e) => setFulfilledDocumentRef(e.target.value)}
      />
    </Modal>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function StudentServicesPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isStudent = user?.userType === 'Student';

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <FileText size={22} /> {t('studentServices.title')}
        </h4>
      </div>

      {isStudent ? <MyRequestsTab /> : <ReviewQueueTab />}
    </div>
  );
}
