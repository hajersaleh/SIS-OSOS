/**
 * NumberingPage — numbering-scheme configuration (Phase 3).
 * Register of all schemes with a live next-number preview; edit modal for
 * prefix/root/padding/separator/format. CurrentSerial is read-only by design
 * (serial resets belong to the year-rollover procedure).
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Pencil } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import Modal from '../../components/common/Modal';

export default function NumberingPage() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({});

  const { data: schemes = [], isLoading } = useQuery({
    queryKey: ['numbering-schemes'],
    queryFn: async () => (await api.get('/admin/numbering')).data?.data ?? [],
  });

  const save = useMutation({
    mutationFn: async () => (await api.put(`/admin/numbering/${editing.SchemeCode}`, form)).data?.data,
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['numbering-schemes'] });
      setEditing(null);
      Swal.fire({
        icon: 'success',
        title: t('admin.numbering.schemeUpdated'),
        text: t('admin.numbering.nextNumberText', { number: updated?.NextNumberPreview ?? '' }),
        timer: 2200,
        showConfirmButton: false,
      });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.numbering.updateFailed'), text: err?.message ?? t('common.requestFailed') }),
  });

  const canEdit = hasPermission('NUMBERING', 'UPDATE');

  return (
    <div className="container-fluid py-3">
      <h4 className="mb-1">{t('admin.numbering.title')}</h4>
      <p className="text-muted small mb-3">
        {t('admin.numbering.formatIntro')} <code>[Prefix][Sep][Root][Sep][Serial]</code> ({t('admin.numbering.egLabel')} <code>STU-2026-000001</code>), {t('admin.numbering.customTemplateHint')}{' '}
        <code>{'{PREFIX}'}</code> <code>{'{ROOT}'}</code> <code>{'{SERIAL}'}</code>. {t('admin.numbering.serialsHint')}
      </p>

      <div className="card shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead className="sis-datatable-head">
              <tr>
                <th>{t('admin.numbering.scheme')}</th><th>{t('admin.numbering.module')}</th><th>{t('admin.numbering.prefix')}</th><th>{t('admin.numbering.root')}</th><th>{t('admin.numbering.padding')}</th>
                <th>{t('admin.numbering.currentSerial')}</th><th>{t('admin.numbering.nextNumber')}</th>{canEdit && <th style={{ width: 60 }} />}
              </tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={8} className="text-center text-muted py-4">{t('common.loading')}</td></tr>}
              {!isLoading && schemes.map((s) => (
                <tr key={s.SchemeCode}>
                  <td><strong>{s.SchemeCode}</strong><div className="small text-muted">{s.SchemeName}</div></td>
                  <td>{s.Module ?? '—'}</td>
                  <td>{s.Prefix ?? '—'}</td>
                  <td>{s.Root ?? '—'}</td>
                  <td>{s.Padding}</td>
                  <td>{s.CurrentSerial.toLocaleString()}</td>
                  <td><code>{s.NextNumberPreview}</code></td>
                  {canEdit && (
                    <td>
                      <button className="btn btn-sm btn-icon" title={t('students.edit')} onClick={() => {
                        setForm({ schemeName: s.SchemeName, prefix: s.Prefix ?? '', root: s.Root ?? '', padding: s.Padding, separator: s.Separator ?? '-' });
                        setEditing(s);
                      }}>
                        <Pencil size={15} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <Modal title={t('admin.numbering.editScheme', { code: editing.SchemeCode })} onClose={() => setEditing(null)}>
          <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <div className="row g-3">
              <div className="col-12"><label className="form-label">{t('admin.numbering.schemeName')}</label><input className="form-control" value={form.schemeName ?? ''} onChange={(e) => setForm({ ...form, schemeName: e.target.value })} /></div>
              <div className="col-md-4"><label className="form-label">{t('admin.numbering.prefix')}</label><input className="form-control" maxLength={20} value={form.prefix ?? ''} onChange={(e) => setForm({ ...form, prefix: e.target.value })} /></div>
              <div className="col-md-4"><label className="form-label">{t('admin.numbering.root')}</label><input className="form-control" maxLength={20} value={form.root ?? ''} onChange={(e) => setForm({ ...form, root: e.target.value })} /></div>
              <div className="col-md-2"><label className="form-label">{t('admin.numbering.padding')}</label><input type="number" min={1} max={20} className="form-control" value={form.padding ?? 6} onChange={(e) => setForm({ ...form, padding: Number(e.target.value) })} /></div>
              <div className="col-md-2"><label className="form-label">{t('admin.numbering.separator')}</label><input className="form-control" maxLength={5} value={form.separator ?? '-'} onChange={(e) => setForm({ ...form, separator: e.target.value })} /></div>
              <div className="col-12 text-muted small">
                {t('admin.numbering.previewWithSerial', { serial: editing.CurrentSerial + 1 })}{' '}
                <code>
                  {(form.prefix ? form.prefix + (form.separator ?? '-') : '') +
                    (form.root ? form.root + (form.separator ?? '-') : '') +
                    String(editing.CurrentSerial + 1).padStart(form.padding ?? 6, '0')}
                </code>
              </div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setEditing(null)}>{t('admin.numbering.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? t('admin.numbering.saving') : t('admin.numbering.save')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
