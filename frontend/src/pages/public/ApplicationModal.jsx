/**
 * ApplicationModal — multi-step public online-registration flow:
 *   1. Personal details + program (already chosen) → request email OTP
 *   2. Enter the 6-digit code → verify → immediately create + submit the
 *      application (reuses admissionService server-side, see public.service.js)
 *   3. Upload supporting documents against the new application (optional,
 *      skippable — each file uploads immediately via the application token)
 *   4. Confirmation with the real application number
 */
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { X, CheckCircle2, Upload, FileText, Loader2, RefreshCw } from 'lucide-react';

import useApi from '../../hooks/useApi';

const STEPS = ['details', 'verify', 'documents', 'success'];
const DOC_TYPES = ['Transcript', 'IdCopy', 'Certificate', 'Photo', 'Other'];

function StepDots({ current }) {
  const idx = STEPS.indexOf(current);
  return (
    <div className="sis-portal-steps">
      {STEPS.slice(0, 3).map((s, i) => (
        <div key={s} className={`sis-portal-step-dot ${i < idx ? 'is-done' : i === idx ? 'is-active' : ''}`}>
          <span />
        </div>
      ))}
    </div>
  );
}

export default function ApplicationModal({ program, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [step, setStep] = useState('details');
  const [formValues, setFormValues] = useState(null);
  const [otpError, setOtpError] = useState('');
  const [code, setCode] = useState('');
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [application, setApplication] = useState(null);
  const [uploadedDocs, setUploadedDocs] = useState([]);
  const [uploadingType, setUploadingType] = useState('Transcript');

  const { data: lookups } = useQuery({
    queryKey: ['public-lookups'],
    queryFn: async () => (await api.get('/public/lookups', { _isAuthCall: true })).data?.data,
  });

  // Self-hosted arithmetic CAPTCHA (PRD ADM-F-01) — fetched once the applicant
  // reaches the verify step, refetchable if they think it's stale/wrong.
  const { data: captcha, refetch: refetchCaptcha } = useQuery({
    queryKey: ['public-captcha'],
    queryFn: async () => (await api.get('/public/captcha', { _isAuthCall: true })).data?.data,
    enabled: step === 'verify',
    staleTime: 0,
  });

  function refreshCaptcha() {
    setCaptchaAnswer('');
    queryClient.removeQueries({ queryKey: ['public-captcha'] });
    refetchCaptcha();
  }

  const schema = z.object({
    firstName: z.string().trim().min(1, t('portal.form.required')),
    lastName: z.string().trim().min(1, t('portal.form.required')),
    email: z.string().trim().email(t('portal.form.invalidEmail')),
    phone: z.string().trim().min(5, t('portal.form.required')),
    dateOfBirth: z.string().min(1, t('portal.form.required')),
    gender: z.enum(['Male', 'Female'], { errorMap: () => ({ message: t('portal.form.required') }) }),
    nationalityId: z.coerce.number({ invalid_type_error: t('portal.form.required') }).int().positive(),
    countryId: z.coerce.number({ invalid_type_error: t('portal.form.required') }).int().positive(),
  });

  const { register, handleSubmit, formState: { errors, isSubmitting: formSubmitting } } = useForm({
    resolver: zodResolver(schema),
  });

  const otpRequestMutation = useMutation({
    mutationFn: async (email) => (await api.post('/public/otp/request', { email }, { _isAuthCall: true })).data,
  });

  const otpVerifyAndSubmitMutation = useMutation({
    mutationFn: async () => {
      const verifyRes = await api.post(
        '/public/otp/verify',
        { email: formValues.email, code },
        { _isAuthCall: true },
      );
      const { verificationToken } = verifyRes.data.data;

      const appRes = await api.post(
        '/public/applications',
        {
          applicant: {
            firstName: formValues.firstName,
            lastName: formValues.lastName,
            email: formValues.email,
            phone: formValues.phone,
            dateOfBirth: formValues.dateOfBirth,
            gender: formValues.gender,
            nationalityId: formValues.nationalityId,
            countryId: formValues.countryId,
          },
          programId: program.ProgramId,
          verificationToken,
          captchaToken: captcha?.token,
          captchaAnswer: Number(captchaAnswer),
        },
        { _isAuthCall: true },
      );
      return appRes.data.data;
    },
    onSuccess: (data) => {
      setApplication(data);
      setStep('documents');
    },
    onError: (err) => {
      setOtpError(err?.response?.data?.error?.message ?? err.message);
      refreshCaptcha();
    },
  });

  const uploadMutation = useMutation({
    mutationFn: async (file) => {
      const body = new FormData();
      body.append('applicationToken', application.applicationToken);
      body.append('documentType', uploadingType);
      body.append('file', file);
      const res = await api.post(`/public/applications/${application.applicationId}/documents`, body, {
        _isAuthCall: true,
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return res.data.data;
    },
    onSuccess: (_res, file) => {
      setUploadedDocs((docs) => [...docs, { name: file.name, type: uploadingType }]);
    },
  });

  async function onDetailsSubmit(values) {
    setFormValues(values);
    setOtpError('');
    try {
      await otpRequestMutation.mutateAsync(values.email);
      setStep('verify');
    } catch (err) {
      setOtpError(err?.response?.data?.error?.message ?? err.message);
    }
  }

  function onFilePicked(e) {
    const file = e.target.files?.[0];
    if (file) uploadMutation.mutate(file);
    e.target.value = '';
  }

  return (
    <>
      <div className="sis-portal-overlay" onClick={step === 'success' ? onClose : undefined} />
      <div className="sis-portal-app-modal" role="dialog" aria-modal="true">
        <div className="sis-portal-app-head">
          <span />
          <button type="button" className="sis-portal-app-close" onClick={onClose} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>

        {step !== 'success' && <StepDots current={step} />}

        {step === 'details' && (
          <form onSubmit={handleSubmit(onDetailsSubmit)}>
            <div className="sis-portal-app-body">
              <div className="sis-portal-app-eyebrow">{t('portal.app.step1Eyebrow')}</div>
              <h3 className="sis-portal-app-title">{program.ProgramName}</h3>
              <p className="sis-portal-app-sub">{t('portal.app.step1Sub')}</p>

              <div className="sis-portal-field-grid">
                <div>
                  <label className="sis-portal-label">{t('portal.form.firstName')}</label>
                  <input className={`sis-portal-input ${errors.firstName ? 'is-invalid' : ''}`} {...register('firstName')} />
                  {errors.firstName && <div className="sis-portal-error">{errors.firstName.message}</div>}
                </div>
                <div>
                  <label className="sis-portal-label">{t('portal.form.lastName')}</label>
                  <input className={`sis-portal-input ${errors.lastName ? 'is-invalid' : ''}`} {...register('lastName')} />
                  {errors.lastName && <div className="sis-portal-error">{errors.lastName.message}</div>}
                </div>
                <div>
                  <label className="sis-portal-label">{t('portal.form.email')}</label>
                  <input type="email" className={`sis-portal-input ${errors.email ? 'is-invalid' : ''}`} {...register('email')} />
                  {errors.email && <div className="sis-portal-error">{errors.email.message}</div>}
                </div>
                <div>
                  <label className="sis-portal-label">{t('portal.form.phone')}</label>
                  <input className={`sis-portal-input ${errors.phone ? 'is-invalid' : ''}`} {...register('phone')} />
                  {errors.phone && <div className="sis-portal-error">{errors.phone.message}</div>}
                </div>
                <div>
                  <label className="sis-portal-label">{t('portal.form.dateOfBirth')}</label>
                  <input type="date" className={`sis-portal-input ${errors.dateOfBirth ? 'is-invalid' : ''}`} {...register('dateOfBirth')} />
                  {errors.dateOfBirth && <div className="sis-portal-error">{errors.dateOfBirth.message}</div>}
                </div>
                <div>
                  <label className="sis-portal-label">{t('portal.form.gender')}</label>
                  <select className={`sis-portal-select ${errors.gender ? 'is-invalid' : ''}`} {...register('gender')}>
                    <option value="">{t('portal.form.select')}</option>
                    <option value="Male">{t('portal.form.male')}</option>
                    <option value="Female">{t('portal.form.female')}</option>
                  </select>
                  {errors.gender && <div className="sis-portal-error">{errors.gender.message}</div>}
                </div>
                <div>
                  <label className="sis-portal-label">{t('portal.form.nationality')}</label>
                  <select className={`sis-portal-select ${errors.nationalityId ? 'is-invalid' : ''}`} {...register('nationalityId')}>
                    <option value="">{t('portal.form.select')}</option>
                    {lookups?.nationalities?.map((n) => (
                      <option key={n.NationalityId} value={n.NationalityId}>{n.NationalityName}</option>
                    ))}
                  </select>
                  {errors.nationalityId && <div className="sis-portal-error">{errors.nationalityId.message}</div>}
                </div>
                <div>
                  <label className="sis-portal-label">{t('portal.form.country')}</label>
                  <select className={`sis-portal-select ${errors.countryId ? 'is-invalid' : ''}`} {...register('countryId')}>
                    <option value="">{t('portal.form.select')}</option>
                    {lookups?.countries?.map((c) => (
                      <option key={c.CountryId} value={c.CountryId}>{c.CountryName}</option>
                    ))}
                  </select>
                  {errors.countryId && <div className="sis-portal-error">{errors.countryId.message}</div>}
                </div>
              </div>
              {otpError && <div className="sis-portal-error mb-2">{otpError}</div>}
            </div>
            <div className="sis-portal-app-footer">
              <button type="button" className="sis-portal-btn-modal-text" onClick={onClose}>{t('common.cancel')}</button>
              <button type="submit" className="sis-portal-btn-modal sis-portal-btn-modal-primary" disabled={formSubmitting || otpRequestMutation.isPending}>
                {otpRequestMutation.isPending ? <Loader2 size={16} className="spin" /> : null}
                {t('portal.app.sendCode')}
              </button>
            </div>
          </form>
        )}

        {step === 'verify' && (
          <div>
            <div className="sis-portal-app-body">
              <div className="sis-portal-app-eyebrow">{t('portal.app.step2Eyebrow')}</div>
              <h3 className="sis-portal-app-title">{t('portal.app.verifyTitle')}</h3>
              <p className="sis-portal-app-sub">{t('portal.app.verifySub', { email: formValues?.email })}</p>

              <div className="sis-portal-otp-row">
                <input
                  className="sis-portal-input sis-portal-otp-input"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="------"
                />
              </div>
              {otpError && <div className="sis-portal-error mb-2">{otpError}</div>}
              <div className="sis-portal-otp-hint">
                {t('portal.app.didntGetCode')}{' '}
                <button
                  type="button"
                  className="sis-portal-otp-resend"
                  disabled={otpRequestMutation.isPending}
                  onClick={() => { setOtpError(''); otpRequestMutation.mutate(formValues.email); }}
                >
                  {t('portal.app.resend')}
                </button>
              </div>

              <div className="sis-portal-field mt-3">
                <label className="sis-portal-label">{t('portal.app.captchaLabel')}</label>
                <div className="d-flex align-items-center gap-2">
                  <span className="fw-semibold" style={{ minWidth: 90 }}>{captcha?.question ?? '…'}</span>
                  <input
                    className="sis-portal-input"
                    style={{ maxWidth: 100 }}
                    inputMode="numeric"
                    value={captchaAnswer}
                    onChange={(e) => setCaptchaAnswer(e.target.value.replace(/[^0-9-]/g, ''))}
                  />
                  <button type="button" className="btn btn-sm btn-link p-0" title={t('portal.app.captchaRefresh')} onClick={refreshCaptcha}>
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>
            </div>
            <div className="sis-portal-app-footer">
              <button type="button" className="sis-portal-btn-modal-text" onClick={() => setStep('details')}>{t('common.back')}</button>
              <button
                type="button"
                className="sis-portal-btn-modal sis-portal-btn-modal-primary"
                disabled={code.length !== 6 || captchaAnswer === '' || !captcha?.token || otpVerifyAndSubmitMutation.isPending}
                onClick={() => { setOtpError(''); otpVerifyAndSubmitMutation.mutate(); }}
              >
                {otpVerifyAndSubmitMutation.isPending ? <Loader2 size={16} className="spin" /> : null}
                {t('portal.app.verifyAndSubmit')}
              </button>
            </div>
          </div>
        )}

        {step === 'documents' && (
          <div>
            <div className="sis-portal-app-body">
              <div className="sis-portal-app-eyebrow">{t('portal.app.step3Eyebrow')}</div>
              <h3 className="sis-portal-app-title">{t('portal.app.documentsTitle')}</h3>
              <p className="sis-portal-app-sub">{t('portal.app.documentsSub')}</p>

              <div className="sis-portal-field mb-3">
                <label className="sis-portal-label">{t('portal.app.documentType')}</label>
                <select className="sis-portal-select" value={uploadingType} onChange={(e) => setUploadingType(e.target.value)}>
                  {DOC_TYPES.map((dt) => (
                    <option key={dt} value={dt}>{t(`portal.app.docType.${dt}`)}</option>
                  ))}
                </select>
              </div>

              <div className="sis-portal-doc-upload">
                <label htmlFor="portal-doc-input">
                  <Upload size={18} style={{ display: 'block', margin: '0 auto 8px' }} />
                  {uploadMutation.isPending ? t('portal.app.uploading') : t('portal.app.chooseFile')}
                </label>
                <input id="portal-doc-input" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={onFilePicked} disabled={uploadMutation.isPending} />
              </div>

              {uploadedDocs.map((doc, i) => (
                <div className="sis-portal-doc-item" key={i}>
                  <span className="sis-portal-doc-item-icon"><FileText size={16} /></span>
                  <span className="sis-portal-doc-item-name">{doc.name}</span>
                  <span className="sis-portal-doc-item-status done">{t('portal.app.uploaded')}</span>
                </div>
              ))}
            </div>
            <div className="sis-portal-app-footer">
              <button type="button" className="sis-portal-btn-modal-text" onClick={() => setStep('success')}>{t('portal.app.skipForNow')}</button>
              <button type="button" className="sis-portal-btn-modal sis-portal-btn-modal-primary" onClick={() => setStep('success')}>
                {t('portal.app.finish')}
              </button>
            </div>
          </div>
        )}

        {step === 'success' && (
          <div className="sis-portal-app-body">
            <div className="sis-portal-success">
              <div className="sis-portal-success-icon"><CheckCircle2 size={38} /></div>
              <h3 className="sis-portal-app-title">{t('portal.app.successTitle')}</h3>
              <p className="sis-portal-app-sub">{t('portal.app.successSub')}</p>
              <div className="sis-portal-success-number">{application?.applicationNumber}</div>
              <button type="button" className="sis-portal-btn-modal sis-portal-btn-modal-primary" onClick={onClose}>
                {t('common.close')}
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
