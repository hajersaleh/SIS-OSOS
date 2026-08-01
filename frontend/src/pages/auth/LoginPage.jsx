import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { GraduationCap, LogIn, Eye, EyeOff, FileText, Wallet, ShieldCheck, ArrowLeft } from 'lucide-react';
import Swal from 'sweetalert2';

import { useAuth } from '../../hooks/useAuth.jsx';
import useOrgTheme from '../../hooks/useOrgTheme.js';
import './LoginPage.css';

const HIGHLIGHT_ICONS = [FileText, GraduationCap, Wallet];
const HIGHLIGHT_KEYS = [
  { titleKey: 'login.admissionsToEnrollment', tagKey: 'login.seamless' },
  { titleKey: 'login.gradesTranscripts', tagKey: 'login.realTime' },
  { titleKey: 'login.feesPayments', tagKey: 'login.secure' },
];

export default function LoginPage() {
  const { t } = useTranslation();
  const { login, verifyMfaLogin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [serverError, setServerError] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  // Set once login() reports mfaRequired:true — switches the card to the
  // second-factor challenge step. null means "still on the credentials step".
  const [mfaToken, setMfaToken] = useState(null);
  // Public branding endpoint — also live-applies theme colors app-wide (see useOrgTheme.js).
  const branding = useOrgTheme();

  const schema = z.object({
    identifier: z.string().min(1, t('login.usernameRequired')),
    password: z.string().min(1, t('login.passwordRequired')),
  });

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });

  const mfaSchema = z.object({
    code: z
      .string()
      .min(1, t('login.mfaCodeRequired'))
      .regex(/^\d{6}$/, t('login.mfaCodeInvalidFormat')),
  });

  const {
    register: registerMfa,
    handleSubmit: handleMfaSubmit,
    formState: { errors: mfaErrors, isSubmitting: mfaSubmitting },
    reset: resetMfaForm,
  } = useForm({ resolver: zodResolver(mfaSchema) });

  function redirectAfterLogin() {
    const redirectTo = location.state?.from?.pathname ?? '/dashboard';
    navigate(redirectTo, { replace: true });
  }

  async function onSubmit(values) {
    setServerError(null);
    try {
      const result = await login(values.identifier, values.password);
      if (result?.mfaRequired) {
        setMfaToken(result.mfaToken);
        return;
      }
      redirectAfterLogin();
    } catch (err) {
      setServerError(err.message || 'Invalid credentials');
      Swal.fire({ icon: 'error', title: t('login.signInFailed'), text: err.message });
    }
  }

  async function onMfaSubmit(values) {
    setServerError(null);
    try {
      await verifyMfaLogin(mfaToken, values.code);
      redirectAfterLogin();
    } catch (err) {
      setServerError(err.message || t('login.mfaVerifyFailed'));
      Swal.fire({ icon: 'error', title: t('login.mfaVerifyFailed'), text: err.message });
    }
  }

  function backToCredentials() {
    setMfaToken(null);
    setServerError(null);
    resetMfaForm();
  }

  const orgName = branding?.name ?? t('login.eyebrow');
  const year = new Date().getFullYear();

  return (
    <div className="sis-login-page">
      <div
        className={`sis-login-bg ${!branding?.loginBackgroundUrl ? 'sis-login-bg--fallback' : ''}`}
        style={branding?.loginBackgroundUrl ? { backgroundImage: `url(${branding.loginBackgroundUrl})` } : undefined}
      />
      <div className="sis-login-scrim" />
      <div className="sis-login-grain" />

      <div className="sis-login-brand">
        <div className="sis-login-brand-mark">
          {branding?.logoUrl ? (
            <img src={branding.logoUrl} alt={orgName} />
          ) : (
            <GraduationCap size={22} color="#fff" />
          )}
        </div>
        <div>
          <div className="sis-login-brand-name">{orgName}</div>
          <div className="sis-login-brand-eyebrow">{t('login.eyebrow')}</div>
        </div>
      </div>

      <div className="sis-login-hero">
        <p className="sis-login-hero-sub">{t('login.subtitle')}</p>
      </div>

      <div className="sis-login-highlights">
        <div className="sis-login-highlights-head">
          <span className="sis-login-pulse" />
          {t('login.whatsInside')}
        </div>
        {HIGHLIGHT_KEYS.map((h, i) => {
          const Icon = HIGHLIGHT_ICONS[i];
          return (
            <div className="sis-login-highlight-row" key={h.titleKey}>
              <span className="sis-login-highlight-icon"><Icon size={15} /></span>
              <span className="sis-login-highlight-title">{t(h.titleKey)}</span>
              <span className="sis-login-highlight-tag">{t(h.tagKey)}</span>
            </div>
          );
        })}
      </div>

      <div className="sis-login-footer">
        {t('login.footer', { year, org: orgName })}
      </div>

      <div className="sis-login-card-wrap">
        <div className="sis-login-card">
          {mfaToken ? (
            <>
              <h2 className="sis-login-card-title">
                <ShieldCheck size={18} style={{ marginInlineEnd: 6, verticalAlign: '-3px' }} />
                {t('login.mfaTitle')}
              </h2>
              <p className="sis-login-card-sub">{t('login.mfaSubtitle')}</p>

              {serverError && <div className="sis-login-alert" role="alert">{serverError}</div>}

              <form onSubmit={handleMfaSubmit(onMfaSubmit)} noValidate>
                <div className="sis-login-field">
                  <label className="sis-login-label" htmlFor="mfa-code">{t('login.mfaCodeLabel')}</label>
                  <div className="sis-login-input-wrap">
                    <input
                      id="mfa-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      autoFocus
                      className={`sis-login-input ${mfaErrors.code ? 'is-invalid' : ''}`}
                      {...registerMfa('code')}
                    />
                  </div>
                  {mfaErrors.code && <div className="sis-login-error">{mfaErrors.code.message}</div>}
                </div>

                <button type="submit" className="sis-login-submit" disabled={mfaSubmitting} style={{ marginTop: 8 }}>
                  <ShieldCheck size={16} />
                  {mfaSubmitting ? t('login.mfaVerifying') : t('login.mfaVerify')}
                </button>
                <button
                  type="button"
                  className="sis-login-input-icon-btn"
                  style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 6 }}
                  onClick={backToCredentials}
                >
                  <ArrowLeft size={14} /> {t('login.mfaBack')}
                </button>
              </form>
            </>
          ) : (
            <>
              <h2 className="sis-login-card-title">{t('login.welcome')}</h2>
              <p className="sis-login-card-sub">{t('login.signInSubtitle')}</p>

              {serverError && <div className="sis-login-alert" role="alert">{serverError}</div>}

              <form onSubmit={handleSubmit(onSubmit)} noValidate>
                <div className="sis-login-field">
                  <label className="sis-login-label" htmlFor="identifier">{t('login.usernameOrEmail')}</label>
                  <div className="sis-login-input-wrap">
                    <input
                      id="identifier"
                      type="text"
                      autoComplete="username"
                      className={`sis-login-input ${errors.identifier ? 'is-invalid' : ''}`}
                      {...register('identifier')}
                    />
                  </div>
                  {errors.identifier && <div className="sis-login-error">{errors.identifier.message}</div>}
                </div>

                <div className="sis-login-field">
                  <label className="sis-login-label" htmlFor="password">{t('login.password')}</label>
                  <div className="sis-login-input-wrap">
                    <input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      className={`sis-login-input ${errors.password ? 'is-invalid' : ''}`}
                      style={{ paddingInlineEnd: 40 }}
                      {...register('password')}
                    />
                    <button
                      type="button"
                      className="sis-login-input-icon-btn"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? t('common.hidePassword') : t('common.showPassword')}
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {errors.password && <div className="sis-login-error">{errors.password.message}</div>}
                </div>

                <button type="submit" className="sis-login-submit" disabled={isSubmitting} style={{ marginTop: 8 }}>
                  <LogIn size={16} />
                  {isSubmitting ? t('login.signingIn') : t('login.signIn')}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
