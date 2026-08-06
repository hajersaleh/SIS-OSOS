/**
 * ApplicationsPage — admission applications work queue (PRD Phase 4).
 * Server-paginated register with status/search filters, a New Application
 * intake form (applicant + academics + ranked choices + funding declaration),
 * and per-row Submit / Open actions.
 */

import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Plus, Search, Eye, Send, ArrowUpCircle, CheckCircle2, XCircle, GitMerge, Ban } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import DataTable from '../../components/common/DataTable';
import FilterBar from '../../components/common/FilterBar';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import EligibilityBadge from './EligibilityBadge';

const STATUSES = ['Draft', 'Submitted', 'UnderReview', 'Approved', 'Rejected', 'Waitlisted', 'Cancelled', 'Enrolled'];
const ADMISSION_TYPES = ['Regular', 'Transfer', 'International', 'Readmission'];
const COVERAGE_TYPES = ['Full', 'Percent', 'Amount'];

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => `${d.field ? `${d.field}: ` : ''}${d.message}`).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

/** Options loader for the intake form selects. */
function useOptions(endpoint, enabled = true) {
  const api = useApi();
  const { data } = useQuery({
    queryKey: ['options', endpoint],
    queryFn: async () => (await api.get(endpoint)).data?.data ?? [],
    enabled,
    staleTime: 60_000,
  });
  return data ?? [];
}

function NewApplicationModal({ onClose, onCreated }) {
  const { t } = useTranslation();
  const api = useApi();
  const [f, setF] = useState({ admissionType: 'Regular', sponsored: false, coverageType: 'Percent' });
  const [saving, setSaving] = useState(false);

  const nationalities = useOptions('/masters/lookups/nationalities?size=200');
  const countries = useOptions('/masters/lookups/countries?size=200');
  const campuses = useOptions('/masters/campuses?size=200');
  const years = useOptions('/masters/academic-years');
  const semesters = useOptions('/masters/semesters');
  const programs = useOptions('/masters/programs?size=200');

  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e }));

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    const choices = [f.program1, f.program2, f.program3]
      .filter(Boolean)
      .map((programId) => ({ programId: Number(programId) }));
    const body = {
      applicant: {
        firstName: f.firstName, lastName: f.lastName, email: f.email, phone: f.phone,
        dateOfBirth: f.dateOfBirth, gender: f.gender,
        nationalityId: Number(f.nationalityId), countryId: Number(f.countryId),
        nationalId: f.nationalId || null,
      },
      academicYearId: Number(f.academicYearId),
      semesterId: f.semesterId ? Number(f.semesterId) : null,
      campusId: Number(f.campusId),
      admissionType: f.admissionType,
      choices,
      sponsorship: f.sponsored
        ? {
            sponsorName: f.sponsorName || null,
            coverageType: f.coverageType,
            coveragePercent: f.coverageType === 'Percent' ? Number(f.coveragePercent) : null,
            coverageAmount: f.coverageType === 'Amount' ? Number(f.coverageAmount) : null,
          }
        : null,
    };
    try {
      const res = (await api.post('/admissions/applications', body)).data?.data;
      onCreated(res);
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('admissions.createFailed'), text: errText(err, t) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={t('admissions.newApplicationTitle')} size="xl" onClose={onClose}>
      <form onSubmit={submit}>
        <h6 className="text-muted text-uppercase small">{t('admissions.applicant')}</h6>
        <div className="row g-3 mb-4">
          <div className="col-md-3"><label className="form-label">{t('admissions.firstNameRequired')}</label><input className="form-control" required value={f.firstName ?? ''} onChange={set('firstName')} /></div>
          <div className="col-md-3"><label className="form-label">{t('admissions.lastNameRequired')}</label><input className="form-control" required value={f.lastName ?? ''} onChange={set('lastName')} /></div>
          <div className="col-md-3"><label className="form-label">{t('admissions.emailRequired')}</label><input type="email" className="form-control" required value={f.email ?? ''} onChange={set('email')} /></div>
          <div className="col-md-3"><label className="form-label">{t('admissions.phoneRequired')}</label><input className="form-control" required value={f.phone ?? ''} onChange={set('phone')} /></div>
          <div className="col-md-3"><label className="form-label">{t('admissions.dateOfBirthRequired')}</label><input type="date" className="form-control" required value={f.dateOfBirth ?? ''} onChange={set('dateOfBirth')} /></div>
          <div className="col-md-3">
            <label className="form-label">{t('admissions.genderRequired')}</label>
            <select className="form-select" required value={f.gender ?? ''} onChange={set('gender')}>
              <option value="">{t('admissions.select')}</option><option value="Male">{t('admissions.male')}</option><option value="Female">{t('admissions.female')}</option>
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">{t('admissions.nationalityRequired')}</label>
            <select className="form-select" required value={f.nationalityId ?? ''} onChange={set('nationalityId')}>
              <option value="">{t('admissions.select')}</option>
              {nationalities.map((n) => <option key={n.NationalityId} value={n.NationalityId}>{n.NationalityName}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">{t('admissions.countryRequired')}</label>
            <select className="form-select" required value={f.countryId ?? ''} onChange={set('countryId')}>
              <option value="">{t('admissions.select')}</option>
              {countries.map((c) => <option key={c.CountryId} value={c.CountryId}>{c.CountryName}</option>)}
            </select>
          </div>
          <div className="col-md-3"><label className="form-label">{t('admissions.nationalId')}</label><input className="form-control" value={f.nationalId ?? ''} onChange={set('nationalId')} /></div>
        </div>

        <h6 className="text-muted text-uppercase small">{t('admissions.intakeAndChoices')}</h6>
        <div className="row g-3 mb-4">
          <div className="col-md-3">
            <label className="form-label">{t('admissions.academicYearRequired')}</label>
            <select className="form-select" required value={f.academicYearId ?? ''} onChange={set('academicYearId')}>
              <option value="">{t('admissions.select')}</option>
              {years.map((y) => <option key={y.AcademicYearId} value={y.AcademicYearId}>{y.YearName}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">{t('admissions.semester')}</label>
            <select className="form-select" value={f.semesterId ?? ''} onChange={set('semesterId')}>
              <option value="">{t('admissions.select')}</option>
              {semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterName}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">{t('admissions.campusRequired')}</label>
            <select className="form-select" required value={f.campusId ?? ''} onChange={set('campusId')}>
              <option value="">{t('admissions.select')}</option>
              {campuses.map((c) => <option key={c.CampusId} value={c.CampusId}>{c.CampusName}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">{t('admissions.admissionTypeRequired')}</label>
            <select className="form-select" required value={f.admissionType} onChange={set('admissionType')}>
              {ADMISSION_TYPES.map((type) => <option key={type} value={type}>{t(`admissions.admissionTypes.${type}`)}</option>)}
            </select>
          </div>
          {[1, 2, 3].map((n) => (
            <div className="col-md-4" key={n}>
              <label className="form-label">{n === 1 ? t('admissions.firstChoiceProgramRequired') : t('admissions.choiceN', { n })}</label>
              <select className="form-select" required={n === 1} value={f[`program${n}`] ?? ''} onChange={set(`program${n}`)}>
                <option value="">{t('admissions.select')}</option>
                {programs.map((p) => <option key={p.ProgramId} value={p.ProgramId}>{p.ProgramCode} — {p.ProgramName}</option>)}
              </select>
            </div>
          ))}
        </div>

        <h6 className="text-muted text-uppercase small">{t('admissions.funding')}</h6>
        <div className="row g-3">
          <div className="col-md-3">
            <div className="form-check mt-2">
              <input type="checkbox" className="form-check-input" id="sponsored" checked={f.sponsored} onChange={set('sponsored')} />
              <label className="form-check-label" htmlFor="sponsored">{t('admissions.sponsoredApplicant')}</label>
            </div>
          </div>
          {f.sponsored && (
            <>
              <div className="col-md-3"><label className="form-label">{t('admissions.sponsorName')}</label><input className="form-control" value={f.sponsorName ?? ''} onChange={set('sponsorName')} /></div>
              <div className="col-md-3">
                <label className="form-label">{t('admissions.coverageRequired')}</label>
                <select className="form-select" value={f.coverageType} onChange={set('coverageType')}>
                  {COVERAGE_TYPES.map((type) => <option key={type} value={type}>{t(`admissions.coverageTypes.${type}`)}</option>)}
                </select>
              </div>
              {f.coverageType === 'Percent' && (
                <div className="col-md-3"><label className="form-label">{t('admissions.percentRangeRequired')}</label><input type="number" min={1} max={99} className="form-control" required value={f.coveragePercent ?? ''} onChange={set('coveragePercent')} /></div>
              )}
              {f.coverageType === 'Amount' && (
                <div className="col-md-3"><label className="form-label">{t('admissions.amountRequired')}</label><input type="number" min={1} className="form-control" required value={f.coverageAmount ?? ''} onChange={set('coverageAmount')} /></div>
              )}
            </>
          )}
        </div>

        <div className="d-flex justify-content-end gap-2 mt-4">
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('admissions.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('admissions.creating') : t('admissions.createDraft')}</button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * WaitlistTab — per-program FIFO waitlist register (PRD ADM-F-12). Pick a
 * program (required — positions are scoped per program + intake), optionally
 * narrow to an academic year, promote from the queue.
 */
function WaitlistTab() {
  const { t } = useTranslation();
  const api = useApi();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const [programId, setProgramId] = useState('');
  const [yearId, setYearId] = useState('');
  const programs = useOptions('/masters/programs?size=200');
  const years = useOptions('/masters/academic-years');

  const { data: rows = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admissions-waitlist', programId, yearId],
    queryFn: async () => {
      const params = { programId };
      if (yearId) params.academicYearId = yearId;
      return (await api.get('/admissions/waitlist', { params })).data?.data ?? [];
    },
    enabled: Boolean(programId),
  });

  const promote = useMutation({
    mutationFn: async (id) => (await api.post(`/admissions/applications/${id}/waitlist/promote`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admissions-waitlist'] });
      queryClient.invalidateQueries({ queryKey: ['admissions-applications'] });
      Swal.fire({ icon: 'success', title: t('admissions.waitlist.promoted'), timer: 1600, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admissions.actionFailed'), text: errText(err, t) }),
  });

  const columns = [
    { key: 'WaitlistPosition', label: t('admissions.waitlist.position'), render: (r) => <span className="badge text-bg-secondary">#{r.WaitlistPosition}</span> },
    { key: 'ApplicationNumber', label: t('admissions.applicationNumber') },
    { key: 'FullName', label: t('admissions.applicant') },
    { key: 'ProgramName', label: t('admissions.waitlist.program'), render: (r) => `${r.ProgramCode} — ${r.ProgramName}` },
    { key: 'EligibilityStatus', label: t('admissions.evaluation.eligibility'), render: (r) => <EligibilityBadge status={r.EligibilityStatus} /> },
    { key: 'WaitlistedDate', label: t('admissions.waitlist.since'), render: (r) => String(r.WaitlistedDate ?? '').slice(0, 10) || '—' },
  ];

  const actions = [
    { icon: <Eye size={14} />, label: t('admissions.open'), onClick: (row) => navigate(`/admissions/applications/${row.ApplicationId}`) },
  ];
  if (hasPermission('APPLICATIONS', 'APPROVE')) {
    actions.push({
      icon: <ArrowUpCircle size={14} />,
      label: t('admissions.waitlist.promote'),
      onClick: async (row) => {
        const c = await Swal.fire({
          icon: 'question',
          title: t('admissions.waitlist.promoteConfirmTitle', { number: row.ApplicationNumber }),
          text: t('admissions.waitlist.promoteConfirmText'),
          showCancelButton: true,
          confirmButtonText: t('admissions.waitlist.promote'),
        });
        if (c.isConfirmed) promote.mutate(row.ApplicationId);
      },
    });
  }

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
    <>
      <FilterBar>
        <div className="d-flex gap-2 flex-wrap">
          <select className="form-select form-select-sm" style={{ width: 280 }} value={programId} onChange={(e) => setProgramId(e.target.value)}>
            <option value="">{t('admissions.waitlist.selectProgram')}</option>
            {programs.map((p) => <option key={p.ProgramId} value={p.ProgramId}>{p.ProgramCode} — {p.ProgramName}</option>)}
          </select>
          <select className="form-select form-select-sm" style={{ width: 180 }} value={yearId} onChange={(e) => setYearId(e.target.value)}>
            <option value="">{t('admissions.waitlist.allYears')}</option>
            {years.map((y) => <option key={y.AcademicYearId} value={y.AcademicYearId}>{y.YearName}</option>)}
          </select>
        </div>
      </FilterBar>

      {!programId ? (
        <div className="card shadow-sm"><div className="card-body text-center text-muted py-5">{t('admissions.waitlist.selectProgramHint')}</div></div>
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          loading={isLoading}
          total={rows.length}
          page={1}
          size={Math.max(rows.length, 10)}
          rowKey="ApplicationId"
          actions={actions}
        />
      )}
    </>
  );
}

/**
 * DuplicatesTab — merge queue for applicants auto-flagged (W7-3) when a new
 * applicant shares a NationalId/PassportNumber with an existing one.
 */
function DuplicatesTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canResolve = hasPermission('APPLICATIONS', 'APPROVE');
  const [statusFilter, setStatusFilter] = useState('Pending');
  const [mergeCandidate, setMergeCandidate] = useState(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admissions-duplicates', statusFilter],
    queryFn: async () => (await api.get('/admissions/duplicates', { params: statusFilter ? { status: statusFilter } : {} })).data,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['admissions-duplicates'] });

  const dismiss = useMutation({
    mutationFn: async ({ id, notes }) => (await api.post(`/admissions/duplicates/${id}/dismiss`, { notes: notes || null })).data?.data,
    onSuccess: () => {
      invalidate();
      Swal.fire({ icon: 'success', title: t('admissions.duplicates.dismissed'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admissions.duplicates.dismissFailed'), text: errText(err, t) }),
  });

  const merge = useMutation({
    mutationFn: async ({ id, keepApplicantId, notes }) =>
      (await api.post(`/admissions/duplicates/${id}/merge`, { keepApplicantId, notes: notes || null })).data?.data,
    onSuccess: () => {
      invalidate();
      setMergeCandidate(null);
      Swal.fire({ icon: 'success', title: t('admissions.duplicates.merged'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admissions.duplicates.mergeFailed'), text: errText(err, t) }),
  });

  async function onDismiss(row) {
    const { value: notes, isConfirmed } = await Swal.fire({
      icon: 'question',
      title: t('admissions.duplicates.dismiss'),
      input: 'text',
      inputLabel: t('admissions.duplicates.dismissPromptLabel'),
      inputPlaceholder: t('admissions.duplicates.dismissPromptPlaceholder'),
      showCancelButton: true,
      confirmButtonText: t('admissions.duplicates.dismiss'),
    });
    if (isConfirmed) dismiss.mutate({ id: row.CandidateId, notes });
  }

  const columns = [
    {
      key: 'ApplicantA', label: t('admissions.duplicates.applicantA'),
      render: (r) => <div className="small"><strong>{r.ApplicantName}</strong><div className="text-muted">{r.ApplicantEmail}</div></div>,
    },
    {
      key: 'ApplicantB', label: t('admissions.duplicates.applicantB'),
      render: (r) => <div className="small"><strong>{r.MatchedApplicantName}</strong><div className="text-muted">{r.MatchedApplicantEmail}</div></div>,
    },
    {
      key: 'MatchReason', label: t('admissions.duplicates.matchReason'),
      render: (r) => t(`admissions.duplicates.matchReasons.${r.MatchReason}`, r.MatchReason),
    },
    { key: 'DetectedDate', label: t('admissions.duplicates.detected'), render: (r) => String(r.DetectedDate ?? '').slice(0, 10) || '—' },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
  ];

  const actions = canResolve && statusFilter === 'Pending' ? [
    { icon: <GitMerge size={14} />, label: t('admissions.duplicates.merge'), onClick: (row) => setMergeCandidate(row) },
    { icon: <Ban size={14} />, label: t('admissions.duplicates.dismiss'), onClick: onDismiss },
  ] : [];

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
    <>
      <FilterBar>
        <select className="form-select form-select-sm" style={{ width: 180 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">{t('admissions.allStatuses')}</option>
          {['Pending', 'Merged', 'Dismissed'].map((s) => <option key={s} value={s}>{t(`admissions.duplicates.statusFilter.${s}`)}</option>)}
        </select>
      </FilterBar>

      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.data?.length ?? 0}
        page={1}
        size={Math.max(data?.data?.length ?? 0, 10)}
        rowKey="CandidateId"
        actions={actions}
      />

      {mergeCandidate && (
        <Modal
          title={t('admissions.duplicates.mergeTitle')}
          onClose={() => setMergeCandidate(null)}
        >
          <p className="small text-muted">{t('admissions.duplicates.mergeHint')}</p>
          <div className="row g-2 mb-3">
            {[
              { id: mergeCandidate.ApplicantId, name: mergeCandidate.ApplicantName, email: mergeCandidate.ApplicantEmail },
              { id: mergeCandidate.MatchedApplicantId, name: mergeCandidate.MatchedApplicantName, email: mergeCandidate.MatchedApplicantEmail },
            ].map((applicant) => (
              <div className="col-6" key={applicant.id}>
                <div className="card h-100">
                  <div className="card-body">
                    <div className="fw-semibold small">{applicant.name}</div>
                    <div className="text-muted small mb-3">{applicant.email}</div>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary w-100"
                      disabled={merge.isPending}
                      onClick={() => merge.mutate({ id: mergeCandidate.CandidateId, keepApplicantId: applicant.id })}
                    >
                      {t('admissions.duplicates.keepThisOne')}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

export default function ApplicationsPage() {
  const { t } = useTranslation();
  const api = useApi();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();

  const [tab, setTab] = useState('applications');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  // RPT-F-04: a dashboard KPI-card drill-down link (e.g.
  // /admissions/applications?status=Submitted) pre-seeds this filter.
  const [status, setStatus] = useState(searchParams.get('status') ?? '');
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedRows, setSelectedRows] = useState([]);

  const params = useMemo(() => {
    const p = { page, size };
    if (status) p.status = status;
    if (search) p.search = search;
    return p;
  }, [page, size, status, search]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admissions-applications', params],
    queryFn: async () => (await api.get('/admissions/applications', { params })).data,
    placeholderData: keepPreviousData,
  });

  const submitApp = useMutation({
    mutationFn: async (id) => (await api.post(`/admissions/applications/${id}/submit`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admissions-applications'] });
      Swal.fire({ icon: 'success', title: t('admissions.submittedForReview'), timer: 1600, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admissions.submitFailed'), text: errText(err, t) }),
  });

  const bulkDecision = useMutation({
    mutationFn: async ({ action, comment }) =>
      (await api.post('/admissions/applications/bulk-decision', {
        applicationIds: selectedRows.map((r) => r.ApplicationId),
        action,
        comment: comment || null,
      })).data?.data,
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['admissions-applications'] });
      setSelectedRows([]);
      const failedList = result.results.filter((r) => !r.success);
      Swal.fire({
        icon: result.summary.failed === 0 ? 'success' : 'warning',
        title: t('admissions.bulk.resultTitle'),
        html:
          `<div>${t('admissions.bulk.resultSummary', result.summary)}</div>` +
          (failedList.length
            ? `<div class="text-start small mt-2"><strong>${t('admissions.bulk.failedItemsHeading')}</strong><ul class="mb-0">` +
              failedList.map((r) => `<li>${r.applicationNumber ?? r.applicationId}: ${r.error}</li>`).join('') +
              '</ul></div>'
            : ''),
      });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admissions.actionFailed'), text: errText(err, t) }),
  });

  async function bulkApprove() {
    const c = await Swal.fire({
      icon: 'question',
      title: t('admissions.bulk.approveConfirmTitle', { count: selectedRows.length }),
      text: t('admissions.bulk.approveConfirmText'),
      showCancelButton: true,
      confirmButtonText: t('admissions.bulk.approve'),
    });
    if (c.isConfirmed) bulkDecision.mutate({ action: 'Approve' });
  }

  async function bulkReject() {
    const { value: comment, isConfirmed } = await Swal.fire({
      icon: 'question',
      title: t('admissions.bulk.rejectConfirmTitle', { count: selectedRows.length }),
      input: 'text',
      inputLabel: t('admissions.bulk.rejectPromptLabel'),
      inputPlaceholder: t('admissions.bulk.rejectPromptPlaceholder'),
      inputValidator: (v) => (!v?.trim() ? t('admissions.bulk.rejectPromptLabel') : undefined),
      showCancelButton: true,
      confirmButtonText: t('admissions.bulk.reject'),
    });
    if (isConfirmed) bulkDecision.mutate({ action: 'Reject', comment });
  }

  const columns = [
    { key: 'ApplicationNumber', label: t('admissions.applicationNumber') },
    { key: 'FullName', label: t('admissions.applicant') },
    { key: 'FirstChoiceProgram', label: t('admissions.firstChoice') },
    { key: 'AdmissionType', label: t('admissions.type'), render: (r) => t(`admissions.admissionTypes.${r.AdmissionType}`, r.AdmissionType) },
    { key: 'HasSponsorship', label: t('admissions.funding'), render: (r) => (r.HasSponsorship ? t('admissions.sponsored') : t('admissions.selfFunded')) },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
    { key: 'ApplicationDate', label: t('admissions.applied'), render: (r) => String(r.ApplicationDate).slice(0, 10) },
  ];

  const actions = [
    { icon: <Eye size={14} />, label: t('admissions.open'), onClick: (row) => navigate(`/admissions/applications/${row.ApplicationId}`) },
  ];
  if (hasPermission('APPLICATIONS', 'UPDATE')) {
    actions.push({
      icon: <Send size={14} />,
      label: t('admissions.submitForReview'),
      onClick: async (row) => {
        if (row.Status !== 'Draft') {
          return Swal.fire({ icon: 'info', title: t('admissions.applicationStatusInfo', { status: t(`common.status.${row.Status}`, row.Status) }), text: t('admissions.onlyDraftCanSubmit') });
        }
        const c = await Swal.fire({ icon: 'question', title: t('admissions.submitConfirmTitle', { number: row.ApplicationNumber }), text: t('admissions.submitConfirmText'), showCancelButton: true, confirmButtonText: t('admissions.submit') });
        if (c.isConfirmed) submitApp.mutate(row.ApplicationId);
      },
    });
  }

  return (
    <div className="container-fluid py-3">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h4 className="mb-0">{t('admissions.applicationsTitle')}</h4>
        {hasPermission('APPLICATIONS', 'CREATE') && (
          <button className="btn btn-primary d-flex align-items-center gap-1" onClick={() => setCreateOpen(true)}>
            <Plus size={16} /> {t('admissions.newApplication')}
          </button>
        )}
      </div>

      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'applications' ? 'active' : ''}`} onClick={() => setTab('applications')}>
            {t('admissions.applicationsTab')}
          </button>
        </li>
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'waitlist' ? 'active' : ''}`} onClick={() => setTab('waitlist')}>
            {t('admissions.waitlist.tab')}
          </button>
        </li>
        {hasPermission('APPLICATIONS', 'READ') && (
          <li className="nav-item">
            <button type="button" className={`nav-link ${tab === 'duplicates' ? 'active' : ''}`} onClick={() => setTab('duplicates')}>
              {t('admissions.duplicates.tab')}
            </button>
          </li>
        )}
      </ul>

      {tab === 'waitlist' && <WaitlistTab />}
      {tab === 'duplicates' && <DuplicatesTab />}

      {tab === 'applications' && (
        isError ? (
          <div className="alert alert-danger m-3" role="alert">
            {t('common.failedToLoad')}: {error?.message ?? t('common.requestFailed')}
            <button className="btn btn-sm btn-outline-danger ms-3" onClick={() => refetch()}>
              {t('common.retry')}
            </button>
          </div>
        ) : (
        <>
          <FilterBar>
            <form className="d-flex gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(searchDraft.trim()); }}>
              <div className="input-group input-group-sm" style={{ width: 300 }}>
                <span className="input-group-text"><Search size={14} /></span>
                <input className="form-control" placeholder={t('admissions.searchPlaceholder')} value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} />
              </div>
              <select className="form-select form-select-sm" style={{ width: 160 }} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                <option value="">{t('admissions.allStatuses')}</option>
                {STATUSES.map((s) => <option key={s} value={s}>{t(`common.status.${s}`, s)}</option>)}
              </select>
              <button type="submit" className="btn btn-sm btn-outline-secondary">{t('admissions.search')}</button>
            </form>
          </FilterBar>

          {hasPermission('APPLICATIONS', 'APPROVE') && selectedRows.length > 0 && (
            <div className="alert alert-light border d-flex align-items-center justify-content-between flex-wrap gap-2 py-2 px-3 mb-3">
              <span className="small fw-semibold">{t('admissions.bulk.selectedCount', { count: selectedRows.length })}</span>
              <div className="d-flex gap-2">
                <button type="button" className="btn btn-sm btn-success d-flex align-items-center gap-1" disabled={bulkDecision.isPending} onClick={bulkApprove}>
                  <CheckCircle2 size={14} /> {t('admissions.bulk.approve')}
                </button>
                <button type="button" className="btn btn-sm btn-outline-danger d-flex align-items-center gap-1" disabled={bulkDecision.isPending} onClick={bulkReject}>
                  <XCircle size={14} /> {t('admissions.bulk.reject')}
                </button>
              </div>
            </div>
          )}

          <DataTable
            columns={columns}
            rows={data?.data ?? []}
            loading={isLoading}
            total={data?.meta?.total ?? 0}
            page={page}
            size={size}
            rowKey="ApplicationId"
            onPageChange={setPage}
            onSizeChange={(s) => { setSize(s); setPage(1); }}
            actions={actions}
            selectable={hasPermission('APPLICATIONS', 'APPROVE')}
            onSelectionChange={setSelectedRows}
          />
        </>
        )
      )}

      {createOpen && (
        <NewApplicationModal
          onClose={() => setCreateOpen(false)}
          onCreated={(app) => {
            setCreateOpen(false);
            queryClient.invalidateQueries({ queryKey: ['admissions-applications'] });
            Swal.fire({ icon: 'success', title: t('admissions.applicationCreatedTitle', { number: app.ApplicationNumber }), text: t('admissions.applicationCreatedText'), timer: 2500, showConfirmButton: false });
            navigate(`/admissions/applications/${app.ApplicationId}`);
          }}
        />
      )}
    </div>
  );
}
