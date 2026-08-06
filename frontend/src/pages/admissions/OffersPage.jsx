/**
 * OffersPage — offer letters register (PRD Phase 4).
 * Status-filtered register with accept/decline actions and a link back to the
 * owning application.
 */

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Eye, CheckCircle2, XCircle } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import DataTable from '../../components/common/DataTable';
import FilterBar from '../../components/common/FilterBar';
import StatusBadge from '../../components/common/StatusBadge';

const STATUSES = ['Issued', 'Accepted', 'Declined', 'Expired', 'Revoked'];

export default function OffersPage() {
  const { t } = useTranslation();
  const api = useApi();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [status, setStatus] = useState('');

  const params = useMemo(() => {
    const p = { page, size };
    if (status) p.status = status;
    return p;
  }, [page, size, status]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admissions-offers', params],
    queryFn: async () => (await api.get('/admissions/offers', { params })).data,
    placeholderData: keepPreviousData,
  });

  const respond = useMutation({
    mutationFn: async ({ offerId, action }) => (await api.post(`/admissions/offers/${offerId}/${action}`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admissions-offers'] });
      Swal.fire({ icon: 'success', title: t('admissions.responseRecorded'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('admissions.actionFailedGeneric'), text: err?.message ?? t('common.requestFailed') }),
  });

  async function respondWithConfirm(row, action) {
    const c = await Swal.fire({ icon: 'question', title: t('admissions.acceptDeclineConfirm', { action: action === 'accept' ? t('admissions.accept') : t('admissions.decline'), number: row.OfferNumber }), showCancelButton: true });
    if (c.isConfirmed) respond.mutate({ offerId: row.OfferId, action });
  }

  const columns = [
    { key: 'OfferNumber', label: t('admissions.offerNumber') },
    { key: 'ApplicationNumber', label: t('admissions.applicationNumber') },
    { key: 'FullName', label: t('admissions.applicant') },
    { key: 'ProgramName', label: t('admissions.program') },
    { key: 'OfferDate', label: t('admissions.issued'), render: (r) => String(r.OfferDate).slice(0, 10) },
    { key: 'ExpiryDate', label: t('admissions.expires'), render: (r) => String(r.ExpiryDate).slice(0, 10) },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
  ];

  const actions = [
    { icon: <Eye size={14} />, label: t('admissions.openApplication'), onClick: (row) => navigate(`/admissions/applications/${row.ApplicationId}`) },
  ];
  if (hasPermission('OFFERS', 'APPROVE')) {
    actions.push(
      { icon: <CheckCircle2 size={14} />, label: t('admissions.accept'), onClick: (row) => respondWithConfirm(row, 'accept') },
      { icon: <XCircle size={14} />, label: t('admissions.decline'), onClick: (row) => respondWithConfirm(row, 'decline') },
    );
  }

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
    <div className="container-fluid py-3">
      <h4 className="mb-3">{t('admissions.offersTitle')}</h4>
      <FilterBar>
        <select className="form-select form-select-sm" style={{ width: 160 }} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">{t('admissions.allStatuses')}</option>
          {STATUSES.map((s) => <option key={s} value={s}>{t(`common.status.${s}`, s)}</option>)}
        </select>
      </FilterBar>
      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={page}
        size={size}
        rowKey="OfferId"
        onPageChange={setPage}
        onSizeChange={(s) => { setSize(s); setPage(1); }}
        actions={actions}
      />
    </div>
  );
}
