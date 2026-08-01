/**
 * SecurityPage — self-service Two-Factor Authentication (TOTP/MFA) enrollment.
 *
 * There is no admin-facing "Security" module yet in the SIS nav, so this page
 * lives under a minimal /account/security route reachable from a small link
 * in the sidebar — every authenticated user manages their own MFA, so no
 * RoleGuard/permission gate is needed (server-side auth on every endpoint is
 * the real guard).
 *
 * Flow:
 *   1. GET current status from useAuth().user.mfaEnabled (from /auth/me or login).
 *   2. Enable  → POST /auth/mfa/setup  (secret + otpauth URI, rendered as a QR code)
 *              → POST /auth/mfa/verify (6-digit code confirms enrollment)
 *   3. Disable → POST /auth/mfa/disable (requires a currently-valid 6-digit code)
 */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, ShieldOff, Loader2, KeyRound } from 'lucide-react';
import QRCode from 'qrcode';
import Swal from 'sweetalert2';

import useApi from '../../hooks/useApi.js';
import { useAuth } from '../../hooks/useAuth.jsx';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

export default function SecurityPage() {
  const { t } = useTranslation();
  const api = useApi();
  const { user } = useAuth();

  const [mfaEnabled, setMfaEnabled] = useState(Boolean(user?.mfaEnabled));
  const [enrolling, setEnrolling] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [otpauthUrl, setOtpauthUrl] = useState(null);
  const [manualSecret, setManualSecret] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState(null);
  const [code, setCode] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState(null);

  useEffect(() => {
    setMfaEnabled(Boolean(user?.mfaEnabled));
  }, [user?.mfaEnabled]);

  useEffect(() => {
    let cancelled = false;
    if (!otpauthUrl) {
      setQrDataUrl(null);
      return undefined;
    }
    QRCode.toDataURL(otpauthUrl, { width: 220, margin: 1 })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [otpauthUrl]);

  async function startEnrollment() {
    setFieldError(null);
    setBusy(true);
    try {
      const { data } = await api.post('/auth/mfa/setup');
      setOtpauthUrl(data?.data?.otpauthUrl ?? null);
      setManualSecret(data?.data?.secret ?? null);
      setEnrolling(true);
      setCode('');
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('security.setupFailed'), text: errText(err, t) });
    } finally {
      setBusy(false);
    }
  }

  function cancelEnrollment() {
    setEnrolling(false);
    setOtpauthUrl(null);
    setManualSecret(null);
    setQrDataUrl(null);
    setCode('');
    setFieldError(null);
  }

  async function confirmEnrollment(e) {
    e.preventDefault();
    setFieldError(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setFieldError(t('security.codeInvalidFormat'));
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/mfa/verify', { code: code.trim() });
      setMfaEnabled(true);
      cancelEnrollment();
      Swal.fire({ icon: 'success', title: t('security.enableSuccess') });
    } catch (err) {
      setFieldError(errText(err, t));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDisable(e) {
    e.preventDefault();
    setFieldError(null);
    if (!/^\d{6}$/.test(disableCode.trim())) {
      setFieldError(t('security.codeInvalidFormat'));
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/mfa/disable', { code: disableCode.trim() });
      setMfaEnabled(false);
      setDisabling(false);
      setDisableCode('');
      Swal.fire({ icon: 'success', title: t('security.disableSuccess') });
    } catch (err) {
      setFieldError(errText(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container-fluid py-3">
      <h4 className="mb-3">{t('security.title')}</h4>

      <div className="card shadow-sm" style={{ maxWidth: 560 }}>
        <div className="card-body">
          <div className="d-flex align-items-start justify-content-between gap-3">
            <div>
              <h5 className="card-title d-flex align-items-center gap-2 mb-1">
                {mfaEnabled ? <ShieldCheck size={18} className="text-success" /> : <ShieldOff size={18} className="text-secondary" />}
                {t('security.mfaCardTitle')}
              </h5>
              <p className="text-muted small mb-2">{t('security.mfaCardSubtitle')}</p>
            </div>
            <span className={`badge ${mfaEnabled ? 'text-bg-success' : 'text-bg-secondary'}`}>
              {mfaEnabled ? t('security.statusEnabled') : t('security.statusDisabled')}
            </span>
          </div>

          {!mfaEnabled && !enrolling && (
            <button type="button" className="btn btn-primary btn-sm mt-2" onClick={startEnrollment} disabled={busy}>
              {busy ? <Loader2 size={14} className="spin me-1" /> : <KeyRound size={14} className="me-1" />}
              {t('security.enableButton')}
            </button>
          )}

          {enrolling && (
            <form onSubmit={confirmEnrollment} className="mt-3 border-top pt-3">
              <p className="small mb-2">{t('security.scanInstructions')}</p>
              <div className="d-flex flex-column align-items-center gap-2 mb-3">
                {qrDataUrl && <img src={qrDataUrl} alt="MFA QR code" width={220} height={220} />}
                {manualSecret && (
                  <div className="small text-center">
                    <div className="text-muted">{t('security.manualEntryLabel')}</div>
                    <code className="user-select-all">{manualSecret}</code>
                  </div>
                )}
              </div>
              <div className="mb-2">
                <label className="form-label small" htmlFor="mfa-confirm-code">{t('security.codeLabel')}</label>
                <input
                  id="mfa-confirm-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  className={`form-control ${fieldError ? 'is-invalid' : ''}`}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoComplete="one-time-code"
                />
                {fieldError && <div className="invalid-feedback d-block">{fieldError}</div>}
              </div>
              <div className="d-flex gap-2">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                  {busy ? t('security.confirming') : t('security.confirmButton')}
                </button>
                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={cancelEnrollment} disabled={busy}>
                  {t('security.cancelSetup')}
                </button>
              </div>
            </form>
          )}

          {mfaEnabled && !disabling && (
            <button
              type="button"
              className="btn btn-outline-danger btn-sm mt-2"
              onClick={() => {
                setDisabling(true);
                setDisableCode('');
                setFieldError(null);
              }}
              disabled={busy}
            >
              {t('security.disableButton')}
            </button>
          )}

          {mfaEnabled && disabling && (
            <form onSubmit={confirmDisable} className="mt-3 border-top pt-3">
              <div className="mb-2">
                <label className="form-label small" htmlFor="mfa-disable-code">{t('security.disableCodeLabel')}</label>
                <input
                  id="mfa-disable-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  className={`form-control ${fieldError ? 'is-invalid' : ''}`}
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                  autoComplete="one-time-code"
                />
                {fieldError && <div className="invalid-feedback d-block">{fieldError}</div>}
              </div>
              <div className="d-flex gap-2">
                <button type="submit" className="btn btn-danger btn-sm" disabled={busy}>
                  {busy ? t('security.disabling') : t('security.disableConfirm')}
                </button>
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm"
                  onClick={() => {
                    setDisabling(false);
                    setFieldError(null);
                  }}
                  disabled={busy}
                >
                  {t('security.cancelSetup')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
