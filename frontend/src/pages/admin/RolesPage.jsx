/**
 * RolesPage — role register + permission matrix editor (Phase 3).
 * Left: role list (create/rename/deactivate). Right: grants of the selected
 * role as a Resource × Action checkbox matrix. SUPER_ADMIN grants are fixed
 * server-side; the matrix renders read-only for it.
 */

import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Plus, Trash2, ShieldCheck } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import Modal from '../../components/common/Modal';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

export default function RolesPage() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const [selectedId, setSelectedId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({});
  const [draftGrants, setDraftGrants] = useState(null); // Set<PermissionId> | null (null = not editing)

  const { data: roles = [] } = useQuery({
    queryKey: ['admin-roles'],
    queryFn: async () => (await api.get('/admin/roles')).data?.data ?? [],
  });

  const { data: permData } = useQuery({
    queryKey: ['permission-catalogue'],
    queryFn: async () => (await api.get('/admin/roles/permissions')).data?.data,
    staleTime: 300_000,
  });

  const { data: roleDetail } = useQuery({
    queryKey: ['admin-role', selectedId],
    queryFn: async () => (await api.get(`/admin/roles/${selectedId}`)).data?.data,
    enabled: Boolean(selectedId),
  });

  const grantedIds = useMemo(
    () => new Set((roleDetail?.permissions ?? []).map((p) => p.PermissionId)),
    [roleDetail]
  );
  const effective = draftGrants ?? grantedIds;
  const isSuperAdmin = roleDetail?.RoleCode === 'SUPER_ADMIN';
  const canEdit = hasPermission('ROLES', 'UPDATE') && roleDetail && !isSuperAdmin;

  // Group catalogue rows by resource; hide wildcard rows from the matrix (they
  // are engine-level grants managed via seeds, not the matrix screen).
  const grouped = useMemo(() => {
    const out = [];
    const map = permData?.grouped ?? {};
    for (const [resource, perms] of Object.entries(map)) {
      if (resource === '*') continue;
      out.push({ resource, perms: perms.filter((p) => p.Action !== '*') });
    }
    return out.sort((a, b) => a.resource.localeCompare(b.resource));
  }, [permData]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    queryClient.invalidateQueries({ queryKey: ['admin-role', selectedId] });
  };

  const createRole = useMutation({
    mutationFn: async (body) => (await api.post('/admin/roles', body)).data?.data,
    onSuccess: (created) => {
      invalidate();
      setCreateOpen(false);
      setSelectedId(created.RoleId);
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.roles.createFailed'), text: errText(err, t) }),
  });

  const saveGrants = useMutation({
    mutationFn: async () =>
      (await api.put(`/admin/roles/${selectedId}/permissions`, { permissionIds: [...draftGrants] })).data,
    onSuccess: () => {
      invalidate();
      setDraftGrants(null);
      Swal.fire({ icon: 'success', title: t('admin.roles.grantsSaved'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.roles.saveFailed'), text: errText(err, t) }),
  });

  async function deleteRole(role) {
    const c = await Swal.fire({
      icon: 'warning',
      title: t('admin.roles.deactivateRoleConfirm', { code: role.RoleCode }),
      showCancelButton: true,
      confirmButtonColor: '#dc3545',
      confirmButtonText: t('admin.roles.deactivate'),
    });
    if (!c.isConfirmed) return;
    try {
      await api.delete(`/admin/roles/${role.RoleId}`);
      if (selectedId === role.RoleId) setSelectedId(null);
      invalidate();
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('admin.roles.blocked'), text: errText(err, t) });
    }
  }

  function toggleGrant(pid) {
    const next = new Set(effective);
    if (next.has(pid)) next.delete(pid);
    else next.add(pid);
    setDraftGrants(next);
  }

  function toggleResource(perms, allOn) {
    const next = new Set(effective);
    for (const p of perms) {
      if (allOn) next.delete(p.PermissionId);
      else next.add(p.PermissionId);
    }
    setDraftGrants(next);
  }

  return (
    <div className="container-fluid py-3">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h4 className="mb-0">{t('admin.roles.title')}</h4>
        {hasPermission('ROLES', 'CREATE') && (
          <button className="btn btn-primary d-flex align-items-center gap-1" onClick={() => { setForm({}); setCreateOpen(true); }}>
            <Plus size={16} /> {t('admin.roles.newRole')}
          </button>
        )}
      </div>

      <div className="row g-4">
        <div className="col-lg-4 col-xl-3">
          <div className="list-group shadow-sm">
            {roles.map((r) => (
              <button
                key={r.RoleId}
                type="button"
                className={`list-group-item list-group-item-action d-flex justify-content-between align-items-center ${selectedId === r.RoleId ? 'active' : ''}`}
                onClick={() => { setSelectedId(r.RoleId); setDraftGrants(null); }}
              >
                <span>
                  {r.IsSystem ? <ShieldCheck size={14} className="me-1" /> : null}
                  {r.RoleName}
                  <div className={`small ${selectedId === r.RoleId ? 'text-white-50' : 'text-muted'}`}>
                    {r.RoleCode} · {t('admin.roles.memberCount', { count: r.MemberCount })}
                  </div>
                </span>
                {!r.IsSystem && hasPermission('ROLES', 'DELETE') && (
                  <Trash2
                    size={14}
                    role="button"
                    onClick={(e) => { e.stopPropagation(); deleteRole(r); }}
                  />
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="col-lg-8 col-xl-9">
          {!roleDetail && <div className="text-muted py-5 text-center">{t('admin.roles.selectRoleHint')}</div>}
          {roleDetail && (
            <div className="card shadow-sm">
              <div className="card-header d-flex justify-content-between align-items-center">
                <div>
                  <strong>{roleDetail.RoleName}</strong> <span className="text-muted">({roleDetail.RoleCode})</span>
                  {isSuperAdmin && <span className="badge bg-dark ms-2">{t('admin.roles.fullAccessBadge')}</span>}
                </div>
                {canEdit && draftGrants && (
                  <div className="d-flex gap-2">
                    <button className="btn btn-sm btn-outline-secondary" onClick={() => setDraftGrants(null)}>{t('admin.roles.discard')}</button>
                    <button className="btn btn-sm btn-primary" disabled={saveGrants.isPending} onClick={() => saveGrants.mutate()}>
                      {saveGrants.isPending ? t('admin.roles.saving') : t('admin.roles.saveGrants')}
                    </button>
                  </div>
                )}
              </div>
              <div className="card-body" style={{ maxHeight: '65vh', overflowY: 'auto' }}>
                <table className="table table-sm align-middle">
                  <thead className="sis-datatable-head" style={{ position: 'sticky', top: 0 }}>
                    <tr>
                      <th>{t('admin.roles.resource')}</th>
                      <th>{t('admin.roles.grants')}</th>
                      {canEdit && <th style={{ width: 90 }} />}
                    </tr>
                  </thead>
                  <tbody>
                    {grouped.map(({ resource, perms }) => {
                      const allOn = perms.every((p) => effective.has(p.PermissionId));
                      return (
                        <tr key={resource}>
                          <td className="fw-semibold" style={{ whiteSpace: 'nowrap' }}>{resource}</td>
                          <td>
                            <div className="d-flex flex-wrap gap-3">
                              {perms.map((p) => (
                                <div className="form-check form-check-inline m-0" key={p.PermissionId}>
                                  <input
                                    type="checkbox"
                                    className="form-check-input"
                                    id={`perm-${p.PermissionId}`}
                                    disabled={!canEdit}
                                    checked={isSuperAdmin ? true : effective.has(p.PermissionId)}
                                    onChange={() => toggleGrant(p.PermissionId)}
                                  />
                                  <label className="form-check-label small" htmlFor={`perm-${p.PermissionId}`}>{p.Action}</label>
                                </div>
                              ))}
                            </div>
                          </td>
                          {canEdit && (
                            <td>
                              <button type="button" className="btn btn-sm btn-link p-0" onClick={() => toggleResource(perms, allOn)}>
                                {allOn ? t('admin.roles.clear') : t('admin.roles.all')}
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {createOpen && (
        <Modal title={t('admin.roles.newRoleTitle')} onClose={() => setCreateOpen(false)}>
          <form onSubmit={(e) => { e.preventDefault(); createRole.mutate(form); }}>
            <div className="mb-3">
              <label className="form-label">{t('admin.roles.roleCodeRequired')}</label>
              <input className="form-control" required pattern="[A-Z0-9_]+" title={t('admin.roles.roleCodeHint')} value={form.roleCode ?? ''} onChange={(e) => setForm({ ...form, roleCode: e.target.value.toUpperCase() })} placeholder="CASHIER" />
            </div>
            <div className="mb-3">
              <label className="form-label">{t('admin.roles.roleNameRequired')}</label>
              <input className="form-control" required value={form.roleName ?? ''} onChange={(e) => setForm({ ...form, roleName: e.target.value })} />
            </div>
            <div className="mb-3">
              <label className="form-label">{t('admin.roles.description')}</label>
              <textarea className="form-control" rows={2} value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="d-flex justify-content-end gap-2">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setCreateOpen(false)}>{t('admin.roles.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={createRole.isPending}>{t('admin.roles.create')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
