/**
 * CrudSection — generic master-data CRUD block (PRD Phase 3 "standard trio":
 * searchable register, create/edit modal form, deactivate with confirmation).
 *
 * Props:
 *  - title           section heading (singular label derived for dialogs)
 *  - endpoint        API collection path, e.g. '/masters/campuses'
 *  - rowKey          identity field, e.g. 'CampusId'
 *  - columns         DataTable columns
 *  - fields          form fields:
 *      { name, label, type: 'text'|'number'|'email'|'date'|'select'|'checkbox'|'textarea',
 *        required?, createOnly?, options? [{value,label}], optionsEndpoint?,
 *        optionValue?, optionLabel?, placeholder?, min?, max?, step? }
 *  - resource        RBAC resource for button gating (CREATE/UPDATE/DELETE)
 *  - toPayload?(values, isEdit) → request body (default: values minus createOnly on edit)
 *  - toFormValues?(row) → initial edit values (default: map by field name from row,
 *      trying PascalCase fallback: campusName ← row.CampusName)
 *  - staticFilters?  extra query params for the list call
 *  - canDeactivate?  default true
 */

import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Pencil, Plus, Ban, Search } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import DataTable from './DataTable';
import FilterBar from './FilterBar';
import Modal from './Modal';

function pascal(name) {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function defaultFormValues(fields, row) {
  const values = {};
  for (const f of fields) {
    const raw = row ? (row[f.name] ?? row[pascal(f.name)]) : undefined;
    if (f.type === 'checkbox') values[f.name] = Boolean(raw);
    else values[f.name] = raw ?? '';
  }
  return values;
}

function errorText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

/** Select whose options load from an endpoint returning an array in `data`. */
function OptionsSelect({ field, value, onChange }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data, isLoading } = useQuery({
    queryKey: ['options', field.optionsEndpoint],
    queryFn: async () => (await api.get(field.optionsEndpoint)).data?.data ?? [],
    enabled: Boolean(field.optionsEndpoint),
    staleTime: 60_000,
  });
  const options = field.options ?? (data ?? []).map((row) => ({
    value: row[field.optionValue],
    label: row[field.optionLabel],
  }));
  return (
    <select
      className="form-select"
      value={value ?? ''}
      required={field.required}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{isLoading ? t('common.loading') : t('common.crud.selectPlaceholder', { label: field.label })}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function FieldInput({ field, value, onChange }) {
  const { t } = useTranslation();
  if (field.type === 'select' || field.optionsEndpoint || field.options) {
    return <OptionsSelect field={field} value={value} onChange={onChange} />;
  }
  if (field.type === 'checkbox') {
    return (
      <div className="form-check mt-2">
        <input
          type="checkbox"
          className="form-check-input"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
          id={`fld-${field.name}`}
        />
        <label className="form-check-label" htmlFor={`fld-${field.name}`}>
          {field.placeholder ?? t('common.crud.enabled')}
        </label>
      </div>
    );
  }
  if (field.type === 'textarea') {
    return (
      <textarea
        className="form-control"
        rows={3}
        value={value ?? ''}
        required={field.required}
        placeholder={field.placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <input
      type={field.type ?? 'text'}
      className="form-control"
      value={value ?? ''}
      required={field.required}
      placeholder={field.placeholder}
      min={field.min}
      max={field.max}
      step={field.step}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export default function CrudSection({
  title,
  endpoint,
  rowKey,
  columns,
  fields,
  resource,
  toPayload,
  toFormValues,
  staticFilters = {},
  canDeactivate = true,
}) {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [modal, setModal] = useState(null); // { mode: 'create'|'edit', row? }
  const [values, setValues] = useState({});
  const [saving, setSaving] = useState(false);

  const listKey = [endpoint, { page, size, search, ...staticFilters }];
  const { data, isLoading } = useQuery({
    queryKey: listKey,
    queryFn: async () => {
      const res = await api.get(endpoint, { params: { page, size, ...(search ? { search } : {}), ...staticFilters } });
      return res.data;
    },
    placeholderData: keepPreviousData,
  });
  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? rows.length;

  const invalidate = () => queryClient.invalidateQueries({ queryKey: [endpoint] });

  const saveMutation = useMutation({
    mutationFn: async ({ mode, row, body }) => {
      if (mode === 'create') return (await api.post(endpoint, body)).data;
      return (await api.put(`${endpoint}/${row[rowKey]}`, body)).data;
    },
    onSuccess: (_res, { mode }) => {
      invalidate();
      setModal(null);
      Swal.fire({ icon: 'success', title: mode === 'create' ? t('common.crud.recordCreated', { title }) : t('common.crud.changesSaved'), timer: 1600, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('common.crud.saveFailed'), text: errorText(err, t) }),
    onSettled: () => setSaving(false),
  });

  async function deactivate(row) {
    const confirmed = await Swal.fire({
      icon: 'warning',
      title: t('common.crud.deactivateConfirmTitle', { title: title.replace(/s$/, '').toLowerCase() }),
      text: t('common.crud.deactivateConfirmText'),
      showCancelButton: true,
      confirmButtonText: t('common.crud.deactivate'),
      confirmButtonColor: '#dc3545',
    });
    if (!confirmed.isConfirmed) return;
    try {
      await api.delete(`${endpoint}/${row[rowKey]}`);
      invalidate();
      Swal.fire({ icon: 'success', title: t('common.crud.deactivated'), timer: 1400, showConfirmButton: false });
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('common.crud.deactivationBlocked'), text: errorText(err, t) });
    }
  }

  function openModal(mode, row = null) {
    setModal({ mode, row });
    setValues(toFormValues && row ? toFormValues(row) : defaultFormValues(fields, row));
  }

  function submit(e) {
    e.preventDefault();
    setSaving(true);
    const isEdit = modal.mode === 'edit';
    let body;
    if (toPayload) {
      body = toPayload(values, isEdit);
    } else {
      body = {};
      for (const f of fields) {
        if (isEdit && f.createOnly) continue;
        let v = values[f.name];
        if (v === '' || v === undefined) v = null;
        if (f.type === 'number' && v != null) v = Number(v);
        if (f.type === 'checkbox') v = Boolean(v);
        if (v !== null || f.required) body[f.name] = v;
        else if (v === null && !f.required) body[f.name] = null;
      }
    }
    saveMutation.mutate({ mode: modal.mode, row: modal.row, body });
  }

  const visibleFields = useMemo(
    () => fields.filter((f) => !(modal?.mode === 'edit' && f.createOnly)),
    [fields, modal]
  );

  const actions = [];
  if (hasPermission(resource, 'UPDATE')) {
    actions.push({ icon: <Pencil size={14} />, label: t('common.crud.edit'), onClick: (row) => openModal('edit', row) });
  }
  if (canDeactivate && hasPermission(resource, 'DELETE')) {
    actions.push({ icon: <Ban size={14} />, label: t('common.crud.deactivate'), onClick: deactivate });
  }

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h5 className="mb-0">{title}</h5>
        {hasPermission(resource, 'CREATE') && (
          <button type="button" className="btn btn-primary btn-sm d-flex align-items-center gap-1" onClick={() => openModal('create')}>
            <Plus size={16} /> {t('common.crud.new')}
          </button>
        )}
      </div>

      <FilterBar>
        <form
          className="d-flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setSearch(searchDraft.trim());
          }}
        >
          <div className="input-group input-group-sm" style={{ width: 280 }}>
            <span className="input-group-text"><Search size={14} /></span>
            <input
              className="form-control"
              placeholder={t('common.crud.searchPlaceholder', { title: title.toLowerCase() })}
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-sm btn-outline-secondary">{t('common.search')}</button>
        </form>
      </FilterBar>

      <DataTable
        columns={columns}
        rows={rows}
        loading={isLoading}
        total={total}
        page={page}
        size={size}
        rowKey={rowKey}
        onPageChange={setPage}
        onSizeChange={(s) => { setSize(s); setPage(1); }}
        actions={actions}
      />

      {modal && (
        <Modal title={modal.mode === 'create' ? t('common.crud.newTitle', { title: title.replace(/s$/, '') }) : t('common.crud.editTitle', { title: title.replace(/s$/, '') })} size="lg" onClose={() => setModal(null)}>
          <form onSubmit={submit}>
            <div className="row g-3">
              {visibleFields.map((f) => (
                <div className={f.type === 'textarea' ? 'col-12' : 'col-md-6'} key={f.name}>
                  <label className="form-label">
                    {f.label}
                    {f.required && <span className="text-danger ms-1">*</span>}
                  </label>
                  <FieldInput field={f} value={values[f.name]} onChange={(v) => setValues((prev) => ({ ...prev, [f.name]: v }))} />
                </div>
              ))}
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setModal(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? `${t('common.save')}…` : t('common.save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
