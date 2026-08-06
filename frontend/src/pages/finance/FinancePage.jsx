/**
 * FinancePage — student billing statement, payment recording, and the
 * sponsor invoice batch run (PRD Phase 6). One component serves both nav
 * entries (`/finance/billing` defaults to the statement, `/finance/sponsorship`
 * defaults to Sponsor Invoices) since they share the same self-service /
 * cashier scoping rules already proven in the backend e2e.
 */

import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Eye, CreditCard, PlayCircle, Plus, XCircle } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useMasterOptions from '../../hooks/useMasterOptions';
import useDebounce from '../../hooks/useDebounce';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

const PAYMENT_METHODS = ['Cash', 'Card', 'BankTransfer', 'Cheque', 'Gateway'];

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

const money = (n) => Number(n ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ------------------------------ Invoice detail ------------------------------ */

function InvoiceDetailModal({ invoiceId, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data, isLoading } = useQuery({
    queryKey: ['invoice-detail', invoiceId],
    queryFn: async () => (await api.get(`/finance/invoices/${invoiceId}`)).data?.data,
  });

  return (
    <Modal title={data ? t('finance.billing.invoiceNumber', { number: data.InvoiceNumber }) : t('finance.billing.invoice')} size="lg" onClose={onClose}>
      {isLoading && <div className="text-muted text-center py-4">{t('common.loading')}</div>}
      {data && (
        <>
          <div className="row g-2 small mb-3">
            <div className="col-6"><span className="text-muted">{t('finance.billing.student')}:</span> {data.StudentName} ({data.StudentNumber})</div>
            <div className="col-6"><span className="text-muted">{t('finance.billing.semester')}:</span> {data.SemesterName}</div>
            <div className="col-6"><span className="text-muted">{t('finance.billing.issued')}:</span> {String(data.IssueDate).slice(0, 10)}</div>
            <div className="col-6"><span className="text-muted">{t('finance.billing.due')}:</span> {String(data.DueDate).slice(0, 10)}</div>
            <div className="col-6"><span className="text-muted">{t('finance.billing.status')}:</span> <StatusBadge status={data.Status} /></div>
            <div className="col-6"><span className="text-muted">{t('finance.billing.balance')}:</span> {money(data.TotalAmount - data.PaidAmount)}</div>
          </div>
          <table className="table table-sm">
            <thead className="sis-datatable-head">
              <tr><th>{t('finance.billing.category')}</th><th>{t('finance.billing.description')}</th><th className="text-end">{t('finance.billing.gross')}</th><th className="text-end">{t('finance.billing.sponsor')}</th><th className="text-end">{t('finance.billing.net')}</th></tr>
            </thead>
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.InvoiceLineId}>
                  <td>{l.FeeCategoryName}</td>
                  <td className="small">{l.Description}</td>
                  <td className="text-end">{money(l.GrossAmount)}</td>
                  <td className="text-end">{l.SponsorCoveredAmount > 0 ? `−${money(l.SponsorCoveredAmount)}` : '—'}</td>
                  <td className="text-end fw-semibold">{money(l.NetAmount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={4} className="text-end">{t('finance.billing.total')}</th>
                <th className="text-end">{money(data.TotalAmount)}</th>
              </tr>
              <tr>
                <th colSpan={4} className="text-end text-muted fw-normal">{t('finance.billing.paid')}</th>
                <td className="text-end text-muted">{money(data.PaidAmount)}</td>
              </tr>
            </tfoot>
          </table>
        </>
      )}
    </Modal>
  );
}

/* ------------------------------ Online checkout ----------------------------- */

/**
 * Per-invoice "Pay Online" affordance (WP-2.4). Initiates a checkout session
 * against POST /checkout/initiate; once a transaction exists, swaps in a
 * dev-only "Simulate Payment Success" button (POST /checkout/dev-simulate/:id)
 * that fabricates the gateway webhook so the flow can be exercised with no
 * real provider. On success, invalidates the statement so the balance/status
 * refresh immediately.
 */
function CheckoutCell({ invoice }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [txn, setTxn] = useState(null);

  const initiate = useMutation({
    mutationFn: async () => (await api.post('/checkout/initiate', { invoiceId: invoice.InvoiceId })).data?.data,
    onSuccess: (res) => {
      setTxn(res);
      Swal.fire({
        icon: 'success',
        title: t('finance.billing.checkoutInitiated'),
        text: t('finance.billing.checkoutInitiatedText', { token: res.checkoutToken }),
        timer: 2800,
        showConfirmButton: false,
      });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.billing.checkoutFailed'), text: errText(err, t) }),
  });

  const simulate = useMutation({
    mutationFn: async () => (await api.post(`/checkout/dev-simulate/${txn.paymentTransactionId}`)).data?.data,
    onSuccess: () => {
      setTxn(null);
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['my-open-invoices'] });
      Swal.fire({ icon: 'success', title: t('finance.billing.paymentSimulated'), text: t('finance.billing.paymentSimulatedText'), timer: 2200, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.billing.simulateFailed'), text: errText(err, t) }),
  });

  if (!(invoice.Balance > 0)) return null;

  if (txn) {
    // devMode is always true today (PAYMENT_MODE=live is not implemented yet);
    // the flag is still honored so this button disappears automatically once
    // a real gateway is wired in.
    if (!txn.devMode) return null;
    return (
      <button
        type="button"
        className="btn btn-sm btn-outline-success d-flex align-items-center gap-1"
        disabled={simulate.isPending}
        onClick={() => simulate.mutate()}
      >
        <PlayCircle size={14} /> {simulate.isPending ? t('finance.billing.processing') : t('finance.billing.simulatePaymentSuccess')}
      </button>
    );
  }

  return (
    <button
      type="button"
      className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1"
      disabled={initiate.isPending}
      onClick={() => initiate.mutate()}
    >
      <CreditCard size={14} /> {initiate.isPending ? t('finance.billing.processing') : t('finance.billing.payOnline')}
    </button>
  );
}

/* -------------------------------- Statement -------------------------------- */

function StatementTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { user, hasPermission } = useAuth();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [detailId, setDetailId] = useState(null);
  const isStudent = user?.userType === 'Student';
  const canPayOnline = hasPermission('PAYMENTS', 'CREATE');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['invoices', page, size],
    queryFn: async () => (await api.get('/finance/invoices', { params: { page, size } })).data,
  });

  if (isError) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {t('common.failedToLoad')}: {error?.message ?? t('common.requestFailed')}
        <button className="btn btn-sm btn-outline-danger ms-3" onClick={() => refetch()}>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  const columns = [
    { key: 'InvoiceNumber', label: t('finance.billing.invoiceNumberCol') },
    ...(isStudent ? [] : [{ key: 'StudentName', label: t('finance.billing.student'), render: (r) => `${r.StudentName} (${r.StudentNumber})` }]),
    { key: 'IssueDate', label: t('finance.billing.issued'), render: (r) => String(r.IssueDate).slice(0, 10) },
    { key: 'DueDate', label: t('finance.billing.due'), render: (r) => String(r.DueDate).slice(0, 10) },
    { key: 'TotalAmount', label: t('finance.billing.totalCol'), render: (r) => money(r.TotalAmount) },
    { key: 'Balance', label: t('finance.billing.balance'), render: (r) => <span className={r.Balance > 0 ? 'text-danger fw-semibold' : ''}>{money(r.Balance)}</span> },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
    ...(canPayOnline ? [{ key: 'payOnline', label: '', render: (r) => <CheckoutCell invoice={r} /> }] : []),
  ];

  return (
    <>
      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="InvoiceId"
        onPageChange={setPage}
        onSizeChange={(s) => { setSize(s); setPage(1); }}
        actions={[{ icon: <Eye size={14} />, label: t('finance.billing.view'), onClick: (row) => setDetailId(row.InvoiceId) }]}
      />
      {detailId && <InvoiceDetailModal invoiceId={detailId} onClose={() => setDetailId(null)} />}
    </>
  );
}

/* ------------------------------ Record Payment ------------------------------ */

function PaymentTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isStudent = user?.userType === 'Student';

  const [studentQuery, setStudentQuery] = useState('');
  const [studentId, setStudentId] = useState(null);
  const [studentLabel, setStudentLabel] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [form, setForm] = useState({ paymentMethod: 'Card', amount: '' });

  const { data: myInvoices = [] } = useQuery({
    queryKey: ['my-open-invoices', studentId],
    queryFn: async () => {
      const params = isStudent ? {} : { studentId };
      return (await api.get('/finance/invoices', { params: { ...params, size: 50 } })).data?.data ?? [];
    },
    enabled: isStudent || Boolean(studentId),
  });
  const openInvoices = myInvoices.filter((i) => i.Balance > 0);

  async function findStudent() {
    try {
      const res = await api.get('/students', { params: { search: studentQuery, size: 1 } });
      const s = res.data?.data?.[0];
      if (!s) return Swal.fire({ icon: 'warning', title: t('finance.billing.notFound'), text: t('finance.billing.noStudentMatch', { query: studentQuery }) });
      setStudentId(s.StudentId);
      setStudentLabel(`${s.FullName} (${s.StudentNumber})`);
      setInvoiceId('');
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('finance.billing.lookupFailed'), text: errText(err, t) });
    }
  }

  const pay = useMutation({
    mutationFn: async () =>
      (await api.post('/finance/payments', {
        ...(isStudent ? {} : { studentId }),
        invoiceId: Number(invoiceId),
        paymentMethod: form.paymentMethod,
        amount: Number(form.amount),
      })).data?.data,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['my-open-invoices'] });
      setForm({ paymentMethod: 'Card', amount: '' });
      setInvoiceId('');
      Swal.fire({
        icon: 'success',
        title: t('finance.billing.paymentRecorded'),
        html: t('finance.billing.receiptHtml', { receipt: res.receiptNumber, status: t(`common.status.${res.invoiceStatus}`, res.invoiceStatus), balance: money(res.outstanding) }),
      });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.billing.paymentFailed'), text: errText(err, t) }),
  });

  return (
    <div className="card shadow-sm" style={{ maxWidth: 560 }}>
      <div className="card-body">
        {!isStudent && (
          <div className="mb-3">
            <label className="form-label">{t('finance.billing.studentLabel')}</label>
            <div className="input-group">
              <input className="form-control" placeholder={t('finance.billing.studentPlaceholder')} value={studentQuery} onChange={(e) => setStudentQuery(e.target.value)} />
              <button type="button" className="btn btn-outline-secondary" onClick={findStudent}>{t('finance.billing.find')}</button>
            </div>
            {studentLabel && <div className="form-text text-success">{studentLabel}</div>}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            pay.mutate();
          }}
        >
          <div className="mb-3">
            <label className="form-label">{t('finance.billing.openInvoiceRequired')}</label>
            <select className="form-select" required disabled={!isStudent && !studentId} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}>
              <option value="">{t('finance.billing.select')}</option>
              {openInvoices.map((i) => (
                <option key={i.InvoiceId} value={i.InvoiceId}>{t('finance.billing.balanceOption', { number: i.InvoiceNumber, balance: money(i.Balance) })}</option>
              ))}
            </select>
          </div>
          <div className="row g-3">
            <div className="col-md-6">
              <label className="form-label">{t('finance.billing.methodRequired')}</label>
              <select className="form-select" value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}>
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(`finance.billing.paymentMethods.${m}`)}</option>)}
              </select>
            </div>
            <div className="col-md-6">
              <label className="form-label">{t('finance.billing.amountRequired')}</label>
              <input type="number" min={0.01} step="0.01" className="form-control" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
          </div>
          <button type="submit" className="btn btn-primary w-100 mt-4 d-flex align-items-center justify-content-center gap-2" disabled={pay.isPending || !invoiceId}>
            <CreditCard size={16} /> {pay.isPending ? t('finance.billing.processing') : t('finance.billing.recordPayment')}
          </button>
        </form>
      </div>
    </div>
  );
}

/* ----------------------------- Sponsor Invoices ----------------------------- */

const SPONSOR_TYPES = ['Government', 'Corporate', 'NGO', 'Individual'];

function NewSponsorModal({ onClose, onCreated }) {
  const { t } = useTranslation();
  const api = useApi();
  const [form, setForm] = useState({ sponsorCode: '', sponsorName: '', sponsorType: 'Corporate', contactPerson: '', email: '', phone: '', creditLimit: '' });

  const create = useMutation({
    mutationFn: async () => (await api.post('/sponsorship/sponsors', {
      ...form,
      contactPerson: form.contactPerson || null,
      email: form.email || null,
      phone: form.phone || null,
      creditLimit: form.creditLimit ? Number(form.creditLimit) : null,
    })).data?.data,
    onSuccess: () => {
      onCreated();
      onClose();
      Swal.fire({ icon: 'success', title: t('finance.billing.sponsorCreated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.billing.couldNotCreateSponsor'), text: errText(err, t) }),
  });

  return (
    <Modal
      title={t('finance.billing.newSponsorTitle')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('finance.billing.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!form.sponsorCode || !form.sponsorName || create.isPending} onClick={() => create.mutate()}>{t('finance.billing.create')}</button>
      </>}
    >
      <div className="row g-2">
        <div className="col-4"><label className="form-label small">{t('finance.billing.code')}</label><input className="form-control form-control-sm" value={form.sponsorCode} onChange={(e) => setForm({ ...form, sponsorCode: e.target.value })} /></div>
        <div className="col-8"><label className="form-label small">{t('finance.billing.name')}</label><input className="form-control form-control-sm" value={form.sponsorName} onChange={(e) => setForm({ ...form, sponsorName: e.target.value })} /></div>
        <div className="col-6">
          <label className="form-label small">{t('finance.billing.type')}</label>
          <select className="form-select form-select-sm" value={form.sponsorType} onChange={(e) => setForm({ ...form, sponsorType: e.target.value })}>
            {SPONSOR_TYPES.map((type) => <option key={type} value={type}>{t(`finance.billing.sponsorTypes.${type}`)}</option>)}
          </select>
        </div>
        <div className="col-6"><label className="form-label small">{t('finance.billing.creditLimit')}</label><input type="number" className="form-control form-control-sm" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} /></div>
        <div className="col-6"><label className="form-label small">{t('finance.billing.contactPerson')}</label><input className="form-control form-control-sm" value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} /></div>
        <div className="col-6"><label className="form-label small">{t('finance.billing.phone')}</label><input className="form-control form-control-sm" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
        <div className="col-12"><label className="form-label small">{t('finance.billing.email')}</label><input type="email" className="form-control form-control-sm" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
      </div>
    </Modal>
  );
}

function NewContractModal({ onClose, onCreated }) {
  const { t } = useTranslation();
  const api = useApi();
  const [form, setForm] = useState({ sponsorId: '', contractNumber: '', startDate: '', endDate: '', maxStudents: '', maxAmount: '', billingFrequency: 'Term' });

  const { data: sponsors = [] } = useQuery({
    queryKey: ['sponsors-list'],
    queryFn: async () => (await api.get('/sponsorship/sponsors')).data?.data ?? [],
  });

  const create = useMutation({
    mutationFn: async () => (await api.post('/sponsorship/contracts', {
      sponsorId: Number(form.sponsorId),
      contractNumber: form.contractNumber,
      startDate: form.startDate,
      endDate: form.endDate,
      maxStudents: form.maxStudents ? Number(form.maxStudents) : null,
      maxAmount: form.maxAmount ? Number(form.maxAmount) : null,
      billingFrequency: form.billingFrequency,
    })).data?.data,
    onSuccess: () => {
      onCreated();
      onClose();
      Swal.fire({ icon: 'success', title: t('finance.billing.contractCreated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.billing.couldNotCreateContract'), text: errText(err, t) }),
  });

  const valid = form.sponsorId && form.contractNumber && form.startDate && form.endDate;

  return (
    <Modal
      title={t('finance.billing.newContractTitle')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('finance.billing.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!valid || create.isPending} onClick={() => create.mutate()}>{t('finance.billing.create')}</button>
      </>}
    >
      <div className="row g-2">
        <div className="col-12">
          <label className="form-label small">{t('finance.billing.sponsor')}</label>
          <select className="form-select form-select-sm" value={form.sponsorId} onChange={(e) => setForm({ ...form, sponsorId: e.target.value })}>
            <option value="">{t('finance.billing.selectSponsor')}</option>
            {sponsors.map((s) => <option key={s.SponsorId} value={s.SponsorId}>{s.SponsorName} ({s.SponsorCode})</option>)}
          </select>
        </div>
        <div className="col-6"><label className="form-label small">{t('finance.billing.contractNumber')}</label><input className="form-control form-control-sm" value={form.contractNumber} onChange={(e) => setForm({ ...form, contractNumber: e.target.value })} /></div>
        <div className="col-6">
          <label className="form-label small">{t('finance.billing.billingFrequency')}</label>
          <select className="form-select form-select-sm" value={form.billingFrequency} onChange={(e) => setForm({ ...form, billingFrequency: e.target.value })}>
            <option value="Term">{t('finance.billing.term')}</option>
            <option value="Monthly">{t('finance.billing.monthly')}</option>
          </select>
        </div>
        <div className="col-6"><label className="form-label small">{t('finance.billing.startDate')}</label><input type="date" className="form-control form-control-sm" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></div>
        <div className="col-6"><label className="form-label small">{t('finance.billing.endDate')}</label><input type="date" className="form-control form-control-sm" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></div>
        <div className="col-6"><label className="form-label small">{t('finance.billing.maxStudents')}</label><input type="number" className="form-control form-control-sm" value={form.maxStudents} onChange={(e) => setForm({ ...form, maxStudents: e.target.value })} /></div>
        <div className="col-6"><label className="form-label small">{t('finance.billing.maxAmount')}</label><input type="number" className="form-control form-control-sm" value={form.maxAmount} onChange={(e) => setForm({ ...form, maxAmount: e.target.value })} /></div>
      </div>
    </Modal>
  );
}

function SponsorTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [contractId, setContractId] = useState('');
  const [showNewSponsor, setShowNewSponsor] = useState(false);
  const [showNewContract, setShowNewContract] = useState(false);

  const { data: contracts = [] } = useQuery({
    queryKey: ['sponsor-contracts'],
    queryFn: async () => (await api.get('/finance/sponsor-contracts')).data?.data ?? [],
  });
  const { data: invoices, isLoading } = useQuery({
    queryKey: ['sponsor-invoices', contractId],
    queryFn: async () => (await api.get('/finance/sponsor-invoices', { params: contractId ? { sponsorContractId: contractId } : {} })).data,
  });

  const run = useMutation({
    mutationFn: async (id) => (await api.post(`/finance/sponsor-invoices/run/${id}`)).data?.data,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['sponsor-invoices'] });
      queryClient.invalidateQueries({ queryKey: ['sponsor-contracts'] });
      Swal.fire({
        icon: res.created ? 'success' : 'info',
        title: res.created ? t('finance.billing.sponsorInvoiceTitle', { number: res.sponsorInvoiceNumber }) : t('finance.billing.nothingToBill'),
        text: res.created ? t('finance.billing.itemsTotalText', { count: res.itemCount, amount: money(res.totalAmount) }) : res.reason,
      });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.billing.batchRunFailed'), text: errText(err, t) }),
  });

  const canRun = hasPermission('SPONSORSHIP', 'APPROVE');
  const canCreateSponsor = hasPermission('SPONSORS', 'CREATE');
  const canCreateContract = hasPermission('SPONSORSHIP', 'CREATE');

  const invalidateContracts = () => queryClient.invalidateQueries({ queryKey: ['sponsor-contracts'] });

  return (
    <div>
      {(canCreateSponsor || canCreateContract) && (
        <div className="d-flex justify-content-end gap-2 mb-3">
          {canCreateSponsor && (
            <button type="button" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1" onClick={() => setShowNewSponsor(true)}>
              <Plus size={14} /> {t('finance.billing.newSponsor')}
            </button>
          )}
          {canCreateContract && (
            <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => setShowNewContract(true)}>
              <Plus size={14} /> {t('finance.billing.newContract')}
            </button>
          )}
        </div>
      )}

      <div className="row g-4 mb-4">
        <div className="col-lg-7">
          <h6 className="text-muted text-uppercase small">{t('finance.billing.sponsorContracts')}</h6>
          <div className="card shadow-sm">
            <table className="table table-sm table-hover align-middle mb-0">
              <thead className="sis-datatable-head">
                <tr><th>{t('finance.billing.sponsor')}</th><th>{t('finance.billing.contract')}</th><th>{t('finance.billing.students')}</th><th>{t('finance.billing.consumedMax')}</th><th>{t('finance.billing.pending')}</th>{canRun && <th style={{ width: 60 }} />}</tr>
              </thead>
              <tbody>
                {contracts.map((c) => (
                  <tr key={c.SponsorContractId}>
                    <td>{c.SponsorName}</td>
                    <td>{c.ContractNumber}</td>
                    <td>{c.ActiveStudentCount}</td>
                    <td>{money(c.ConsumedAmount)}{c.MaxAmount != null ? ` / ${money(c.MaxAmount)}` : ''}</td>
                    <td>{c.PendingAmount > 0 ? <span className="text-warning fw-semibold">{money(c.PendingAmount)}</span> : '—'}</td>
                    {canRun && (
                      <td className="text-end">
                        <button
                          className="btn btn-sm btn-icon"
                          title={t('finance.billing.runSponsorBatch')}
                          disabled={run.isPending}
                          onClick={() => run.mutate(c.SponsorContractId)}
                        >
                          <PlayCircle size={16} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {contracts.length === 0 && <tr><td colSpan={6} className="text-muted text-center py-3">{t('finance.billing.noSponsorContractsYet')}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="d-flex justify-content-between align-items-center mb-2">
        <h6 className="text-muted text-uppercase small mb-0">{t('finance.billing.sponsorInvoiceRegister')}</h6>
        <select className="form-select form-select-sm" style={{ width: 260 }} value={contractId} onChange={(e) => setContractId(e.target.value)}>
          <option value="">{t('finance.billing.allContracts')}</option>
          {contracts.map((c) => <option key={c.SponsorContractId} value={c.SponsorContractId}>{c.SponsorName} — {c.ContractNumber}</option>)}
        </select>
      </div>
      <div className="card shadow-sm">
        <table className="table table-sm table-hover align-middle mb-0">
          <thead className="sis-datatable-head"><tr><th>{t('finance.billing.invoiceNumberCol')}</th><th>{t('finance.billing.sponsor')}</th><th>{t('finance.billing.contract')}</th><th>{t('finance.billing.period')}</th><th className="text-end">{t('finance.billing.totalCol')}</th><th>{t('common.statusColumn')}</th></tr></thead>
          <tbody>
            {isLoading && <tr><td colSpan={6} className="text-center text-muted py-3">{t('common.loading')}</td></tr>}
            {(invoices?.data ?? []).map((si) => (
              <tr key={si.SponsorInvoiceId}>
                <td>{si.SponsorInvoiceNumber}</td>
                <td>{si.SponsorName}</td>
                <td>{si.ContractNumber}</td>
                <td className="small">{String(si.PeriodStart).slice(0, 10)} → {String(si.PeriodEnd).slice(0, 10)}</td>
                <td className="text-end">{money(si.TotalAmount)}</td>
                <td><StatusBadge status={si.Status} /></td>
              </tr>
            ))}
            {!isLoading && (invoices?.data ?? []).length === 0 && <tr><td colSpan={6} className="text-center text-muted py-3">{t('finance.billing.noSponsorInvoicesYet')}</td></tr>}
          </tbody>
        </table>
      </div>

      {showNewSponsor && <NewSponsorModal onClose={() => setShowNewSponsor(false)} onCreated={invalidateContracts} />}
      {showNewContract && <NewContractModal onClose={() => setShowNewContract(false)} onCreated={invalidateContracts} />}
    </div>
  );
}

/* ------------------------------ Credit / Debit Notes ------------------------------ */

function IssueDebitNoteModal({ onClose, onCreated }) {
  const { t } = useTranslation();
  const api = useApi();
  const [studentQuery, setStudentQuery] = useState('');
  const [studentId, setStudentId] = useState(null);
  const [studentLabel, setStudentLabel] = useState('');
  const [form, setForm] = useState({ amount: '', reason: '', description: '', invoiceId: '' });

  async function findStudent() {
    try {
      const res = await api.get('/students', { params: { search: studentQuery, size: 1 } });
      const s = res.data?.data?.[0];
      if (!s) return Swal.fire({ icon: 'warning', title: t('finance.billing.notFound'), text: t('finance.billing.noStudentMatch', { query: studentQuery }) });
      setStudentId(s.StudentId);
      setStudentLabel(`${s.FullName} (${s.StudentNumber})`);
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('finance.billing.lookupFailed'), text: errText(err, t) });
    }
  }

  const create = useMutation({
    mutationFn: async () =>
      (await api.post('/debit-notes', {
        studentId,
        amount: Number(form.amount),
        reason: form.reason,
        description: form.description || null,
        invoiceId: form.invoiceId ? Number(form.invoiceId) : null,
      })).data?.data,
    onSuccess: (res) => {
      onCreated();
      onClose();
      Swal.fire({ icon: 'success', title: t('finance.billing.debitNoteIssued', { number: res.DebitNoteNumber }), timer: 1800, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.billing.debitNoteFailed'), text: errText(err, t) }),
  });

  const valid = studentId && Number(form.amount) > 0 && form.reason.trim().length > 0;

  return (
    <Modal
      title={t('finance.billing.issueDebitNoteTitle')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('finance.billing.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!valid || create.isPending} onClick={() => create.mutate()}>{t('finance.billing.issue')}</button>
      </>}
    >
      <div className="mb-3">
        <label className="form-label small">{t('finance.billing.studentLabel')}</label>
        <div className="input-group input-group-sm">
          <input className="form-control" placeholder={t('finance.billing.studentPlaceholder')} value={studentQuery} onChange={(e) => setStudentQuery(e.target.value)} />
          <button type="button" className="btn btn-outline-secondary" onClick={findStudent}>{t('finance.billing.find')}</button>
        </div>
        {studentLabel && <div className="form-text text-success">{studentLabel}</div>}
      </div>
      <div className="row g-2">
        <div className="col-6">
          <label className="form-label small">{t('finance.billing.amountRequired')}</label>
          <input type="number" min={0.01} step="0.01" className="form-control form-control-sm" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        </div>
        <div className="col-6">
          <label className="form-label small">{t('finance.billing.invoiceIdOptional')}</label>
          <input type="number" min={1} className="form-control form-control-sm" value={form.invoiceId} onChange={(e) => setForm({ ...form, invoiceId: e.target.value })} />
        </div>
        <div className="col-12">
          <label className="form-label small">{t('finance.billing.reasonRequired')}</label>
          <input className="form-control form-control-sm" maxLength={200} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        </div>
        <div className="col-12">
          <label className="form-label small">{t('finance.billing.descriptionOptional')}</label>
          <textarea className="form-control form-control-sm" rows={2} maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </div>
      </div>
    </Modal>
  );
}

function NotesTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { user, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const isStudent = user?.userType === 'Student';
  const canIssue = hasPermission('DEBIT_NOTE', 'CREATE');
  const canCancel = hasPermission('DEBIT_NOTE', 'UPDATE');
  const [showIssue, setShowIssue] = useState(false);
  const [studentFilter, setStudentFilter] = useState('');
  const debouncedStudentFilter = useDebounce(studentFilter);

  const {
    data: creditNotes,
    isLoading: loadingCredit,
    isError: creditIsError,
    error: creditError,
    refetch: refetchCredit,
  } = useQuery({
    queryKey: ['credit-notes', debouncedStudentFilter],
    queryFn: async () => (await api.get('/credit-notes', { params: debouncedStudentFilter ? { studentId: debouncedStudentFilter } : {} })).data,
  });
  const {
    data: debitNotes,
    isLoading: loadingDebit,
    isError: debitIsError,
    error: debitError,
    refetch: refetchDebit,
  } = useQuery({
    queryKey: ['debit-notes', debouncedStudentFilter],
    queryFn: async () => (await api.get('/debit-notes', { params: debouncedStudentFilter ? { studentId: debouncedStudentFilter } : {} })).data,
  });

  const cancel = useMutation({
    mutationFn: async (id) => (await api.post(`/debit-notes/${id}/cancel`)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['debit-notes'] });
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      Swal.fire({ icon: 'success', title: t('finance.billing.debitNoteCancelled'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.billing.debitNoteCancelFailed'), text: errText(err, t) }),
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['debit-notes'] });
    queryClient.invalidateQueries({ queryKey: ['credit-notes'] });
    queryClient.invalidateQueries({ queryKey: ['invoices'] });
  };

  if (creditIsError || debitIsError) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {t('common.failedToLoad')}: {(creditError ?? debitError)?.message ?? t('common.requestFailed')}
        <button className="btn btn-sm btn-outline-danger ms-3" onClick={() => { refetchCredit(); refetchDebit(); }}>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-3 gap-2 flex-wrap">
        {!isStudent && (
          <input
            className="form-control form-control-sm"
            style={{ maxWidth: 220 }}
            type="number"
            placeholder={t('finance.billing.filterByStudentId')}
            value={studentFilter}
            onChange={(e) => setStudentFilter(e.target.value)}
          />
        )}
        {canIssue && (
          <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1 ms-auto" onClick={() => setShowIssue(true)}>
            <Plus size={14} /> {t('finance.billing.issueDebitNote')}
          </button>
        )}
      </div>

      <h6 className="text-muted text-uppercase small">{t('finance.billing.creditNotes')}</h6>
      <div className="card shadow-sm mb-4">
        <table className="table table-sm table-hover align-middle mb-0">
          <thead className="sis-datatable-head">
            <tr>
              <th>{t('finance.billing.creditNoteNumber')}</th>
              {!isStudent && <th>{t('finance.billing.student')}</th>}
              <th>{t('finance.billing.invoiceNumberCol')}</th>
              <th>{t('finance.billing.reasonCol')}</th>
              <th className="text-end">{t('finance.billing.amountCol')}</th>
              <th>{t('finance.billing.dateCol')}</th>
            </tr>
          </thead>
          <tbody>
            {loadingCredit && <tr><td colSpan={6} className="text-center text-muted py-3">{t('common.loading')}</td></tr>}
            {(creditNotes?.data ?? []).map((cn) => (
              <tr key={cn.CreditNoteId}>
                <td>{cn.CreditNoteNumber}</td>
                {!isStudent && <td>{cn.StudentName} ({cn.StudentNumber})</td>}
                <td>{cn.InvoiceNumber}</td>
                <td className="small">{cn.Reason}</td>
                <td className="text-end text-success fw-semibold">−{money(cn.Amount)}</td>
                <td className="small">{String(cn.CreatedDate).slice(0, 10)}</td>
              </tr>
            ))}
            {!loadingCredit && (creditNotes?.data ?? []).length === 0 && (
              <tr><td colSpan={6} className="text-center text-muted py-3">{t('finance.billing.noCreditNotesYet')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <h6 className="text-muted text-uppercase small">{t('finance.billing.debitNotes')}</h6>
      <div className="card shadow-sm">
        <table className="table table-sm table-hover align-middle mb-0">
          <thead className="sis-datatable-head">
            <tr>
              <th>{t('finance.billing.debitNoteNumber')}</th>
              {!isStudent && <th>{t('finance.billing.student')}</th>}
              <th>{t('finance.billing.reasonCol')}</th>
              <th className="text-end">{t('finance.billing.amountCol')}</th>
              <th>{t('common.statusColumn')}</th>
              <th>{t('finance.billing.dateCol')}</th>
              {canCancel && <th style={{ width: 60 }} />}
            </tr>
          </thead>
          <tbody>
            {loadingDebit && <tr><td colSpan={7} className="text-center text-muted py-3">{t('common.loading')}</td></tr>}
            {(debitNotes?.data ?? []).map((dn) => (
              <tr key={dn.DebitNoteId}>
                <td>{dn.DebitNoteNumber}</td>
                {!isStudent && <td>{dn.StudentName} ({dn.StudentNumber})</td>}
                <td className="small">{dn.Reason}</td>
                <td className="text-end fw-semibold">{money(dn.Amount)}</td>
                <td><StatusBadge status={dn.Status} /></td>
                <td className="small">{String(dn.CreatedDate).slice(0, 10)}</td>
                {canCancel && (
                  <td className="text-end">
                    {dn.Status === 'Issued' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-icon text-danger"
                        title={t('finance.billing.cancelDebitNote')}
                        disabled={cancel.isPending}
                        onClick={() => cancel.mutate(dn.DebitNoteId)}
                      >
                        <XCircle size={16} />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {!loadingDebit && (debitNotes?.data ?? []).length === 0 && (
              <tr><td colSpan={7} className="text-center text-muted py-3">{t('finance.billing.noDebitNotesYet')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {showIssue && <IssueDebitNoteModal onClose={() => setShowIssue(false)} onCreated={refreshAll} />}
    </div>
  );
}

/* ------------------------------ Cashier Till ------------------------------- */
// PRD Phase 6 §6: on-campus payment recording already exists (PaymentTab
// above, reused as-is) — this tab owns only the shift wrapper: open with a
// starting cash float, watch receipts accrue live, close by counting actual
// cash and reviewing the signed reconciliation report (expected vs counted,
// variance, full breakdown by method).

function CashierTillTab() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [openForm, setOpenForm] = useState({ campusId: '', openingFloat: '0' });
  const [closingCash, setClosingCash] = useState('');
  const [closedReport, setClosedReport] = useState(null);

  const { options: campuses } = useMasterOptions('/masters/campuses?size=200');

  const { data: activeShift, isLoading } = useQuery({
    queryKey: ['cashier-active-shift'],
    queryFn: async () => (await api.get('/cashier/shifts/active')).data?.data,
  });

  const { data: report } = useQuery({
    queryKey: ['cashier-shift-report', activeShift?.ShiftId],
    queryFn: async () => (await api.get(`/cashier/shifts/${activeShift.ShiftId}`)).data?.data,
    enabled: Boolean(activeShift?.ShiftId),
    refetchInterval: 15000,
  });

  const openShift = useMutation({
    mutationFn: async () =>
      (await api.post('/cashier/shifts', {
        campusId: Number(openForm.campusId),
        openingFloat: Number(openForm.openingFloat) || 0,
      })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cashier-active-shift'] });
      Swal.fire({ icon: 'success', title: t('finance.cashier.shiftOpened') });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.cashier.openFailed'), text: errText(err, t) }),
  });

  const closeShift = useMutation({
    mutationFn: async () =>
      (await api.post(`/cashier/shifts/${activeShift.ShiftId}/close`, {
        closingCashCounted: Number(closingCash),
      })).data?.data,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['cashier-active-shift'] });
      setClosingCash('');
      setClosedReport(res);
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('finance.cashier.closeFailed'), text: errText(err, t) }),
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  if (closedReport) {
    const variance = Number(closedReport.Variance);
    return (
      <div className="card shadow-sm" style={{ maxWidth: 640 }}>
        <div className="card-body">
          <h5 className="mb-3">{t('finance.cashier.reconciliationTitle')}</h5>
          <dl className="row mb-3">
            <dt className="col-sm-5">{t('finance.cashier.openingFloat')}</dt><dd className="col-sm-7">{money(closedReport.OpeningFloat)}</dd>
            <dt className="col-sm-5">{t('finance.cashier.expectedCash')}</dt><dd className="col-sm-7">{money(closedReport.ExpectedCash)}</dd>
            <dt className="col-sm-5">{t('finance.cashier.countedCash')}</dt><dd className="col-sm-7">{money(closedReport.ClosingCashCounted)}</dd>
            <dt className="col-sm-5">{t('finance.cashier.variance')}</dt>
            <dd className={`col-sm-7 fw-bold ${variance === 0 ? 'text-success' : variance < 0 ? 'text-danger' : 'text-warning'}`}>
              {variance > 0 ? '+' : ''}{money(variance)}
            </dd>
            <dt className="col-sm-5">{t('finance.cashier.signedBy')}</dt><dd className="col-sm-7">{closedReport.SignedBy} — {new Date(closedReport.ClosedDate).toLocaleString()}</dd>
          </dl>
          <h6>{t('finance.cashier.breakdownByMethod')}</h6>
          <table className="table table-sm">
            <thead><tr><th>{t('finance.cashier.method')}</th><th>{t('finance.cashier.count')}</th><th>{t('finance.cashier.total')}</th></tr></thead>
            <tbody>
              {closedReport.breakdown.map((b) => (
                <tr key={b.PaymentMethod}><td>{t(`finance.billing.paymentMethods.${b.PaymentMethod}`)}</td><td>{b.ReceiptCount}</td><td>{money(b.Total)}</td></tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="btn btn-primary" onClick={() => setClosedReport(null)}>{t('finance.cashier.openNewShift')}</button>
        </div>
      </div>
    );
  }

  if (!activeShift) {
    return (
      <div className="card shadow-sm" style={{ maxWidth: 480 }}>
        <div className="card-body">
          <h5 className="mb-3">{t('finance.cashier.openShiftTitle')}</h5>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              openShift.mutate();
            }}
          >
            <div className="mb-3">
              <label className="form-label">{t('finance.cashier.campusRequired')}</label>
              <select className="form-select" required value={openForm.campusId} onChange={(e) => setOpenForm({ ...openForm, campusId: e.target.value })}>
                <option value="">{t('finance.billing.select')}</option>
                {campuses.map((c) => <option key={c.CampusId} value={c.CampusId}>{c.CampusName}</option>)}
              </select>
            </div>
            <div className="mb-3">
              <label className="form-label">{t('finance.cashier.openingFloat')}</label>
              <input type="number" min={0} step="0.01" className="form-control" value={openForm.openingFloat} onChange={(e) => setOpenForm({ ...openForm, openingFloat: e.target.value })} />
            </div>
            <button type="submit" className="btn btn-primary" disabled={openShift.isPending}>
              {openShift.isPending ? t('common.loading') : t('finance.cashier.openShift')}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const cashTotal = report?.breakdown?.find((b) => b.PaymentMethod === 'Cash')?.Total ?? 0;
  const runningExpected = Number(activeShift.OpeningFloat) + Number(cashTotal);

  return (
    <div>
      <div className="card shadow-sm mb-3">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-start flex-wrap gap-3">
            <div>
              <h5 className="mb-1">{t('finance.cashier.shiftOpenSince', { date: new Date(activeShift.OpenedDate).toLocaleString() })}</h5>
              <div className="text-muted small">{t('finance.cashier.openingFloat')}: {money(activeShift.OpeningFloat)} — {t('finance.cashier.runningCashExpected')}: <strong>{money(runningExpected)}</strong></div>
            </div>
            <form
              className="d-flex gap-2 align-items-end"
              onSubmit={(e) => {
                e.preventDefault();
                closeShift.mutate();
              }}
            >
              <div>
                <label className="form-label small mb-1">{t('finance.cashier.countedCash')}</label>
                <input type="number" min={0} step="0.01" required className="form-control form-control-sm" style={{ width: 140 }} value={closingCash} onChange={(e) => setClosingCash(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-outline-danger btn-sm" disabled={closeShift.isPending}>
                {closeShift.isPending ? t('common.loading') : t('finance.cashier.closeShift')}
              </button>
            </form>
          </div>
        </div>
      </div>

      <div className="card shadow-sm">
        <div className="card-body">
          <h6 className="mb-3">{t('finance.cashier.receiptsThisShift')}</h6>
          {!report?.receipts?.length && <div className="text-muted">{t('finance.cashier.noReceiptsYet')}</div>}
          {Boolean(report?.receipts?.length) && (
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>{t('finance.cashier.receiptNumber')}</th>
                  <th>{t('finance.billing.studentLabel')}</th>
                  <th>{t('finance.cashier.method')}</th>
                  <th>{t('finance.cashier.total')}</th>
                  <th>{t('finance.cashier.time')}</th>
                </tr>
              </thead>
              <tbody>
                {report.receipts.map((r) => (
                  <tr key={r.ReceiptId}>
                    <td>{r.ReceiptNumber}</td>
                    <td>{r.StudentName} ({r.StudentNumber})</td>
                    <td>{t(`finance.billing.paymentMethods.${r.PaymentMethod}`)}</td>
                    <td>{money(r.Amount)}</td>
                    <td>{new Date(r.ReceiptDate).toLocaleTimeString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

/* --------------------------------- Page ---------------------------------- */

export default function FinancePage() {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const location = useLocation();
  const defaultTab = location.pathname.includes('sponsorship') ? 'Sponsor Invoices' : 'My Statement';
  const [tab, setTab] = useState(defaultTab);

  const tabs = useMemo(() => {
    const list = ['My Statement'];
    if (hasPermission('PAYMENTS', 'CREATE')) list.push('Record Payment');
    if (hasPermission('CASHIER_SHIFT', 'CREATE')) list.push('Cashier Till');
    if (hasPermission('DEBIT_NOTE', 'READ')) list.push('Credit/Debit Notes');
    if (hasPermission('SPONSORSHIP', 'READ')) list.push('Sponsor Invoices');
    return list;
  }, [hasPermission]);

  const TAB_LABELS = {
    'My Statement': t('finance.billing.tabStatement'),
    'Record Payment': t('finance.billing.tabPayment'),
    'Cashier Till': t('finance.cashier.tabTill'),
    'Credit/Debit Notes': t('finance.billing.tabNotes'),
    'Sponsor Invoices': t('finance.billing.tabSponsor'),
  };

  return (
    <div className="container-fluid py-3">
      <h4 className="mb-3">{t('finance.billing.title')}</h4>
      <ul className="nav nav-tabs mb-4">
        {tabs.map((tabName) => (
          <li className="nav-item" key={tabName}>
            <button type="button" className={`nav-link ${tab === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>{TAB_LABELS[tabName]}</button>
          </li>
        ))}
      </ul>

      {tab === 'My Statement' && <StatementTab />}
      {tab === 'Record Payment' && <PaymentTab />}
      {tab === 'Cashier Till' && <CashierTillTab />}
      {tab === 'Credit/Debit Notes' && <NotesTab />}
      {tab === 'Sponsor Invoices' && <SponsorTab />}
    </div>
  );
}
