/**
 * FeeStructurePage — Fee Category + Fee Structure admin (WP-2.6). Backend
 * (`/fee-structures`) already existed and worked (CRUD + publish/activate
 * versioning) — this page was the only missing piece.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Wallet, Plus, Trash2, CheckCircle2, ListPlus } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useMasterOptions from '../../hooks/useMasterOptions';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

const FEE_NATURES = ['Recurring', 'OneTime', 'PerService', 'Penalty'];
const FEE_BASES = ['PerTerm', 'PerCreditHour', 'OneTime', 'PerService'];
const FEE_TRIGGERS = ['Enrollment', 'Registration', 'ServiceRequest'];
const STUDENT_CATEGORIES = ['Domestic', 'International'];
const GL_ACCOUNT_TYPES = ['Asset', 'Liability', 'Equity', 'Revenue', 'Expense'];
const GL_NORMAL_BALANCES = ['Debit', 'Credit'];

/* -------------------------------- Shared GL Account picker -------------------------------- */

/** Dropdown of real dbo.GLAccount rows (bug-fix: a fee category's GL code used to be a free-text
 * field with no backing record — see the 2026-07-28 write-up in .wolf/cerebrum.md). */
function GLAccountSelect({ value, onChange }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data } = useQuery({
    queryKey: ['gl-accounts', 'active'],
    queryFn: async () => (await api.get('/fee-structures/gl-accounts?isActive=true')).data?.data ?? [],
  });
  return (
    <select className="form-select" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('feeStructure.selectGLAccount')}</option>
      {(data ?? []).map((a) => (
        <option key={a.AccountCode} value={a.AccountCode}>{a.AccountCode} — {a.AccountName}</option>
      ))}
    </select>
  );
}

/* -------------------------------- Fee Categories -------------------------------- */

function CategoryFormModal({ category, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const isEdit = Boolean(category?.FeeCategoryId);
  const [form, setForm] = useState(() => ({
    feeCategoryCode: category?.FeeCategoryCode ?? '',
    feeCategoryName: category?.FeeCategoryName ?? '',
    feeNature: category?.FeeNature ?? 'Recurring',
    glAccountCode: category?.GLAccountCode ?? '',
    isRefundable: category?.IsRefundable ?? true,
    isDiscountable: category?.IsDiscountable ?? true,
    isSponsorCoverable: category?.IsSponsorCoverable ?? true,
    isActive: category?.IsActive ?? true,
  }));

  const save = useMutation({
    mutationFn: async () => {
      if (isEdit) {
        const { feeCategoryCode, ...body } = form;
        return api.put(`/fee-structures/categories/${category.FeeCategoryId}`, body);
      }
      return api.post('/fee-structures/categories', form);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fee-categories'] });
      Swal.fire({ icon: 'success', text: t(isEdit ? 'feeStructure.categoryUpdated' : 'feeStructure.categoryCreated'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('feeStructure.couldNotSave'), text: errText(err?.response?.data?.error, t) }),
  });

  return (
    <Modal title={t(isEdit ? 'feeStructure.editCategory' : 'feeStructure.newCategory')} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>{t('common.save')}</button>
      </>}>
      <div className="row g-3">
        <div className="col-6">
          <label className="form-label">{t('feeStructure.categoryCode')}</label>
          <input className="form-control" disabled={isEdit} value={form.feeCategoryCode} onChange={(e) => setForm((f) => ({ ...f, feeCategoryCode: e.target.value }))} />
        </div>
        <div className="col-6">
          <label className="form-label">{t('feeStructure.glAccountCode')}</label>
          <GLAccountSelect value={form.glAccountCode} onChange={(code) => setForm((f) => ({ ...f, glAccountCode: code }))} />
        </div>
        <div className="col-12">
          <label className="form-label">{t('feeStructure.categoryName')}</label>
          <input className="form-control" value={form.feeCategoryName} onChange={(e) => setForm((f) => ({ ...f, feeCategoryName: e.target.value }))} />
        </div>
        <div className="col-6">
          <label className="form-label">{t('feeStructure.feeNature')}</label>
          <select className="form-select" value={form.feeNature} onChange={(e) => setForm((f) => ({ ...f, feeNature: e.target.value }))}>
            {FEE_NATURES.map((n) => <option key={n} value={n}>{t(`feeStructure.feeNatures.${n}`)}</option>)}
          </select>
        </div>
        {isEdit && (
          <div className="col-6 d-flex align-items-end">
            <div className="form-check">
              <input className="form-check-input" type="checkbox" id="fc-active" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} />
              <label className="form-check-label" htmlFor="fc-active">{t('feeStructure.active')}</label>
            </div>
          </div>
        )}
        <div className="col-12 d-flex gap-4">
          {['isRefundable', 'isDiscountable', 'isSponsorCoverable'].map((k) => (
            <div className="form-check" key={k}>
              <input className="form-check-input" type="checkbox" id={`fc-${k}`} checked={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.checked }))} />
              <label className="form-check-label" htmlFor={`fc-${k}`}>{t(`feeStructure.${k}`)}</label>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function CategoriesTab() {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const api = useApi();
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['fee-categories'],
    queryFn: async () => (await api.get('/fee-structures/categories?size=100')).data,
  });

  const deactivate = useMutation({
    mutationFn: (row) => api.put(`/fee-structures/categories/${row.FeeCategoryId}`, {
      feeCategoryName: row.FeeCategoryName, feeNature: row.FeeNature, glAccountCode: row.GLAccountCode,
      isRefundable: row.IsRefundable, isDiscountable: row.IsDiscountable, isSponsorCoverable: row.IsSponsorCoverable, isActive: false,
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fee-categories'] }),
  });

  const columns = [
    { key: 'FeeCategoryCode', label: t('feeStructure.categoryCode') },
    { key: 'FeeCategoryName', label: t('feeStructure.categoryName') },
    { key: 'FeeNature', label: t('feeStructure.feeNature'), render: (r) => t(`feeStructure.feeNatures.${r.FeeNature}`) },
    { key: 'GLAccountCode', label: t('feeStructure.glAccountCode') },
    { key: 'IsActive', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.IsActive ? 'Active' : 'Inactive'} /> },
  ];

  return (
    <div>
      <div className="d-flex justify-content-end mb-3">
        {hasPermission('FEE_STRUCTURE', 'CREATE') && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal({})}>
            <Plus size={14} /> {t('feeStructure.newCategory')}
          </button>
        )}
      </div>
      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? data?.data?.length ?? 0}
        size={100}
        rowKey="FeeCategoryId"
        actions={[
          { label: t('feeStructure.edit'), onClick: (row) => setModal(row) },
          ...(hasPermission('FEE_STRUCTURE', 'DELETE') ? [{
            label: t('feeStructure.deactivate'),
            onClick: (row) => row.IsActive
              ? deactivate.mutate(row)
              : Swal.fire({ icon: 'info', text: t('feeStructure.alreadyInactive') }),
          }] : []),
        ]}
      />
      {modal !== null && <CategoryFormModal category={modal.FeeCategoryId ? modal : null} onClose={() => setModal(null)} />}
    </div>
  );
}

/* -------------------------------- GL Accounts -------------------------------- */

function GLAccountFormModal({ account, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const isEdit = Boolean(account?.GLAccountId);
  const [form, setForm] = useState(() => ({
    accountCode: account?.AccountCode ?? '',
    accountName: account?.AccountName ?? '',
    accountType: account?.AccountType ?? 'Revenue',
    normalBalance: account?.NormalBalance ?? 'Credit',
    description: account?.Description ?? '',
    isActive: account?.IsActive ?? true,
  }));

  const save = useMutation({
    mutationFn: async () => {
      if (isEdit) {
        const { accountCode, ...body } = form;
        return api.put(`/fee-structures/gl-accounts/${account.GLAccountId}`, body);
      }
      return api.post('/fee-structures/gl-accounts', form);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['gl-accounts'] });
      Swal.fire({ icon: 'success', text: t(isEdit ? 'feeStructure.glAccountUpdated' : 'feeStructure.glAccountCreated'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('feeStructure.couldNotSave'), text: errText(err?.response?.data?.error, t) }),
  });

  return (
    <Modal title={t(isEdit ? 'feeStructure.editGLAccount' : 'feeStructure.newGLAccount')} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>{t('common.save')}</button>
      </>}>
      <div className="row g-3">
        <div className="col-6">
          <label className="form-label">{t('feeStructure.accountCode')}</label>
          <input className="form-control" disabled={isEdit} value={form.accountCode} onChange={(e) => setForm((f) => ({ ...f, accountCode: e.target.value }))} />
        </div>
        <div className="col-6">
          <label className="form-label">{t('feeStructure.normalBalance')}</label>
          <select className="form-select" value={form.normalBalance} onChange={(e) => setForm((f) => ({ ...f, normalBalance: e.target.value }))}>
            {GL_NORMAL_BALANCES.map((n) => <option key={n} value={n}>{t(`feeStructure.normalBalances.${n}`)}</option>)}
          </select>
        </div>
        <div className="col-12">
          <label className="form-label">{t('feeStructure.accountName')}</label>
          <input className="form-control" value={form.accountName} onChange={(e) => setForm((f) => ({ ...f, accountName: e.target.value }))} />
        </div>
        <div className="col-6">
          <label className="form-label">{t('feeStructure.accountType')}</label>
          <select className="form-select" value={form.accountType} onChange={(e) => setForm((f) => ({ ...f, accountType: e.target.value }))}>
            {GL_ACCOUNT_TYPES.map((n) => <option key={n} value={n}>{t(`feeStructure.accountTypes.${n}`)}</option>)}
          </select>
        </div>
        {isEdit && (
          <div className="col-6 d-flex align-items-end">
            <div className="form-check">
              <input className="form-check-input" type="checkbox" id="gl-active" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} />
              <label className="form-check-label" htmlFor="gl-active">{t('feeStructure.active')}</label>
            </div>
          </div>
        )}
        <div className="col-12">
          <label className="form-label">{t('feeStructure.description')}</label>
          <textarea className="form-control" rows={2} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
        </div>
      </div>
    </Modal>
  );
}

function GLAccountsTab() {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const api = useApi();
  const [modal, setModal] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['gl-accounts'],
    queryFn: async () => (await api.get('/fee-structures/gl-accounts')).data,
  });

  const columns = [
    { key: 'AccountCode', label: t('feeStructure.accountCode') },
    { key: 'AccountName', label: t('feeStructure.accountName') },
    { key: 'AccountType', label: t('feeStructure.accountType'), render: (r) => t(`feeStructure.accountTypes.${r.AccountType}`) },
    { key: 'NormalBalance', label: t('feeStructure.normalBalance'), render: (r) => t(`feeStructure.normalBalances.${r.NormalBalance}`) },
    { key: 'IsActive', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.IsActive ? 'Active' : 'Inactive'} /> },
  ];

  return (
    <div>
      <div className="d-flex justify-content-end mb-3">
        {hasPermission('FEE_STRUCTURE', 'CREATE') && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal({})}>
            <Plus size={14} /> {t('feeStructure.newGLAccount')}
          </button>
        )}
      </div>
      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.data?.length ?? 0}
        size={100}
        rowKey="GLAccountId"
        actions={hasPermission('FEE_STRUCTURE', 'UPDATE') ? [{ label: t('feeStructure.edit'), onClick: (row) => setModal(row) }] : []}
      />
      {modal !== null && <GLAccountFormModal account={modal.GLAccountId ? modal : null} onClose={() => setModal(null)} />}
    </div>
  );
}

/* -------------------------------- Fee Structures -------------------------------- */

function StructureItemsModal({ structure, onClose }) {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const api = useApi();
  const qc = useQueryClient();
  const { options: categories } = useMasterOptions('/fee-structures/categories?size=100&isActive=true');
  const [itemForm, setItemForm] = useState({ feeCategoryId: '', basis: 'PerTerm', amount: '', triggerEvent: 'Registration' });
  const canEdit = structure.Status === 'Draft' && hasPermission('FEE_STRUCTURE', 'CREATE');

  const { data: items, isLoading } = useQuery({
    queryKey: ['fee-structure-items', structure.FeeStructureId],
    queryFn: async () => (await api.get(`/fee-structures/${structure.FeeStructureId}/items`)).data?.data ?? [],
  });

  const addItem = useMutation({
    mutationFn: () => api.post(`/fee-structures/${structure.FeeStructureId}/items`, itemForm),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fee-structure-items', structure.FeeStructureId] });
      setItemForm({ feeCategoryId: '', basis: 'PerTerm', amount: '', triggerEvent: 'Registration' });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('feeStructure.couldNotSave'), text: errText(err?.response?.data?.error, t) }),
  });

  const removeItem = useMutation({
    mutationFn: (itemId) => api.delete(`/fee-structures/${structure.FeeStructureId}/items/${itemId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fee-structure-items', structure.FeeStructureId] }),
  });

  return (
    <Modal title={t('feeStructure.itemsTitle', { code: structure.StructureCode })} size="lg" onClose={onClose}
      footer={<button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.close')}</button>}>
      {isLoading ? <div className="text-muted">{t('common.loading')}</div> : (
        <table className="table table-sm">
          <thead><tr>
            <th>{t('feeStructure.category')}</th><th>{t('feeStructure.basis')}</th><th>{t('feeStructure.amount')}</th><th>{t('feeStructure.trigger')}</th><th></th>
          </tr></thead>
          <tbody>
            {(items ?? []).map((it) => (
              <tr key={it.FeeStructureItemId}>
                <td>{it.FeeCategoryName}</td>
                <td>{t(`feeStructure.bases.${it.Basis}`)}</td>
                <td>{Number(it.Amount).toFixed(2)}</td>
                <td>{t(`feeStructure.triggers.${it.TriggerEvent}`)}</td>
                <td>{canEdit && <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => removeItem.mutate(it.FeeStructureItemId)}><Trash2 size={12} /></button>}</td>
              </tr>
            ))}
            {(items ?? []).length === 0 && <tr><td colSpan={5} className="text-center text-muted py-3">{t('feeStructure.noItems')}</td></tr>}
          </tbody>
        </table>
      )}
      {canEdit && (
        <div className="row g-2 align-items-end border-top pt-3 mt-2">
          <div className="col-3">
            <label className="form-label small">{t('feeStructure.category')}</label>
            <select className="form-select form-select-sm" value={itemForm.feeCategoryId} onChange={(e) => setItemForm((f) => ({ ...f, feeCategoryId: e.target.value }))}>
              <option value="">—</option>
              {categories.map((c) => <option key={c.FeeCategoryId} value={c.FeeCategoryId}>{c.FeeCategoryName}</option>)}
            </select>
          </div>
          <div className="col-3">
            <label className="form-label small">{t('feeStructure.basis')}</label>
            <select className="form-select form-select-sm" value={itemForm.basis} onChange={(e) => setItemForm((f) => ({ ...f, basis: e.target.value }))}>
              {FEE_BASES.map((b) => <option key={b} value={b}>{t(`feeStructure.bases.${b}`)}</option>)}
            </select>
          </div>
          <div className="col-2">
            <label className="form-label small">{t('feeStructure.amount')}</label>
            <input type="number" min="0" step="0.01" className="form-control form-control-sm" value={itemForm.amount} onChange={(e) => setItemForm((f) => ({ ...f, amount: e.target.value }))} />
          </div>
          <div className="col-3">
            <label className="form-label small">{t('feeStructure.trigger')}</label>
            <select className="form-select form-select-sm" value={itemForm.triggerEvent} onChange={(e) => setItemForm((f) => ({ ...f, triggerEvent: e.target.value }))}>
              {FEE_TRIGGERS.map((tr) => <option key={tr} value={tr}>{t(`feeStructure.triggers.${tr}`)}</option>)}
            </select>
          </div>
          <div className="col-1">
            <button type="button" className="btn btn-sm btn-primary" disabled={!itemForm.feeCategoryId || !itemForm.amount || addItem.isPending} onClick={() => addItem.mutate()}>
              <ListPlus size={14} />
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function NewStructureModal({ onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const { options: programs } = useMasterOptions('/masters/programs?size=200');
  const { options: years } = useMasterOptions('/masters/academic-years?size=100');
  const { options: campuses } = useMasterOptions('/masters/campuses?size=200');
  const [form, setForm] = useState({ programId: '', academicYearId: '', campusId: '', studentCategory: 'Domestic' });

  const save = useMutation({
    mutationFn: () => api.post('/fee-structures', form),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fee-structures'] });
      Swal.fire({ icon: 'success', text: t('feeStructure.structureCreated'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('feeStructure.couldNotSave'), text: errText(err?.response?.data?.error, t) }),
  });

  return (
    <Modal title={t('feeStructure.newStructure')} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!form.programId || !form.academicYearId || !form.campusId || save.isPending} onClick={() => save.mutate()}>{t('common.save')}</button>
      </>}>
      <div className="row g-3">
        <div className="col-12">
          <label className="form-label">{t('feeStructure.program')}</label>
          <select className="form-select" value={form.programId} onChange={(e) => setForm((f) => ({ ...f, programId: e.target.value }))}>
            <option value="">—</option>
            {programs.map((p) => <option key={p.ProgramId} value={p.ProgramId}>{p.ProgramName}</option>)}
          </select>
        </div>
        <div className="col-6">
          <label className="form-label">{t('feeStructure.academicYear')}</label>
          <select className="form-select" value={form.academicYearId} onChange={(e) => setForm((f) => ({ ...f, academicYearId: e.target.value }))}>
            <option value="">—</option>
            {years.map((y) => <option key={y.AcademicYearId} value={y.AcademicYearId}>{y.YearCode ?? y.YearName}</option>)}
          </select>
        </div>
        <div className="col-6">
          <label className="form-label">{t('feeStructure.campus')}</label>
          <select className="form-select" value={form.campusId} onChange={(e) => setForm((f) => ({ ...f, campusId: e.target.value }))}>
            <option value="">—</option>
            {campuses.map((c) => <option key={c.CampusId} value={c.CampusId}>{c.CampusName}</option>)}
          </select>
        </div>
        <div className="col-12">
          <label className="form-label">{t('feeStructure.studentCategory')}</label>
          <select className="form-select" value={form.studentCategory} onChange={(e) => setForm((f) => ({ ...f, studentCategory: e.target.value }))}>
            {STUDENT_CATEGORIES.map((c) => <option key={c} value={c}>{t(`feeStructure.studentCategories.${c}`)}</option>)}
          </select>
        </div>
      </div>
    </Modal>
  );
}

function StructuresTab() {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const api = useApi();
  const qc = useQueryClient();
  const [newModal, setNewModal] = useState(false);
  const [itemsModal, setItemsModal] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['fee-structures'],
    queryFn: async () => (await api.get('/fee-structures?size=100')).data,
  });

  const activate = useMutation({
    mutationFn: (row) => api.post(`/fee-structures/${row.FeeStructureId}/activate`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fee-structures'] });
      Swal.fire({ icon: 'success', text: t('feeStructure.structureActivated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('feeStructure.couldNotActivate'), text: errText(err?.response?.data?.error, t) }),
  });

  const columns = [
    { key: 'StructureCode', label: t('feeStructure.structureCode') },
    { key: 'ProgramCode', label: t('feeStructure.program') },
    { key: 'AcademicYearCode', label: t('feeStructure.academicYear') },
    { key: 'CampusName', label: t('feeStructure.campus') },
    { key: 'StudentCategory', label: t('feeStructure.studentCategory'), render: (r) => t(`feeStructure.studentCategories.${r.StudentCategory}`) },
    { key: 'Version', label: t('feeStructure.version') },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
  ];

  return (
    <div>
      <div className="d-flex justify-content-end mb-3">
        {hasPermission('FEE_STRUCTURE', 'CREATE') && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setNewModal(true)}>
            <Plus size={14} /> {t('feeStructure.newStructure')}
          </button>
        )}
      </div>
      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? data?.data?.length ?? 0}
        size={100}
        rowKey="FeeStructureId"
        actions={[
          { label: t('feeStructure.manageItems'), onClick: (row) => setItemsModal(row) },
          ...(hasPermission('FEE_STRUCTURE', 'APPROVE') ? [{
            label: t('feeStructure.activate'),
            icon: <CheckCircle2 size={14} />,
            onClick: (row) => row.Status === 'Draft'
              ? activate.mutate(row)
              : Swal.fire({ icon: 'info', text: t('feeStructure.notDraft') }),
          }] : []),
        ]}
      />
      {newModal && <NewStructureModal onClose={() => setNewModal(false)} />}
      {itemsModal && <StructureItemsModal structure={itemsModal} onClose={() => setItemsModal(null)} />}
    </div>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function FeeStructurePage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('structures');

  const TABS = [
    { id: 'structures', label: t('feeStructure.tabStructures') },
    { id: 'categories', label: t('feeStructure.tabCategories') },
    { id: 'gl-accounts', label: t('feeStructure.tabGLAccounts') },
  ];

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <Wallet size={22} /> {t('feeStructure.title')}
        </h4>
      </div>
      <ul className="nav nav-tabs mb-3">
        {TABS.map((tabItem) => (
          <li className="nav-item" key={tabItem.id}>
            <button type="button" className={`nav-link ${tab === tabItem.id ? 'active' : ''}`} onClick={() => setTab(tabItem.id)}>
              {tabItem.label}
            </button>
          </li>
        ))}
      </ul>
      {tab === 'structures' && <StructuresTab />}
      {tab === 'categories' && <CategoriesTab />}
      {tab === 'gl-accounts' && <GLAccountsTab />}
    </div>
  );
}
