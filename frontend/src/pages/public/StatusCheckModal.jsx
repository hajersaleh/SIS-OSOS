/**
 * StatusCheckModal — applicant self-service, the piece that was missing
 * after "submitted for review": look up an existing application by number +
 * email, OTP-verify ownership (same two-factor pattern as ApplicationModal),
 * then view live status and — if a decision has been made — accept or
 * decline the offer directly, no staff relay required.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { X, Loader2, FileText, CheckCircle2, XCircle } from 'lucide-react';

import useApi from '../../hooks/useApi';

const STEPS = ['lookup', 'verify', 'status'];

function StepDots({ current }) {
  const idx = STEPS.indexOf(current);
  return (
    <div className="sis-portal-steps">
      {STEPS.map((s, i) => (
        <div key={s} className={`sis-portal-step-dot ${i < idx ? 'is-done' : i === idx ? 'is-active' : ''}`}>
          <span />
        </div>
      ))}
    </div>
  );
}

const STATUS_TONE = {
  Draft: 'neutral',
  Submitted: 'info',
  UnderReview: 'info',
  Approved: 'success',
  Enrolled: 'success',
  Rejected: 'danger',
  Cancelled: 'danger',
  Waitlisted: 'warning',
};

function fmtDate(v) {
  if (!v) return null;
  try {
    return new Date(v).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return null;
  }
}

export default function StatusCheckModal({ onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const [step, setStep] = useState('lookup');
  const [lookup, setLookup] = useState({ applicationNumber: '', email: '' });
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [applicationToken, setApplicationToken] = useState(null);
  const [status, setStatus] = useState(null);
  const [offerMessage, setOfferMessage] = useState('');

  const otpRequestMutation = useMutation({
    mutationFn: async () => (await api.post('/public/status/otp/request', lookup, { _isAuthCall: true })).data,
  });

  const otpVerifyMutation = useMutation({
    mutationFn: async () =>
      (await api.post('/public/status/otp/verify', { ...lookup, code }, { _isAuthCall: true })).data.data,
    onSuccess: (data) => {
      setApplicationToken(data.applicationToken);
      setStatus(data.status);
      setStep('status');
    },
    onError: (err) => setError(err?.response?.data?.error?.message ?? err.message),
  });

  const respondMutation = useMutation({
    mutationFn: async (action) =>
      (
        await api.post(
          '/public/offers/respond',
          { applicationId: status.applicationId, applicationToken, action },
          { _isAuthCall: true },
        )
      ).data.data,
    onSuccess: (data, action) => {
      setStatus(data);
      setOfferMessage(action === 'Accept' ? t('portal.status.offerAcceptedMsg') : t('portal.status.offerDeclinedMsg'));
    },
    onError: (err) => setError(err?.response?.data?.error?.message ?? err.message),
  });

  async function onLookupSubmit(e) {
    e.preventDefault();
    setError('');
    try {
      await otpRequestMutation.mutateAsync();
      setStep('verify');
    } catch (err) {
      setError(err?.response?.data?.error?.message ?? err.message);
    }
  }

  const tone = status ? STATUS_TONE[status.status] ?? 'neutral' : 'neutral';
  const offer = status?.offer;
  const canRespond = offer && offer.status === 'Issued';

  return (
    <>
      <div className="sis-portal-overlay" onClick={onClose} />
      <div className="sis-portal-app-modal" role="dialog" aria-modal="true">
        <div className="sis-portal-app-head">
          <span />
          <button type="button" className="sis-portal-app-close" onClick={onClose} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>

        {step !== 'status' && <StepDots current={step} />}

        {step === 'lookup' && (
          <form onSubmit={onLookupSubmit}>
            <div className="sis-portal-app-body">
              <div className="sis-portal-app-eyebrow">{t('portal.status.eyebrow')}</div>
              <h3 className="sis-portal-app-title">{t('portal.status.lookupTitle')}</h3>
              <p className="sis-portal-app-sub">{t('portal.status.lookupSub')}</p>

              <div className="sis-portal-field mb-3">
                <label className="sis-portal-label">{t('portal.status.applicationNumber')}</label>
                <input
                  className="sis-portal-input"
                  placeholder="APP-2026-000000"
                  value={lookup.applicationNumber}
                  onChange={(e) => setLookup((v) => ({ ...v, applicationNumber: e.target.value }))}
                  required
                />
              </div>
              <div className="sis-portal-field">
                <label className="sis-portal-label">{t('portal.form.email')}</label>
                <input
                  type="email"
                  className="sis-portal-input"
                  value={lookup.email}
                  onChange={(e) => setLookup((v) => ({ ...v, email: e.target.value }))}
                  required
                />
              </div>
              {error && <div className="sis-portal-error mb-2">{error}</div>}
            </div>
            <div className="sis-portal-app-footer">
              <button type="button" className="sis-portal-btn-modal-text" onClick={onClose}>{t('common.cancel')}</button>
              <button type="submit" className="sis-portal-btn-modal sis-portal-btn-modal-primary" disabled={otpRequestMutation.isPending}>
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
              <p className="sis-portal-app-sub">{t('portal.app.verifySub', { email: lookup.email })}</p>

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
              {error && <div className="sis-portal-error mb-2">{error}</div>}
              <div className="sis-portal-otp-hint">
                {t('portal.app.didntGetCode')}{' '}
                <button
                  type="button"
                  className="sis-portal-otp-resend"
                  disabled={otpRequestMutation.isPending}
                  onClick={() => { setError(''); otpRequestMutation.mutate(); }}
                >
                  {t('portal.app.resend')}
                </button>
              </div>
            </div>
            <div className="sis-portal-app-footer">
              <button type="button" className="sis-portal-btn-modal-text" onClick={() => setStep('lookup')}>{t('common.back')}</button>
              <button
                type="button"
                className="sis-portal-btn-modal sis-portal-btn-modal-primary"
                disabled={code.length !== 6 || otpVerifyMutation.isPending}
                onClick={() => { setError(''); otpVerifyMutation.mutate(); }}
              >
                {otpVerifyMutation.isPending ? <Loader2 size={16} className="spin" /> : null}
                {t('portal.status.verifyAndView')}
              </button>
            </div>
          </div>
        )}

        {step === 'status' && status && (
          <div>
            <div className="sis-portal-app-body">
              <div className="sis-portal-app-eyebrow">{status.applicationNumber}</div>
              <h3 className="sis-portal-app-title">{status.program?.programName ?? t('portal.status.title')}</h3>
              <span className={`sis-portal-status-badge tone-${tone}`}>{t(`portal.status.value.${status.status}`, status.status)}</span>

              <div className="sis-portal-status-timeline">
                {fmtDate(status.applicationDate) && (
                  <div className="sis-portal-status-row">
                    <span>{t('portal.status.applied')}</span>
                    <span>{fmtDate(status.applicationDate)}</span>
                  </div>
                )}
                {fmtDate(status.submittedDate) && (
                  <div className="sis-portal-status-row">
                    <span>{t('portal.status.submitted')}</span>
                    <span>{fmtDate(status.submittedDate)}</span>
                  </div>
                )}
                {fmtDate(status.reviewedDate) && (
                  <div className="sis-portal-status-row">
                    <span>{t('portal.status.reviewed')}</span>
                    <span>{fmtDate(status.reviewedDate)}</span>
                  </div>
                )}
              </div>

              {status.documents?.length > 0 && (
                <div className="mt-3">
                  {status.documents.map((d, i) => (
                    <div className="sis-portal-doc-item" key={i}>
                      <span className="sis-portal-doc-item-icon"><FileText size={16} /></span>
                      <span className="sis-portal-doc-item-name">{d.fileName}</span>
                      <span className={`sis-portal-doc-item-status ${d.isVerified ? 'done' : 'pending'}`}>
                        {d.isVerified ? t('portal.status.verified') : t('portal.status.pendingReview')}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {offer && (
                <div className="sis-portal-offer-card">
                  <div className="sis-portal-offer-head">
                    <span>{t('portal.status.offerNumber')}: {offer.offerNumber}</span>
                    <span className={`sis-portal-status-badge tone-${offer.status === 'Accepted' ? 'success' : offer.status === 'Declined' ? 'danger' : 'warning'}`}>
                      {t(`portal.status.offerValue.${offer.status}`, offer.status)}
                    </span>
                  </div>
                  <p className="sis-portal-offer-program">{offer.programName}</p>
                  {offer.status === 'Issued' && (
                    <p className="sis-portal-offer-expiry">{t('portal.status.respondBy', { date: fmtDate(offer.expiryDate) })}</p>
                  )}
                  {offer.conditionalNotes && <p className="sis-portal-offer-notes">{offer.conditionalNotes}</p>}

                  {offerMessage && <div className="sis-portal-offer-message">{offerMessage}</div>}
                  {error && <div className="sis-portal-error mb-2">{error}</div>}

                  {canRespond && (
                    <div className="sis-portal-offer-actions">
                      <button
                        type="button"
                        className="sis-portal-btn-modal sis-portal-btn-modal-decline"
                        disabled={respondMutation.isPending}
                        onClick={() => { setError(''); respondMutation.mutate('Decline'); }}
                      >
                        <XCircle size={15} /> {t('portal.status.declineOffer')}
                      </button>
                      <button
                        type="button"
                        className="sis-portal-btn-modal sis-portal-btn-modal-primary"
                        disabled={respondMutation.isPending}
                        onClick={() => { setError(''); respondMutation.mutate('Accept'); }}
                      >
                        {respondMutation.isPending ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={15} />}
                        {t('portal.status.acceptOffer')}
                      </button>
                    </div>
                  )}
                  {offer.status === 'Accepted' && (
                    <p className="sis-portal-offer-followup">{t('portal.status.acceptedFollowup')}</p>
                  )}
                </div>
              )}

              {!offer && status.status === 'UnderReview' && (
                <p className="sis-portal-app-sub mt-3">{t('portal.status.stillReviewing')}</p>
              )}
              {!offer && status.status === 'Submitted' && (
                <p className="sis-portal-app-sub mt-3">{t('portal.status.stillReviewing')}</p>
              )}
            </div>
            <div className="sis-portal-app-footer">
              <span />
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
