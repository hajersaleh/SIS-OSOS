/**
 * ApplicationDetailPage — single admission application (PRD Phase 4).
 * Applicant summary, ranked choices, funding declaration, document checklist
 * (add metadata + verify), workflow status, offer panel (accept/decline) and
 * the convert-to-student dialog (batch picker → one-time portal credentials).
 */

import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { ArrowLeft, Send, FilePlus2, Search, GraduationCap, CheckCircle2, XCircle, ListOrdered, ArrowUpCircle, RefreshCw, ShieldAlert, Mail, MessageSquare, Bell } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import DocumentInspectorModal from './DocumentInspectorModal';
import EligibilityBadge from './EligibilityBadge';

function errText(err) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || 'Request failed';
}

const fmtDate = (d) => (d ? String(d).slice(0, 10) : '—');

const DOCUMENT_TYPES = ['NationalID', 'Passport', 'HighSchoolCertificate', 'Transcript', 'Photo', 'SponsorLetter', 'EnglishTestScore', 'Other'];

export default function ApplicationDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const api = useApi();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const [docModal, setDocModal] = useState(false);
  const [docType, setDocType] = useState('');
  const [docFile, setDocFile] = useState(null);
  const [docUploading, setDocUploading] = useState(false);
  const [inspectDoc, setInspectDoc] = useState(null);
  const [convertModal, setConvertModal] = useState(false);
  const [batchId, setBatchId] = useState('');

  const { data: app, isLoading } = useQuery({
    queryKey: ['admission-application', id],
    queryFn: async () => (await api.get(`/admissions/applications/${id}`)).data?.data,
  });

  const { data: communications = [] } = useQuery({
    queryKey: ['admission-application-communications', id],
    queryFn: async () => (await api.get(`/admissions/applications/${id}/communications`)).data?.data ?? [],
  });

  const { data: batches = [] } = useQuery({
    queryKey: ['batches-for-offer', app?.offer?.ProgramId],
    queryFn: async () => (await api.get(`/masters/batches?programId=${app.offer.ProgramId}`)).data?.data ?? [],
    enabled: Boolean(convertModal && app?.offer?.ProgramId),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['admission-application', id] });

  const act = useMutation({
    mutationFn: async ({ url, body }) => (await api.post(url, body ?? {})).data?.data,
    onSuccess: () => invalidate(),
    onError: (err) => Swal.fire({ icon: 'error', title: t('admissions.actionFailed'), text: errText(err) }),
  });

  async function submitApplication() {
    const c = await Swal.fire({
      icon: 'question',
      title: t('admissions.submitConfirmTitle', { number: app.ApplicationNumber }),
      text: t('admissions.submitConfirmText'),
      showCancelButton: true,
      confirmButtonText: t('admissions.submit'),
    });
    if (c.isConfirmed) act.mutate({ url: `/admissions/applications/${id}/submit` });
  }

  async function moveToWaitlist() {
    const c = await Swal.fire({
      icon: 'question',
      title: t('admissions.waitlist.waitlistConfirmTitle', { number: app.ApplicationNumber }),
      text: t('admissions.waitlist.waitlistConfirmText'),
      showCancelButton: true,
      confirmButtonText: t('admissions.waitlist.moveToWaitlist'),
    });
    if (c.isConfirmed) act.mutate({ url: `/admissions/applications/${id}/waitlist` });
  }

  async function promoteFromWaitlist() {
    const c = await Swal.fire({
      icon: 'question',
      title: t('admissions.waitlist.promoteConfirmTitle', { number: app.ApplicationNumber }),
      text: t('admissions.waitlist.promoteConfirmText'),
      showCancelButton: true,
      confirmButtonText: t('admissions.waitlist.promote'),
    });
    if (c.isConfirmed) act.mutate({ url: `/admissions/applications/${id}/waitlist/promote` });
  }

  async function respondOffer(action) {
    const actionLabel = action === 'Accept' ? t('admissions.accept') : t('admissions.decline');
    const c = await Swal.fire({
      icon: 'question',
      title: t('admissions.offerConfirmTitle', { action: actionLabel, number: app.offer.OfferNumber }),
      showCancelButton: true,
      confirmButtonText: actionLabel,
    });
    if (c.isConfirmed) act.mutate({ url: `/admissions/offers/${app.offer.OfferId}/${action.toLowerCase()}` });
  }

  async function resolveConditions(status) {
    const label = status === 'Met' ? t('admissions.conditional.markMet') : t('admissions.conditional.markNotMet');
    const { value: notes, isConfirmed } = await Swal.fire({
      icon: 'question',
      title: label,
      input: 'text',
      inputPlaceholder: t('admissions.conditional.resolveNotesPlaceholder'),
      showCancelButton: true,
      confirmButtonText: label,
    });
    if (!isConfirmed) return;
    try {
      await api.post(`/admissions/offers/${app.offer.OfferId}/resolve-conditions`, { status, notes: notes || null });
      invalidate();
      Swal.fire({ icon: 'success', title: t('admissions.conditional.resolvedTitle'), timer: 1500, showConfirmButton: false });
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('admissions.conditional.resolveFailed'), text: errText(err) });
    }
  }

  async function addDocument(e) {
    e.preventDefault();
    const formData = new FormData();
    formData.append('documentType', docType);
    formData.append('file', docFile);
    setDocUploading(true);
    try {
      await api.post(`/admissions/applications/${id}/documents`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setDocModal(false);
      setDocType('');
      setDocFile(null);
      invalidate();
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('admissions.addFailed'), text: errText(err) });
    } finally {
      setDocUploading(false);
    }
  }

  async function convert(e) {
    e.preventDefault();
    try {
      const res = (await api.post(`/admissions/applications/${id}/convert`, { batchId: Number(batchId) })).data?.data;
      setConvertModal(false);
      invalidate();
      await Swal.fire({
        icon: 'success',
        title: t('admissions.studentEnrolled'),
        html:
          `${t('admissions.studentNumber')}: <strong>${res.student.StudentNumber}</strong><br/>` +
          (res.temporaryPassword
            ? `${t('admissions.portalPasswordShownOnce')}: <code style="user-select:all">${res.temporaryPassword}</code>`
            : `<span class="text-warning">${t('admissions.portalNotCreated')}</span>`),
      });
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('admissions.conversionFailed'), text: errText(err) });
    }
  }

  if (isLoading || !app) return <div className="container-fluid py-4 text-muted">{t('common.loading')}</div>;

  const canUpdate = hasPermission('APPLICATIONS', 'UPDATE');
  const canVerify = hasPermission('APPLICATIONS', 'APPROVE');
  const canOffer = hasPermission('OFFERS', 'APPROVE');
  const canConvert = hasPermission('ADMISSIONS', 'APPROVE');

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
        <div className="d-flex align-items-center gap-3">
          <Link to="/admissions/applications" className="btn btn-sm btn-outline-secondary"><ArrowLeft size={14} /></Link>
          <h4 className="mb-0">{app.ApplicationNumber}</h4>
          <StatusBadge status={app.Status} />
        </div>
        <div className="d-flex gap-2">
          {canUpdate && app.Status === 'Draft' && (
            <button className="btn btn-primary d-flex align-items-center gap-1" onClick={submitApplication}>
              <Send size={15} /> {t('admissions.submitForReview')}
            </button>
          )}
          {canVerify && ['Submitted', 'UnderReview'].includes(app.Status) && (
            <button className="btn btn-outline-warning d-flex align-items-center gap-1" onClick={moveToWaitlist}>
              <ListOrdered size={15} /> {t('admissions.waitlist.moveToWaitlist')}
            </button>
          )}
          {canVerify && app.Status === 'Waitlisted' && (
            <button className="btn btn-warning d-flex align-items-center gap-1" onClick={promoteFromWaitlist}>
              <ArrowUpCircle size={15} /> {t('admissions.waitlist.promote')}
            </button>
          )}
          {canConvert && app.Status === 'Approved' && app.offer?.Status === 'Accepted' &&
            (app.offer.OfferType !== 'Conditional' || app.offer.ConditionsStatus === 'Met') && (
            <button className="btn btn-success d-flex align-items-center gap-1" onClick={() => setConvertModal(true)}>
              <GraduationCap size={15} /> {t('admissions.enrollAsStudent')}
            </button>
          )}
        </div>
      </div>

      {app.Status === 'Waitlisted' && app.WaitlistPosition != null && (
        <div className="alert alert-warning py-2 small">
          {t('admissions.waitlist.positionBanner', { position: app.WaitlistPosition })}
        </div>
      )}

      <div className="row g-4">
        <div className="col-lg-6">
          <div className="card shadow-sm mb-4">
            <div className="card-header fw-semibold">{t('admissions.applicant')}</div>
            <div className="card-body">
              <div className="row g-2 small">
                <div className="col-6"><span className="text-muted">{t('admissions.name')}:</span> {app.FullName}</div>
                <div className="col-6"><span className="text-muted">{t('admissions.email')}:</span> {app.ApplicantEmail}</div>
                <div className="col-6"><span className="text-muted">{t('admissions.phone')}:</span> {app.ApplicantPhone}</div>
                <div className="col-6"><span className="text-muted">{t('admissions.nationalId')}:</span> {app.NationalId ?? '—'}</div>
                <div className="col-6"><span className="text-muted">{t('admissions.dateOfBirth')}:</span> {fmtDate(app.DateOfBirth)}</div>
                <div className="col-6"><span className="text-muted">{t('admissions.gender')}:</span> {app.Gender}</div>
                <div className="col-6"><span className="text-muted">{t('admissions.campus')}:</span> {app.CampusName}</div>
                <div className="col-6"><span className="text-muted">{t('admissions.type')}:</span> {app.AdmissionType}</div>
                <div className="col-6"><span className="text-muted">{t('admissions.applied')}:</span> {fmtDate(app.ApplicationDate)}</div>
                <div className="col-6"><span className="text-muted">{t('admissions.submitted')}:</span> {fmtDate(app.SubmittedDate)}</div>
              </div>
            </div>
          </div>

          <div className="card shadow-sm mb-4">
            <div className="card-header fw-semibold">{t('admissions.programChoices')}</div>
            <ul className="list-group list-group-flush">
              {app.choices.map((c) => (
                <li key={c.ChoiceId} className="list-group-item d-flex justify-content-between">
                  <span><span className="badge text-bg-light me-2">#{c.ChoiceOrder}</span>{c.ProgramCode} — {c.ProgramName}{c.MajorName ? ` (${c.MajorName})` : ''}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="card shadow-sm">
            <div className="card-header fw-semibold">{t('admissions.funding')}</div>
            <div className="card-body small">
              {app.sponsorship ? (
                <>
                  <div><span className="text-muted">{t('admissions.sponsor')}:</span> {app.sponsorship.SponsorName ?? '—'}</div>
                  <div>
                    <span className="text-muted">{t('admissions.coverage')}:</span>{' '}
                    {app.sponsorship.CoverageType}
                    {app.sponsorship.CoveragePercent != null && ` — ${app.sponsorship.CoveragePercent}%`}
                    {app.sponsorship.CoverageAmount != null && ` — ${app.sponsorship.CoverageAmount}`}
                  </div>
                  <div className="text-muted mt-1">{t('admissions.remainingShareNote')}</div>
                </>
              ) : (
                <span>{t('admissions.selfFunded')}</span>
              )}
            </div>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="card shadow-sm mb-4">
            <div className="card-header d-flex justify-content-between align-items-center">
              <span className="fw-semibold d-flex align-items-center gap-2">
                {t('admissions.evaluation.title')}
                <EligibilityBadge status={app.EligibilityStatus} />
              </span>
              {canUpdate && app.Status !== 'Draft' && (
                <button className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1" onClick={() => act.mutate({ url: `/admissions/applications/${id}/evaluate` })}>
                  <RefreshCw size={13} /> {t('admissions.evaluation.reEvaluate')}
                </button>
              )}
            </div>
            {(!app.evaluation || app.evaluation.length === 0) ? (
              <div className="card-body text-muted small">{t('admissions.evaluation.notEvaluated')}</div>
            ) : (
              <ul className="list-group list-group-flush">
                {app.evaluation.map((ev) => (
                  <li key={ev.EvaluationId} className="list-group-item d-flex justify-content-between align-items-start gap-2 flex-wrap">
                    <div className="small" style={{ minWidth: 0 }}>
                      <div>
                        <strong>{ev.Description}</strong>
                        {!ev.IsMandatory && <span className="badge text-bg-light ms-2">{t('admissions.evaluation.optional')}</span>}
                      </div>
                      {ev.Detail && <div className="text-muted">{ev.Detail}</div>}
                    </div>
                    <EligibilityBadge status={ev.Result} />
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card shadow-sm mb-4">
            <div className="card-header d-flex justify-content-between align-items-center">
              <span className="fw-semibold">{t('admissions.documents')}</span>
              {canUpdate && (
                <button className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1" onClick={() => { setDocType(''); setDocFile(null); setDocModal(true); }}>
                  <FilePlus2 size={14} /> {t('admissions.add')}
                </button>
              )}
            </div>
            <ul className="list-group list-group-flush">
              {app.documents.length === 0 && <li className="list-group-item text-muted small">{t('admissions.noDocuments')}</li>}
              {app.documents.map((d) => (
                <li key={d.DocumentId} className="list-group-item d-flex justify-content-between align-items-center flex-wrap gap-2">
                  <span className="small">
                    <strong>{t(`admissions.documentTypes.${d.DocumentType}`, d.DocumentType)}</strong> — {d.FileName}
                    <span className="text-muted ms-2">{fmtDate(d.UploadDate)}</span>
                    {d.ReviewStatus === 'Rejected' && d.RejectionReason && (
                      <span className="text-danger ms-2" title={d.RejectionReason}>({d.RejectionReason})</span>
                    )}
                  </span>
                  <div className="d-flex align-items-center gap-2">
                    <button className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1" onClick={() => setInspectDoc(d)}>
                      <Search size={13} /> {t('admissions.inspect')}
                    </button>
                    <StatusBadge status={d.ReviewStatus} />
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="card shadow-sm">
            <div className="card-header fw-semibold">{t('admissions.offer')}</div>
            <div className="card-body">
              {!app.offer && <span className="text-muted small">{t('admissions.noOfferYet')}</span>}
              {app.offer && (
                <>
                  <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-1">
                    <span className="d-flex align-items-center gap-2">
                      <strong>{app.offer.OfferNumber}</strong>
                      {app.offer.OfferType === 'Conditional' && (
                        <span className="badge text-bg-warning d-flex align-items-center gap-1">
                          <ShieldAlert size={12} /> {t('admissions.conditional.badge')}
                        </span>
                      )}
                    </span>
                    <StatusBadge status={app.offer.Status} />
                  </div>
                  <div className="small text-muted mb-3">
                    {t('admissions.issued')} {fmtDate(app.offer.OfferDate)} · {t('admissions.expires')} {fmtDate(app.offer.ExpiryDate)}
                    {app.offer.AcceptedDate && <> · {t('admissions.accepted')} {fmtDate(app.offer.AcceptedDate)}</>}
                  </div>

                  {app.offer.OfferType === 'Conditional' && (
                    <div className="alert alert-warning py-2 px-3 small mb-3">
                      <div className="d-flex justify-content-between align-items-center mb-1">
                        <strong>{t(`admissions.conditional.conditions${app.offer.ConditionsStatus}`, app.offer.ConditionsStatus)}</strong>
                      </div>
                      {app.offer.ConditionalNotes && (
                        <div className="mb-2"><span className="text-muted">{t('admissions.conditional.notesLabel')}:</span> {app.offer.ConditionalNotes}</div>
                      )}
                      {canOffer && app.offer.ConditionsStatus !== 'Met' && (
                        <div className="d-flex gap-2">
                          <button className="btn btn-sm btn-success" onClick={() => resolveConditions('Met')}>{t('admissions.conditional.markMet')}</button>
                          <button className="btn btn-sm btn-outline-secondary" onClick={() => resolveConditions('NotMet')}>{t('admissions.conditional.markNotMet')}</button>
                        </div>
                      )}
                      {canConvert && app.Status === 'Approved' && app.offer.Status === 'Accepted' && app.offer.ConditionsStatus !== 'Met' && (
                        <div className="text-muted mt-2">{t('admissions.conditional.enrollBlockedHint')}</div>
                      )}
                    </div>
                  )}

                  {canOffer && app.offer.Status === 'Issued' && (
                    <div className="d-flex gap-2">
                      <button className="btn btn-sm btn-success d-flex align-items-center gap-1" onClick={() => respondOffer('Accept')}>
                        <CheckCircle2 size={14} /> {t('admissions.accept')}
                      </button>
                      <button className="btn btn-sm btn-outline-danger d-flex align-items-center gap-1" onClick={() => respondOffer('Decline')}>
                        <XCircle size={14} /> {t('admissions.decline')}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="card shadow-sm mt-4">
            <div className="card-header fw-semibold">{t('admissions.communications.title')}</div>
            {communications.length === 0 ? (
              <div className="card-body text-muted small">{t('admissions.communications.none')}</div>
            ) : (
              <ul className="list-group list-group-flush" style={{ maxHeight: 320, overflowY: 'auto' }}>
                {communications.map((c) => {
                  const Icon = c.Channel === 'Email' ? Mail : c.Channel === 'SMS' ? MessageSquare : Bell;
                  return (
                    <li key={c.LogId} className="list-group-item">
                      <div className="d-flex justify-content-between align-items-start gap-2">
                        <div className="d-flex align-items-start gap-2" style={{ minWidth: 0 }}>
                          <Icon size={14} className="text-muted mt-1 flex-shrink-0" />
                          <div style={{ minWidth: 0 }}>
                            <div className="small fw-semibold text-truncate">{c.Subject ?? c.TemplateCode}</div>
                            <div className="small text-muted">
                              {c.RecipientEmail ?? c.RecipientPhone ?? '—'} · {fmtDate(c.CreatedDate)}
                            </div>
                            {c.Status === 'Failed' && c.ErrorMessage && (
                              <div className="small text-danger mt-1">{c.ErrorMessage}</div>
                            )}
                          </div>
                        </div>
                        <StatusBadge status={c.Status} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>

      {docModal && (
        <Modal title={t('admissions.addDocument')} onClose={() => setDocModal(false)}>
          <form onSubmit={addDocument}>
            <div className="mb-3">
              <label className="form-label">{t('admissions.documentType')} *</label>
              <select className="form-select" required value={docType} onChange={(e) => setDocType(e.target.value)}>
                <option value="">{t('admissions.select')}</option>
                {DOCUMENT_TYPES.map((type) => <option key={type} value={type}>{t(`admissions.documentTypes.${type}`)}</option>)}
              </select>
            </div>
            <div className="mb-3">
              <label className="form-label">{t('admissions.uploadFile')} *</label>
              <input
                type="file"
                className="form-control"
                required
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
              />
              <div className="form-text">{t('admissions.uploadFileHint')}</div>
            </div>
            <div className="d-flex justify-content-end gap-2">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setDocModal(false)}>{t('common.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={docUploading}>
                {docUploading ? t('common.loading') : t('admissions.add')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {convertModal && (
        <Modal title={t('admissions.enrollStudentTitle', { name: app.FullName })} onClose={() => setConvertModal(false)}>
          <form onSubmit={convert}>
            <p className="small text-muted">
              {t('admissions.batchHint')}{' '}
              <strong>{app.choices[0]?.ProgramName}</strong>.
            </p>
            <div className="mb-3">
              <label className="form-label">{t('admissions.batch')} *</label>
              <select className="form-select" required value={batchId} onChange={(e) => setBatchId(e.target.value)}>
                <option value="">{t('admissions.selectBatch')}</option>
                {batches.map((b) => <option key={b.BatchId} value={b.BatchId}>{b.BatchCode} — {b.BatchName}</option>)}
              </select>
            </div>
            <div className="d-flex justify-content-end gap-2">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setConvertModal(false)}>{t('common.cancel')}</button>
              <button type="submit" className="btn btn-success">{t('admissions.enroll')}</button>
            </div>
          </form>
        </Modal>
      )}

      {inspectDoc && (
        <DocumentInspectorModal
          document={inspectDoc}
          canVerify={canVerify}
          canDelete={canUpdate}
          onClose={() => setInspectDoc(null)}
          onReviewed={invalidate}
          onDeleted={invalidate}
        />
      )}
    </div>
  );
}
