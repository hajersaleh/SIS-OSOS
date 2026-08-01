/**
 * ScholarshipPage — Phase 15 Scholarship Management UI.
 *
 * Staff (SCHOLARSHIP.*): manage the scholarship catalog, check a student's
 *   eligibility, award/terminate.
 * Student (SCHOLARSHIP.READ): view own awards.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Medal, Plus } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useMasterOptions from '../../hooks/useMasterOptions';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import StudentPicker from '../../components/common/StudentPicker';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

function coverageLabel(row, t) {
  if (row.CoverageType === 'Full') return t('finance.scholarship.fullCoverage');
  if (row.CoverageType === 'Percent') return `${row.CoveragePercent}%`;
  return `$${Number(row.CoverageAmount).toLocaleString()}`;
}

/* -------------------------------- Student view -------------------------------- */

function MyAwardsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { data: awards = [], isLoading } = useQuery({
    queryKey: ['schol-my-awards'],
    queryFn: async () => (await api.get('/scholarship/my/awards')).data?.data ?? [],
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  return (
    <div className="row g-3">
      {awards.length === 0 && <div className="text-muted text-center py-5">{t('finance.scholarship.noAwardsYet')}</div>}
      {awards.map((a) => (
        <div className="col-md-4" key={a.StudentScholarshipId}>
          <div className="card sis-card-hover h-100">
            <div className="card-body d-flex flex-column">
              <div className="d-flex justify-content-between align-items-start mb-3">
                <span className="sis-icon-badge" style={{ background: 'var(--sis-warning-soft)', color: 'var(--sis-warning)' }}>
                  <Medal size={20} />
                </span>
                <StatusBadge status={a.Status} />
              </div>
              <h6 className="card-title mb-1">{a.ScholarshipName}</h6>
              <div className="text-muted small mb-3">{a.SemesterName}</div>
              <div className="mt-auto pt-2 border-top">
                <div className="text-muted text-uppercase small" style={{ fontSize: '0.68rem', letterSpacing: '0.04em' }}>
                  {t('finance.scholarship.coverage')}
                </div>
                <div className="fs-5 fw-bold">{coverageLabel(a, t)}</div>
              </div>
              {a.Status === 'Terminated' && a.TerminationReason && (
                <div className="small text-danger bg-danger bg-opacity-10 rounded-2 px-2 py-1 mt-2">
                  {a.TerminationReason}
                </div>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------- Staff view -------------------------------- */

const COVERAGE_TYPES = ['Full', 'Percent', 'Amount'];
const FUNDING_SOURCES = ['Institutional', 'Government', 'Corporate', 'Endowment', 'Other'];

function CatalogTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [createModal, setCreateModal] = useState(false);
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState({
    scholarshipCode: '', scholarshipName: '', fundingSource: 'Institutional',
    coverageType: 'Percent', coveragePercent: '', coverageAmount: '', maxRecipients: '', minGPARequired: '',
  });

  const canManage = hasPermission('SCHOLARSHIP', 'CREATE');
  const canApprove = hasPermission('SCHOLARSHIP', 'APPROVE');

  const { data, isLoading } = useQuery({
    queryKey: ['schol-catalog', page, size],
    queryFn: async () => (await api.get('/scholarship/scholarships', { params: { page, size } })).data,
  });

  const create = useMutation({
    mutationFn: async () => (await api.post('/scholarship/scholarships', {
      ...form,
      coveragePercent: form.coveragePercent || null,
      coverageAmount: form.coverageAmount || null,
      maxRecipients: form.maxRecipients || null,
      minGPARequired: form.minGPARequired || null,
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['schol-catalog'] });
      setCreateModal(false);
      setForm({ scholarshipCode: '', scholarshipName: '', fundingSource: 'Institutional', coverageType: 'Percent', coveragePercent: '', coverageAmount: '', maxRecipients: '', minGPARequired: '' });
      Swal.fire({ icon: 'success', title: t('finance.scholarship.scholarshipCreated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.scholarship.couldNotCreate'), text: errText(err, t) }),
  });

  const columns = [
    { key: 'ScholarshipCode', label: t('finance.scholarship.code') },
    { key: 'ScholarshipName', label: t('finance.scholarship.name') },
    { key: 'FundingSource', label: t('finance.scholarship.source'), render: (r) => t(`finance.scholarship.fundingSources.${r.FundingSource}`, r.FundingSource) },
    { key: 'Coverage', label: t('finance.scholarship.coverage'), render: (r) => coverageLabel(r, t) },
    { key: 'ActiveAwardCount', label: t('finance.scholarship.awards'), render: (r) => `${r.ActiveAwardCount}${r.MaxRecipients ? ` / ${r.MaxRecipients}` : ''}` },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
  ];

  return (
    <div>
      {canManage && (
        <div className="d-flex justify-content-end mb-3">
          <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => setCreateModal(true)}>
            <Plus size={14} /> {t('finance.scholarship.newScholarship')}
          </button>
        </div>
      )}

      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="ScholarshipId"
        onPageChange={setPage}
        onSizeChange={setSize}
        actions={[{ label: t('finance.scholarship.manageAwards'), onClick: (row) => setDetail(row) }]}
      />

      {createModal && (
        <Modal
          title={t('finance.scholarship.newScholarshipTitle')}
          onClose={() => setCreateModal(false)}
          footer={<>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateModal(false)}>{t('finance.scholarship.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={!form.scholarshipCode || !form.scholarshipName || create.isPending} onClick={() => create.mutate()}>{t('finance.scholarship.create')}</button>
          </>}
        >
          <div className="row g-2">
            <div className="col-6"><label className="form-label">{t('finance.scholarship.code')}</label><input className="form-control" value={form.scholarshipCode} onChange={(e) => setForm({ ...form, scholarshipCode: e.target.value })} /></div>
            <div className="col-6">
              <label className="form-label">{t('finance.scholarship.fundingSource')}</label>
              <select className="form-select" value={form.fundingSource} onChange={(e) => setForm({ ...form, fundingSource: e.target.value })}>
                {FUNDING_SOURCES.map((f) => <option key={f} value={f}>{t(`finance.scholarship.fundingSources.${f}`)}</option>)}
              </select>
            </div>
            <div className="col-12"><label className="form-label">{t('finance.scholarship.name')}</label><input className="form-control" value={form.scholarshipName} onChange={(e) => setForm({ ...form, scholarshipName: e.target.value })} /></div>
            <div className="col-4">
              <label className="form-label">{t('finance.scholarship.coverageType')}</label>
              <select className="form-select" value={form.coverageType} onChange={(e) => setForm({ ...form, coverageType: e.target.value })}>
                {COVERAGE_TYPES.map((type) => <option key={type} value={type}>{t(`finance.scholarship.coverageTypes.${type}`)}</option>)}
              </select>
            </div>
            {form.coverageType === 'Percent' && (
              <div className="col-4"><label className="form-label">{t('finance.scholarship.coveragePercent')}</label><input type="number" className="form-control" value={form.coveragePercent} onChange={(e) => setForm({ ...form, coveragePercent: e.target.value })} /></div>
            )}
            {form.coverageType === 'Amount' && (
              <div className="col-4"><label className="form-label">{t('finance.scholarship.coverageAmount')}</label><input type="number" className="form-control" value={form.coverageAmount} onChange={(e) => setForm({ ...form, coverageAmount: e.target.value })} /></div>
            )}
            <div className="col-4"><label className="form-label">{t('finance.scholarship.maxRecipients')}</label><input type="number" className="form-control" value={form.maxRecipients} onChange={(e) => setForm({ ...form, maxRecipients: e.target.value })} /></div>
            <div className="col-4"><label className="form-label">{t('finance.scholarship.minGpa')}</label><input type="number" step="0.1" className="form-control" value={form.minGPARequired} onChange={(e) => setForm({ ...form, minGPARequired: e.target.value })} /></div>
          </div>
        </Modal>
      )}

      {detail && <AwardsModal scholarship={detail} canApprove={canApprove} onClose={() => setDetail(null)} />}
    </div>
  );
}

function AwardsModal({ scholarship, canApprove, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [awardForm, setAwardForm] = useState({ studentId: '', semesterId: '' });
  const [pickerResetKey, setPickerResetKey] = useState(0);
  const { options: semesters } = useMasterOptions('/masters/semesters');

  const { data: awards = [], isLoading } = useQuery({
    queryKey: ['schol-awards', scholarship.ScholarshipId],
    queryFn: async () => (await api.get(`/scholarship/scholarships/${scholarship.ScholarshipId}/awards`)).data?.data ?? [],
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['schol-awards', scholarship.ScholarshipId] });
    queryClient.invalidateQueries({ queryKey: ['schol-catalog'] });
  };

  const award = useMutation({
    mutationFn: async () => (await api.post('/scholarship/awards', {
      scholarshipId: scholarship.ScholarshipId,
      studentId: Number(awardForm.studentId),
      semesterId: Number(awardForm.semesterId),
    })).data?.data,
    onSuccess: () => {
      invalidate();
      setAwardForm({ studentId: '', semesterId: '' });
      setPickerResetKey((k) => k + 1);
      Swal.fire({ icon: 'success', title: t('finance.scholarship.awarded'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.scholarship.awardFailed'), text: errText(err, t) }),
  });

  const terminate = useMutation({
    mutationFn: async (id) => (await api.post(`/scholarship/awards/${id}/terminate`, { reason: 'Terminated by staff' })).data?.data,
    onSuccess: () => invalidate(),
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.scholarship.terminateFailed'), text: errText(err, t) }),
  });

  return (
    <Modal title={t('finance.scholarship.awardsTitle', { name: scholarship.ScholarshipName })} onClose={onClose} footer={<button type="button" className="btn btn-secondary" onClick={onClose}>{t('finance.scholarship.close')}</button>}>
      {canApprove && (
        <div className="row g-2 mb-3 align-items-end">
          <div className="col-5">
            <StudentPicker key={pickerResetKey} label={t('finance.scholarship.student')} onResolve={(studentId) => setAwardForm({ ...awardForm, studentId })} />
          </div>
          <div className="col-4">
            <label className="form-label small">{t('finance.scholarship.semester')}</label>
            <select className="form-select form-select-sm" value={awardForm.semesterId} onChange={(e) => setAwardForm({ ...awardForm, semesterId: e.target.value })}>
              <option value="">{t('finance.scholarship.selectDash')}</option>
              {semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterCode ?? s.SemesterName}</option>)}
            </select>
          </div>
          <div className="col-3"><button type="button" className="btn btn-sm btn-primary w-100" disabled={!awardForm.studentId || !awardForm.semesterId || award.isPending} onClick={() => award.mutate()}>{t('finance.scholarship.award')}</button></div>
        </div>
      )}
      <ul className="list-group list-group-flush">
        {isLoading && <li className="list-group-item text-muted">{t('common.loading')}</li>}
        {!isLoading && awards.length === 0 && <li className="list-group-item text-muted">{t('finance.scholarship.noAwardsFound')}</li>}
        {awards.map((a) => (
          <li key={a.StudentScholarshipId} className="list-group-item d-flex justify-content-between align-items-center">
            <span>{a.StudentNumber} — {a.FullName} <span className="text-muted small">({a.SemesterName})</span></span>
            <span className="d-flex align-items-center gap-2">
              <StatusBadge status={a.Status} />
              {canApprove && (a.Status === 'Awarded' || a.Status === 'Active') && (
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => terminate.mutate(a.StudentScholarshipId)}>{t('finance.scholarship.terminate')}</button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function ScholarshipPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isStudent = user?.userType === 'Student';

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <Medal size={22} /> {t('finance.scholarship.title')}
        </h4>
      </div>

      {isStudent ? <MyAwardsTab /> : <CatalogTab />}
    </div>
  );
}
