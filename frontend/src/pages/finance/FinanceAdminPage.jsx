/**
 * FinanceAdminPage — staff-facing admin screens for the Wave-2 finance modules
 * that shipped backend-only: Organizations & Discounts (WP-2.1), Payment Plans
 * (WP-2.2), Refunds & Dunning (WP-2.3), and ERP Posting & Financial Periods
 * (WP-2.5). Same page-with-tabs shape as FinancePage, and each tab is gated on
 * the exact resource its endpoints require so the nav, the route guard, and the
 * API agree.
 */

import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Plus, PlayCircle, CheckCircle, XCircle, Lock, Trash2 } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useMasterOptions from '../../hooks/useMasterOptions';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import StudentPicker from '../../components/common/StudentPicker';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

const money = (n) => Number(n ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateOnly = (d) => (d ? String(d).slice(0, 10) : '—');

/* =========================== Organizations & Discounts =========================== */

function OrganizationFormModal({ onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ code: '', nameEn: '', contactPerson: '', email: '', phone: '' });

  const save = useMutation({
    mutationFn: async () => (await api.post('/discounts/organizations', {
      code: form.code,
      nameEn: form.nameEn,
      contactPerson: form.contactPerson || null,
      email: form.email || null,
      phone: form.phone || null,
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fin-organizations'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.orgSaved'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.orgSaveFailed'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={t('financeAdmin.newOrganization')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={save.isPending || !form.code || !form.nameEn} onClick={() => save.mutate()}>
            {t('common.save')}
          </button>
        </>
      )}
    >
      <div className="row g-2">
        <div className="col-4">
          <label className="form-label small">{t('financeAdmin.code')}</label>
          <input className="form-control form-control-sm" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        </div>
        <div className="col-8">
          <label className="form-label small">{t('financeAdmin.name')}</label>
          <input className="form-control form-control-sm" value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} />
        </div>
        <div className="col-4">
          <label className="form-label small">{t('financeAdmin.contactPerson')}</label>
          <input className="form-control form-control-sm" value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} />
        </div>
        <div className="col-4">
          <label className="form-label small">{t('financeAdmin.email')}</label>
          <input type="email" className="form-control form-control-sm" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <div className="col-4">
          <label className="form-label small">{t('financeAdmin.phone')}</label>
          <input className="form-control form-control-sm" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </div>
      </div>
    </Modal>
  );
}

function DiscountFormModal({ onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    code: '', nameEn: '', nameLocal: '', discountTypeId: '', value: '', appliesToFeeCategoryId: '',
    maxAmountPerTerm: '', requiresProofDocument: false, requiresApproval: true, isStackable: false,
    validFrom: '', validTo: '',
  });

  const { options: discountTypes } = useMasterOptions('/masters/lookups/DISCOUNT_TYPE/values');
  const { options: feeCategories } = useMasterOptions('/fee-structures/categories?size=100&isActive=true');

  const save = useMutation({
    mutationFn: async () => (await api.post('/discounts', {
      code: form.code,
      nameEn: form.nameEn,
      nameLocal: form.nameLocal || null,
      discountTypeId: form.discountTypeId ? Number(form.discountTypeId) : null,
      value: Number(form.value),
      appliesToFeeCategoryId: form.appliesToFeeCategoryId ? Number(form.appliesToFeeCategoryId) : null,
      maxAmountPerTerm: form.maxAmountPerTerm ? Number(form.maxAmountPerTerm) : null,
      requiresProofDocument: form.requiresProofDocument,
      requiresApproval: form.requiresApproval,
      isStackable: form.isStackable,
      validFrom: form.validFrom || null,
      validTo: form.validTo || null,
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fin-discounts'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.discountSaved'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.discountSaveFailed'), text: errText(err, t) }),
  });

  const ready = form.code && form.nameEn && form.discountTypeId && form.value !== '';

  return (
    <Modal
      title={t('financeAdmin.newDiscount')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={save.isPending || !ready} onClick={() => save.mutate()}>
            {t('common.save')}
          </button>
        </>
      )}
    >
      <div className="row g-2">
        <div className="col-4">
          <label className="form-label small">{t('financeAdmin.code')}</label>
          <input className="form-control form-control-sm" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        </div>
        <div className="col-8">
          <label className="form-label small">{t('financeAdmin.name')}</label>
          <input className="form-control form-control-sm" value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.discountType')}</label>
          <select className="form-select form-select-sm" value={form.discountTypeId} onChange={(e) => setForm({ ...form, discountTypeId: e.target.value })}>
            <option value="">{t('common.select')}</option>
            {discountTypes.map((d) => <option key={d.LookupId} value={d.LookupId}>{d.LookupValue}</option>)}
          </select>
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.value')}</label>
          <input type="number" min="0" step="0.01" className="form-control form-control-sm" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.feeCategory')}</label>
          <select className="form-select form-select-sm" value={form.appliesToFeeCategoryId} onChange={(e) => setForm({ ...form, appliesToFeeCategoryId: e.target.value })}>
            <option value="">{t('financeAdmin.allFeeCategories')}</option>
            {feeCategories.map((c) => <option key={c.FeeCategoryId} value={c.FeeCategoryId}>{c.FeeCategoryName}</option>)}
          </select>
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.maxAmountPerTerm')}</label>
          <input type="number" min="0" step="0.01" className="form-control form-control-sm" value={form.maxAmountPerTerm} onChange={(e) => setForm({ ...form, maxAmountPerTerm: e.target.value })} />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.validFrom')}</label>
          <input type="date" className="form-control form-control-sm" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.validTo')}</label>
          <input type="date" className="form-control form-control-sm" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} />
        </div>
        <div className="col-12 d-flex flex-wrap gap-3 mt-1">
          <div className="form-check">
            <input type="checkbox" className="form-check-input" id="discReqApproval" checked={form.requiresApproval} onChange={(e) => setForm({ ...form, requiresApproval: e.target.checked })} />
            <label className="form-check-label small" htmlFor="discReqApproval">{t('financeAdmin.requiresApproval')}</label>
          </div>
          <div className="form-check">
            <input type="checkbox" className="form-check-input" id="discReqProof" checked={form.requiresProofDocument} onChange={(e) => setForm({ ...form, requiresProofDocument: e.target.checked })} />
            <label className="form-check-label small" htmlFor="discReqProof">{t('financeAdmin.requiresProofDocument')}</label>
          </div>
          <div className="form-check">
            <input type="checkbox" className="form-check-input" id="discStackable" checked={form.isStackable} onChange={(e) => setForm({ ...form, isStackable: e.target.checked })} />
            <label className="form-check-label small" htmlFor="discStackable">{t('financeAdmin.isStackable')}</label>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function GrantDiscountModal({ discounts, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [studentId, setStudentId] = useState(null);
  const [form, setForm] = useState({ discountId: '', semesterId: '' });

  const { data: semesters = [] } = useQuery({
    queryKey: ['fin-semesters'],
    queryFn: async () => (await api.get('/masters/semesters', { params: { size: 100 } })).data?.data ?? [],
  });

  const grant = useMutation({
    mutationFn: async () => (await api.post('/discounts/grant', {
      studentId,
      discountId: Number(form.discountId),
      semesterId: Number(form.semesterId),
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fin-discounts'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.discountGranted'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.grantFailed'), text: errText(err, t) }),
  });

  const ready = studentId && form.discountId && form.semesterId;

  return (
    <Modal
      title={t('financeAdmin.grantDiscount')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={grant.isPending || !ready} onClick={() => grant.mutate()}>
            {t('financeAdmin.grant')}
          </button>
        </>
      )}
    >
      <div className="row g-2">
        <div className="col-12">
          <StudentPicker label={t('financeAdmin.student')} required onResolve={(id) => setStudentId(id ?? null)} />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.discount')}</label>
          <select className="form-select form-select-sm" value={form.discountId} onChange={(e) => setForm({ ...form, discountId: e.target.value })}>
            <option value="">{t('common.select')}</option>
            {discounts.map((d) => <option key={d.DiscountId} value={d.DiscountId}>{d.Code} — {d.NameEn}</option>)}
          </select>
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.semester')}</label>
          <select className="form-select form-select-sm" value={form.semesterId} onChange={(e) => setForm({ ...form, semesterId: e.target.value })}>
            <option value="">{t('common.select')}</option>
            {semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterName}</option>)}
          </select>
        </div>
      </div>
      <p className="small text-muted mt-3 mb-0">{t('financeAdmin.grantApprovalNote')}</p>
    </Modal>
  );
}

function DiscountsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const [orgModal, setOrgModal] = useState(false);
  const [discountModal, setDiscountModal] = useState(false);
  const [grantModal, setGrantModal] = useState(false);

  const { data: orgs = [], isLoading: orgsLoading } = useQuery({
    queryKey: ['fin-organizations'],
    queryFn: async () => (await api.get('/discounts/organizations', { params: { size: 100 } })).data?.data ?? [],
  });

  const { data: discounts = [], isLoading: discountsLoading } = useQuery({
    queryKey: ['fin-discounts'],
    queryFn: async () => (await api.get('/discounts', { params: { size: 100 } })).data?.data ?? [],
  });

  return (
    <>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h6 className="text-muted small text-uppercase mb-0">{t('financeAdmin.organizations')}</h6>
        {hasPermission('ORGANIZATION', 'CREATE') && (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setOrgModal(true)}>
            <Plus size={14} className="me-1" />{t('financeAdmin.newOrganization')}
          </button>
        )}
      </div>
      <DataTable
        columns={[
          { key: 'Code', label: t('financeAdmin.code') },
          { key: 'NameEn', label: t('financeAdmin.name') },
          { key: 'ContactPerson', label: t('financeAdmin.contactPerson') },
          { key: 'Email', label: t('financeAdmin.email') },
          { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
        ]}
        rows={orgs}
        rowKey="OrganizationId"
        loading={orgsLoading}
        total={orgs.length}
        size={100}
      />

      <div className="d-flex justify-content-between align-items-center mb-2 mt-4">
        <h6 className="text-muted small text-uppercase mb-0">{t('financeAdmin.discounts')}</h6>
        {hasPermission('DISCOUNTS', 'CREATE') && (
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setDiscountModal(true)}>
              <Plus size={14} className="me-1" />{t('financeAdmin.newDiscount')}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={discounts.length === 0}
              title={discounts.length === 0 ? t('financeAdmin.noDiscountsYet') : undefined}
              onClick={() => setGrantModal(true)}
            >
              <Plus size={14} className="me-1" />{t('financeAdmin.grantDiscount')}
            </button>
          </div>
        )}
      </div>
      <DataTable
        columns={[
          { key: 'Code', label: t('financeAdmin.code') },
          { key: 'NameEn', label: t('financeAdmin.name') },
          { key: 'Value', label: t('financeAdmin.value'), render: (r) => money(r.Value) },
          { key: 'RequiresApproval', label: t('financeAdmin.requiresApproval'), render: (r) => (r.RequiresApproval ? t('common.yes') : t('common.no')) },
          { key: 'IsActive', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.IsActive ? 'Active' : 'Inactive'} /> },
        ]}
        rows={discounts}
        rowKey="DiscountId"
        loading={discountsLoading}
        total={discounts.length}
        size={100}
      />

      {orgModal && <OrganizationFormModal onClose={() => setOrgModal(false)} />}
      {discountModal && <DiscountFormModal onClose={() => setDiscountModal(false)} />}
      {grantModal && <GrantDiscountModal discounts={discounts} onClose={() => setGrantModal(false)} />}
    </>
  );
}

/* ================================ Payment Plans ================================ */

function emptyInstallment(seqNo) {
  return { seqNo, percentOrAmount: '', isPercent: true, offsetDaysFromTermStart: 0 };
}

function PlanTemplateFormModal({ onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ code: '', nameEn: '', downPaymentPercent: 0, requiresApproval: true });
  const [installments, setInstallments] = useState([emptyInstallment(1)]);

  const save = useMutation({
    mutationFn: async () => (await api.post('/payment-plans', {
      code: form.code,
      nameEn: form.nameEn,
      downPaymentPercent: Number(form.downPaymentPercent || 0),
      requiresApproval: form.requiresApproval,
      installments: installments.map((i) => ({
        seqNo: Number(i.seqNo),
        percentOrAmount: Number(i.percentOrAmount),
        isPercent: i.isPercent,
        offsetDaysFromTermStart: Number(i.offsetDaysFromTermStart || 0),
      })),
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fin-payment-plans'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.planSaved'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.planSaveFailed'), text: errText(err, t) }),
  });

  const updateRow = (idx, patch) => setInstallments(installments.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  const addRow = () => setInstallments([...installments, emptyInstallment(installments.length + 1)]);
  const removeRow = (idx) => setInstallments(installments.filter((_, i) => i !== idx));

  const ready = form.code && form.nameEn && installments.length > 0
    && installments.every((i) => i.seqNo && i.percentOrAmount !== '');

  return (
    <Modal
      title={t('financeAdmin.newPlanTemplate')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={save.isPending || !ready} onClick={() => save.mutate()}>
            {t('common.save')}
          </button>
        </>
      )}
    >
      <div className="row g-2">
        <div className="col-4">
          <label className="form-label small">{t('financeAdmin.code')}</label>
          <input className="form-control form-control-sm" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        </div>
        <div className="col-8">
          <label className="form-label small">{t('financeAdmin.name')}</label>
          <input className="form-control form-control-sm" value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.downPaymentPercent')}</label>
          <input type="number" min="0" max="100" step="1" className="form-control form-control-sm" value={form.downPaymentPercent} onChange={(e) => setForm({ ...form, downPaymentPercent: e.target.value })} />
        </div>
        <div className="col-6 d-flex align-items-end">
          <div className="form-check">
            <input type="checkbox" className="form-check-input" id="planReqApproval" checked={form.requiresApproval} onChange={(e) => setForm({ ...form, requiresApproval: e.target.checked })} />
            <label className="form-check-label small" htmlFor="planReqApproval">{t('financeAdmin.requiresApproval')}</label>
          </div>
        </div>
      </div>

      <div className="d-flex justify-content-between align-items-center mt-3 mb-1">
        <label className="form-label small mb-0">{t('financeAdmin.installments')}</label>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={addRow}>
          <Plus size={14} className="me-1" />{t('financeAdmin.addInstallment')}
        </button>
      </div>
      <table className="table table-sm">
        <thead>
          <tr>
            <th style={{ width: 70 }}>{t('financeAdmin.installment')}</th>
            <th>{t('financeAdmin.percentOrAmount')}</th>
            <th style={{ width: 110 }}>{t('financeAdmin.type')}</th>
            <th style={{ width: 140 }}>{t('financeAdmin.offsetDays')}</th>
            <th style={{ width: 40 }} />
          </tr>
        </thead>
        <tbody>
          {installments.map((row, idx) => (
            // eslint-disable-next-line react/no-array-index-key
            <tr key={idx}>
              <td><input type="number" min="1" className="form-control form-control-sm" value={row.seqNo} onChange={(e) => updateRow(idx, { seqNo: e.target.value })} /></td>
              <td><input type="number" min="0" step="0.01" className="form-control form-control-sm" value={row.percentOrAmount} onChange={(e) => updateRow(idx, { percentOrAmount: e.target.value })} /></td>
              <td>
                <select className="form-select form-select-sm" value={row.isPercent ? 'percent' : 'amount'} onChange={(e) => updateRow(idx, { isPercent: e.target.value === 'percent' })}>
                  <option value="percent">%</option>
                  <option value="amount">{t('financeAdmin.fixedAmount')}</option>
                </select>
              </td>
              <td><input type="number" className="form-control form-control-sm" value={row.offsetDaysFromTermStart} onChange={(e) => updateRow(idx, { offsetDaysFromTermStart: e.target.value })} /></td>
              <td>
                {installments.length > 1 && (
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => removeRow(idx)}>
                    <Trash2 size={14} />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

function GrantPlanModal({ plans, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [studentId, setStudentId] = useState(null);
  const [invoiceId, setInvoiceId] = useState('');
  const [paymentPlanId, setPaymentPlanId] = useState('');

  const { data: invoices = [] } = useQuery({
    queryKey: ['fin-student-open-invoices', studentId],
    queryFn: async () => (await api.get('/finance/invoices', { params: { studentId, size: 50 } })).data?.data ?? [],
    enabled: !!studentId,
  });
  const openInvoices = invoices.filter((i) => i.Balance > 0);

  const grant = useMutation({
    mutationFn: async () => (await api.post('/payment-plans/grant', {
      invoiceId: Number(invoiceId),
      paymentPlanId: Number(paymentPlanId),
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fin-student-plans'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.planGranted'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.grantFailed'), text: errText(err, t) }),
  });

  const ready = studentId && invoiceId && paymentPlanId;

  return (
    <Modal
      title={t('financeAdmin.grantPlan')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={grant.isPending || !ready} onClick={() => grant.mutate()}>
            {t('financeAdmin.grant')}
          </button>
        </>
      )}
    >
      <div className="row g-2">
        <div className="col-12">
          <StudentPicker label={t('financeAdmin.student')} required onResolve={(id) => setStudentId(id ?? null)} />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.invoice')}</label>
          <select className="form-select form-select-sm" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} disabled={!studentId}>
            <option value="">{t('common.select')}</option>
            {openInvoices.map((i) => <option key={i.InvoiceId} value={i.InvoiceId}>{i.InvoiceNumber} — {money(i.Balance)} {t('financeAdmin.balanceDue')}</option>)}
          </select>
          {studentId && openInvoices.length === 0 && (
            <div className="form-text text-warning">{t('financeAdmin.noOpenInvoices')}</div>
          )}
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.plan')}</label>
          <select className="form-select form-select-sm" value={paymentPlanId} onChange={(e) => setPaymentPlanId(e.target.value)}>
            <option value="">{t('common.select')}</option>
            {plans.map((p) => <option key={p.PaymentPlanId} value={p.PaymentPlanId}>{p.Code} — {p.NameEn}</option>)}
          </select>
        </div>
      </div>
      <p className="small text-muted mt-3 mb-0">{t('financeAdmin.grantApprovalNote')}</p>
    </Modal>
  );
}

function PaymentPlansTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [studentId, setStudentId] = useState(null);
  const [openPlanId, setOpenPlanId] = useState(null);
  const [templateModal, setTemplateModal] = useState(false);
  const [grantPlanModal, setGrantPlanModal] = useState(false);

  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['fin-payment-plans'],
    queryFn: async () => (await api.get('/payment-plans', { params: { size: 100 } })).data?.data ?? [],
  });

  // Plan headers granted to this student; installments live one level down.
  const { data: studentPlans = [] } = useQuery({
    queryKey: ['fin-student-plans', studentId],
    queryFn: async () => (await api.get(`/payment-plans/students/${studentId}`)).data?.data ?? [],
    enabled: !!studentId,
  });

  const { data: installments = [] } = useQuery({
    queryKey: ['fin-plan-installments', openPlanId],
    queryFn: async () => (await api.get(`/payment-plans/student-plans/${openPlanId}/installments`)).data?.data ?? [],
    enabled: !!openPlanId,
  });

  const payInstallment = useMutation({
    mutationFn: async (row) => (await api.post(`/payment-plans/installments/${row.StudentPaymentPlanInstallmentId}/pay`, {
      paymentMethod: 'Cash',
      amount: Number(row.Amount),
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fin-plan-installments'] });
      queryClient.invalidateQueries({ queryKey: ['fin-student-plans'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.installmentPaid'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.payFailed'), text: errText(err, t) }),
  });

  return (
    <>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h6 className="text-muted small text-uppercase mb-0">{t('financeAdmin.planTemplates')}</h6>
        {hasPermission('PAYMENT_PLAN', 'CREATE') && (
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setTemplateModal(true)}>
              <Plus size={14} className="me-1" />{t('financeAdmin.newPlanTemplate')}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={plans.length === 0}
              title={plans.length === 0 ? t('financeAdmin.noPlanTemplatesYet') : undefined}
              onClick={() => setGrantPlanModal(true)}
            >
              <Plus size={14} className="me-1" />{t('financeAdmin.grantPlan')}
            </button>
          </div>
        )}
      </div>
      <DataTable
        columns={[
          { key: 'Code', label: t('financeAdmin.code') },
          { key: 'NameEn', label: t('financeAdmin.name') },
          { key: 'InstallmentCount', label: t('financeAdmin.installments') },
          { key: 'DownPaymentPercent', label: t('financeAdmin.downPayment'), render: (r) => `${Number(r.DownPaymentPercent ?? 0)}%` },
          { key: 'RequiresApproval', label: t('financeAdmin.requiresApproval'), render: (r) => (r.RequiresApproval ? t('common.yes') : t('common.no')) },
          { key: 'IsActive', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.IsActive ? 'Active' : 'Inactive'} /> },
        ]}
        rows={plans}
        rowKey="PaymentPlanId"
        loading={isLoading}
        total={plans.length}
        size={100}
      />

      <h6 className="text-muted small text-uppercase mb-2 mt-4">{t('financeAdmin.studentPlans')}</h6>
      <div className="row g-2 mb-3">
        <div className="col-md-6">
          <StudentPicker label={t('financeAdmin.student')} onResolve={(id) => setStudentId(id ?? null)} />
        </div>
      </div>
      {!studentId ? (
        <p className="text-muted small">{t('financeAdmin.pickStudentForPlans')}</p>
      ) : (
        <>
          <DataTable
            columns={[
              { key: 'InvoiceNumber', label: t('financeAdmin.invoice') },
              { key: 'PlanCode', label: t('financeAdmin.plan') },
              { key: 'PlanName', label: t('financeAdmin.name') },
              { key: 'GrantedDate', label: t('financeAdmin.grantedDate'), render: (r) => dateOnly(r.GrantedDate) },
              { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
            ]}
            rows={studentPlans}
            rowKey="StudentPaymentPlanId"
            total={studentPlans.length}
            size={100}
            actions={[{
              label: t('financeAdmin.viewInstallments'),
              onClick: (row) => setOpenPlanId(row.StudentPaymentPlanId),
            }]}
          />

          {openPlanId && (
            <>
              <h6 className="text-muted small text-uppercase mb-2 mt-4">{t('financeAdmin.installmentsForPlan', { id: openPlanId })}</h6>
              <DataTable
                columns={[
                  { key: 'SeqNo', label: t('financeAdmin.installment') },
                  { key: 'DueDate', label: t('financeAdmin.dueDate'), render: (r) => dateOnly(r.DueDate) },
                  { key: 'Amount', label: t('financeAdmin.amount'), render: (r) => money(r.Amount) },
                  { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
                ]}
                rows={installments}
                rowKey="StudentPaymentPlanInstallmentId"
                total={installments.length}
                size={100}
                actions={hasPermission('PAYMENT_PLAN', 'UPDATE') ? [{
                  label: t('financeAdmin.payInstallment'),
                  onClick: (row) => (row.Status === 'Paid' || row.Status === 'Waived'
                    ? Swal.fire({ icon: 'info', text: t('financeAdmin.installmentNotPayable') })
                    : payInstallment.mutate(row)),
                }] : []}
              />
            </>
          )}
        </>
      )}

      {templateModal && <PlanTemplateFormModal onClose={() => setTemplateModal(false)} />}
      {grantPlanModal && <GrantPlanModal plans={plans} onClose={() => setGrantPlanModal(false)} />}
    </>
  );
}

/* ============================== Refunds & Dunning ============================== */

function RefundRequestModal({ onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [studentId, setStudentId] = useState(null);
  const [receiptId, setReceiptId] = useState('');
  const [form, setForm] = useState({ amount: '', refundMethod: 'BankTransfer', refundReasonId: '' });

  const { data: receipts = [] } = useQuery({
    queryKey: ['fin-student-receipts', studentId],
    queryFn: async () => (await api.get('/finance/receipts', { params: { studentId, size: 50 } })).data?.data ?? [],
    enabled: !!studentId,
  });
  const { options: refundReasons } = useMasterOptions('/masters/lookups/REFUND_REASON/values');

  const selectedReceipt = receipts.find((r) => String(r.ReceiptId) === String(receiptId));

  const request = useMutation({
    mutationFn: async () => (await api.post('/refunds', {
      receiptId: Number(receiptId),
      amount: Number(form.amount),
      refundMethod: form.refundMethod,
      refundReasonId: form.refundReasonId ? Number(form.refundReasonId) : null,
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fin-refunds'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.refundRequested'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.refundRequestFailed'), text: errText(err, t) }),
  });

  const ready = studentId && receiptId && Number(form.amount) > 0 && form.refundMethod;

  return (
    <Modal
      title={t('financeAdmin.newRefundRequest')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={request.isPending || !ready} onClick={() => request.mutate()}>
            {t('common.save')}
          </button>
        </>
      )}
    >
      <div className="row g-2">
        <div className="col-12">
          <StudentPicker label={t('financeAdmin.student')} required onResolve={(id) => setStudentId(id ?? null)} />
        </div>
        <div className="col-12">
          <label className="form-label small">{t('financeAdmin.receipt')}</label>
          <select
            className="form-select form-select-sm"
            value={receiptId}
            disabled={!studentId}
            onChange={(e) => {
              const r = receipts.find((row) => String(row.ReceiptId) === e.target.value);
              setReceiptId(e.target.value);
              setForm({ ...form, amount: r ? Number(r.Amount) : '' });
            }}
          >
            <option value="">{t('common.select')}</option>
            {receipts.map((r) => <option key={r.ReceiptId} value={r.ReceiptId}>{r.ReceiptNumber} — {money(r.Amount)} ({dateOnly(r.ReceiptDate)})</option>)}
          </select>
          {studentId && receipts.length === 0 && (
            <div className="form-text text-warning">{t('financeAdmin.noReceiptsYet')}</div>
          )}
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.amount')}</label>
          <input
            type="number" min="0" step="0.01" max={selectedReceipt ? Number(selectedReceipt.Amount) : undefined}
            className="form-control form-control-sm" value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
          />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('financeAdmin.method')}</label>
          <select className="form-select form-select-sm" value={form.refundMethod} onChange={(e) => setForm({ ...form, refundMethod: e.target.value })}>
            <option value="BankTransfer">{t('financeAdmin.methods.BankTransfer')}</option>
            <option value="Gateway">{t('financeAdmin.methods.Gateway')}</option>
            <option value="Cash">{t('financeAdmin.methods.Cash')}</option>
          </select>
        </div>
        <div className="col-12">
          <label className="form-label small">{t('financeAdmin.refundReason')}</label>
          <select className="form-select form-select-sm" value={form.refundReasonId} onChange={(e) => setForm({ ...form, refundReasonId: e.target.value })}>
            <option value="">{t('common.select')}</option>
            {refundReasons.map((r) => <option key={r.LookupId} value={r.LookupId}>{r.LookupValue}</option>)}
          </select>
        </div>
      </div>
      <p className="small text-muted mt-3 mb-0">{t('financeAdmin.refundApprovalNote')}</p>
    </Modal>
  );
}

function RefundsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [requestModal, setRequestModal] = useState(false);

  const { data: refunds = [], isLoading } = useQuery({
    queryKey: ['fin-refunds'],
    queryFn: async () => (await api.get('/refunds', { params: { size: 100 } })).data?.data ?? [],
  });

  const { data: dunning = [], isLoading: dunningLoading } = useQuery({
    queryKey: ['fin-dunning'],
    queryFn: async () => (await api.get('/refunds/dunning/queue', { params: { size: 100 } })).data?.data ?? [],
    enabled: hasPermission('DUNNING', 'READ'),
  });

  const decide = useMutation({
    mutationFn: async ({ row, action, reason }) => (
      await api.post(`/refunds/${row.RefundId}/${action}`, action === 'reject' ? { reason } : {})
    ).data?.data,
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['fin-refunds'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.refundNowStatus', { status: data?.Status ?? '' }), timer: 1800, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.refundDecisionFailed'), text: errText(err, t) }),
  });

  async function reject(row) {
    const { value: reason } = await Swal.fire({
      title: t('financeAdmin.rejectRefund'),
      input: 'text',
      inputLabel: t('financeAdmin.reason'),
      showCancelButton: true,
      inputValidator: (v) => (!v ? t('financeAdmin.reasonRequired') : undefined),
    });
    if (reason) decide.mutate({ row, action: 'reject', reason });
  }

  const terminal = (s) => s === 'Processed' || s === 'Rejected';

  return (
    <>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h6 className="text-muted small text-uppercase mb-0">{t('financeAdmin.refundRequests')}</h6>
        {hasPermission('REFUNDS', 'CREATE') && (
          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setRequestModal(true)}>
            <Plus size={14} className="me-1" />{t('financeAdmin.newRefundRequest')}
          </button>
        )}
      </div>
      <DataTable
        columns={[
          { key: 'RefundNumber', label: t('financeAdmin.refundNumber') },
          { key: 'ReceiptNumber', label: t('financeAdmin.receipt') },
          { key: 'Amount', label: t('financeAdmin.amount'), render: (r) => money(r.Amount) },
          { key: 'RefundMethod', label: t('financeAdmin.method') },
          { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
        ]}
        rows={refunds}
        rowKey="RefundId"
        loading={isLoading}
        total={refunds.length}
        size={100}
        actions={hasPermission('REFUNDS', 'APPROVE') ? [
          {
            label: t('financeAdmin.approve'),
            onClick: (row) => (terminal(row.Status)
              ? Swal.fire({ icon: 'info', text: t('financeAdmin.refundAlreadyDecided') })
              : decide.mutate({ row, action: 'approve' })),
          },
          {
            label: t('financeAdmin.reject'),
            onClick: (row) => (terminal(row.Status)
              ? Swal.fire({ icon: 'info', text: t('financeAdmin.refundAlreadyDecided') })
              : reject(row)),
          },
        ] : []}
      />

      {hasPermission('DUNNING', 'READ') && (
        <>
          <h6 className="text-muted small text-uppercase mb-2 mt-4">{t('financeAdmin.dunningQueue')}</h6>
          <DataTable
            columns={[
              { key: 'InvoiceNumber', label: t('financeAdmin.invoice') },
              { key: 'StudentNumber', label: t('financeAdmin.student') },
              { key: 'Balance', label: t('financeAdmin.balance'), render: (r) => money(r.Balance) },
              { key: 'DaysOverdue', label: t('financeAdmin.daysOverdue') },
              { key: 'LastDunningLevel', label: t('financeAdmin.lastLevel'), render: (r) => r.LastDunningLevel ?? '—' },
            ]}
            rows={dunning}
            rowKey="InvoiceId"
            loading={dunningLoading}
            total={dunning.length}
            size={100}
          />
          <p className="small text-muted mt-2">{t('financeAdmin.dunningJobNote')}</p>
        </>
      )}

      {requestModal && <RefundRequestModal onClose={() => setRequestModal(false)} />}
    </>
  );
}

/* ========================== ERP Posting & Financial Periods ========================== */

function PeriodFormModal({ onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ periodCode: '', startDate: '', endDate: '' });

  const save = useMutation({
    mutationFn: async () => (await api.post('/erp/periods', form)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fin-periods'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.periodOpened'), timer: 1500, showConfirmButton: false });
      onClose();
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.periodOpenFailed'), text: errText(err, t) }),
  });

  const ready = form.periodCode && form.startDate && form.endDate;

  return (
    <Modal
      title={t('financeAdmin.openPeriod')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={save.isPending || !ready} onClick={() => save.mutate()}>
            {t('common.save')}
          </button>
        </>
      )}
    >
      <div className="row g-2">
        <div className="col-4">
          <label className="form-label small">{t('financeAdmin.periodCode')}</label>
          <input className="form-control form-control-sm" value={form.periodCode} onChange={(e) => setForm({ ...form, periodCode: e.target.value })} />
        </div>
        <div className="col-4">
          <label className="form-label small">{t('financeAdmin.startDate')}</label>
          <input type="date" className="form-control form-control-sm" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
        </div>
        <div className="col-4">
          <label className="form-label small">{t('financeAdmin.endDate')}</label>
          <input type="date" className="form-control form-control-sm" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
        </div>
      </div>
    </Modal>
  );
}

function ErpTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [periodModal, setPeriodModal] = useState(false);

  const { data: postings = [], isLoading } = useQuery({
    queryKey: ['fin-postings'],
    queryFn: async () => (await api.get('/erp/postings', { params: { size: 100 } })).data?.data ?? [],
  });

  const { data: periods = [], isLoading: periodsLoading } = useQuery({
    queryKey: ['fin-periods'],
    queryFn: async () => (await api.get('/erp/periods', { params: { size: 100 } })).data?.data ?? [],
    enabled: hasPermission('FINANCIAL_PERIOD', 'READ'),
  });

  const runBatch = useMutation({
    mutationFn: async () => (await api.post('/erp/postings/run')).data?.data,
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['fin-postings'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.batchRun'), text: t('financeAdmin.batchRunDetail', { count: data?.successCount ?? 0 }) });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.batchFailed'), text: errText(err, t) }),
  });

  const closePeriod = useMutation({
    mutationFn: async (row) => (await api.post(`/erp/periods/${row.FinancialPeriodId}/close`)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fin-periods'] });
      Swal.fire({ icon: 'success', title: t('financeAdmin.periodClosed'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('financeAdmin.periodCloseFailed'), text: errText(err, t) }),
  });

  async function confirmClose(row) {
    if (row.Status === 'Closed') {
      Swal.fire({ icon: 'info', text: t('financeAdmin.periodAlreadyClosed') });
      return;
    }
    const res = await Swal.fire({
      icon: 'warning',
      title: t('financeAdmin.closePeriodTitle', { code: row.PeriodCode }),
      text: t('financeAdmin.closePeriodWarning'),
      showCancelButton: true,
      confirmButtonText: t('financeAdmin.closePeriodConfirm'),
    });
    if (res.isConfirmed) closePeriod.mutate(row);
  }

  return (
    <>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h6 className="text-muted small text-uppercase mb-0">{t('financeAdmin.postingBatches')}</h6>
        {hasPermission('ERP_POSTING', 'APPROVE') && (
          <button type="button" className="btn btn-sm btn-primary" disabled={runBatch.isPending} onClick={() => runBatch.mutate()}>
            <PlayCircle size={14} className="me-1" />{t('financeAdmin.runBatch')}
          </button>
        )}
      </div>
      <DataTable
        columns={[
          { key: 'ERPPostingBatchId', label: t('financeAdmin.batchNumber'), render: (r) => `#${r.ERPPostingBatchId}` },
          { key: 'RunDate', label: t('financeAdmin.batchDate'), render: (r) => dateOnly(r.RunDate) },
          { key: 'DocumentCount', label: t('financeAdmin.records') },
          { key: 'SuccessCount', label: t('financeAdmin.succeeded') },
          { key: 'FailedCount', label: t('financeAdmin.failed') },
          { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
        ]}
        rows={postings}
        rowKey="ERPPostingBatchId"
        loading={isLoading}
        total={postings.length}
        size={100}
      />

      {hasPermission('FINANCIAL_PERIOD', 'READ') && (
        <>
          <div className="d-flex justify-content-between align-items-center mb-2 mt-4">
            <h6 className="text-muted small text-uppercase mb-0">{t('financeAdmin.financialPeriods')}</h6>
            {hasPermission('FINANCIAL_PERIOD', 'UPDATE') && (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setPeriodModal(true)}>
                <Plus size={14} className="me-1" />{t('financeAdmin.openPeriod')}
              </button>
            )}
          </div>
          <DataTable
            columns={[
              { key: 'PeriodCode', label: t('financeAdmin.periodCode') },
              { key: 'StartDate', label: t('financeAdmin.startDate'), render: (r) => dateOnly(r.StartDate) },
              { key: 'EndDate', label: t('financeAdmin.endDate'), render: (r) => dateOnly(r.EndDate) },
              { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
            ]}
            rows={periods}
            rowKey="FinancialPeriodId"
            loading={periodsLoading}
            total={periods.length}
            size={100}
            actions={hasPermission('FINANCIAL_PERIOD', 'APPROVE') ? [
              { label: t('financeAdmin.closePeriod'), onClick: confirmClose },
            ] : []}
          />
          <p className="small text-muted mt-2">{t('financeAdmin.periodCloseNote')}</p>
        </>
      )}

      {periodModal && <PeriodFormModal onClose={() => setPeriodModal(false)} />}
    </>
  );
}

/* ==================================== Page ==================================== */

export default function FinanceAdminPage() {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();

  const tabs = useMemo(() => {
    const list = [];
    if (hasPermission('DISCOUNTS', 'READ')) list.push('Discounts');
    if (hasPermission('PAYMENT_PLAN', 'READ')) list.push('Payment Plans');
    if (hasPermission('REFUNDS', 'READ')) list.push('Refunds');
    if (hasPermission('ERP_POSTING', 'READ')) list.push('ERP');
    return list;
  }, [hasPermission]);

  const [tab, setTab] = useState(null);
  const active = tab && tabs.includes(tab) ? tab : tabs[0];

  const TAB_LABELS = {
    Discounts: t('financeAdmin.tabDiscounts'),
    'Payment Plans': t('financeAdmin.tabPaymentPlans'),
    Refunds: t('financeAdmin.tabRefunds'),
    ERP: t('financeAdmin.tabErp'),
  };

  const TAB_ICONS = {
    Discounts: CheckCircle,
    'Payment Plans': PlayCircle,
    Refunds: XCircle,
    ERP: Lock,
  };

  if (tabs.length === 0) {
    return (
      <div className="container-fluid py-3">
        <h4 className="mb-3">{t('financeAdmin.title')}</h4>
        <p className="text-muted">{t('financeAdmin.noAccess')}</p>
      </div>
    );
  }

  return (
    <div className="container-fluid py-3">
      <h4 className="mb-3">{t('financeAdmin.title')}</h4>
      <ul className="nav nav-tabs mb-4">
        {tabs.map((tabName) => {
          const Icon = TAB_ICONS[tabName];
          return (
            <li className="nav-item" key={tabName}>
              <button type="button" className={`nav-link ${active === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>
                <Icon size={14} className="me-1" />{TAB_LABELS[tabName]}
              </button>
            </li>
          );
        })}
      </ul>

      {active === 'Discounts' && <DiscountsTab />}
      {active === 'Payment Plans' && <PaymentPlansTab />}
      {active === 'Refunds' && <RefundsTab />}
      {active === 'ERP' && <ErpTab />}
    </div>
  );
}
