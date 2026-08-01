/**
 * StudentIdCardModal
 * ----------------------------------------------------------------------------
 * Printable-style student ID card, reached from the Student Directory's row
 * actions ("ID Card") and StudentDetailPage's header. Renders a CR80-ratio
 * card with a 3D CSS flip between a front face (photo, name/number, campus +
 * faculty, issue/expiry date, org branding) and a back face (lost-card
 * instructions). Branding (org name/logo/colors/login background) comes from
 * the same `useOrgTheme()` hook the login screen and sidebar already use, so
 * the card always reflects whatever the organization has configured.
 *
 * Print renders a separate flat (non-3D-transformed) front-then-back layout
 * — 3D `transform`/`backface-visibility` is unreliable across browsers' print
 * engines, so the interactive flip view is screen-only and print gets its own
 * stacked, to-scale (CR80, 3.375in x 2.125in) block via `@media print`.
 *
 * Renewal: the card's expiry is issueDate + 1yr, computed client-side. Issue
 * date prefers the persisted `CardIssueDate` (set by POST /:id/card/renew,
 * a staff-only action — Registrar's Office, not self-service) and falls back
 * to EnrollmentDate/CreatedDate for a student who has never been renewed.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { RotateCw, IdCard, Printer, RefreshCcw } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import { RESOURCES } from '../../config/permissions.js';
import useOrgTheme from '../../hooks/useOrgTheme';
import Modal from '../../components/common/Modal';
import './StudentIdCard.css';

function fmtDate(d) {
  return d ? d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' }) : '—';
}

function CardFront({ student, branding, initials, issueDate, expiryDate, isExpired, t }) {
  return (
    <>
      <div
        className={`sis-idcard-bg ${!branding?.loginBackgroundUrl ? 'sis-idcard-bg--fallback' : ''}`}
        style={branding?.loginBackgroundUrl ? { backgroundImage: `url(${branding.loginBackgroundUrl})` } : undefined}
      />
      <div className="sis-idcard-scrim" />

      <div className="sis-idcard-content">
        <div className="sis-idcard-org">
          <div className="sis-idcard-org-mark">
            {branding?.logoUrl ? <img src={branding.logoUrl} alt="" /> : <IdCard size={16} />}
          </div>
          <span className="sis-idcard-org-name">{branding?.name ?? t('app.name', 'SIS')}</span>
        </div>

        <div className="sis-idcard-main">
          <div className="sis-idcard-photo">
            {student.Photo ? <img src={student.Photo} alt="" /> : <span>{initials}</span>}
          </div>
          <div className="sis-idcard-identity">
            <div className="sis-idcard-name">{student.FullName}</div>
            <div className="sis-idcard-number">{student.StudentNumber}</div>
            <div className="sis-idcard-line">{student.CampusName ?? '—'}</div>
            <div className="sis-idcard-line">{student.FacultyName ?? student.ProgramName ?? '—'}</div>
          </div>
        </div>

        <div className="sis-idcard-footer-row">
          <div className="sis-idcard-dates">
            <div>
              <span className="sis-idcard-date-label">{t('students.issueDate')}</span>
              <span>{fmtDate(issueDate)}</span>
            </div>
            <div>
              <span className="sis-idcard-date-label">{t('students.expiryDate')}</span>
              <span>{fmtDate(expiryDate)}</span>
            </div>
          </div>
          <span className={`sis-idcard-role ${isExpired ? 'sis-idcard-role--expired' : ''}`}>
            {isExpired ? t('students.cardExpired') : t('students.idCardRole')}
          </span>
        </div>
      </div>
    </>
  );
}

function CardBack({ student, branding, t }) {
  return (
    <>
      <div className="sis-idcard-stripe" />
      <div className="sis-idcard-back-content">
        <div className="sis-idcard-back-title">{t('students.idCardBackTitle')}</div>
        <p className="sis-idcard-back-text">
          {t('students.idCardBackInstructions', { orgName: branding?.name ?? t('app.name', 'SIS') })}
        </p>
        <p className="sis-idcard-back-footer">{t('students.idCardBackFooter')}</p>
        <div className="sis-idcard-barcode">
          {Array.from({ length: 28 }).map((_, i) => (
            <span key={i} style={{ width: i % 5 === 0 ? 3 : 1 }} />
          ))}
        </div>
        <div className="sis-idcard-barcode-number">{student.StudentNumber}</div>
      </div>
    </>
  );
}

export default function StudentIdCardModal({ student: initialStudent, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const branding = useOrgTheme();
  const [flipped, setFlipped] = useState(false);
  const [student, setStudent] = useState(initialStudent);

  const canRenew = hasPermission(RESOURCES.STUDENTS, 'UPDATE');

  const { issueDate, expiryDate, isExpired } = useMemo(() => {
    const base = student.CardIssueDate ?? student.EnrollmentDate ?? student.CreatedDate;
    const issue = base ? new Date(base) : null;
    const expiry = issue ? new Date(issue.getFullYear() + 1, issue.getMonth(), issue.getDate()) : null;
    return { issueDate: issue, expiryDate: expiry, isExpired: expiry ? expiry.getTime() < Date.now() : false };
  }, [student.CardIssueDate, student.EnrollmentDate, student.CreatedDate]);

  const renewMutation = useMutation({
    mutationFn: async () => (await api.post(`/students/${student.StudentId}/card/renew`)).data,
    onSuccess: (res) => {
      setStudent((prev) => ({ ...prev, ...res?.data }));
      queryClient.invalidateQueries({ queryKey: ['student', student.StudentId] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      Swal.fire({ icon: 'success', title: t('students.cardRenewed'), timer: 1800, showConfirmButton: false });
    },
    onError: (err) => {
      Swal.fire({
        icon: 'error',
        title: t('students.cardRenewFailed'),
        text: err?.response?.data?.error?.message ?? err.message,
      });
    },
  });

  async function confirmRenew() {
    const confirmed = await Swal.fire({
      icon: 'question',
      title: t('students.renewConfirmTitle'),
      text: t('students.renewConfirmText', { date: fmtDate(new Date()) }),
      showCancelButton: true,
      confirmButtonText: t('students.renewCard'),
    });
    if (!confirmed.isConfirmed) return;
    renewMutation.mutate();
  }

  const initials = `${student.FirstName?.[0] ?? ''}${student.LastName?.[0] ?? ''}`;
  const faceProps = { student, branding, initials, issueDate, expiryDate, isExpired, t };

  return (
    <Modal
      title={t('students.studentIdCard')}
      size="md"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>
            {t('common.close')}
          </button>
          <button type="button" className="btn btn-outline-secondary d-flex align-items-center gap-2" onClick={() => window.print()}>
            <Printer size={16} /> {t('common.print')}
          </button>
          {canRenew && (
            <button
              type="button"
              className={`btn d-flex align-items-center gap-2 ${isExpired ? 'btn-danger' : 'btn-outline-secondary'}`}
              onClick={confirmRenew}
              disabled={renewMutation.isPending}
            >
              <RefreshCcw size={16} /> {renewMutation.isPending ? t('students.saving') : t('students.renewCard')}
            </button>
          )}
          <button type="button" className="btn btn-primary d-flex align-items-center gap-2" onClick={() => setFlipped((f) => !f)}>
            <RotateCw size={16} /> {t('students.flipCard')}
          </button>
        </>
      }
    >
      {/* Interactive flip view — screen only, hidden from print via CSS. */}
      <div className="sis-idcard-scene sis-idcard-screen-only">
        <div className={`sis-idcard ${flipped ? 'is-flipped' : ''}`} onClick={() => setFlipped((f) => !f)} role="presentation">
          <div className="sis-idcard-face sis-idcard-front">
            <CardFront {...faceProps} />
          </div>
          <div className="sis-idcard-face sis-idcard-back sis-idcard-back-theme">
            <CardBack student={student} branding={branding} t={t} />
          </div>
        </div>
      </div>
      <div className="text-center text-muted small mt-3 sis-idcard-screen-only">
        {t('students.idCard')}: {flipped ? t('students.idCardBack') : t('students.idCardFront')}
        {student.CardRenewalCount > 0 && (
          <> · {t('students.renewedCount', { count: student.CardRenewalCount })}</>
        )}
      </div>

      {/* Flat front-then-back layout — print only. 3D transforms don't print
          reliably across browsers, so print gets its own non-flipped block. */}
      <div className="sis-idcard-print">
        <div className="sis-idcard-print-face">
          <CardFront {...faceProps} />
        </div>
        <div className="sis-idcard-print-face sis-idcard-print-face--back sis-idcard-back-theme">
          <CardBack student={student} branding={branding} t={t} />
        </div>
      </div>
    </Modal>
  );
}
