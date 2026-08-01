/**
 * DocumentInspectorModal — inline document review workflow. Opened from the
 * "Inspect" action on ApplicationDetailPage's Documents card: previews the
 * uploaded file (PDF/image) without leaving the page, then lets an approver
 * commit (Verified) or reject it (with a required reason), and lets anyone
 * with update rights soft-delete it afterward.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import Swal from 'sweetalert2';
import { CheckCircle2, XCircle, Trash2 } from 'lucide-react';

import useApi from '../../hooks/useApi';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp']);

function errText(err) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || 'Request failed';
}

const fmtDate = (d) => (d ? String(d).slice(0, 10) : '—');

export default function DocumentInspectorModal({ document: doc, canVerify, canDelete, onClose, onReviewed, onDeleted }) {
  const { t } = useTranslation();
  const api = useApi();
  const [busy, setBusy] = useState(false);

  const ext = (doc.FilePath.split('.').pop() || '').toLowerCase();
  const isPdf = ext === 'pdf';
  const isImage = IMAGE_EXT.has(ext);

  const reviewMutation = useMutation({
    mutationFn: async (body) => (await api.post(`/admissions/documents/${doc.DocumentId}/review`, body)).data?.data,
    onSuccess: () => {
      onReviewed?.();
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admissions.reviewFailed'), text: errText(err) }),
  });

  async function commit() {
    const c = await Swal.fire({
      icon: 'question',
      title: t('admissions.commitConfirmTitle'),
      text: t('admissions.commitConfirmText', { name: doc.FileName }),
      showCancelButton: true,
      confirmButtonText: t('admissions.commit'),
    });
    if (c.isConfirmed) reviewMutation.mutate({ status: 'Verified' });
  }

  async function reject() {
    const c = await Swal.fire({
      icon: 'warning',
      title: t('admissions.notAppropriateTitle'),
      input: 'textarea',
      inputLabel: t('admissions.rejectionReasonLabel'),
      inputPlaceholder: t('admissions.rejectionReasonPlaceholder'),
      inputValidator: (value) => (value?.trim() ? undefined : t('admissions.rejectionReasonRequired')),
      showCancelButton: true,
      confirmButtonText: t('admissions.notAppropriate'),
      confirmButtonColor: '#dc3545',
    });
    if (c.isConfirmed) reviewMutation.mutate({ status: 'Rejected', reason: c.value.trim() });
  }

  async function remove() {
    const c = await Swal.fire({
      icon: 'warning',
      title: t('admissions.deleteDocumentConfirmTitle'),
      text: t('admissions.deleteDocumentConfirmText', { name: doc.FileName }),
      showCancelButton: true,
      confirmButtonText: t('common.delete'),
      confirmButtonColor: '#dc3545',
    });
    if (!c.isConfirmed) return;
    setBusy(true);
    try {
      await api.delete(`/admissions/documents/${doc.DocumentId}`);
      onDeleted?.();
      onClose();
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('admissions.deleteFailed'), text: errText(err) });
    } finally {
      setBusy(false);
    }
  }

  const footer = (
    <div className="d-flex justify-content-between w-100 flex-wrap gap-2">
      <div>
        {canDelete && doc.ReviewStatus !== 'Verified' && (
          <button className="btn btn-outline-danger d-flex align-items-center gap-1" disabled={busy || reviewMutation.isPending} onClick={remove}>
            <Trash2 size={15} /> {t('admissions.deleteDocument')}
          </button>
        )}
      </div>
      {canVerify && doc.ReviewStatus !== 'Verified' && (
        <div className="d-flex gap-2">
          <button className="btn btn-outline-danger d-flex align-items-center gap-1" disabled={reviewMutation.isPending} onClick={reject}>
            <XCircle size={15} /> {t('admissions.notAppropriate')}
          </button>
          <button className="btn btn-success d-flex align-items-center gap-1" disabled={reviewMutation.isPending} onClick={commit}>
            <CheckCircle2 size={15} /> {t('admissions.commit')}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <Modal
      title={`${t(`admissions.documentTypes.${doc.DocumentType}`, doc.DocumentType)} — ${doc.FileName}`}
      size="xl"
      onClose={onClose}
      footer={footer}
    >
      <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
        <div className="small text-muted">{t('admissions.uploaded')} {fmtDate(doc.UploadDate)}</div>
        <StatusBadge status={doc.ReviewStatus} />
      </div>

      {doc.ReviewStatus === 'Rejected' && doc.RejectionReason && (
        <div className="alert alert-danger small mb-3">
          <strong>{t('admissions.rejectionReason')}:</strong> {doc.RejectionReason}
        </div>
      )}

      <div className="border rounded bg-light" style={{ minHeight: '65vh' }}>
        {isPdf && (
          <iframe title={doc.FileName} src={doc.FilePath} style={{ width: '100%', height: '65vh', border: 'none' }} />
        )}
        {isImage && (
          <div className="d-flex justify-content-center align-items-center h-100 p-2">
            <img src={doc.FilePath} alt={doc.FileName} style={{ maxWidth: '100%', maxHeight: '63vh', objectFit: 'contain' }} />
          </div>
        )}
        {!isPdf && !isImage && (
          <div className="d-flex flex-column justify-content-center align-items-center h-100 py-5 text-muted small">
            <span>{t('admissions.previewUnavailable')}</span>
            <a href={doc.FilePath} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-secondary mt-2">
              {t('admissions.openInNewTab')}
            </a>
          </div>
        )}
      </div>
    </Modal>
  );
}
