/**
 * AcademicStructurePage — Phase 3 master-data console.
 * Tabs: Campuses · Faculties · Departments · Programs · Years & Semesters · Lookups.
 * CRUD tabs are CrudSection configs over /masters/*; Years & Semesters adds the
 * set-current / registration-window actions; Lookups edits generic lookup values.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Star, CalendarCheck, Plus, Trash2 } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import CrudSection from '../../components/common/CrudSection';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

const TABS = ['Campuses', 'Faculties', 'Departments', 'Staff', 'Programs', 'Majors', 'Admission Requirements', 'Years & Semesters', 'Lookups', 'Nationalities', 'Countries'];
const TAB_LABEL_KEYS = {
  Campuses: 'masters.tabs.campuses',
  Faculties: 'masters.tabs.faculties',
  Departments: 'masters.tabs.departments',
  Staff: 'masters.tabs.staff',
  Programs: 'masters.tabs.programs',
  Majors: 'masters.tabs.majors',
  'Admission Requirements': 'masters.tabs.admissionRequirements',
  'Years & Semesters': 'masters.tabs.yearsSemesters',
  Lookups: 'masters.tabs.lookups',
  Nationalities: 'masters.tabs.nationalities',
  Countries: 'masters.tabs.countries',
};

function activeBadge(row) {
  return <StatusBadge status={row.IsActive ? 'Active' : 'Inactive'} />;
}

/* ------------------------------ CRUD configs ----------------------------- */

function CampusesTab() {
  const { t } = useTranslation();
  return (
    <CrudSection
      title={t('masters.tabs.campuses')}
      endpoint="/masters/campuses"
      rowKey="CampusId"
      resource="CAMPUS"
      columns={[
        { key: 'CampusCode', label: t('masters.code') },
        { key: 'CampusName', label: t('masters.name') },
        { key: 'CityName', label: t('masters.city') },
        { key: 'Phone', label: t('masters.phone') },
        { key: 'IsDefault', label: t('masters.default'), render: (r) => (r.IsDefault ? t('masters.yes') : '—') },
        { key: 'IsActive', label: t('common.statusColumn'), render: activeBadge },
      ]}
      fields={[
        { name: 'campusCode', label: t('masters.campusCode'), required: true, createOnly: true },
        { name: 'campusName', label: t('masters.campusName'), required: true },
        { name: 'campusNameAr', label: t('masters.nameArabic') },
        { name: 'cityId', label: t('masters.city'), type: 'select', required: true, optionsEndpoint: '/masters/lookups/cities', optionValue: 'CityId', optionLabel: 'CityName' },
        { name: 'address', label: t('masters.address') },
        { name: 'phone', label: t('masters.phone') },
        { name: 'email', label: t('common.email'), type: 'email' },
      ]}
    />
  );
}

function FacultiesTab() {
  const { t } = useTranslation();
  return (
    <CrudSection
      title={t('masters.tabs.faculties')}
      endpoint="/masters/faculties"
      rowKey="FacultyId"
      resource="FACULTY"
      columns={[
        { key: 'FacultyCode', label: t('masters.code') },
        { key: 'FacultyName', label: t('masters.name') },
        { key: 'DeanName', label: t('masters.dean') },
        { key: 'DepartmentCount', label: t('masters.departmentsCount') },
        { key: 'IsActive', label: t('common.statusColumn'), render: activeBadge },
      ]}
      fields={[
        { name: 'facultyCode', label: t('masters.facultyCode'), required: true, createOnly: true },
        { name: 'facultyName', label: t('masters.facultyName'), required: true },
        { name: 'facultyNameAr', label: t('masters.nameArabic') },
        { name: 'deanName', label: t('masters.deanName') },
        { name: 'email', label: t('common.email'), type: 'email' },
      ]}
    />
  );
}

function DepartmentsTab() {
  const { t } = useTranslation();
  return (
    <CrudSection
      title={t('masters.tabs.departments')}
      endpoint="/masters/departments"
      rowKey="DepartmentId"
      resource="DEPARTMENT"
      columns={[
        { key: 'DepartmentCode', label: t('masters.code') },
        { key: 'DepartmentName', label: t('masters.name') },
        { key: 'FacultyName', label: t('masters.faculty') },
        { key: 'HeadName', label: t('masters.head') },
        { key: 'ProgramCount', label: t('masters.programsCount') },
        { key: 'IsActive', label: t('common.statusColumn'), render: activeBadge },
      ]}
      fields={[
        { name: 'facultyId', label: t('masters.faculty'), type: 'select', required: true, optionsEndpoint: '/masters/faculties?size=200', optionValue: 'FacultyId', optionLabel: 'FacultyName' },
        { name: 'departmentCode', label: t('masters.departmentCode'), required: true, createOnly: true },
        { name: 'departmentName', label: t('masters.departmentName'), required: true },
        { name: 'departmentNameAr', label: t('masters.nameArabic') },
        { name: 'headName', label: t('masters.headOfDepartment') },
        { name: 'email', label: t('common.email'), type: 'email' },
      ]}
    />
  );
}

function StaffTab() {
  const { t } = useTranslation();
  return (
    <CrudSection
      title={t('masters.tabs.staff')}
      endpoint="/masters/staff"
      rowKey="StaffId"
      resource="MASTERS"
      columns={[
        { key: 'StaffNumber', label: t('masters.staffNumber') },
        { key: 'FullName', label: t('masters.name') },
        { key: 'Email', label: t('common.email') },
        { key: 'DepartmentName', label: t('masters.department') },
        { key: 'StaffType', label: t('masters.staffType'), render: (r) => t(`masters.staffTypes.${r.StaffType}`, r.StaffType) },
        { key: 'IsLecturer', label: t('masters.isLecturer'), render: (r) => (r.IsLecturer ? <span className="badge text-bg-primary">{t('masters.lecturer')}</span> : '—') },
        { key: 'IsActive', label: t('common.statusColumn'), render: activeBadge },
      ]}
      fields={[
        { name: 'departmentId', label: t('masters.department'), type: 'select', required: true, optionsEndpoint: '/masters/departments?size=200', optionValue: 'DepartmentId', optionLabel: 'DepartmentName' },
        { name: 'firstName', label: t('masters.firstName'), required: true },
        { name: 'lastName', label: t('masters.lastName'), required: true },
        { name: 'email', label: t('common.email'), type: 'email', required: true },
        { name: 'phone', label: t('masters.phone') },
        {
          name: 'staffType', label: t('masters.staffType'), type: 'select', required: true,
          options: ['Academic', 'Administrative', 'Technical'].map((v) => ({ value: v, label: t(`masters.staffTypes.${v}`) })),
        },
        { name: 'isLecturer', label: t('masters.isLecturer'), type: 'checkbox', placeholder: t('masters.isLecturerHint') },
        { name: 'joinDate', label: t('masters.joinDate'), type: 'date', required: true },
      ]}
    />
  );
}

function ProgramsTab() {
  const { t } = useTranslation();
  return (
    <CrudSection
      title={t('masters.tabs.programs')}
      endpoint="/masters/programs"
      rowKey="ProgramId"
      resource="PROGRAM"
      columns={[
        { key: 'ProgramCode', label: t('masters.code') },
        { key: 'ProgramName', label: t('masters.name') },
        { key: 'ProgramType', label: t('masters.level') },
        { key: 'DepartmentName', label: t('masters.department') },
        { key: 'CreditHoursRequired', label: t('masters.credits') },
        { key: 'DurationYears', label: t('masters.years') },
        { key: 'IsActive', label: t('common.statusColumn'), render: activeBadge },
      ]}
      fields={[
        { name: 'programCode', label: t('masters.programCode'), required: true, createOnly: true },
        { name: 'programName', label: t('masters.programName'), required: true },
        { name: 'programNameAr', label: t('masters.nameArabic') },
        { name: 'facultyId', label: t('masters.faculty'), type: 'select', required: true, optionsEndpoint: '/masters/faculties?size=200', optionValue: 'FacultyId', optionLabel: 'FacultyName' },
        { name: 'departmentId', label: t('masters.department'), type: 'select', required: true, optionsEndpoint: '/masters/departments?size=200', optionValue: 'DepartmentId', optionLabel: 'DepartmentName' },
        {
          name: 'programType', label: t('masters.programType'), type: 'select', required: true,
          options: ['Undergraduate', 'Postgraduate', 'Diploma', 'Certificate', 'Professional'].map((v) => ({ value: v, label: t(`masters.programTypes.${v}`) })),
        },
        { name: 'durationYears', label: t('masters.durationYears'), type: 'number', required: true, min: 0.5, max: 15, step: 0.5 },
        { name: 'creditHoursRequired', label: t('masters.totalCreditHours'), type: 'number', required: true, min: 1, max: 400 },
        { name: 'minGPA', label: t('masters.minimumCgpa'), type: 'number', min: 0, max: 5, step: 0.01 },
        { name: 'maxCreditHoursPerSem', label: t('masters.maxCreditsPerSem'), type: 'number', min: 1, max: 40 },
        { name: 'minCreditHoursPerSem', label: t('masters.minCreditsPerSem'), type: 'number', min: 1, max: 40 },
        { name: 'isMultiCampus', label: t('masters.multiCampus'), type: 'checkbox', placeholder: t('masters.multiCampusHint') },
      ]}
    />
  );
}

/* ---------------------------------- Majors -------------------------------- */

function MajorsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [programId, setProgramId] = useState('');
  const [form, setForm] = useState(null); // { majorCode, majorName, majorNameAr, creditHoursRequired }

  const { data: programs = [] } = useQuery({
    queryKey: ['programs-for-majors'],
    queryFn: async () => (await api.get('/masters/programs?size=200')).data?.data ?? [],
  });
  const { data: majors = [] } = useQuery({
    queryKey: ['majors', programId],
    queryFn: async () => (await api.get(`/masters/programs/${programId}/majors`)).data?.data ?? [],
    enabled: Boolean(programId),
  });

  const create = useMutation({
    mutationFn: async (body) => (await api.post(`/masters/programs/${programId}/majors`, body)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['majors', programId] });
      setForm(null);
      Swal.fire({ icon: 'success', title: t('masters.majorCreated'), timer: 1400, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('masters.createFailed'), text: err?.message ?? t('common.requestFailed') }),
  });

  return (
    <div>
      <div className="d-flex flex-wrap align-items-end gap-3 mb-3">
        <div>
          <label className="form-label">{t('masters.tabs.programs')}</label>
          <select className="form-select" style={{ minWidth: 280 }} value={programId} onChange={(e) => setProgramId(e.target.value)}>
            <option value="">{t('masters.selectProgram')}</option>
            {programs.map((p) => (
              <option key={p.ProgramId} value={p.ProgramId}>{p.ProgramCode} — {p.ProgramName}</option>
            ))}
          </select>
        </div>
        {programId && hasPermission('PROGRAM', 'UPDATE') && (
          <button className="btn btn-primary btn-sm d-flex align-items-center gap-1" onClick={() => setForm({})}>
            <Plus size={14} /> {t('masters.newMajor')}
          </button>
        )}
      </div>

      {!programId && <div className="text-muted">{t('masters.selectProgramForMajors')}</div>}

      {programId && (
        <div className="card shadow-sm" style={{ maxWidth: 820 }}>
          <table className="table table-sm table-hover align-middle mb-0">
            <thead className="sis-datatable-head">
              <tr><th>{t('masters.majorCode')}</th><th>{t('masters.majorName')}</th><th>{t('masters.creditHoursRequired')}</th><th>{t('common.statusColumn')}</th></tr>
            </thead>
            <tbody>
              {majors.map((m) => (
                <tr key={m.MajorId}>
                  <td>{m.MajorCode}</td>
                  <td>{m.MajorName}</td>
                  <td>{m.CreditHoursRequired ?? '—'}</td>
                  <td>{activeBadge(m)}</td>
                </tr>
              ))}
              {majors.length === 0 && <tr><td colSpan={4} className="text-muted text-center py-3">{t('masters.noMajors')}</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {form && (
        <Modal title={t('masters.newMajor')} onClose={() => setForm(null)}>
          <form onSubmit={(e) => { e.preventDefault(); create.mutate(form); }}>
            <div className="mb-3"><label className="form-label">{t('masters.majorCode')} *</label><input className="form-control" required value={form.majorCode ?? ''} onChange={(e) => setForm({ ...form, majorCode: e.target.value })} /></div>
            <div className="mb-3"><label className="form-label">{t('masters.majorName')} *</label><input className="form-control" required value={form.majorName ?? ''} onChange={(e) => setForm({ ...form, majorName: e.target.value })} /></div>
            <div className="mb-3"><label className="form-label">{t('masters.nameArabic')}</label><input className="form-control" value={form.majorNameAr ?? ''} onChange={(e) => setForm({ ...form, majorNameAr: e.target.value })} /></div>
            <div className="mb-3"><label className="form-label">{t('masters.creditHoursRequired')} *</label><input type="number" required min={1} max={400} className="form-control" value={form.creditHoursRequired ?? ''} onChange={(e) => setForm({ ...form, creditHoursRequired: e.target.value ? Number(e.target.value) : undefined })} /></div>
            <div className="d-flex justify-content-end gap-2">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setForm(null)}>{t('masters.cancel')}</button>
              <button type="submit" className="btn btn-primary">{t('masters.create')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/* -------------------------- Admission Requirements ------------------------ */

const REQUIREMENT_VALUE_TYPES = new Set(['MinGPA', 'MinAge', 'EnglishScore']);

function RequirementsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [programId, setProgramId] = useState('');
  const [form, setForm] = useState(null); // { requirementType, requirementValue, documentType, description, isMandatory }

  const { data: programs = [] } = useQuery({
    queryKey: ['programs-for-requirements'],
    queryFn: async () => (await api.get('/masters/programs?size=200')).data?.data ?? [],
  });
  const { data: requirements = [] } = useQuery({
    queryKey: ['admission-requirements', programId],
    queryFn: async () => (await api.get(`/masters/programs/${programId}/requirements`)).data?.data ?? [],
    enabled: Boolean(programId),
  });

  const create = useMutation({
    mutationFn: async (body) => (await api.post(`/masters/programs/${programId}/requirements`, body)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admission-requirements', programId] });
      setForm(null);
      Swal.fire({ icon: 'success', title: t('masters.requirementCreated'), timer: 1400, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('masters.createFailed'), text: err?.message ?? t('common.requestFailed') }),
  });

  const remove = useMutation({
    mutationFn: async (reqId) => (await api.delete(`/masters/programs/${programId}/requirements/${reqId}`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admission-requirements', programId] });
      Swal.fire({ icon: 'success', title: t('masters.requirementRemoved'), timer: 1400, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('masters.removeFailed'), text: err?.message ?? t('common.requestFailed') }),
  });

  const handleRemove = async (row) => {
    const confirmed = await Swal.fire({
      icon: 'warning', title: t('masters.removeRequirement'), text: t('masters.removeRequirementConfirm'),
      showCancelButton: true, confirmButtonText: t('masters.removeRequirement'), cancelButtonText: t('masters.cancel'),
    });
    if (confirmed.isConfirmed) remove.mutate(row.RequirementId);
  };

  const submit = (e) => {
    e.preventDefault();
    const body = { ...form };
    if (!REQUIREMENT_VALUE_TYPES.has(body.requirementType)) delete body.requirementValue;
    if (body.requirementType !== 'RequiredDocument') delete body.documentType;
    create.mutate(body);
  };

  return (
    <div>
      <div className="d-flex flex-wrap align-items-end gap-3 mb-3">
        <div>
          <label className="form-label">{t('masters.tabs.programs')}</label>
          <select className="form-select" style={{ minWidth: 280 }} value={programId} onChange={(e) => setProgramId(e.target.value)}>
            <option value="">{t('masters.selectProgram')}</option>
            {programs.map((p) => (
              <option key={p.ProgramId} value={p.ProgramId}>{p.ProgramCode} — {p.ProgramName}</option>
            ))}
          </select>
        </div>
        {programId && hasPermission('PROGRAM', 'UPDATE') && (
          <button className="btn btn-primary btn-sm d-flex align-items-center gap-1" onClick={() => setForm({ requirementType: 'General', isMandatory: true })}>
            <Plus size={14} /> {t('masters.newRequirement')}
          </button>
        )}
      </div>

      {!programId && <div className="text-muted">{t('masters.selectProgramForRequirements')}</div>}

      {programId && (
        <div className="card shadow-sm" style={{ maxWidth: 960 }}>
          <table className="table table-sm table-hover align-middle mb-0">
            <thead className="sis-datatable-head">
              <tr>
                <th>{t('masters.requirementType')}</th>
                <th>{t('masters.description')}</th>
                <th>{t('masters.requirementValue')}</th>
                <th>{t('common.statusColumn')}</th>
                {hasPermission('PROGRAM', 'UPDATE') && <th />}
              </tr>
            </thead>
            <tbody>
              {requirements.map((r) => (
                <tr key={r.RequirementId}>
                  <td>{t(`masters.requirementTypes.${r.RequirementType}`)}</td>
                  <td>{r.Description}</td>
                  <td>{r.RequirementType === 'RequiredDocument' ? (r.DocumentType ?? '—') : (r.RequirementValue ?? '—')}</td>
                  <td><span className={`badge ${r.IsMandatory ? 'text-bg-danger' : 'text-bg-secondary'}`}>{r.IsMandatory ? t('masters.mandatory') : t('masters.optional')}</span></td>
                  {hasPermission('PROGRAM', 'UPDATE') && (
                    <td className="text-end">
                      <button type="button" className="btn btn-sm btn-outline-danger" title={t('masters.removeRequirement')} onClick={() => handleRemove(r)}>
                        <Trash2 size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {requirements.length === 0 && <tr><td colSpan={5} className="text-muted text-center py-3">{t('masters.noRequirements')}</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {form && (
        <Modal title={t('masters.newRequirement')} onClose={() => setForm(null)}>
          <form onSubmit={submit}>
            <div className="mb-3">
              <label className="form-label">{t('masters.requirementType')} *</label>
              <select className="form-select" required value={form.requirementType ?? 'General'} onChange={(e) => setForm({ ...form, requirementType: e.target.value })}>
                {['MinGPA', 'MinAge', 'RequiredDocument', 'EnglishScore', 'Interview', 'General'].map((v) => (
                  <option key={v} value={v}>{t(`masters.requirementTypes.${v}`)}</option>
                ))}
              </select>
            </div>
            {REQUIREMENT_VALUE_TYPES.has(form.requirementType) && (
              <div className="mb-3">
                <label className="form-label">{t('masters.requirementValue')} *</label>
                <input type="number" step="0.01" min={0} max={999} required className="form-control" value={form.requirementValue ?? ''} onChange={(e) => setForm({ ...form, requirementValue: e.target.value ? Number(e.target.value) : undefined })} />
              </div>
            )}
            {form.requirementType === 'RequiredDocument' && (
              <div className="mb-3">
                <label className="form-label">{t('masters.documentType')} *</label>
                <input className="form-control" required value={form.documentType ?? ''} onChange={(e) => setForm({ ...form, documentType: e.target.value })} />
              </div>
            )}
            <div className="mb-3">
              <label className="form-label">{t('masters.description')} *</label>
              <textarea className="form-control" required maxLength={300} rows={2} value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="mb-3 form-check">
              <input type="checkbox" className="form-check-input" id="reqIsMandatory" checked={form.isMandatory ?? true} onChange={(e) => setForm({ ...form, isMandatory: e.target.checked })} />
              <label className="form-check-label" htmlFor="reqIsMandatory">{t('masters.isMandatory')}</label>
              <div className="form-text">{t('masters.isMandatoryHint')}</div>
            </div>
            <div className="d-flex justify-content-end gap-2">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setForm(null)}>{t('masters.cancel')}</button>
              <button type="submit" className="btn btn-primary">{t('masters.create')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/* ------------------------------- Nationalities ---------------------------- */

function NationalitiesTab() {
  const { t } = useTranslation();
  return (
    <CrudSection
      title={t('masters.tabs.nationalities')}
      endpoint="/masters/lookups/nationalities"
      rowKey="NationalityId"
      resource="MASTERS"
      columns={[
        { key: 'NationalityCode', label: t('masters.code') },
        { key: 'NationalityName', label: t('masters.name') },
        { key: 'IsActive', label: t('common.statusColumn'), render: activeBadge },
      ]}
      fields={[
        { name: 'nationalityCode', label: t('masters.nationalityCode'), required: true, createOnly: true },
        { name: 'nationalityName', label: t('masters.nationalityName'), required: true },
      ]}
    />
  );
}

/* --------------------------------- Countries ------------------------------ */

function CountriesTab() {
  const { t } = useTranslation();
  return (
    <CrudSection
      title={t('masters.tabs.countries')}
      endpoint="/masters/lookups/countries"
      rowKey="CountryId"
      resource="MASTERS"
      columns={[
        { key: 'CountryCode', label: t('masters.code') },
        { key: 'CountryName', label: t('masters.name') },
        { key: 'IsActive', label: t('common.statusColumn'), render: activeBadge },
      ]}
      fields={[
        { name: 'countryCode', label: t('masters.countryCode'), required: true, createOnly: true },
        { name: 'countryName', label: t('masters.countryName'), required: true },
      ]}
    />
  );
}

/* -------------------------- Years & Semesters ---------------------------- */

function YearsSemestersTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [yearModal, setYearModal] = useState(false);
  const [semModal, setSemModal] = useState(false);
  const [yearForm, setYearForm] = useState({});
  const [semForm, setSemForm] = useState({});

  const { data: years = [] } = useQuery({
    queryKey: ['academic-years'],
    queryFn: async () => (await api.get('/masters/academic-years')).data?.data ?? [],
  });
  const { data: semesters = [] } = useQuery({
    queryKey: ['semesters'],
    queryFn: async () => (await api.get('/masters/semesters')).data?.data ?? [],
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['academic-years'] });
    queryClient.invalidateQueries({ queryKey: ['semesters'] });
  };

  const act = useMutation({
    mutationFn: async ({ url, body }) => (await api.post(url, body ?? {})).data,
    onSuccess: () => { invalidate(); setYearModal(false); setSemModal(false); },
    onError: (err) => Swal.fire({ icon: 'error', title: t('masters.actionFailed'), text: err?.message ?? t('common.requestFailed') }),
  });

  const canManage = hasPermission('ACADEMIC_CALENDAR', 'UPDATE');
  const canCreate = hasPermission('ACADEMIC_CALENDAR', 'CREATE');

  const fmt = (d) => (d ? String(d).slice(0, 10) : '—');

  return (
    <div className="row g-4">
      <div className="col-lg-5">
        <div className="d-flex justify-content-between align-items-center mb-2">
          <h6 className="mb-0">{t('masters.academicYears')}</h6>
          {canCreate && (
            <button className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => { setYearForm({}); setYearModal(true); }}>
              <Plus size={14} /> {t('masters.newYear')}
            </button>
          )}
        </div>
        <ul className="list-group shadow-sm">
          {years.map((y) => (
            <li key={y.AcademicYearId} className="list-group-item d-flex justify-content-between align-items-center">
              <div>
                <strong>{y.YearCode}</strong> — {y.YearName}
                <div className="small text-muted">{fmt(y.StartDate)} → {fmt(y.EndDate)}</div>
              </div>
              {y.IsCurrent ? (
                <span className="badge bg-success d-flex align-items-center gap-1"><Star size={12} /> {t('masters.current')}</span>
              ) : (
                canManage && (
                  <button className="btn btn-sm btn-outline-secondary" onClick={() => act.mutate({ url: `/masters/academic-years/${y.AcademicYearId}/set-current` })}>
                    {t('masters.setCurrent')}
                  </button>
                )
              )}
            </li>
          ))}
          {years.length === 0 && <li className="list-group-item text-muted">{t('masters.noAcademicYears')}</li>}
        </ul>
      </div>

      <div className="col-lg-7">
        <div className="d-flex justify-content-between align-items-center mb-2">
          <h6 className="mb-0">{t('masters.semesters')}</h6>
          {canCreate && (
            <button className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => { setSemForm({}); setSemModal(true); }}>
              <Plus size={14} /> {t('masters.newSemester')}
            </button>
          )}
        </div>
        <div className="card shadow-sm">
          <div className="table-responsive">
            <table className="table table-sm table-hover align-middle mb-0">
              <thead className="sis-datatable-head">
                <tr><th>{t('masters.code')}</th><th>{t('masters.name')}</th><th>{t('masters.type')}</th><th>{t('masters.dates')}</th><th>{t('masters.registration')}</th><th /></tr>
              </thead>
              <tbody>
                {semesters.map((s) => (
                  <tr key={s.SemesterId}>
                    <td>{s.SemesterCode}</td>
                    <td>{s.SemesterName}{s.IsCurrent && <span className="badge bg-success ms-2">{t('masters.current')}</span>}</td>
                    <td>{t(`masters.semesterTypes.${s.SemesterType}`, s.SemesterType)}</td>
                    <td className="small">{fmt(s.StartDate)} → {fmt(s.EndDate)}</td>
                    <td className="small">{s.RegistrationOpenDate ? `${fmt(s.RegistrationOpenDate)} → ${fmt(s.RegistrationCloseDate)}` : t('masters.notScheduled')}</td>
                    <td className="text-end">
                      {canManage && !s.IsCurrent && (
                        <button className="btn btn-sm btn-outline-secondary" title={t('masters.setCurrent')} onClick={() => act.mutate({ url: `/masters/semesters/${s.SemesterId}/set-current` })}>
                          <CalendarCheck size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {semesters.length === 0 && (
                  <tr><td colSpan={6} className="text-muted text-center py-3">{t('masters.noSemesters')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {yearModal && (
        <Modal title={t('masters.newAcademicYear')} onClose={() => setYearModal(false)}>
          <form onSubmit={(e) => { e.preventDefault(); act.mutate({ url: '/masters/academic-years', body: yearForm }); }}>
            <div className="row g-3">
              <div className="col-md-4"><label className="form-label">{t('masters.codeRequired')}</label><input className="form-control" required value={yearForm.yearCode ?? ''} onChange={(e) => setYearForm({ ...yearForm, yearCode: e.target.value })} placeholder="AY2026" /></div>
              <div className="col-md-8"><label className="form-label">{t('masters.nameRequired')}</label><input className="form-control" required value={yearForm.yearName ?? ''} onChange={(e) => setYearForm({ ...yearForm, yearName: e.target.value })} placeholder="Academic Year 2026-2027" /></div>
              <div className="col-md-6"><label className="form-label">{t('masters.startDateRequired')}</label><input type="date" className="form-control" required value={yearForm.startDate ?? ''} onChange={(e) => setYearForm({ ...yearForm, startDate: e.target.value })} /></div>
              <div className="col-md-6"><label className="form-label">{t('masters.endDateRequired')}</label><input type="date" className="form-control" required value={yearForm.endDate ?? ''} onChange={(e) => setYearForm({ ...yearForm, endDate: e.target.value })} /></div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setYearModal(false)}>{t('masters.cancel')}</button>
              <button type="submit" className="btn btn-primary">{t('masters.create')}</button>
            </div>
          </form>
        </Modal>
      )}

      {semModal && (
        <Modal title={t('masters.newSemester')} size="lg" onClose={() => setSemModal(false)}>
          <form onSubmit={(e) => { e.preventDefault(); act.mutate({ url: '/masters/semesters', body: semForm }); }}>
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label">{t('masters.academicYearRequired')}</label>
                <select className="form-select" required value={semForm.academicYearId ?? ''} onChange={(e) => setSemForm({ ...semForm, academicYearId: Number(e.target.value) })}>
                  <option value="">{t('masters.select')}</option>
                  {years.map((y) => <option key={y.AcademicYearId} value={y.AcademicYearId}>{y.YearName}</option>)}
                </select>
              </div>
              <div className="col-md-4"><label className="form-label">{t('masters.codeRequired')}</label><input className="form-control" required value={semForm.semesterCode ?? ''} onChange={(e) => setSemForm({ ...semForm, semesterCode: e.target.value })} placeholder="2026FA" /></div>
              <div className="col-md-4">
                <label className="form-label">{t('masters.typeRequired')}</label>
                <select className="form-select" required value={semForm.semesterType ?? ''} onChange={(e) => setSemForm({ ...semForm, semesterType: e.target.value })}>
                  <option value="">{t('masters.select')}</option>
                  {['Fall', 'Spring', 'Summer', 'Intersession'].map((type) => <option key={type} value={type}>{t(`masters.semesterTypes.${type}`)}</option>)}
                </select>
              </div>
              <div className="col-md-6"><label className="form-label">{t('masters.nameRequired')}</label><input className="form-control" required value={semForm.semesterName ?? ''} onChange={(e) => setSemForm({ ...semForm, semesterName: e.target.value })} placeholder="Fall 2026" /></div>
              <div className="col-md-3"><label className="form-label">{t('masters.startRequired')}</label><input type="date" className="form-control" required value={semForm.startDate ?? ''} onChange={(e) => setSemForm({ ...semForm, startDate: e.target.value })} /></div>
              <div className="col-md-3"><label className="form-label">{t('masters.endRequired')}</label><input type="date" className="form-control" required value={semForm.endDate ?? ''} onChange={(e) => setSemForm({ ...semForm, endDate: e.target.value })} /></div>
              <div className="col-md-3"><label className="form-label">{t('masters.registrationOpens')}</label><input type="date" className="form-control" value={semForm.registrationOpenDate ?? ''} onChange={(e) => setSemForm({ ...semForm, registrationOpenDate: e.target.value })} /></div>
              <div className="col-md-3"><label className="form-label">{t('masters.registrationCloses')}</label><input type="date" className="form-control" value={semForm.registrationCloseDate ?? ''} onChange={(e) => setSemForm({ ...semForm, registrationCloseDate: e.target.value })} /></div>
              <div className="col-md-3"><label className="form-label">{t('masters.addDropDeadline')}</label><input type="date" className="form-control" value={semForm.addDropDeadline ?? ''} onChange={(e) => setSemForm({ ...semForm, addDropDeadline: e.target.value })} /></div>
              <div className="col-md-3"><label className="form-label">{t('masters.withdrawalDeadline')}</label><input type="date" className="form-control" value={semForm.withdrawalDeadline ?? ''} onChange={(e) => setSemForm({ ...semForm, withdrawalDeadline: e.target.value })} /></div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setSemModal(false)}>{t('masters.cancel')}</button>
              <button type="submit" className="btn btn-primary">{t('masters.create')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/* -------------------------------- Lookups -------------------------------- */

function LookupsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [categoryCode, setCategoryCode] = useState('');
  const [form, setForm] = useState(null); // { lookupCode, lookupValue, displayOrder }

  const { data: categories = [] } = useQuery({
    queryKey: ['lookup-categories'],
    queryFn: async () => (await api.get('/masters/lookups/categories')).data?.data ?? [],
  });
  const { data: values = [] } = useQuery({
    queryKey: ['lookup-values', categoryCode],
    queryFn: async () => (await api.get(`/masters/lookups/${categoryCode}/values`)).data?.data ?? [],
    enabled: Boolean(categoryCode),
  });

  const create = useMutation({
    mutationFn: async (body) => (await api.post(`/masters/lookups/${categoryCode}/values`, body)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lookup-values', categoryCode] });
      setForm(null);
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('masters.saveFailed'), text: err?.message ?? t('common.requestFailed') }),
  });

  return (
    <div>
      <div className="d-flex flex-wrap align-items-end gap-3 mb-3">
        <div>
          <label className="form-label">{t('masters.lookupCategory')}</label>
          <select className="form-select" style={{ minWidth: 280 }} value={categoryCode} onChange={(e) => setCategoryCode(e.target.value)}>
            <option value="">{t('masters.selectCategory')}</option>
            {categories.map((c) => (
              <option key={c.CategoryId} value={c.CategoryCode}>{c.CategoryName} ({c.CategoryCode})</option>
            ))}
          </select>
        </div>
        {categoryCode && hasPermission('MASTERS', 'CREATE') && (
          <button className="btn btn-primary btn-sm d-flex align-items-center gap-1" onClick={() => setForm({ displayOrder: 0 })}>
            <Plus size={14} /> {t('masters.addValue')}
          </button>
        )}
      </div>

      {categoryCode && (
        <div className="card shadow-sm" style={{ maxWidth: 720 }}>
          <table className="table table-sm table-hover align-middle mb-0">
            <thead className="sis-datatable-head"><tr><th>{t('masters.code')}</th><th>{t('masters.value')}</th><th>{t('masters.order')}</th></tr></thead>
            <tbody>
              {values.map((v) => (
                <tr key={v.LookupId}><td>{v.LookupCode}</td><td>{v.LookupValue}</td><td>{v.DisplayOrder}</td></tr>
              ))}
              {values.length === 0 && <tr><td colSpan={3} className="text-muted text-center py-3">{t('masters.noLookupValues')}</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {form && (
        <Modal title={t('masters.addValueTo', { category: categoryCode })} onClose={() => setForm(null)}>
          <form onSubmit={(e) => { e.preventDefault(); create.mutate(form); }}>
            <div className="mb-3"><label className="form-label">{t('masters.codeRequired')}</label><input className="form-control" required value={form.lookupCode ?? ''} onChange={(e) => setForm({ ...form, lookupCode: e.target.value })} /></div>
            <div className="mb-3"><label className="form-label">{t('masters.value')} *</label><input className="form-control" required value={form.lookupValue ?? ''} onChange={(e) => setForm({ ...form, lookupValue: e.target.value })} /></div>
            <div className="mb-3"><label className="form-label">{t('masters.displayOrder')}</label><input type="number" className="form-control" value={form.displayOrder ?? 0} onChange={(e) => setForm({ ...form, displayOrder: Number(e.target.value) })} /></div>
            <div className="d-flex justify-content-end gap-2">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setForm(null)}>{t('masters.cancel')}</button>
              <button type="submit" className="btn btn-primary">{t('masters.add')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/* --------------------------------- Page ---------------------------------- */

export default function AcademicStructurePage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState(TABS[0]);

  return (
    <div className="container-fluid py-3">
      <h4 className="mb-3">{t('masters.title')}</h4>
      <ul className="nav nav-tabs mb-4">
        {TABS.map((tabName) => (
          <li className="nav-item" key={tabName}>
            <button type="button" className={`nav-link ${tab === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>
              {t(TAB_LABEL_KEYS[tabName])}
            </button>
          </li>
        ))}
      </ul>

      {tab === 'Campuses' && <CampusesTab />}
      {tab === 'Faculties' && <FacultiesTab />}
      {tab === 'Departments' && <DepartmentsTab />}
      {tab === 'Staff' && <StaffTab />}
      {tab === 'Programs' && <ProgramsTab />}
      {tab === 'Majors' && <MajorsTab />}
      {tab === 'Admission Requirements' && <RequirementsTab />}
      {tab === 'Years & Semesters' && <YearsSemestersTab />}
      {tab === 'Lookups' && <LookupsTab />}
      {tab === 'Nationalities' && <NationalitiesTab />}
      {tab === 'Countries' && <CountriesTab />}
    </div>
  );
}
