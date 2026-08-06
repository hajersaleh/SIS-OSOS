/**
 * AuditPage — Audit & Compliance viewer (PRD module 21).
 *
 * Super-Admin scope: only SUPER_ADMIN's wildcard grant carries AUDIT.READ
 * (deliberately not granted to ADMINISTRATOR — see audit.routes.js).
 * Read-only: AuditLog/LoginAudit are append-only system tables.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ScrollText, KeyRound } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useDebounce from '../../hooks/useDebounce';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';

const AUDIT_ACTIONS = ['Create', 'Update', 'Delete', 'Approve', 'Reject', 'Submit', 'Cancel', 'Login', 'Logout', 'Export', 'Override'];
const LOGIN_EVENTS = ['Login', 'Logout', 'FailedLogin', 'PasswordChange', 'LockoutTriggered'];

function fmtWhen(v) {
  if (!v) return '—';
  return new Date(v).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function JsonBlock({ label, value }) {
  if (value == null) return null;
  return (
    <div className="mb-2">
      <div className="text-muted small text-uppercase mb-1">{label}</div>
      <pre className="p-2 rounded small mb-0" style={{ background: 'var(--sis-bg)', border: '1px solid var(--sis-border)', maxHeight: 200, overflow: 'auto' }}>
        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

/* -------------------------------- Business audit tab -------------------------------- */

function AuditLogTab() {
  const { t } = useTranslation();
  const api = useApi();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [filters, setFilters] = useState({ module: '', action: '', entityType: '', entityId: '' });
  const [detail, setDetail] = useState(null);

  const debouncedModule = useDebounce(filters.module);
  const debouncedEntityType = useDebounce(filters.entityType);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['audit-log', page, size, debouncedModule, filters.action, debouncedEntityType, filters.entityId],
    queryFn: async () => (await api.get('/audit/log', {
      params: {
        page, size,
        ...(debouncedModule ? { module: debouncedModule } : {}),
        ...(filters.action ? { action: filters.action } : {}),
        ...(debouncedEntityType ? { entityType: debouncedEntityType } : {}),
        ...(filters.entityId ? { entityId: filters.entityId } : {}),
      },
    })).data,
  });

  const columns = [
    { key: 'EventDate', label: t('admin.audit.when'), render: (r) => <span className="text-nowrap small">{fmtWhen(r.EventDate)}</span> },
    { key: 'Username', label: t('admin.audit.actor'), render: (r) => <span>{r.Username ?? '—'} <span className="text-muted small">({r.UserType ?? '?'})</span></span> },
    { key: 'Action', label: t('admin.audit.action'), render: (r) => t(`admin.audit.actions.${r.Action}`, r.Action) },
    { key: 'Module', label: t('admin.audit.module') },
    { key: 'EntityType', label: t('admin.audit.entity'), render: (r) => <span>{r.EntityType}{r.EntityId ? ` #${r.EntityId}` : ''}</span> },
  ];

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

  return (
    <div>
      <div className="card shadow-sm mb-3">
        <div className="card-body d-flex flex-wrap gap-2 align-items-end">
          <div>
            <label className="form-label small mb-1">{t('admin.audit.module')}</label>
            <input className="form-control form-control-sm" style={{ width: 150 }} value={filters.module} onChange={(e) => { setFilters({ ...filters, module: e.target.value }); setPage(1); }} />
          </div>
          <div>
            <label className="form-label small mb-1">{t('admin.audit.action')}</label>
            <select className="form-select form-select-sm" style={{ width: 130 }} value={filters.action} onChange={(e) => { setFilters({ ...filters, action: e.target.value }); setPage(1); }}>
              <option value="">{t('admin.audit.all')}</option>
              {AUDIT_ACTIONS.map((a) => <option key={a} value={a}>{t(`admin.audit.actions.${a}`)}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label small mb-1">{t('admin.audit.entityType')}</label>
            <input className="form-control form-control-sm" style={{ width: 190 }} value={filters.entityType} onChange={(e) => { setFilters({ ...filters, entityType: e.target.value }); setPage(1); }} />
          </div>
          <div>
            <label className="form-label small mb-1">{t('admin.audit.entityId')}</label>
            <input type="number" className="form-control form-control-sm" style={{ width: 110 }} value={filters.entityId} onChange={(e) => { setFilters({ ...filters, entityId: e.target.value }); setPage(1); }} />
          </div>
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="AuditId"
        onPageChange={setPage}
        onSizeChange={setSize}
        actions={[{ label: t('admin.audit.viewDetail'), onClick: (row) => setDetail(row) }]}
      />

      {detail && (
        <Modal
          title={t('admin.audit.auditDetailTitle', { id: detail.AuditId, action: t(`admin.audit.actions.${detail.Action}`, detail.Action), entityType: detail.EntityType })}
          size="lg"
          onClose={() => setDetail(null)}
          footer={<button type="button" className="btn btn-secondary" onClick={() => setDetail(null)}>{t('admin.audit.close')}</button>}
        >
          <div className="row g-2 mb-3 small">
            <div className="col-6"><span className="text-muted">{t('admin.audit.when')}:</span> {fmtWhen(detail.EventDate)}</div>
            <div className="col-6"><span className="text-muted">{t('admin.audit.actor')}:</span> {detail.Username} ({detail.UserType})</div>
            <div className="col-6"><span className="text-muted">{t('admin.audit.module')}:</span> {detail.Module ?? '—'}</div>
            <div className="col-6"><span className="text-muted">{t('admin.audit.entity')}:</span> {detail.EntityType} #{detail.EntityId}</div>
            <div className="col-6"><span className="text-muted">{t('admin.audit.ip')}:</span> {detail.ClientIp ?? '—'}</div>
            <div className="col-6 text-truncate"><span className="text-muted">{t('admin.audit.correlation')}:</span> {detail.CorrelationId ?? '—'}</div>
          </div>
          <JsonBlock label={t('admin.audit.before')} value={detail.Before} />
          <JsonBlock label={t('admin.audit.after')} value={detail.After} />
          <JsonBlock label={t('admin.audit.metadata')} value={detail.Metadata} />
        </Modal>
      )}
    </div>
  );
}

/* -------------------------------- Login audit tab -------------------------------- */

function LoginAuditTab() {
  const { t } = useTranslation();
  const api = useApi();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [eventType, setEventType] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['audit-logins', page, size, eventType],
    queryFn: async () => (await api.get('/audit/logins', { params: { page, size, ...(eventType ? { eventType } : {}) } })).data,
  });

  const columns = [
    { key: 'EventDate', label: t('admin.audit.when'), render: (r) => <span className="text-nowrap small">{fmtWhen(r.EventDate)}</span> },
    { key: 'Username', label: t('admin.audit.user'), render: (r) => r.Username ?? '—' },
    {
      key: 'EventType',
      label: t('admin.audit.event'),
      render: (r) => (
        <span className={`badge ${r.EventType === 'FailedLogin' || r.EventType === 'LockoutTriggered' ? 'text-bg-danger' : r.EventType === 'Login' ? 'text-bg-success' : 'text-bg-secondary'}`}>
          {t(`admin.audit.events.${r.EventType}`, r.EventType)}
        </span>
      ),
    },
    { key: 'ClientIp', label: t('admin.audit.ip'), render: (r) => r.ClientIp ?? '—' },
    { key: 'Details', label: t('admin.audit.details'), render: (r) => <span className="small text-muted">{r.Details ?? '—'}</span> },
  ];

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

  return (
    <div>
      <div className="d-flex justify-content-end mb-3">
        <select className="form-select form-select-sm" style={{ width: 190 }} value={eventType} onChange={(e) => { setEventType(e.target.value); setPage(1); }}>
          <option value="">{t('admin.audit.allEvents')}</option>
          {LOGIN_EVENTS.map((ev) => <option key={ev} value={ev}>{t(`admin.audit.events.${ev}`)}</option>)}
        </select>
      </div>
      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="AuditId"
        onPageChange={setPage}
        onSizeChange={setSize}
      />
    </div>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function AuditPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('log');

  const TABS = [
    { id: 'log', label: t('admin.audit.businessAudit'), icon: ScrollText },
    { id: 'logins', label: t('admin.audit.loginAudit'), icon: KeyRound },
  ];

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <ScrollText size={22} /> {t('admin.audit.title')}
        </h4>
      </div>

      <ul className="nav nav-tabs mb-3">
        {TABS.map((tabItem) => (
          <li className="nav-item" key={tabItem.id}>
            <button type="button" className={`nav-link d-flex align-items-center gap-1 ${tab === tabItem.id ? 'active' : ''}`} onClick={() => setTab(tabItem.id)}>
              <tabItem.icon size={14} /> {tabItem.label}
            </button>
          </li>
        ))}
      </ul>

      {tab === 'log' && <AuditLogTab />}
      {tab === 'logins' && <LoginAuditTab />}
    </div>
  );
}
