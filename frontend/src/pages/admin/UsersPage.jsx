/**
 * UsersPage — user administration (Phase 3).
 * Register + create (temporary password shown ONCE) + role assignment,
 * lock/unlock, and admin password reset. Server enforces self-deactivation and
 * last-super-admin protections; this UI surfaces the resulting 409s.
 */

import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Plus, KeyRound, Lock, Unlock, UserCog, Search } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import DataTable from '../../components/common/DataTable';
import FilterBar from '../../components/common/FilterBar';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

const USER_TYPES = ['Admin', 'Staff', 'Student'];

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

function showTempPassword(username, tempPassword, t) {
  return Swal.fire({
    icon: 'success',
    title: t('admin.users.tempPasswordIssued'),
    html: t('admin.users.tempPasswordHtml', { username, password: tempPassword }),
  });
}

export default function UsersPage() {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [userType, setUserType] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [rolesFor, setRolesFor] = useState(null); // user row for role editor
  const [form, setForm] = useState({});
  const [roleSelection, setRoleSelection] = useState([]);

  const params = useMemo(() => {
    const p = { page, size };
    if (search) p.search = search;
    if (userType) p.userType = userType;
    return p;
  }, [page, size, search, userType]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-users', params],
    queryFn: async () => (await api.get('/admin/users', { params })).data,
    placeholderData: keepPreviousData,
  });
  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? 0;

  const { data: roles = [] } = useQuery({
    queryKey: ['admin-roles'],
    queryFn: async () => (await api.get('/admin/roles')).data?.data ?? [],
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['admin-users'] });

  const createUser = useMutation({
    mutationFn: async (body) => (await api.post('/admin/users', body)).data?.data,
    onSuccess: async (res) => {
      invalidate();
      setCreateOpen(false);
      if (res?.temporaryPassword) await showTempPassword(res.user?.Username, res.temporaryPassword, t);
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.users.createFailed'), text: errText(err, t) }),
  });

  const setRoles = useMutation({
    mutationFn: async ({ userId, roleIds }) => (await api.put(`/admin/users/${userId}/roles`, { roleIds })).data,
    onSuccess: () => { invalidate(); setRolesFor(null); },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admin.users.roleUpdateFailed'), text: errText(err, t) }),
  });

  async function rowAction(url, confirmTitle, onDone) {
    if (confirmTitle) {
      const c = await Swal.fire({ icon: 'question', title: confirmTitle, showCancelButton: true });
      if (!c.isConfirmed) return;
    }
    try {
      const res = (await api.post(url)).data?.data;
      invalidate();
      onDone?.(res);
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('admin.users.actionFailed'), text: errText(err, t) });
    }
  }

  const columns = [
    { key: 'Username', label: t('admin.users.username') },
    { key: 'Email', label: t('admin.users.email') },
    { key: 'UserType', label: t('admin.users.type'), render: (r) => t(`admin.users.userTypes.${r.UserType}`, r.UserType) },
    {
      key: 'IsLocked', label: t('admin.users.state'),
      render: (r) => <StatusBadge status={r.IsLocked ? 'Locked' : r.ForcePasswordChange ? 'PendingPasswordChange' : 'Active'} />,
    },
    { key: 'LastLoginDate', label: t('admin.users.lastLogin'), render: (r) => (r.LastLoginDate ? String(r.LastLoginDate).replace('T', ' ').slice(0, 16) : t('admin.users.never')) },
  ];

  const actions = [];
  if (hasPermission('USERS', 'UPDATE')) {
    actions.push(
      { icon: <UserCog size={14} />, label: t('admin.users.editRoles'), onClick: async (row) => {
        const detail = (await api.get(`/admin/users/${row.UserId}`)).data?.data;
        setRoleSelection((detail?.roles ?? []).map((r) => r.RoleId));
        setRolesFor(detail);
      } },
      { icon: <KeyRound size={14} />, label: t('admin.users.resetPassword'), onClick: (row) =>
        rowAction(`/admin/users/${row.UserId}/reset-password`, t('admin.users.resetPasswordConfirm', { username: row.Username }), (res) =>
          showTempPassword(row.Username, res.temporaryPassword, t)) },
      { icon: <Unlock size={14} />, label: t('admin.users.unlock'), onClick: (row) => rowAction(`/admin/users/${row.UserId}/unlock`) },
      { icon: <Lock size={14} />, label: t('admin.users.lock'), onClick: (row) => rowAction(`/admin/users/${row.UserId}/lock`, t('admin.users.lockConfirm', { username: row.Username })) },
    );
  }

  if (isError) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {t('admin.users.failedToLoad')}: {error?.message ?? t('common.requestFailed')}
        <button className="btn btn-sm btn-outline-danger ms-3" onClick={() => refetch()}>
          {t('admin.users.retry')}
        </button>
      </div>
    );
  }

  return (
    <div className="container-fluid py-3">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h4 className="mb-0">{t('admin.users.title')}</h4>
        {hasPermission('USERS', 'CREATE') && (
          <button className="btn btn-primary d-flex align-items-center gap-1" onClick={() => { setForm({ userType: 'Staff', roleIds: [] }); setCreateOpen(true); }}>
            <Plus size={16} /> {t('admin.users.newUser')}
          </button>
        )}
      </div>

      <FilterBar>
        <form className="d-flex gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(searchDraft.trim()); }}>
          <div className="input-group input-group-sm" style={{ width: 280 }}>
            <span className="input-group-text"><Search size={14} /></span>
            <input className="form-control" placeholder={t('admin.users.searchPlaceholder')} value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} />
          </div>
          <select className="form-select form-select-sm" style={{ width: 140 }} value={userType} onChange={(e) => { setUserType(e.target.value); setPage(1); }}>
            <option value="">{t('admin.users.allTypes')}</option>
            {USER_TYPES.map((type) => <option key={type} value={type}>{t(`admin.users.userTypes.${type}`)}</option>)}
          </select>
          <button type="submit" className="btn btn-sm btn-outline-secondary">{t('admin.users.search')}</button>
        </form>
      </FilterBar>

      <DataTable
        columns={columns}
        rows={rows}
        loading={isLoading}
        total={total}
        page={page}
        size={size}
        rowKey="UserId"
        onPageChange={setPage}
        onSizeChange={(s) => { setSize(s); setPage(1); }}
        actions={actions}
      />

      {createOpen && (
        <Modal title={t('admin.users.newUserTitle')} size="lg" onClose={() => setCreateOpen(false)}>
          <form onSubmit={(e) => { e.preventDefault(); createUser.mutate(form); }}>
            <div className="row g-3">
              <div className="col-md-6"><label className="form-label">{t('admin.users.usernameRequired')}</label><input className="form-control" required minLength={3} value={form.username ?? ''} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
              <div className="col-md-6"><label className="form-label">{t('admin.users.emailRequired')}</label><input type="email" className="form-control" required value={form.email ?? ''} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
              <div className="col-md-6">
                <label className="form-label">{t('admin.users.userTypeRequired')}</label>
                <select className="form-select" required value={form.userType ?? ''} onChange={(e) => setForm({ ...form, userType: e.target.value })}>
                  {USER_TYPES.map((type) => <option key={type} value={type}>{t(`admin.users.userTypes.${type}`)}</option>)}
                </select>
              </div>
              <div className="col-md-6">
                <label className="form-label">{t('admin.users.roles')}</label>
                <div className="border rounded p-2" style={{ maxHeight: 160, overflowY: 'auto' }}>
                  {roles.map((r) => (
                    <div className="form-check" key={r.RoleId}>
                      <input
                        type="checkbox"
                        className="form-check-input"
                        id={`new-role-${r.RoleId}`}
                        checked={(form.roleIds ?? []).includes(r.RoleId)}
                        onChange={(e) => {
                          const set = new Set(form.roleIds ?? []);
                          if (e.target.checked) set.add(r.RoleId); else set.delete(r.RoleId);
                          setForm({ ...form, roleIds: [...set] });
                        }}
                      />
                      <label className="form-check-label" htmlFor={`new-role-${r.RoleId}`}>{r.RoleName} <span className="text-muted small">({r.RoleCode})</span></label>
                    </div>
                  ))}
                </div>
              </div>
              <div className="col-12 text-muted small">
                {t('admin.users.tempPasswordHint')}
              </div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setCreateOpen(false)}>{t('admin.users.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={createUser.isPending}>{createUser.isPending ? t('admin.users.creating') : t('admin.users.createUser')}</button>
            </div>
          </form>
        </Modal>
      )}

      {rolesFor && (
        <Modal title={t('admin.users.rolesFor', { username: rolesFor.Username })} onClose={() => setRolesFor(null)}>
          <div className="mb-3">
            {roles.map((r) => (
              <div className="form-check" key={r.RoleId}>
                <input
                  type="checkbox"
                  className="form-check-input"
                  id={`edit-role-${r.RoleId}`}
                  checked={roleSelection.includes(r.RoleId)}
                  onChange={(e) => {
                    const set = new Set(roleSelection);
                    if (e.target.checked) set.add(r.RoleId); else set.delete(r.RoleId);
                    setRoleSelection([...set]);
                  }}
                />
                <label className="form-check-label" htmlFor={`edit-role-${r.RoleId}`}>{r.RoleName} <span className="text-muted small">({r.RoleCode})</span></label>
              </div>
            ))}
          </div>
          <div className="d-flex justify-content-end gap-2">
            <button type="button" className="btn btn-outline-secondary" onClick={() => setRolesFor(null)}>{t('admin.users.cancel')}</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={setRoles.isPending}
              onClick={() => setRoles.mutate({ userId: rolesFor.UserId, roleIds: roleSelection })}
            >
              {setRoles.isPending ? t('admin.users.saving') : t('admin.users.saveRoles')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
