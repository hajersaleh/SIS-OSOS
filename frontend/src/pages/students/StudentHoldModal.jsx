/**
 * StudentHoldModal
 * ----------------------------------------------------------------------------
 * Places a hold (Finance/Advising/Disciplinary/Medical/Library) on a student.
 * Mirrors the backend `placeHoldSchema` in api/students/student.schemas.js.
 */
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';

import useApi from '../../hooks/useApi';
import Modal from '../../components/common/Modal';

const HOLD_TYPES = ['Academic', 'Financial', 'Administrative', 'Library', 'Disciplinary'];

export default function StudentHoldModal({ studentId, onClose, onSaved }) {
  const { t } = useTranslation();
  const api = useApi();

  const schema = z.object({
    holdType: z.enum(HOLD_TYPES, { errorMap: () => ({ message: t('students.holdTypeRequired') }) }),
    holdDescription: z.string().trim().min(1, { message: t('students.holdDescriptionRequired') }).max(500),
    preventRegistration: z.boolean().optional(),
    preventTranscript: z.boolean().optional(),
    preventGraduation: z.boolean().optional(),
  });

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      preventRegistration: true,
      preventTranscript: false,
      preventGraduation: false,
    },
  });

  const mutation = useMutation({
    mutationFn: async (values) => {
      const res = await api.post(`/students/${studentId}/holds`, values);
      return res.data;
    },
    onSuccess: (res) => {
      Swal.fire({ icon: 'success', title: t('students.holdPlaced'), timer: 2000, showConfirmButton: false });
      onSaved?.(res?.data);
    },
    onError: (err) => {
      Swal.fire({
        icon: 'error',
        title: t('students.couldNotPlaceHold'),
        text: err?.response?.data?.error?.message ?? err.message,
      });
    },
  });

  return (
    <Modal
      title={t('students.placeHold')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            form="student-hold-form"
            className="btn btn-danger"
            disabled={isSubmitting || mutation.isPending}
          >
            {mutation.isPending ? t('students.placing') : t('students.placeHold')}
          </button>
        </>
      }
    >
      <form id="student-hold-form" onSubmit={handleSubmit((v) => mutation.mutate(v))}>
        <div className="mb-3">
          <label className="form-label">
            {t('students.holdType')} <span className="text-danger">*</span>
          </label>
          <select className={`form-select ${errors.holdType ? 'is-invalid' : ''}`} {...register('holdType')}>
            <option value="">{t('common.selectDash')}</option>
            {HOLD_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`students.holdTypes.${type}`)}
              </option>
            ))}
          </select>
          {errors.holdType && <div className="invalid-feedback">{errors.holdType.message}</div>}
        </div>

        <div className="mb-3">
          <label className="form-label">
            {t('common.description')} <span className="text-danger">*</span>
          </label>
          <textarea
            className={`form-control ${errors.holdDescription ? 'is-invalid' : ''}`}
            rows={3}
            maxLength={500}
            {...register('holdDescription')}
          />
          {errors.holdDescription && <div className="invalid-feedback">{errors.holdDescription.message}</div>}
        </div>

        <div className="mb-2">
          <label className="form-label d-block">{t('students.restrictions')}</label>
          <div className="form-check">
            <input
              type="checkbox"
              className="form-check-input"
              id="preventRegistration"
              {...register('preventRegistration')}
            />
            <label className="form-check-label" htmlFor="preventRegistration">
              {t('students.preventRegistration')}
            </label>
          </div>
          <div className="form-check">
            <input
              type="checkbox"
              className="form-check-input"
              id="preventTranscript"
              {...register('preventTranscript')}
            />
            <label className="form-check-label" htmlFor="preventTranscript">
              {t('students.preventTranscript')}
            </label>
          </div>
          <div className="form-check">
            <input
              type="checkbox"
              className="form-check-input"
              id="preventGraduation"
              {...register('preventGraduation')}
            />
            <label className="form-check-label" htmlFor="preventGraduation">
              {t('students.preventGraduationClearance')}
            </label>
          </div>
        </div>
      </form>
    </Modal>
  );
}
