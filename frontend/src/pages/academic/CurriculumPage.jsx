/**
 * CurriculumPage — Curriculum Management (PRD module 5), the "Courses" and
 * "Study Plans" halves of Masters that Academic Structure's own tabs never
 * covered. Backend (`/masters/courses`, `/masters/study-plans`, incl.
 * prerequisites and study-plan categories/courses/clone/validate) already
 * existed and worked — this page was simply never built, so the nav link
 * (`/academic/curriculum`) 404'd.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { BookOpen, Plus, Link2, Trash2, Copy, CheckCircle2, Settings2 } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useMasterOptions from '../../hooks/useMasterOptions';
import DataTable from '../../components/common/DataTable';
import FilterBar from '../../components/common/FilterBar';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

const COURSE_TYPES = ['Core', 'Elective', 'Major', 'Service', 'Remedial'];
const COURSE_LEVELS = [100, 200, 300, 400, 500, 600];
const PREREQ_TYPES = ['Prerequisite', 'Corequisite', 'Recommended'];
const CATEGORY_TYPES = ['Mandatory', 'Elective', 'General', 'Core', 'Graduation'];

/* -------------------------------- Courses -------------------------------- */

function CourseFormModal({ course, onClose, onSaved }) {
  const { t } = useTranslation();
  const api = useApi();
  const isEdit = Boolean(course?.CourseId);
  const { options: departments } = useMasterOptions('/masters/departments?size=200');
  const [form, setForm] = useState(() => ({
    courseCode: course?.CourseCode ?? '',
    courseName: course?.CourseName ?? '',
    courseNameAr: course?.CourseNameAr ?? '',
    departmentId: course?.DepartmentId ?? '',
    creditHours: course?.CreditHours ?? 3,
    contactHours: course?.ContactHours ?? '',
    lecHours: course?.LecHours ?? '',
    labHours: course?.LabHours ?? '',
    tutHours: course?.TutHours ?? '',
    courseLevel: course?.CourseLevel ?? 100,
    courseType: course?.CourseType ?? 'Core',
    description: course?.Description ?? '',
    isGraduate: course?.IsGraduate ?? false,
  }));

  const save = useMutation({
    mutationFn: async () => {
      const payload = { ...form };
      for (const k of ['contactHours', 'lecHours', 'labHours', 'tutHours']) {
        if (payload[k] === '') delete payload[k];
      }
      if (isEdit) return (await api.put(`/masters/courses/${course.CourseId}`, payload)).data?.data;
      return (await api.post('/masters/courses', payload)).data?.data;
    },
    onSuccess: () => {
      onSaved();
      Swal.fire({ icon: 'success', title: isEdit ? t('academic.curriculum.courseUpdated') : t('academic.curriculum.courseCreated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.saveFailed'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={isEdit ? t('academic.curriculum.editCourse') : t('academic.curriculum.newCourse')}
      size="lg"
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('academic.curriculum.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!form.courseName || !form.departmentId || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t('academic.curriculum.saving') : t('academic.curriculum.save')}
        </button>
      </>}
    >
      <div className="row g-3">
        <div className="col-md-4">
          <label className="form-label">{t('academic.curriculum.courseCode')}</label>
          <input className="form-control" disabled={isEdit} value={form.courseCode} onChange={(e) => setForm({ ...form, courseCode: e.target.value })} />
        </div>
        <div className="col-md-8">
          <label className="form-label">{t('academic.curriculum.courseName')}</label>
          <input className="form-control" required value={form.courseName} onChange={(e) => setForm({ ...form, courseName: e.target.value })} />
        </div>
        <div className="col-md-6">
          <label className="form-label">{t('academic.curriculum.courseNameAr')}</label>
          <input className="form-control" value={form.courseNameAr} onChange={(e) => setForm({ ...form, courseNameAr: e.target.value })} />
        </div>
        <div className="col-md-6">
          <label className="form-label">{t('academic.curriculum.department')}</label>
          <select className="form-select" required value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
            <option value="">{t('common.selectDash')}</option>
            {departments.map((d) => <option key={d.DepartmentId} value={d.DepartmentId}>{d.DepartmentName}</option>)}
          </select>
        </div>
        <div className="col-md-3">
          <label className="form-label">{t('academic.curriculum.creditHours')}</label>
          <input type="number" min={0} max={12} className="form-control" required value={form.creditHours} onChange={(e) => setForm({ ...form, creditHours: e.target.value })} />
        </div>
        <div className="col-md-3">
          <label className="form-label">{t('academic.curriculum.courseLevel')}</label>
          <select className="form-select" value={form.courseLevel} onChange={(e) => setForm({ ...form, courseLevel: e.target.value })}>
            {COURSE_LEVELS.map((lvl) => <option key={lvl} value={lvl}>{lvl}</option>)}
          </select>
        </div>
        <div className="col-md-3">
          <label className="form-label">{t('academic.curriculum.courseType')}</label>
          <select className="form-select" value={form.courseType} onChange={(e) => setForm({ ...form, courseType: e.target.value })}>
            {COURSE_TYPES.map((ty) => <option key={ty} value={ty}>{t(`academic.curriculum.courseTypes.${ty}`)}</option>)}
          </select>
        </div>
        <div className="col-md-3">
          <div className="form-check mt-4">
            <input type="checkbox" className="form-check-input" id="isGraduate" checked={form.isGraduate} onChange={(e) => setForm({ ...form, isGraduate: e.target.checked })} />
            <label className="form-check-label" htmlFor="isGraduate">{t('academic.curriculum.isGraduate')}</label>
          </div>
        </div>
        <div className="col-md-4">
          <label className="form-label">{t('academic.curriculum.lecHours')}</label>
          <input type="number" min={0} className="form-control" value={form.lecHours} onChange={(e) => setForm({ ...form, lecHours: e.target.value })} />
        </div>
        <div className="col-md-4">
          <label className="form-label">{t('academic.curriculum.labHours')}</label>
          <input type="number" min={0} className="form-control" value={form.labHours} onChange={(e) => setForm({ ...form, labHours: e.target.value })} />
        </div>
        <div className="col-md-4">
          <label className="form-label">{t('academic.curriculum.tutHours')}</label>
          <input type="number" min={0} className="form-control" value={form.tutHours} onChange={(e) => setForm({ ...form, tutHours: e.target.value })} />
        </div>
        <div className="col-12">
          <label className="form-label">{t('common.description')}</label>
          <textarea className="form-control" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </div>
      </div>
    </Modal>
  );
}

function PrerequisitesModal({ course, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { options: courses } = useMasterOptions('/masters/courses?size=200');
  const [form, setForm] = useState({ prerequisiteCourseId: '', prerequisiteType: 'Prerequisite', minGrade: '' });

  const { data: prereqs = [], isLoading } = useQuery({
    queryKey: ['course-prereqs', course.CourseId],
    queryFn: async () => (await api.get(`/masters/courses/${course.CourseId}/prerequisites`)).data?.data ?? [],
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['course-prereqs', course.CourseId] });

  const add = useMutation({
    mutationFn: async () => (await api.post(`/masters/courses/${course.CourseId}/prerequisites`, {
      prerequisiteCourseId: Number(form.prerequisiteCourseId),
      prerequisiteType: form.prerequisiteType,
      minGrade: form.minGrade || null,
    })).data?.data,
    onSuccess: () => {
      invalidate();
      setForm({ prerequisiteCourseId: '', prerequisiteType: 'Prerequisite', minGrade: '' });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.addFailed'), text: errText(err, t) }),
  });

  const remove = useMutation({
    mutationFn: async (prereqId) => api.delete(`/masters/courses/${course.CourseId}/prerequisites/${prereqId}`),
    onSuccess: invalidate,
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.removeFailed'), text: errText(err, t) }),
  });

  const otherCourses = courses.filter((c) => c.CourseId !== course.CourseId);

  return (
    <Modal title={t('academic.curriculum.prerequisitesTitle', { code: course.CourseCode })} onClose={onClose} footer={<button type="button" className="btn btn-secondary" onClick={onClose}>{t('academic.curriculum.close')}</button>}>
      <div className="row g-2 mb-3 align-items-end">
        <div className="col-5">
          <label className="form-label small">{t('academic.curriculum.prerequisiteCourse')}</label>
          <select className="form-select form-select-sm" value={form.prerequisiteCourseId} onChange={(e) => setForm({ ...form, prerequisiteCourseId: e.target.value })}>
            <option value="">{t('common.selectDash')}</option>
            {otherCourses.map((c) => <option key={c.CourseId} value={c.CourseId}>{c.CourseCode} — {c.CourseName}</option>)}
          </select>
        </div>
        <div className="col-3">
          <label className="form-label small">{t('academic.curriculum.type')}</label>
          <select className="form-select form-select-sm" value={form.prerequisiteType} onChange={(e) => setForm({ ...form, prerequisiteType: e.target.value })}>
            {PREREQ_TYPES.map((ty) => <option key={ty} value={ty}>{t(`academic.curriculum.prereqTypes.${ty}`)}</option>)}
          </select>
        </div>
        <div className="col-2">
          <label className="form-label small">{t('academic.curriculum.minGrade')}</label>
          <input className="form-control form-control-sm" value={form.minGrade} onChange={(e) => setForm({ ...form, minGrade: e.target.value })} />
        </div>
        <div className="col-2">
          <button type="button" className="btn btn-sm btn-primary w-100" disabled={!form.prerequisiteCourseId || add.isPending} onClick={() => add.mutate()}>
            {t('academic.curriculum.add')}
          </button>
        </div>
      </div>
      <ul className="list-group list-group-flush">
        {isLoading && <li className="list-group-item text-muted">{t('common.loading')}</li>}
        {!isLoading && prereqs.length === 0 && <li className="list-group-item text-muted">{t('academic.curriculum.noPrerequisites')}</li>}
        {prereqs.map((p) => (
          <li key={p.PrerequisiteId} className="list-group-item d-flex justify-content-between align-items-center">
            <span>
              <strong>{p.PrerequisiteCourseCode}</strong> — {p.PrerequisiteCourseName}{' '}
              <span className="text-muted small">({t(`academic.curriculum.prereqTypes.${p.PrerequisiteType}`, p.PrerequisiteType)}{p.MinGrade ? `, ${t('academic.curriculum.minGradeShort', { grade: p.MinGrade })}` : ''})</span>
            </span>
            <button type="button" className="btn btn-sm btn-icon text-danger" onClick={() => remove.mutate(p.PrerequisiteId)}>
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function CoursesTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [formModal, setFormModal] = useState(null); // { mode: 'create'|'edit', course? }
  const [prereqCourse, setPrereqCourse] = useState(null);

  const canManage = hasPermission('COURSE', 'UPDATE');
  const canCreate = hasPermission('COURSE', 'CREATE');
  const canDelete = hasPermission('COURSE', 'DELETE');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['curr-courses', page, size, search],
    queryFn: async () => (await api.get('/masters/courses', { params: { page, size, ...(search ? { search } : {}) } })).data,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['curr-courses'] });

  const deactivate = useMutation({
    mutationFn: async (id) => api.delete(`/masters/courses/${id}`),
    onSuccess: () => {
      invalidate();
      Swal.fire({ icon: 'success', title: t('academic.curriculum.deactivated'), timer: 1400, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.deactivationBlocked'), text: errText(err, t) }),
  });

  async function confirmDeactivate(row) {
    const c = await Swal.fire({
      icon: 'warning',
      title: t('academic.curriculum.deactivateConfirm', { code: row.CourseCode }),
      showCancelButton: true,
      confirmButtonColor: '#dc3545',
      confirmButtonText: t('academic.curriculum.deactivate'),
    });
    if (c.isConfirmed) deactivate.mutate(row.CourseId);
  }

  const columns = [
    { key: 'CourseCode', label: t('academic.curriculum.courseCode') },
    { key: 'CourseName', label: t('academic.curriculum.courseName') },
    { key: 'DepartmentName', label: t('academic.curriculum.department') },
    { key: 'CreditHours', label: t('academic.curriculum.creditHours') },
    { key: 'CourseLevel', label: t('academic.curriculum.courseLevel') },
    { key: 'CourseType', label: t('academic.curriculum.courseType'), render: (r) => t(`academic.curriculum.courseTypes.${r.CourseType}`, r.CourseType) },
    { key: 'IsActive', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.IsActive ? 'Active' : 'Inactive'} /> },
  ];

  const actions = [
    { icon: <Link2 size={14} />, label: t('academic.curriculum.prerequisites'), onClick: (row) => setPrereqCourse(row) },
    ...(canManage ? [{ icon: <Settings2 size={14} />, label: t('academic.curriculum.edit'), onClick: (row) => setFormModal({ mode: 'edit', course: row }) }] : []),
    ...(canDelete ? [{ icon: <Trash2 size={14} />, label: t('academic.curriculum.deactivate'), onClick: confirmDeactivate }] : []),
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
      <div className="d-flex justify-content-between align-items-center mb-3">
        <FilterBar>
          <form className="d-flex gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(searchDraft.trim()); }}>
            <input className="form-control form-control-sm" style={{ width: 260 }} placeholder={t('academic.curriculum.searchCourses')} value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} />
            <button type="submit" className="btn btn-sm btn-outline-secondary">{t('common.search')}</button>
          </form>
        </FilterBar>
        {canCreate && (
          <button type="button" className="btn btn-primary btn-sm d-flex align-items-center gap-1" onClick={() => setFormModal({ mode: 'create' })}>
            <Plus size={14} /> {t('academic.curriculum.newCourse')}
          </button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="CourseId"
        onPageChange={setPage}
        onSizeChange={(s) => { setSize(s); setPage(1); }}
        actions={actions}
      />

      {formModal && (
        <CourseFormModal
          course={formModal.course}
          onClose={() => setFormModal(null)}
          onSaved={() => { setFormModal(null); invalidate(); }}
        />
      )}
      {prereqCourse && <PrerequisitesModal course={prereqCourse} onClose={() => setPrereqCourse(null)} />}
    </div>
  );
}

/* ------------------------------ Study Plans ------------------------------- */

function PlanFormModal({ plan, onClose, onSaved }) {
  const { t } = useTranslation();
  const api = useApi();
  const isEdit = Boolean(plan?.StudyPlanId);
  const { options: programs } = useMasterOptions('/masters/programs?size=200');
  const [form, setForm] = useState(() => ({
    programId: plan?.ProgramId ?? '',
    majorId: plan?.MajorId ?? '',
    planCode: plan?.PlanCode ?? '',
    planName: plan?.PlanName ?? '',
    versionNumber: plan?.VersionNumber ?? 1,
    effectiveYear: plan?.EffectiveYear ?? new Date().getFullYear(),
    expiryYear: plan?.ExpiryYear ?? '',
    totalCreditHours: plan?.TotalCreditHours ?? '',
    isCurrent: plan?.IsCurrent ?? false,
  }));
  const { options: majors } = useMasterOptions(form.programId ? `/masters/programs/${form.programId}/majors` : null, Boolean(form.programId));

  const save = useMutation({
    mutationFn: async () => {
      const payload = { ...form };
      if (!payload.majorId) delete payload.majorId;
      if (!payload.expiryYear) delete payload.expiryYear;
      if (isEdit) return (await api.put(`/masters/study-plans/${plan.StudyPlanId}`, payload)).data?.data;
      return (await api.post('/masters/study-plans', payload)).data?.data;
    },
    onSuccess: () => {
      onSaved();
      Swal.fire({ icon: 'success', title: isEdit ? t('academic.curriculum.planUpdated') : t('academic.curriculum.planCreated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.saveFailed'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={isEdit ? t('academic.curriculum.editPlan') : t('academic.curriculum.newPlan')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('academic.curriculum.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!form.programId || !form.planCode || !form.planName || !form.totalCreditHours || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t('academic.curriculum.saving') : t('academic.curriculum.save')}
        </button>
      </>}
    >
      <div className="row g-3">
        <div className="col-md-6">
          <label className="form-label">{t('academic.curriculum.program')}</label>
          <select className="form-select" disabled={isEdit} required value={form.programId} onChange={(e) => setForm({ ...form, programId: e.target.value, majorId: '' })}>
            <option value="">{t('common.selectDash')}</option>
            {programs.map((p) => <option key={p.ProgramId} value={p.ProgramId}>{p.ProgramCode} — {p.ProgramName}</option>)}
          </select>
        </div>
        <div className="col-md-6">
          <label className="form-label">{t('academic.curriculum.major')}</label>
          <select className="form-select" disabled={!form.programId} value={form.majorId} onChange={(e) => setForm({ ...form, majorId: e.target.value })}>
            <option value="">{t('common.selectDash')}</option>
            {majors.map((m) => <option key={m.MajorId} value={m.MajorId}>{m.MajorName}</option>)}
          </select>
        </div>
        <div className="col-md-4">
          <label className="form-label">{t('academic.curriculum.planCode')}</label>
          <input className="form-control" disabled={isEdit} required value={form.planCode} onChange={(e) => setForm({ ...form, planCode: e.target.value })} />
        </div>
        <div className="col-md-8">
          <label className="form-label">{t('academic.curriculum.planName')}</label>
          <input className="form-control" required value={form.planName} onChange={(e) => setForm({ ...form, planName: e.target.value })} />
        </div>
        <div className="col-md-4">
          <label className="form-label">{t('academic.curriculum.effectiveYear')}</label>
          <input type="number" className="form-control" required value={form.effectiveYear} onChange={(e) => setForm({ ...form, effectiveYear: e.target.value })} />
        </div>
        <div className="col-md-4">
          <label className="form-label">{t('academic.curriculum.expiryYear')}</label>
          <input type="number" className="form-control" value={form.expiryYear} onChange={(e) => setForm({ ...form, expiryYear: e.target.value })} />
        </div>
        <div className="col-md-4">
          <label className="form-label">{t('academic.curriculum.totalCreditHours')}</label>
          <input type="number" className="form-control" required value={form.totalCreditHours} onChange={(e) => setForm({ ...form, totalCreditHours: e.target.value })} />
        </div>
        <div className="col-12">
          <div className="form-check">
            <input type="checkbox" className="form-check-input" id="isCurrent" checked={form.isCurrent} onChange={(e) => setForm({ ...form, isCurrent: e.target.checked })} />
            <label className="form-check-label" htmlFor="isCurrent">{t('academic.curriculum.isCurrent')}</label>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ManagePlanModal({ planId, onClose, onChanged }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { options: courses } = useMasterOptions('/masters/courses?size=200');
  const [catForm, setCatForm] = useState({ categoryName: '', categoryType: '', requiredCreditHours: '' });
  const [courseForm, setCourseForm] = useState({ categoryId: '', courseId: '', suggestedSemester: '', isCore: true });

  const { data: plan, isLoading } = useQuery({
    queryKey: ['curr-plan-detail', planId],
    queryFn: async () => (await api.get(`/masters/study-plans/${planId}`)).data?.data,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['curr-plan-detail', planId] });
    onChanged?.();
  };

  const addCategory = useMutation({
    mutationFn: async () => (await api.post(`/masters/study-plans/${planId}/categories`, {
      categoryName: catForm.categoryName,
      categoryType: catForm.categoryType,
      requiredCreditHours: Number(catForm.requiredCreditHours),
    })).data?.data,
    onSuccess: () => { invalidate(); setCatForm({ categoryName: '', categoryType: '', requiredCreditHours: '' }); },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.addFailed'), text: errText(err, t) }),
  });

  const removeCategory = useMutation({
    mutationFn: async (categoryId) => api.delete(`/masters/study-plans/${planId}/categories/${categoryId}`),
    onSuccess: invalidate,
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.removeFailed'), text: errText(err, t) }),
  });

  const addCourse = useMutation({
    mutationFn: async () => (await api.post(`/masters/study-plans/${planId}/categories/${courseForm.categoryId}/courses`, {
      courseId: Number(courseForm.courseId),
      suggestedSemester: courseForm.suggestedSemester || null,
      isCore: courseForm.isCore,
    })).data?.data,
    onSuccess: () => { invalidate(); setCourseForm({ categoryId: '', courseId: '', suggestedSemester: '', isCore: true }); },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.addFailed'), text: errText(err, t) }),
  });

  const removeCourse = useMutation({
    mutationFn: async (planCourseId) => api.delete(`/masters/study-plans/${planId}/courses/${planCourseId}`),
    onSuccess: invalidate,
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.removeFailed'), text: errText(err, t) }),
  });

  const clone = useMutation({
    mutationFn: async () => (await api.post(`/masters/study-plans/${planId}/clone`)).data?.data,
    onSuccess: (created) => {
      invalidate();
      Swal.fire({ icon: 'success', title: t('academic.curriculum.planCloned', { code: created.PlanCode }), timer: 2000, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.cloneFailed'), text: errText(err, t) }),
  });

  async function runValidate() {
    try {
      const res = (await api.get(`/masters/study-plans/${planId}/validate`)).data?.data;
      if (res.valid) {
        Swal.fire({ icon: 'success', title: t('academic.curriculum.planValid'), timer: 1800, showConfirmButton: false });
      } else {
        Swal.fire({
          icon: 'warning',
          title: t('academic.curriculum.planHasIssues', { count: res.issues.length }),
          html: `<ul class="text-start small mb-0">${res.issues.map((i) => `<li>${i.message}</li>`).join('')}</ul>`,
        });
      }
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('academic.curriculum.validateFailed'), text: errText(err, {}) });
    }
  }

  if (isLoading || !plan) {
    return (
      <Modal title={t('academic.curriculum.managePlan')} size="xl" onClose={onClose}>
        <div className="text-muted text-center py-5">{t('common.loading')}</div>
      </Modal>
    );
  }

  return (
    <Modal
      title={t('academic.curriculum.managePlanTitle', { code: plan.PlanCode, name: plan.PlanName })}
      size="xl"
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-outline-secondary d-flex align-items-center gap-1" onClick={runValidate}>
          <CheckCircle2 size={14} /> {t('academic.curriculum.validate')}
        </button>
        <button type="button" className="btn btn-outline-secondary d-flex align-items-center gap-1" disabled={clone.isPending} onClick={() => clone.mutate()}>
          <Copy size={14} /> {t('academic.curriculum.cloneVersion')}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('academic.curriculum.close')}</button>
      </>}
    >
      <div className="row g-2 mb-3 small">
        <div className="col-4"><span className="text-muted">{t('academic.curriculum.program')}:</span> {plan.ProgramCode} — {plan.ProgramName}</div>
        <div className="col-4"><span className="text-muted">{t('academic.curriculum.totalCreditHours')}:</span> {plan.summary.mappedCreditHours} / {plan.summary.totalCreditHours}</div>
        <div className="col-4"><span className="text-muted">{t('academic.curriculum.coursesMapped')}:</span> {plan.summary.courseCount}</div>
      </div>

      <div className="row g-2 mb-3 align-items-end border rounded p-2">
        <div className="col-md-4">
          <label className="form-label small">{t('academic.curriculum.categoryName')}</label>
          <input className="form-control form-control-sm" value={catForm.categoryName} onChange={(e) => setCatForm({ ...catForm, categoryName: e.target.value })} />
        </div>
        <div className="col-md-3">
          <label className="form-label small">{t('academic.curriculum.categoryType')}</label>
          <select className="form-select form-select-sm" value={catForm.categoryType} onChange={(e) => setCatForm({ ...catForm, categoryType: e.target.value })}>
            <option value="">{t('academic.curriculum.categoryTypePlaceholder')}</option>
            {CATEGORY_TYPES.map((type) => (
              <option key={type} value={type}>{type}</option>
            ))}
          </select>
        </div>
        <div className="col-md-3">
          <label className="form-label small">{t('academic.curriculum.requiredCreditHours')}</label>
          <input type="number" className="form-control form-control-sm" value={catForm.requiredCreditHours} onChange={(e) => setCatForm({ ...catForm, requiredCreditHours: e.target.value })} />
        </div>
        <div className="col-md-2">
          <button type="button" className="btn btn-sm btn-primary w-100" disabled={!catForm.categoryName || !catForm.categoryType || addCategory.isPending} onClick={() => addCategory.mutate()}>
            {t('academic.curriculum.addCategory')}
          </button>
        </div>
      </div>

      <div className="row g-2 mb-3 align-items-end border rounded p-2">
        <div className="col-md-3">
          <label className="form-label small">{t('academic.curriculum.category')}</label>
          <select className="form-select form-select-sm" value={courseForm.categoryId} onChange={(e) => setCourseForm({ ...courseForm, categoryId: e.target.value })}>
            <option value="">{t('common.selectDash')}</option>
            {plan.categories.map((c) => <option key={c.CategoryId} value={c.CategoryId}>{c.CategoryName}</option>)}
          </select>
        </div>
        <div className="col-md-4">
          <label className="form-label small">{t('academic.curriculum.course')}</label>
          <select className="form-select form-select-sm" value={courseForm.courseId} onChange={(e) => setCourseForm({ ...courseForm, courseId: e.target.value })}>
            <option value="">{t('common.selectDash')}</option>
            {courses.map((c) => <option key={c.CourseId} value={c.CourseId}>{c.CourseCode} — {c.CourseName}</option>)}
          </select>
        </div>
        <div className="col-md-2">
          <label className="form-label small">{t('academic.curriculum.suggestedSemester')}</label>
          <input type="number" min={1} className="form-control form-control-sm" value={courseForm.suggestedSemester} onChange={(e) => setCourseForm({ ...courseForm, suggestedSemester: e.target.value })} />
        </div>
        <div className="col-md-1 form-check mt-4">
          <input type="checkbox" className="form-check-input" id="isCore" checked={courseForm.isCore} onChange={(e) => setCourseForm({ ...courseForm, isCore: e.target.checked })} />
          <label className="form-check-label small" htmlFor="isCore">{t('academic.curriculum.core')}</label>
        </div>
        <div className="col-md-2">
          <button type="button" className="btn btn-sm btn-primary w-100" disabled={!courseForm.categoryId || !courseForm.courseId || addCourse.isPending} onClick={() => addCourse.mutate()}>
            {t('academic.curriculum.addCourse')}
          </button>
        </div>
      </div>

      {plan.categories.map((cat) => (
        <div className="card shadow-sm mb-2" key={cat.CategoryId}>
          <div className="card-header d-flex justify-content-between align-items-center py-2">
            <span className="fw-semibold small">{cat.CategoryName} <span className="text-muted">({cat.mappedCreditHours} / {cat.RequiredCreditHours} {t('academic.curriculum.creditHours').toLowerCase()})</span></span>
            <button type="button" className="btn btn-sm btn-icon text-danger" onClick={() => removeCategory.mutate(cat.CategoryId)}>
              <Trash2 size={13} />
            </button>
          </div>
          <ul className="list-group list-group-flush">
            {cat.courses.length === 0 && <li className="list-group-item text-muted small">{t('academic.curriculum.noCoursesInCategory')}</li>}
            {cat.courses.map((c) => (
              <li key={c.PlanCourseId} className="list-group-item d-flex justify-content-between align-items-center small">
                <span>{c.CourseCode} — {c.CourseName} ({c.CreditHours}{t('academic.curriculum.creditHoursAbbrev')}){c.IsCore ? '' : ` — ${t('academic.curriculum.elective')}`}</span>
                <button type="button" className="btn btn-sm btn-icon text-danger" onClick={() => removeCourse.mutate(c.PlanCourseId)}>
                  <Trash2 size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {plan.categories.length === 0 && <div className="text-muted text-center py-4">{t('academic.curriculum.noCategoriesYet')}</div>}
    </Modal>
  );
}

function StudyPlansTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [programFilter, setProgramFilter] = useState('');
  const [formModal, setFormModal] = useState(null);
  const [manageId, setManageId] = useState(null);

  const canManage = hasPermission('STUDY_PLAN', 'UPDATE');
  const canCreate = hasPermission('STUDY_PLAN', 'CREATE');
  const { options: programs } = useMasterOptions('/masters/programs?size=200');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['curr-plans', page, size, programFilter],
    queryFn: async () => (await api.get('/masters/study-plans', { params: { page, size, ...(programFilter ? { programId: programFilter } : {}) } })).data,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['curr-plans'] });

  const columns = [
    { key: 'PlanCode', label: t('academic.curriculum.planCode') },
    { key: 'PlanName', label: t('academic.curriculum.planName') },
    { key: 'ProgramName', label: t('academic.curriculum.program') },
    { key: 'VersionNumber', label: t('academic.curriculum.version'), render: (r) => t('academic.curriculum.versionShort', { version: r.VersionNumber }) },
    { key: 'EffectiveYear', label: t('academic.curriculum.effectiveYear') },
    { key: 'TotalCreditHours', label: t('academic.curriculum.totalCreditHours') },
    { key: 'IsCurrent', label: t('academic.curriculum.current'), render: (r) => (r.IsCurrent ? <StatusBadge status="Active" /> : '—') },
  ];

  const actions = [
    { icon: <BookOpen size={14} />, label: t('academic.curriculum.managePlan'), onClick: (row) => setManageId(row.StudyPlanId) },
    ...(canManage ? [{ icon: <Settings2 size={14} />, label: t('academic.curriculum.edit'), onClick: (row) => setFormModal({ mode: 'edit', plan: row }) }] : []),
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
      <div className="d-flex justify-content-between align-items-center mb-3">
        <select className="form-select form-select-sm" style={{ width: 260 }} value={programFilter} onChange={(e) => { setProgramFilter(e.target.value); setPage(1); }}>
          <option value="">{t('academic.curriculum.allPrograms')}</option>
          {programs.map((p) => <option key={p.ProgramId} value={p.ProgramId}>{p.ProgramCode} — {p.ProgramName}</option>)}
        </select>
        {canCreate && (
          <button type="button" className="btn btn-primary btn-sm d-flex align-items-center gap-1" onClick={() => setFormModal({ mode: 'create' })}>
            <Plus size={14} /> {t('academic.curriculum.newPlan')}
          </button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="StudyPlanId"
        onPageChange={setPage}
        onSizeChange={(s) => { setSize(s); setPage(1); }}
        actions={actions}
      />

      {formModal && (
        <PlanFormModal
          plan={formModal.plan}
          onClose={() => setFormModal(null)}
          onSaved={() => { setFormModal(null); invalidate(); }}
        />
      )}
      {manageId && <ManagePlanModal planId={manageId} onClose={() => setManageId(null)} onChanged={invalidate} />}
    </div>
  );
}

/* --------------------------------- Batches -------------------------------- */

function BatchFormModal({ programId, batch, onClose, onSaved }) {
  const { t } = useTranslation();
  const api = useApi();
  const isEdit = Boolean(batch?.BatchId);
  const { options: years } = useMasterOptions('/masters/academic-years');
  const { options: plans } = useMasterOptions(`/masters/study-plans?programId=${programId}&size=200`);
  const { options: campuses } = useMasterOptions('/masters/campuses?size=200');
  const [form, setForm] = useState(() => ({
    batchCode: batch?.BatchCode ?? '',
    batchName: batch?.BatchName ?? '',
    academicYearId: batch?.AcademicYearId ?? '',
    studyPlanId: batch?.StudyPlanId ?? '',
    maxStudents: batch?.MaxStudents ?? '',
    campusId: batch?.CampusId ?? '',
  }));

  const save = useMutation({
    mutationFn: async () => {
      const payload = { ...form, programId: Number(programId) };
      if (!payload.maxStudents) delete payload.maxStudents;
      else payload.maxStudents = Number(payload.maxStudents);
      if (!payload.campusId) delete payload.campusId;
      payload.academicYearId = Number(payload.academicYearId);
      payload.studyPlanId = Number(payload.studyPlanId);
      if (isEdit) {
        delete payload.programId;
        delete payload.batchCode;
        return (await api.put(`/masters/batches/${batch.BatchId}`, payload)).data?.data;
      }
      return (await api.post('/masters/batches', payload)).data?.data;
    },
    onSuccess: () => {
      onSaved();
      Swal.fire({ icon: 'success', title: isEdit ? t('academic.curriculum.batchUpdated') : t('academic.curriculum.batchCreated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.curriculum.saveFailed'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={isEdit ? t('academic.curriculum.editBatch') : t('academic.curriculum.newBatch')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('academic.curriculum.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!form.batchCode || !form.batchName || !form.academicYearId || !form.studyPlanId || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t('academic.curriculum.saving') : t('academic.curriculum.save')}
        </button>
      </>}
    >
      <div className="row g-3">
        <div className="col-md-4">
          <label className="form-label">{t('academic.curriculum.batchCode')}</label>
          <input className="form-control" disabled={isEdit} required value={form.batchCode} onChange={(e) => setForm({ ...form, batchCode: e.target.value })} />
        </div>
        <div className="col-md-8">
          <label className="form-label">{t('academic.curriculum.batchName')}</label>
          <input className="form-control" required value={form.batchName} onChange={(e) => setForm({ ...form, batchName: e.target.value })} />
        </div>
        <div className="col-md-6">
          <label className="form-label">{t('academic.curriculum.academicYear')}</label>
          <select className="form-select" required value={form.academicYearId} onChange={(e) => setForm({ ...form, academicYearId: e.target.value })}>
            <option value="">{t('common.selectDash')}</option>
            {years.map((y) => <option key={y.AcademicYearId} value={y.AcademicYearId}>{y.YearName}</option>)}
          </select>
        </div>
        <div className="col-md-6">
          <label className="form-label">{t('academic.curriculum.studyPlan')}</label>
          <select className="form-select" required value={form.studyPlanId} onChange={(e) => setForm({ ...form, studyPlanId: e.target.value })}>
            <option value="">{t('common.selectDash')}</option>
            {plans.map((p) => <option key={p.StudyPlanId} value={p.StudyPlanId}>{p.PlanCode} — {p.PlanName}</option>)}
          </select>
          {plans.length === 0 && <div className="form-text text-warning">{t('academic.curriculum.noStudyPlansForProgram')}</div>}
        </div>
        <div className="col-md-6">
          <label className="form-label">{t('academic.curriculum.maxStudents')}</label>
          <input type="number" min={1} className="form-control" value={form.maxStudents} onChange={(e) => setForm({ ...form, maxStudents: e.target.value })} />
        </div>
        <div className="col-md-6">
          <label className="form-label">{t('academic.curriculum.campus')}</label>
          <select className="form-select" value={form.campusId} onChange={(e) => setForm({ ...form, campusId: e.target.value })}>
            <option value="">{t('common.selectDash')}</option>
            {campuses.map((c) => <option key={c.CampusId} value={c.CampusId}>{c.CampusName}</option>)}
          </select>
        </div>
      </div>
    </Modal>
  );
}

function BatchesTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [programId, setProgramId] = useState('');
  const [formModal, setFormModal] = useState(null);

  const canManage = hasPermission('MASTERS', 'UPDATE');
  const canCreate = hasPermission('MASTERS', 'CREATE');
  const { options: programs } = useMasterOptions('/masters/programs?size=200');

  const { data: batches = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['curr-batches', programId],
    queryFn: async () => (await api.get('/masters/batches', { params: { programId } })).data?.data ?? [],
    enabled: Boolean(programId),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['curr-batches', programId] });

  const columns = [
    { key: 'BatchCode', label: t('academic.curriculum.batchCode') },
    { key: 'BatchName', label: t('academic.curriculum.batchName') },
    { key: 'YearName', label: t('academic.curriculum.academicYear') },
    { key: 'PlanName', label: t('academic.curriculum.studyPlan') },
    { key: 'CampusName', label: t('academic.curriculum.campus'), render: (r) => r.CampusName ?? '—' },
    { key: 'MaxStudents', label: t('academic.curriculum.maxStudents'), render: (r) => r.MaxStudents ?? '—' },
  ];

  const actions = canManage ? [{ icon: <Settings2 size={14} />, label: t('academic.curriculum.edit'), onClick: (row) => setFormModal({ mode: 'edit', batch: row }) }] : [];

  if (isError) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {t('common.failedToLoad')}: {error?.message ?? t('common.requestFailed')}
        <button type="button" className="btn btn-sm btn-outline-danger ms-3" onClick={() => refetch()}>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <select className="form-select form-select-sm" style={{ width: 260 }} value={programId} onChange={(e) => setProgramId(e.target.value)}>
          <option value="">{t('academic.curriculum.selectProgramFirst')}</option>
          {programs.map((p) => <option key={p.ProgramId} value={p.ProgramId}>{p.ProgramCode} — {p.ProgramName}</option>)}
        </select>
        {canCreate && (
          <button type="button" className="btn btn-primary btn-sm d-flex align-items-center gap-1" disabled={!programId} onClick={() => setFormModal({ mode: 'create' })}>
            <Plus size={14} /> {t('academic.curriculum.newBatch')}
          </button>
        )}
      </div>

      {!programId && <div className="text-muted text-center py-5">{t('academic.curriculum.selectProgramFirst')}</div>}

      {programId && (
        <DataTable
          columns={columns}
          rows={batches}
          loading={isLoading}
          total={batches.length}
          page={1}
          size={batches.length || 20}
          rowKey="BatchId"
          onPageChange={() => {}}
          onSizeChange={() => {}}
          actions={actions}
        />
      )}

      {formModal && (
        <BatchFormModal
          programId={programId}
          batch={formModal.batch}
          onClose={() => setFormModal(null)}
          onSaved={() => { setFormModal(null); invalidate(); }}
        />
      )}
    </div>
  );
}

/* --------------------------------- Page ---------------------------------- */

export default function CurriculumPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('courses');

  return (
    <div className="container-fluid py-3">
      <h4 className="mb-3 d-flex align-items-center gap-2"><BookOpen size={22} /> {t('academic.curriculum.title')}</h4>
      <ul className="nav nav-tabs mb-4">
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'courses' ? 'active' : ''}`} onClick={() => setTab('courses')}>{t('academic.curriculum.tabCourses')}</button>
        </li>
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'plans' ? 'active' : ''}`} onClick={() => setTab('plans')}>{t('academic.curriculum.tabStudyPlans')}</button>
        </li>
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'batches' ? 'active' : ''}`} onClick={() => setTab('batches')}>{t('academic.curriculum.tabBatches')}</button>
        </li>
      </ul>

      {tab === 'courses' && <CoursesTab />}
      {tab === 'plans' && <StudyPlansTab />}
      {tab === 'batches' && <BatchesTab />}
    </div>
  );
}
