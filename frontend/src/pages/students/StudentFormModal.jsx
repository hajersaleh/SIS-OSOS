/**
 * StudentFormModal
 * ----------------------------------------------------------------------------
 * Create / edit a student. Sections: Personal Info, Academic Placement, Contact.
 *
 * Consumed shared contracts:
 *   - useApi()   → axios instance bound to `/api/v1`
 *   - <Modal>    → { title, size, onClose, footer, children }
 * Validation via zod + react-hook-form. On success shows a SweetAlert2 toast.
 */

import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera } from 'lucide-react';
import Swal from 'sweetalert2';

import useApi from '../../hooks/useApi';
import useMasterOptions from '../../hooks/useMasterOptions';
import Modal from '../../components/common/Modal';

function toDefaults(student) {
  if (!student) return { gender: undefined };
  return {
    firstName: student.FirstName ?? '',
    lastName: student.LastName ?? '',
    firstNameAr: student.FirstNameAr ?? '',
    lastNameAr: student.LastNameAr ?? '',
    dateOfBirth: student.DateOfBirth ? student.DateOfBirth.slice(0, 10) : '',
    gender: student.Gender ?? undefined,
    nationalId: student.NationalId ?? '',
    passportNumber: student.PassportNumber ?? '',
    nationalityId: student.NationalityId ?? undefined,
    programId: student.ProgramId ?? undefined,
    majorId: student.MajorId ?? undefined,
    batchId: student.BatchId ?? undefined,
    studyPlanId: student.StudyPlanId ?? undefined,
    campusId: student.CampusId ?? undefined,
    currentSemesterId: student.CurrentSemesterId ?? undefined,
    email: student.Email ?? '',
    personalEmail: student.PersonalEmail ?? '',
    phone: student.Phone ?? '',
    expectedGraduationYear: student.ExpectedGraduationYear ?? undefined,
  };
}

export default function StudentFormModal({ student, onClose, onSaved }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const isEdit = Boolean(student?.StudentId);
  const [photoUrl, setPhotoUrl] = useState(student?.Photo ?? null);
  const fileInputRef = useRef(null);

  // Empty-string select values coerce to 0 before `.optional()` ever sees them,
  // so `z.coerce.number().optional()` alone rejects "left blank" with a bogus
  // "must be positive" error — preprocess '' to undefined first.
  const optionalPositiveInt = () => z.preprocess(
    (v) => (v === '' || v === undefined ? undefined : v),
    z.coerce.number().int().positive().optional(),
  );

  const schema = z.object({
    firstName: z.string().min(1, t('students.firstNameRequired')),
    lastName: z.string().min(1, t('students.lastNameRequired')),
    firstNameAr: z.string().optional(),
    lastNameAr: z.string().optional(),
    dateOfBirth: z.string().min(1, t('students.dateOfBirthRequired')),
    gender: z.enum(['Male', 'Female', 'Other'], { errorMap: () => ({ message: t('students.genderRequired') }) }),
    nationalId: z.string().optional(),
    passportNumber: z.string().optional(),
    nationalityId: z.coerce.number({ invalid_type_error: t('students.nationalityRequired') }).int().positive(),
    programId: z.coerce.number({ invalid_type_error: t('students.programRequired') }).int().positive(),
    majorId: optionalPositiveInt(),
    batchId: z.coerce.number({ invalid_type_error: t('students.batchRequired') }).int().positive(),
    studyPlanId: z.coerce.number({ invalid_type_error: t('students.studyPlanRequired') }).int().positive(),
    campusId: z.coerce.number({ invalid_type_error: t('students.campusRequired') }).int().positive(),
    currentSemesterId: optionalPositiveInt(),
    email: z.string().min(1, t('students.emailRequired')).email(t('students.invalidEmail')),
    personalEmail: z.string().email(t('students.invalidEmail')).optional().or(z.literal('')),
    phone: z.string().min(1, t('students.phoneRequired')),
    expectedGraduationYear: z.preprocess(
      (v) => (v === '' || v === undefined ? undefined : v),
      z.coerce.number().int().min(1900).max(2200).optional(),
    ),
  });

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema), defaultValues: toDefaults(student) });

  const watchedProgramId = watch('programId');

  const { options: nationalities, isLoading: loadingNationalities } = useMasterOptions('/masters/lookups/nationalities?size=200');
  const { options: programs, isLoading: loadingPrograms } = useMasterOptions('/masters/programs?size=200');
  const { options: campuses, isLoading: loadingCampuses } = useMasterOptions('/masters/campuses?size=200');
  const { options: semesters, isLoading: loadingSemesters } = useMasterOptions('/masters/semesters');
  const { options: studyPlans, isLoading: loadingStudyPlans } = useMasterOptions('/masters/study-plans?size=200');
  const { options: majors, isLoading: loadingMajors } = useMasterOptions(
    watchedProgramId ? `/masters/programs/${watchedProgramId}/majors` : null,
    Boolean(watchedProgramId),
  );
  const { options: batches, isLoading: loadingBatches } = useMasterOptions(
    watchedProgramId ? `/masters/batches?programId=${watchedProgramId}` : null,
    Boolean(watchedProgramId),
  );

  // react-hook-form's uncontrolled <select>s (via register()) apply defaultValues
  // to the DOM once, at mount. If a master list (e.g. Study Plans) is still
  // loading at that moment, no matching <option> exists yet, so the assignment
  // silently no-ops and the select is stuck on the blank placeholder forever —
  // nothing re-applies it once the real <option> shows up later. Re-sync once
  // every relevant list has actually finished loading.
  const resyncedRef = useRef(false);
  useEffect(() => {
    if (!isEdit || resyncedRef.current) return;
    const stillLoading =
      loadingNationalities || loadingPrograms || loadingCampuses || loadingSemesters || loadingStudyPlans ||
      (Boolean(watchedProgramId) && (loadingMajors || loadingBatches));
    if (stillLoading) return;
    resyncedRef.current = true;
    reset(toDefaults(student));
  }, [
    isEdit, student, reset, watchedProgramId,
    loadingNationalities, loadingPrograms, loadingCampuses, loadingSemesters, loadingStudyPlans, loadingMajors, loadingBatches,
  ]);

  const mutation = useMutation({
    mutationFn: async (values) => {
      const payload = { ...values };
      Object.keys(payload).forEach((k) => {
        if (payload[k] === '' || payload[k] === undefined) delete payload[k];
      });
      if (isEdit) {
        const res = await api.put(`/students/${student.StudentId}`, payload);
        return res.data;
      }
      const res = await api.post('/students', payload);
      return res.data;
    },
    onSuccess: (res) => {
      const portalAccountCreated = !isEdit && Boolean(res?.data?.UserId);
      Swal.fire({
        icon: 'success',
        title: isEdit ? t('students.studentUpdated') : t('students.studentCreated'),
        html: res?.data?.StudentNumber
          ? `${t('students.studentNumber')}: <strong>${res.data.StudentNumber}</strong>` +
            (portalAccountCreated ? `<br/><span class="text-muted small">${t('students.portalAccountLockedHint')}</span>` : '')
          : undefined,
        timer: portalAccountCreated ? undefined : 2200,
        showConfirmButton: portalAccountCreated,
      });
      onSaved?.(res?.data);
    },
    onError: (err) => {
      Swal.fire({
        icon: 'error',
        title: t('students.saveFailed'),
        text: err?.response?.data?.error?.message ?? err.message,
      });
    },
  });

  const photoMutation = useMutation({
    mutationFn: async (file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await api.post(`/students/${student.StudentId}/photo`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return res.data;
    },
    onSuccess: (res) => {
      setPhotoUrl(res?.data?.Photo ?? null);
      queryClient.invalidateQueries({ queryKey: ['student', student.StudentId] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      Swal.fire({ icon: 'success', title: t('students.photoUploaded'), timer: 1400, showConfirmButton: false });
    },
    onError: (err) => {
      Swal.fire({
        icon: 'error',
        title: t('students.photoUploadFailed'),
        text: err?.response?.data?.error?.message ?? err.message,
      });
    },
  });

  function onPhotoChange(e) {
    const file = e.target.files?.[0];
    if (file) photoMutation.mutate(file);
    e.target.value = '';
  }

  const field = (name, label, opts = {}) => (
    <div className={opts.col ?? 'col-md-6'}>
      <label className="form-label">
        {label}
        {opts.required && <span className="text-danger"> *</span>}
      </label>
      {opts.type === 'select' ? (
        <select className={`form-select ${errors[name] ? 'is-invalid' : ''}`} {...register(name)}>
          <option value="">{t('common.selectDash')}</option>
          {opts.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : opts.type === 'master-select' ? (
        <select className={`form-select ${errors[name] ? 'is-invalid' : ''}`} disabled={opts.disabled} {...register(name)}>
          <option value="">{opts.disabled ? t('students.selectProgramFirst') : t('common.selectDash')}</option>
          {opts.options.map((o) => (
            <option key={o[opts.valueKey]} value={o[opts.valueKey]}>
              {opts.renderLabel ? opts.renderLabel(o) : o[opts.labelKey]}
            </option>
          ))}
        </select>
      ) : (
        <input
          type={opts.type ?? 'text'}
          className={`form-control ${errors[name] ? 'is-invalid' : ''}`}
          placeholder={opts.placeholder}
          {...register(name)}
        />
      )}
      {errors[name] && <div className="invalid-feedback">{errors[name].message}</div>}
    </div>
  );

  return (
    <Modal
      title={isEdit ? t('students.editStudentTitle', { number: student.StudentNumber }) : t('students.newStudent')}
      size="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            form="student-form"
            className="btn btn-primary"
            disabled={isSubmitting || mutation.isPending}
          >
            {mutation.isPending ? t('students.saving') : isEdit ? t('students.saveChanges') : t('students.createStudent')}
          </button>
        </>
      }
    >
      <form id="student-form" onSubmit={handleSubmit((v) => mutation.mutate(v))}>
        {isEdit && (
          <div className="d-flex align-items-center gap-3 mb-4">
            <div
              className="rounded-circle overflow-hidden bg-light d-flex align-items-center justify-content-center flex-shrink-0"
              style={{ width: 72, height: 72, border: '1px solid var(--bs-border-color)' }}
            >
              {photoUrl ? (
                <img src={photoUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <span className="fw-bold text-muted fs-5">
                  {(student.FirstName?.[0] ?? '') + (student.LastName?.[0] ?? '')}
                </span>
              )}
            </div>
            <div>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
                onClick={() => fileInputRef.current?.click()}
                disabled={photoMutation.isPending}
              >
                <Camera size={14} />
                {photoMutation.isPending ? t('students.saving') : photoUrl ? t('students.changePhoto') : t('students.uploadPhoto')}
              </button>
              <input ref={fileInputRef} type="file" accept="image/*" className="d-none" onChange={onPhotoChange} />
            </div>
          </div>
        )}

        <h6 className="text-uppercase text-muted small fw-bold mt-1 mb-2">{t('students.personalInfo')}</h6>
        <div className="row g-3">
          {field('firstName', t('students.firstNameEn'), { required: true })}
          {field('lastName', t('students.lastNameEn'), { required: true })}
          {field('firstNameAr', t('students.firstNameAr'))}
          {field('lastNameAr', t('students.lastNameAr'))}
          {field('dateOfBirth', t('students.dateOfBirth'), { type: 'date', required: true })}
          {field('gender', t('students.gender'), {
            type: 'select',
            required: true,
            options: [
              { value: 'Male', label: t('students.male') },
              { value: 'Female', label: t('students.female') },
              { value: 'Other', label: t('students.other') },
            ],
          })}
          {field('nationalId', t('students.nationalId'))}
          {field('passportNumber', t('students.passportNumber'))}
          {field('nationalityId', t('students.nationality'), {
            type: 'master-select', required: true, options: nationalities, valueKey: 'NationalityId', labelKey: 'NationalityName',
          })}
        </div>

        <h6 className="text-uppercase text-muted small fw-bold mt-4 mb-2">{t('students.academicPlacement')}</h6>
        <div className="row g-3">
          {field('programId', t('students.program'), {
            type: 'master-select', required: true, options: programs, valueKey: 'ProgramId',
            renderLabel: (o) => `${o.ProgramCode} — ${o.ProgramName}`,
          })}
          {field('majorId', t('students.major'), {
            type: 'master-select', options: majors, valueKey: 'MajorId', labelKey: 'MajorName', disabled: !watchedProgramId,
          })}
          {field('batchId', t('students.batch'), {
            type: 'master-select', required: true, options: batches, valueKey: 'BatchId', labelKey: 'BatchName', disabled: !watchedProgramId,
          })}
          {field('studyPlanId', t('students.studyPlan'), {
            type: 'master-select', required: true, options: studyPlans, valueKey: 'StudyPlanId', labelKey: 'PlanName',
          })}
          {field('campusId', t('students.campus'), {
            type: 'master-select', required: true, options: campuses, valueKey: 'CampusId', labelKey: 'CampusName',
          })}
          {field('currentSemesterId', t('students.currentSemester'), {
            type: 'master-select', options: semesters, valueKey: 'SemesterId', labelKey: 'SemesterName',
          })}
          {field('expectedGraduationYear', t('students.expectedGraduationYear'), { type: 'number' })}
        </div>

        <h6 className="text-uppercase text-muted small fw-bold mt-4 mb-2">{t('students.contact')}</h6>
        <div className="row g-3">
          {field('email', t('students.institutionalEmail'), { type: 'email', required: true })}
          {field('personalEmail', t('students.personalEmail'), { type: 'email' })}
          {field('phone', t('students.phone'), { required: true })}
        </div>
      </form>
    </Modal>
  );
}
