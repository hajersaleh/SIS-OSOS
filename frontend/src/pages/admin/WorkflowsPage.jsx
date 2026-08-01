/**
 * WorkflowsPage — workflow setup + approvals inbox (Phase 3 §3.20).
 * Definitions tab: register of workflow definitions, ordered step editor
 * (approver by Role/User/Initiator, SLA hours), publish/unpublish with
 * server-side validation. Inbox tab: the acting user's pending approvals with
 * Approve / Reject / Return actions (comment required on Reject/Return).
 */

import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Plus, Trash2, ArrowUp, ArrowDown, CheckCircle2, XCircle, Undo2, Pencil } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

/* ------------------------------ Definitions ------------------------------ */

function DefinitionsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState(null); // definition detail being edited
  const [steps, setSteps] = useState([]);

  const { data, isLoading } = useQuery({
    queryKey: ['workflow-defs'],
    queryFn: async () => (await api.get('/admin/workflows', { params: { size: 100 } })).data?.data ?? [],
  });

  const { data: roles = [] } = useQuery({
    queryKey: ['admin-roles'],
    queryFn: async () => (await api.get('/admin/roles')).data?.data ?? [],
    enabled: hasPermission('ROLES', 'READ'),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['workflow-defs'] });

  async function openEditor(def) {
    const detail = (await api.get(`/admin/workflows/${def.DefinitionId}`)).data?.data;
    setSteps(
      (detail?.steps ?? []).map((s) => ({
        stepName: s.StepName,
        approverType: s.ApproverType,
        assignedRoleId: s.AssignedRoleId ?? '',
        assignedUserId: s.AssignedUserId ?? '',
        slaHours: s.SLAHours ?? '',
        allowReturn: s.AllowReturn !== false,
      }))
    );
    setEditor(detail);
  }

  const saveSteps = useMutation({
    mutationFn: async () => {
      const body = {
        steps: steps.map((s) => ({
          stepName: s.stepName,
          approverType: s.approverType,
          assignedRoleId: s.approverType === 'Role' && s.assignedRoleId ? Number(s.assignedRoleId) : null,
          assignedUserId: s.approverType === 'User' && s.assignedUserId ? Number(s.assignedUserId) : null,
          slaHours: s.slaHours ? Number(s.slaHours) : null,
          allowReturn: Boolean(s.allowReturn),
        })),
      };
      return (await api.put(`/admin/workflows/${editor.DefinitionId}/steps`, body)).data;
    },
    onSuccess: () => {
      invalidate();
      setEditor(null);
      Swal.fire({ icon: 'success', title: t('admin.workflows.stepsSaved'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.workflows.saveFailed'), text: errText(err, t) }),
  });

  async function togglePublish(def) {
    const url = `/admin/workflows/${def.DefinitionId}/${def.IsPublished ? 'unpublish' : 'publish'}`;
    try {
      await api.post(url);
      invalidate();
      Swal.fire({ icon: 'success', title: def.IsPublished ? t('admin.workflows.unpublished') : t('admin.workflows.published'), timer: 1400, showConfirmButton: false });
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('admin.workflows.validationFailed'), text: errText(err, t) });
    }
  }

  function moveStep(i, dir) {
    const next = [...steps];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setSteps(next);
  }

  const canEdit = hasPermission('WORKFLOW', 'UPDATE');
  const canPublish = hasPermission('WORKFLOW', 'APPROVE');

  return (
    <>
      <div className="card shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead className="sis-datatable-head">
              <tr><th>{t('admin.workflows.code')}</th><th>{t('admin.workflows.name')}</th><th>{t('admin.workflows.module')}</th><th>{t('admin.workflows.entity')}</th><th>{t('admin.workflows.version')}</th><th>{t('common.statusColumn')}</th><th style={{ width: 180 }} /></tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={7} className="text-center text-muted py-4">{t('common.loading')}</td></tr>}
              {!isLoading && (data ?? []).map((def) => (
                <tr key={def.DefinitionId}>
                  <td><strong>{def.WorkflowCode}</strong></td>
                  <td>{def.WorkflowName}</td>
                  <td>{def.Module}</td>
                  <td className="small text-muted">{def.EntityType}</td>
                  <td>{t('admin.workflows.versionShort', { version: def.Version })}</td>
                  <td><StatusBadge status={def.IsPublished ? 'Published' : 'Draft'} /></td>
                  <td className="text-end">
                    {canEdit && !def.IsPublished && (
                      <button className="btn btn-sm btn-outline-secondary me-2" onClick={() => openEditor(def)}>
                        <Pencil size={14} className="me-1" />{t('admin.workflows.steps')}
                      </button>
                    )}
                    {canPublish && (
                      <button className={`btn btn-sm ${def.IsPublished ? 'btn-outline-warning' : 'btn-outline-success'}`} onClick={() => togglePublish(def)}>
                        {def.IsPublished ? t('admin.workflows.unpublish') : t('admin.workflows.publish')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editor && (
        <Modal title={t('admin.workflows.stepsTitle', { code: editor.WorkflowCode, version: editor.Version })} size="xl" onClose={() => setEditor(null)}>
          <p className="text-muted small">
            {t('admin.workflows.stepsHint')}
          </p>
          <table className="table table-sm align-middle">
            <thead className="sis-datatable-head">
              <tr><th style={{ width: 32 }}>{t('admin.workflows.stepNumber')}</th><th>{t('admin.workflows.stepName')}</th><th>{t('admin.workflows.approverType')}</th><th>{t('admin.workflows.approver')}</th><th style={{ width: 90 }}>{t('admin.workflows.slaHours')}</th><th style={{ width: 80 }}>{t('admin.workflows.returnQuestion')}</th><th style={{ width: 110 }} /></tr>
            </thead>
            <tbody>
              {steps.map((s, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td><input className="form-control form-control-sm" required value={s.stepName} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, stepName: e.target.value } : x)))} /></td>
                  <td>
                    <select className="form-select form-select-sm" value={s.approverType} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, approverType: e.target.value } : x)))}>
                      {['Role', 'User', 'Initiator'].map((type) => <option key={type} value={type}>{t(`admin.workflows.approverTypes.${type}`)}</option>)}
                    </select>
                  </td>
                  <td>
                    {s.approverType === 'Role' && (
                      <select className="form-select form-select-sm" value={s.assignedRoleId} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, assignedRoleId: e.target.value } : x)))}>
                        <option value="">{t('admin.workflows.selectRole')}</option>
                        {roles.map((r) => <option key={r.RoleId} value={r.RoleId}>{r.RoleName}</option>)}
                      </select>
                    )}
                    {s.approverType === 'User' && (
                      <input className="form-control form-control-sm" placeholder={t('admin.workflows.userId')} value={s.assignedUserId} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, assignedUserId: e.target.value } : x)))} />
                    )}
                    {s.approverType === 'Initiator' && <span className="text-muted small">{t('admin.workflows.returnsToInitiator')}</span>}
                  </td>
                  <td><input type="number" min={1} className="form-control form-control-sm" value={s.slaHours} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, slaHours: e.target.value } : x)))} /></td>
                  <td className="text-center">
                    <input type="checkbox" className="form-check-input" checked={s.allowReturn} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, allowReturn: e.target.checked } : x)))} />
                  </td>
                  <td className="text-end">
                    <button type="button" className="btn btn-sm btn-icon" onClick={() => moveStep(i, -1)} disabled={i === 0}><ArrowUp size={14} /></button>
                    <button type="button" className="btn btn-sm btn-icon" onClick={() => moveStep(i, 1)} disabled={i === steps.length - 1}><ArrowDown size={14} /></button>
                    <button type="button" className="btn btn-sm btn-icon text-danger" onClick={() => setSteps(steps.filter((_, k) => k !== i))}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            type="button"
            className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1"
            onClick={() => setSteps([...steps, { stepName: '', approverType: 'Role', assignedRoleId: '', assignedUserId: '', slaHours: '', allowReturn: true }])}
          >
            <Plus size={14} /> {t('admin.workflows.addStep')}
          </button>
          <div className="d-flex justify-content-end gap-2 mt-3">
            <button type="button" className="btn btn-outline-secondary" onClick={() => setEditor(null)}>{t('admin.workflows.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={steps.length === 0 || saveSteps.isPending} onClick={() => saveSteps.mutate()}>
              {saveSteps.isPending ? t('admin.workflows.saving') : t('admin.workflows.saveSteps')}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

/* --------------------------------- Inbox --------------------------------- */

function InboxTab() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['workflow-inbox'],
    queryFn: async () => (await api.get('/admin/workflows/inbox', { params: { size: 100 } })).data?.data ?? [],
    refetchInterval: 60_000,
  });

  const ACTION_LABELS = { Approve: t('admin.workflows.approve'), Reject: t('admin.workflows.reject'), Return: t('admin.workflows.returnToInitiator') };
  const ACTION_DONE = { Approve: t('admin.workflows.actionApproved'), Reject: t('admin.workflows.actionRejected'), Return: t('admin.workflows.actionReturned') };

  async function act(row, action) {
    let comment;
    if (action !== 'Approve') {
      const res = await Swal.fire({
        icon: 'question',
        title: t('admin.workflows.actionTitle', { action: ACTION_LABELS[action], workflow: row.WorkflowName }),
        input: 'textarea',
        inputLabel: t('admin.workflows.commentLabel'),
        inputValidator: (v) => (!v?.trim() ? t('admin.workflows.commentRequired') : undefined),
        showCancelButton: true,
        confirmButtonText: ACTION_LABELS[action],
      });
      if (!res.isConfirmed) return;
      comment = res.value;
    } else {
      const res = await Swal.fire({ icon: 'question', title: t('admin.workflows.approveStepConfirm', { step: row.StepName }), showCancelButton: true, confirmButtonText: t('admin.workflows.approve') });
      if (!res.isConfirmed) return;
    }
    try {
      await api.post(`/admin/workflows/instances/${row.InstanceId}/action`, { action, comment, override: false });
      queryClient.invalidateQueries({ queryKey: ['workflow-inbox'] });
      Swal.fire({ icon: 'success', title: ACTION_DONE[action], timer: 1400, showConfirmButton: false });
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('admin.workflows.actionFailed'), text: errText(err, t) });
    }
  }

  const rows = data ?? [];

  return (
    <div className="card shadow-sm">
      <div className="table-responsive">
        <table className="table table-hover align-middle mb-0">
          <thead className="sis-datatable-head">
            <tr><th>{t('admin.workflows.workflow')}</th><th>{t('admin.workflows.entity')}</th><th>{t('admin.workflows.steps')}</th><th>{t('admin.workflows.waiting')}</th><th>{t('admin.workflows.sla')}</th><th style={{ width: 200 }} /></tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={6} className="text-center text-muted py-4">{t('common.loading')}</td></tr>}
            {!isLoading && rows.length === 0 && (
              <tr><td colSpan={6} className="text-center text-muted py-4">{t('admin.workflows.noApprovals')}</td></tr>
            )}
            {rows.map((row) => (
              <tr key={row.InstanceId} className={row.IsSLABreached ? 'table-warning' : undefined}>
                <td><strong>{row.WorkflowCode}</strong><div className="small text-muted">{row.WorkflowName}</div></td>
                <td>{row.EntityType} #{row.EntityId}</td>
                <td>{row.StepName} <span className="text-muted small">(step {row.StepOrder})</span></td>
                <td>{row.PendingHours}h</td>
                <td>{row.SLAHours ? `${row.SLAHours}h ${row.IsSLABreached ? `⚠ ${t('admin.workflows.slaBreached')}` : ''}` : '—'}</td>
                <td className="text-end">
                  <button className="btn btn-sm btn-success me-1" title={t('admin.workflows.approve')} onClick={() => act(row, 'Approve')}><CheckCircle2 size={14} /></button>
                  <button className="btn btn-sm btn-outline-danger me-1" title={t('admin.workflows.reject')} onClick={() => act(row, 'Reject')}><XCircle size={14} /></button>
                  <button className="btn btn-sm btn-outline-secondary" title={t('admin.workflows.returnToInitiator')} onClick={() => act(row, 'Return')}><Undo2 size={14} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* --------------------------------- Page ---------------------------------- */

export default function WorkflowsPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  // RPT-F-04: a dashboard KPI-card drill-down link
  // (/admin/workflows?tab=approvals) lands directly on the approvals inbox.
  const [tab, setTab] = useState(searchParams.get('tab') === 'approvals' ? 'My Approvals' : 'Definitions');
  const TAB_LABELS = { Definitions: t('admin.workflows.definitions'), 'My Approvals': t('admin.workflows.myApprovals') };
  return (
    <div className="container-fluid py-3">
      <h4 className="mb-3">{t('admin.workflows.title')}</h4>
      <ul className="nav nav-tabs mb-4">
        {['Definitions', 'My Approvals'].map((tabName) => (
          <li className="nav-item" key={tabName}>
            <button type="button" className={`nav-link ${tab === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>{TAB_LABELS[tabName]}</button>
          </li>
        ))}
      </ul>
      {tab === 'Definitions' ? <DefinitionsTab /> : <InboxTab />}
    </div>
  );
}
