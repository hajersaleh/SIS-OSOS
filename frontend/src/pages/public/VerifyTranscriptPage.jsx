/**
 * VerifyTranscriptPage — public (no-login) QR-scan landing page at
 * /verify/:code (STU-A-04). An employer or third party scans the QR code
 * printed on an official/unofficial transcript, lands here, and gets a
 * public-safe confirmation that the document was genuinely issued — never
 * grade data. Deliberately minimal: no nav, no app chrome, just a single
 * verification card, matching the navy/cream/gold "academic prestige"
 * treatment established by AdmissionsPortalPage.
 *
 * Uses `_isAuthCall: true` on the request (same convention as the rest of
 * the public portal) so a 404 here never trips the shared axios session-
 * expiry interceptor for this anonymous visitor.
 */
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ShieldCheck, ShieldAlert, Loader2, GraduationCap, CalendarDays, FileText, User } from 'lucide-react';

import useApi from '../../hooks/useApi';
import './VerifyTranscriptPage.css';

function fmtDate(value) {
  if (!value) return '-';
  try {
    return new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return '-';
  }
}

export default function VerifyTranscriptPage() {
  const { code } = useParams();
  const api = useApi();
  const [status, setStatus] = useState('loading'); // 'loading' | 'found' | 'notFound'
  const [result, setResult] = useState(null);

  useEffect(() => {
    let cancelled = false;

    async function run() {
      setStatus('loading');
      try {
        const res = await api.get(`/public/verify/${encodeURIComponent(code)}`, { _isAuthCall: true });
        if (cancelled) return;
        setResult(res.data?.data ?? null);
        setStatus('found');
      } catch {
        if (cancelled) return;
        setResult(null);
        setStatus('notFound');
      }
    }

    if (code) {
      run();
    } else {
      setStatus('notFound');
    }

    return () => {
      cancelled = true;
    };
  }, [code, api]);

  return (
    <div className="sis-verify">
      <div className="sis-verify-header">
        <span className="sis-verify-brand-mark">
          <GraduationCap size={18} />
        </span>
        <span className="sis-verify-brand-name">Document Verification</span>
      </div>

      <div className="sis-verify-card">
        {status === 'loading' && (
          <div className="sis-verify-state">
            <Loader2 size={40} className="sis-verify-spin" />
            <p className="sis-verify-state-text">Checking verification code…</p>
          </div>
        )}

        {status === 'found' && result && (
          <div className="sis-verify-result sis-verify-result--ok">
            <span className="sis-verify-badge sis-verify-badge--ok">
              <ShieldCheck size={30} />
            </span>
            <h1 className="sis-verify-title">Verified</h1>
            <p className="sis-verify-subtitle">
              This document was genuinely issued by the institution&apos;s Student Information System.
            </p>

            <dl className="sis-verify-details">
              <div className="sis-verify-detail-row">
                <dt><User size={15} /> Student</dt>
                <dd>{result.studentFullName}</dd>
              </div>
              <div className="sis-verify-detail-row">
                <dt><GraduationCap size={15} /> Program</dt>
                <dd>{result.programName ?? '-'}</dd>
              </div>
              <div className="sis-verify-detail-row">
                <dt><CalendarDays size={15} /> Issue date</dt>
                <dd>{fmtDate(result.issuedDate)}</dd>
              </div>
              <div className="sis-verify-detail-row">
                <dt><FileText size={15} /> Document type</dt>
                <dd>
                  <span className={`sis-verify-pill ${result.documentType === 'Official' ? 'is-official' : 'is-unofficial'}`}>
                    {result.documentType}
                  </span>
                </dd>
              </div>
            </dl>

            <p className="sis-verify-footnote">
              For confidentiality, grades and transcript contents are not shown here. Contact the issuing
              institution's registrar to confirm academic content.
            </p>
          </div>
        )}

        {status === 'notFound' && (
          <div className="sis-verify-result sis-verify-result--bad">
            <span className="sis-verify-badge sis-verify-badge--bad">
              <ShieldAlert size={30} />
            </span>
            <h1 className="sis-verify-title">Not Found</h1>
            <p className="sis-verify-subtitle">
              This verification code doesn&apos;t match any issued document. Double-check the code or QR
              image, or contact the issuing institution directly if you believe this is an error.
            </p>
          </div>
        )}
      </div>

      <Link to="/main" className="sis-verify-back-link">
        Visit institution homepage
      </Link>
    </div>
  );
}
