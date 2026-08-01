/**
 * SystemConfigPage — System Configuration (PRD module 1, Super Admin scope).
 *
 * Generic editor over dbo.SystemPolicy — a key/value settings store that
 * already existed and was already READ by the Grading module's academic-
 * standing engine, but had no admin surface to actually change anything
 * before this page. Organization branding (name + theme colors) is the
 * other group; those two color values are live-applied app-wide via
 * useOrgTheme in MainLayout the moment they're saved and the page reloads.
 * Currency is deliberately NOT edited here — it's a Masters > Lookups
 * category (org.defaultCurrency below just picks a code FROM that list).
 */

import { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Settings, Save, Palette, Image as ImageIcon, Upload, Layers, Trash2, Plus } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useMasterOptions from '../../hooks/useMasterOptions';
import Modal from '../../components/common/Modal';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

// Asset keys are rendered by AssetUploadRow instead of the generic text PolicyRow.
const ASSET_KEYS = new Set(['org.logoUrl', 'org.loginBackgroundUrl']);

function AssetUploadRow({ label, hint, endpoint, currentUrl, onSaved }) {
  const { t } = useTranslation();
  const api = useApi();
  const inputRef = useRef(null);
  const [preview, setPreview] = useState(null);

  const upload = useMutation({
    mutationFn: async (file) => {
      const form = new FormData();
      form.append('file', file);
      return (await api.post(endpoint, form, { headers: { 'Content-Type': 'multipart/form-data' } })).data?.data;
    },
    onSuccess: () => {
      onSaved();
      setPreview(null);
      Swal.fire({ icon: 'success', title: t('admin.systemConfig.uploaded'), timer: 1200, showConfirmButton: false });
    },
    onError: (err) => {
      setPreview(null);
      Swal.fire({ icon: 'error', title: t('admin.systemConfig.uploadFailed'), text: errText(err, t) });
    },
  });

  function onFileChange(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPreview(URL.createObjectURL(file));
    upload.mutate(file);
  }

  const shownUrl = preview ?? currentUrl;

  return (
    <div className="row g-2 align-items-center py-2 border-bottom">
      <div className="col-md-4">
        <div className="fw-semibold small">{label}</div>
        <div className="text-muted small">{hint}</div>
      </div>
      <div className="col-md-5 d-flex align-items-center gap-2">
        <div
          className="border rounded d-flex align-items-center justify-content-center flex-shrink-0"
          style={{ width: 64, height: 64, background: 'var(--sis-bg)', overflow: 'hidden' }}
        >
          {shownUrl ? (
            <img src={shownUrl} alt={label} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
          ) : (
            <ImageIcon size={20} className="text-muted" />
          )}
        </div>
        {!currentUrl && !preview && <span className="text-muted small">{t('admin.systemConfig.notSet')}</span>}
      </div>
      <div className="col-md-3 text-md-end">
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
          className="d-none"
          onChange={onFileChange}
        />
        <button
          type="button"
          className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
          disabled={upload.isPending}
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={14} /> {upload.isPending ? t('admin.systemConfig.uploading') : t('admin.systemConfig.upload')}
        </button>
      </div>
    </div>
  );
}

function PolicyInput({ policyKey, dataType, value, onChange }) {
  const { t } = useTranslation();
  // Hook called unconditionally (Rules of Hooks) — `enabled` gates the actual fetch to
  // only the currency row, other rows just get back an idle, empty-options query.
  const { options: currencies } = useMasterOptions('/masters/lookups/CURRENCY/values', policyKey === 'org.defaultCurrency');

  if (policyKey === 'org.defaultCurrency') {
    return (
      <select className="form-select form-select-sm" style={{ maxWidth: 260 }} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('admin.systemConfig.selectDash')}</option>
        {currencies.map((c) => <option key={c.LookupId} value={c.LookupCode}>{c.LookupValue}</option>)}
      </select>
    );
  }
  if (dataType === 'Bool') {
    return (
      <div className="form-check form-switch">
        <input
          className="form-check-input"
          type="checkbox"
          checked={String(value).toLowerCase() === 'true'}
          onChange={(e) => onChange(String(e.target.checked))}
        />
      </div>
    );
  }
  if (dataType === 'Date') {
    return <input type="date" className="form-control form-control-sm" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  }
  if (dataType === 'Json') {
    return <textarea className="form-control form-control-sm font-monospace" rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  }
  if (dataType === 'Int' || dataType === 'Decimal') {
    return (
      <input
        type="number"
        step={dataType === 'Decimal' ? '0.01' : '1'}
        className="form-control form-control-sm"
        style={{ maxWidth: 160 }}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  const isColor = /color/i.test(value ?? '') || /^#[0-9a-f]{3,8}$/i.test(value ?? '');
  return (
    <div className="d-flex align-items-center gap-2">
      {isColor && <input type="color" className="form-control form-control-color" style={{ width: 40 }} value={value || '#000000'} onChange={(e) => onChange(e.target.value)} />}
      <input type="text" className="form-control form-control-sm" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/**
 * Policy Scope-Cascade Overrides (WP-4.3) — Campus/Program-scoped values layered
 * on top of the global policy value in the row behind this modal. Resolution
 * order (enforced server-side, system-config.service.js#resolvePolicy):
 * Program override > Campus override > global value above.
 */
function OverridesModal({ policy, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [scopeType, setScopeType] = useState('Campus');
  const [scopeId, setScopeId] = useState('');
  const [value, setValue] = useState('');

  const { options: campuses } = useMasterOptions('/masters/campuses?size=200');
  const { options: programs } = useMasterOptions('/masters/programs?size=200');
  const scopeOptions = scopeType === 'Campus' ? campuses : programs;

  const queryKey = ['policy-overrides', policy.PolicyKey];
  const { data: overrides = [], isLoading } = useQuery({
    queryKey,
    queryFn: async () => (await api.get(`/admin/system/policies/${policy.PolicyKey}/overrides`)).data?.data ?? [],
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const add = useMutation({
    mutationFn: async () =>
      (
        await api.post(`/admin/system/policies/${policy.PolicyKey}/overrides`, {
          scopeType,
          scopeId: Number(scopeId),
          value,
        })
      ).data?.data,
    onSuccess: () => {
      invalidate();
      setScopeId('');
      setValue('');
      Swal.fire({ icon: 'success', title: t('admin.systemConfig.overrideAdded'), timer: 1200, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.systemConfig.overrideCouldNotAdd'), text: errText(err, t) }),
  });

  const remove = useMutation({
    mutationFn: async (overrideId) => api.delete(`/admin/system/policies/${policy.PolicyKey}/overrides/${overrideId}`),
    onSuccess: () => {
      invalidate();
      Swal.fire({ icon: 'success', title: t('admin.systemConfig.overrideDeleted'), timer: 1200, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.systemConfig.overrideCouldNotDelete'), text: errText(err, t) }),
  });

  async function confirmDelete(overrideId) {
    const result = await Swal.fire({
      icon: 'warning',
      title: t('admin.systemConfig.overrideConfirmDeleteTitle'),
      text: t('admin.systemConfig.overrideConfirmDeleteText'),
      showCancelButton: true,
    });
    if (result.isConfirmed) remove.mutate(overrideId);
  }

  function scopeLabel(row) {
    if (row.ScopeType === 'Campus') {
      const c = campuses.find((x) => x.CampusId === row.ScopeId);
      return c ? c.CampusName : `${t('admin.systemConfig.campus')} #${row.ScopeId}`;
    }
    const p = programs.find((x) => x.ProgramId === row.ScopeId);
    return p ? `${p.ProgramCode} — ${p.ProgramName}` : `${t('admin.systemConfig.program')} #${row.ScopeId}`;
  }

  return (
    <Modal title={t('admin.systemConfig.overridesTitle', { key: policy.PolicyKey })} size="lg" onClose={onClose}>
      <p className="text-muted small">{t('admin.systemConfig.overridesHint')}</p>

      {isLoading ? (
        <div className="text-muted text-center py-3">{t('common.loading')}</div>
      ) : overrides.length === 0 ? (
        <div className="text-muted small py-2">{t('admin.systemConfig.overridesEmpty')}</div>
      ) : (
        <table className="table table-sm align-middle">
          <thead>
            <tr>
              <th>{t('admin.systemConfig.overrideScopeType')}</th>
              <th>{t('admin.systemConfig.overrideScope')}</th>
              <th>{t('admin.systemConfig.overrideValue')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {overrides.map((row) => (
              <tr key={row.OverrideId}>
                <td>
                  <span className={`badge ${row.ScopeType === 'Program' ? 'text-bg-primary' : 'text-bg-secondary'}`}>
                    {t(`admin.systemConfig.${row.ScopeType === 'Program' ? 'program' : 'campus'}`)}
                  </span>
                </td>
                <td>{scopeLabel(row)}</td>
                <td className="font-monospace">{row.PolicyValue}</td>
                <td className="text-end">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-danger"
                    disabled={remove.isPending}
                    onClick={() => confirmDelete(row.OverrideId)}
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <hr />

      <div className="row g-2 align-items-end">
        <div className="col-sm-3">
          <label className="form-label small mb-1">{t('admin.systemConfig.overrideScopeType')}</label>
          <select
            className="form-select form-select-sm"
            value={scopeType}
            onChange={(e) => {
              setScopeType(e.target.value);
              setScopeId('');
            }}
          >
            <option value="Campus">{t('admin.systemConfig.campus')}</option>
            <option value="Program">{t('admin.systemConfig.program')}</option>
          </select>
        </div>
        <div className="col-sm-4">
          <label className="form-label small mb-1">{t('admin.systemConfig.overrideScope')}</label>
          <select className="form-select form-select-sm" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
            <option value="">{t('admin.systemConfig.selectDash')}</option>
            {scopeOptions.map((o) =>
              scopeType === 'Campus' ? (
                <option key={o.CampusId} value={o.CampusId}>{o.CampusName}</option>
              ) : (
                <option key={o.ProgramId} value={o.ProgramId}>{o.ProgramCode} — {o.ProgramName}</option>
              )
            )}
          </select>
        </div>
        <div className="col-sm-3">
          <label className="form-label small mb-1">{t('admin.systemConfig.overrideValue')}</label>
          <PolicyInput policyKey={policy.PolicyKey} dataType={policy.DataType} value={value} onChange={setValue} />
        </div>
        <div className="col-sm-2">
          <button
            type="button"
            className="btn btn-sm btn-primary w-100 d-inline-flex align-items-center justify-content-center gap-1"
            disabled={!scopeId || value === '' || add.isPending}
            onClick={() => add.mutate()}
          >
            <Plus size={14} /> {t('admin.systemConfig.overrideAdd')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PolicyRow({ policy, onSaved }) {
  const { t } = useTranslation();
  const api = useApi();
  const [value, setValue] = useState(policy.PolicyValue ?? '');
  const [showOverrides, setShowOverrides] = useState(false);
  const dirty = value !== (policy.PolicyValue ?? '');

  const save = useMutation({
    mutationFn: async () => (await api.put(`/admin/system/policies/${policy.PolicyKey}`, { value })).data?.data,
    onSuccess: () => {
      onSaved();
      Swal.fire({ icon: 'success', title: t('admin.systemConfig.saved'), timer: 1200, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.systemConfig.couldNotSave'), text: errText(err, t) }),
  });

  return (
    <div className="row g-2 align-items-center py-2 border-bottom">
      <div className="col-md-4">
        <div className="fw-semibold small font-monospace">{policy.PolicyKey}</div>
        <div className="text-muted small">{policy.Description}</div>
      </div>
      <div className="col-md-5">
        <PolicyInput policyKey={policy.PolicyKey} dataType={policy.DataType} value={value} onChange={setValue} />
      </div>
      <div className="col-md-3 text-md-end">
        <button
          type="button"
          className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate()}
        >
          <Save size={14} /> {t('admin.systemConfig.save')}
        </button>{' '}
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
          onClick={() => setShowOverrides(true)}
        >
          <Layers size={14} /> {t('admin.systemConfig.overrides')}
        </button>
        {policy.ModifiedBy && (
          <div className="text-muted small mt-1">
            {t('admin.systemConfig.lastChangedBy', { name: policy.ModifiedBy })}
          </div>
        )}
      </div>
      {showOverrides && <OverridesModal policy={policy} onClose={() => setShowOverrides(false)} />}
    </div>
  );
}

export default function SystemConfigPage() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();

  const MODULE_LABELS = {
    Organization: t('admin.systemConfig.moduleOrganization'),
    Academic: t('admin.systemConfig.moduleAcademic'),
  };

  const { data: policies = [], isLoading } = useQuery({
    queryKey: ['system-policies'],
    queryFn: async () => (await api.get('/admin/system/policies')).data?.data ?? [],
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['system-policies'] });
    queryClient.invalidateQueries({ queryKey: ['org-branding'] });
  };

  const grouped = policies
    .filter((p) => !ASSET_KEYS.has(p.PolicyKey))
    .reduce((acc, p) => {
      (acc[p.Module ?? 'Other'] ??= []).push(p);
      return acc;
    }, {});

  const logoPolicy = policies.find((p) => p.PolicyKey === 'org.logoUrl');
  const loginBgPolicy = policies.find((p) => p.PolicyKey === 'org.loginBackgroundUrl');

  if (isLoading) return <div className="container-fluid py-3 text-muted text-center py-5">{t('common.loading')}</div>;

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <Settings size={22} /> {t('admin.systemConfig.title')}
        </h4>
      </div>

      <div className="alert alert-info d-flex align-items-start gap-2 small mb-4" role="note">
        <Palette size={16} className="mt-1 flex-shrink-0" />
        <div>
          {t('admin.systemConfig.themeInfoBefore')}{' '}
          <strong>{t('admin.systemConfig.themeInfoPath')}</strong> {t('admin.systemConfig.themeInfoAfter')}
        </div>
      </div>

      <div className="card shadow-sm mb-4">
        <div className="card-header">
          <h6 className="mb-0 text-muted text-uppercase small">{t('admin.systemConfig.uploadedAssets')}</h6>
        </div>
        <div className="card-body">
          <AssetUploadRow
            label={t('admin.systemConfig.institutionLogo')}
            hint={t('admin.systemConfig.institutionLogoHint')}
            endpoint="/admin/system/branding/logo"
            currentUrl={logoPolicy?.PolicyValue}
            onSaved={invalidate}
          />
          <AssetUploadRow
            label={t('admin.systemConfig.loginBackground')}
            hint={t('admin.systemConfig.loginBackgroundHint')}
            endpoint="/admin/system/branding/login-background"
            currentUrl={loginBgPolicy?.PolicyValue}
            onSaved={invalidate}
          />
          <div className="text-muted small pt-2">
            {t('admin.systemConfig.exportNote')}
          </div>
        </div>
      </div>

      {Object.entries(grouped).map(([module, items]) => (
        <div key={module} className="card shadow-sm mb-4">
          <div className="card-header">
            <h6 className="mb-0 text-muted text-uppercase small">{MODULE_LABELS[module] ?? module}</h6>
          </div>
          <div className="card-body">
            {items.map((p) => (
              <PolicyRow key={p.PolicyKey} policy={p} onSaved={invalidate} />
            ))}
          </div>
        </div>
      ))}

      {!policies.length && <div className="text-muted text-center py-5">{t('admin.systemConfig.noConfigKeys')}</div>}
    </div>
  );
}
