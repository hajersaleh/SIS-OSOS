/**
 * StudentListPage
 * ----------------------------------------------------------------------------
 * Server-side paginated, filterable, sortable student register.
 *
 * Consumed shared contracts (provided by the design-system / hooks layer):
 *   - useApi()            → axios instance bound to `/api/v1` (default export of hooks/useApi)
 *   - <DataTable>         → { columns, rows, loading, total, page, size, sort,
 *                             onPageChange, onSizeChange, onSortChange, rowKey,
 *                             selectable, onSelectionChange, actions }
 *   - <StatusBadge>       → { status }
 *   - <FilterBar>         → { children } (responsive filter container)
 *   - StudentFormModal / StudentHoldModal (local)
 * Data fetching uses @tanstack/react-query.
 */

import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { Eye, Pencil, RefreshCw, Ban, FileSpreadsheet, FileText, Plus, IdCard } from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

import useApi from '../../hooks/useApi';
import useMasterOptions from '../../hooks/useMasterOptions';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import FilterBar from '../../components/common/FilterBar';
import StudentFormModal from './StudentFormModal';
import StudentHoldModal from './StudentHoldModal';
import StudentIdCardModal from './StudentIdCardModal';

const STATUS_OPTIONS = [
  'Active',
  'OnLeave',
  'Suspended',
  'Withdrawn',
  'Dismissed',
  'GraduationPending',
  'Graduated',
  'Alumni',
];

export default function StudentListPage() {
  const { t } = useTranslation();
  const api = useApi();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [sort, setSort] = useState('createdDate:desc');
  const [filters, setFilters] = useState({
    // RPT-F-04: a dashboard KPI-card drill-down link (e.g. /students?status=Active)
    // pre-seeds this multi-select filter from the URL.
    status: searchParams.get('status') ? [searchParams.get('status')] : [],
    campusId: '',
    programId: '',
    batchId: '',
    semesterId: '',
    search: '',
  });
  const [selected, setSelected] = useState([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editStudent, setEditStudent] = useState(null);
  const [holdStudent, setHoldStudent] = useState(null);
  const [idCardStudent, setIdCardStudent] = useState(null);

  const { options: campuses } = useMasterOptions('/masters/campuses?size=200');
  const { options: programs } = useMasterOptions('/masters/programs?size=200');
  const { options: batches } = useMasterOptions(
    filters.programId ? `/masters/batches?programId=${filters.programId}` : null,
    Boolean(filters.programId),
  );

  const queryParams = useMemo(() => {
    const p = { page, size, sort };
    if (filters.status.length) p.status = filters.status;
    if (filters.campusId) p.campusId = filters.campusId;
    if (filters.programId) p.programId = filters.programId;
    if (filters.batchId) p.batchId = filters.batchId;
    if (filters.semesterId) p.semesterId = filters.semesterId;
    if (filters.search) p.search = filters.search;
    return p;
  }, [page, size, sort, filters]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['students', queryParams],
    queryFn: async () => {
      const res = await api.get('/students', {
        params: queryParams,
        paramsSerializer: { indexes: null },
      });
      return res.data;
    },
    placeholderData: keepPreviousData,
  });

  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? 0;

  const columns = useMemo(
    () => [
      { key: 'StudentNumber', label: t('students.studentNo'), sortable: true, sortKey: 'studentNumber' },
      { key: 'FullName', label: t('students.fullName'), sortable: true, sortKey: 'fullName' },
      { key: 'ProgramName', label: t('students.program') },
      { key: 'BatchName', label: t('students.batch') },
      { key: 'CampusName', label: t('students.campus') },
      {
        key: 'CurrentStatus',
        label: t('common.statusColumn'),
        sortable: true,
        sortKey: 'currentStatus',
        render: (row) => <StatusBadge status={row.CurrentStatus} />,
      },
      {
        key: 'CumulativeGPA',
        label: t('students.gpa'),
        sortable: true,
        sortKey: 'cumulativeGpa',
        render: (row) => (row.CumulativeGPA != null ? Number(row.CumulativeGPA).toFixed(2) : '—'),
      },
      {
        key: 'EnrollmentDate',
        label: t('students.enrolled'),
        sortable: true,
        sortKey: 'enrollmentDate',
        render: (row) =>
          row.EnrollmentDate ? new Date(row.EnrollmentDate).toLocaleDateString() : '—',
      },
    ],
    [t],
  );

  const actions = [
    { icon: <Eye size={16} />, label: t('students.view'), onClick: (row) => navigate(`/students/${row.StudentId}`) },
    { icon: <Pencil size={16} />, label: t('students.edit'), onClick: (row) => { setEditStudent(row); setFormOpen(true); } },
    {
      icon: <RefreshCw size={16} />,
      label: t('students.changeStatus'),
      onClick: (row) => navigate(`/students/${row.StudentId}?tab=timeline&action=status`),
    },
    { icon: <Ban size={16} />, label: t('students.placeHold'), onClick: (row) => setHoldStudent(row) },
    { icon: <IdCard size={16} />, label: t('students.idCard'), onClick: (row) => setIdCardStudent(row) },
  ];

  function updateFilter(key, value) {
    setPage(1);
    setFilters((f) => ({ ...f, [key]: value }));
  }

  function toggleStatus(value) {
    setPage(1);
    setFilters((f) => ({
      ...f,
      status: f.status.includes(value)
        ? f.status.filter((s) => s !== value)
        : [...f.status, value],
    }));
  }

  async function exportRows(exportAll) {
    let exportData = selected.length ? selected : rows;
    if (exportAll && !selected.length) {
      const res = await api.get('/students', {
        params: { ...queryParams, page: 1, size: Math.max(total, 1) },
        paramsSerializer: { indexes: null },
      });
      exportData = res.data.data ?? [];
    }
    return exportData.map((r) => ({
      [t('students.studentNo')]: r.StudentNumber,
      [t('students.fullName')]: r.FullName,
      [t('students.program')]: r.ProgramName,
      [t('students.batch')]: r.BatchName,
      [t('students.campus')]: r.CampusName,
      [t('common.statusColumn')]: r.CurrentStatus,
      [t('students.gpa')]: r.CumulativeGPA,
      [t('students.enrolled')]: r.EnrollmentDate ? new Date(r.EnrollmentDate).toLocaleDateString() : '',
    }));
  }

  async function exportExcel() {
    const flat = await exportRows(true);
    const ws = XLSX.utils.json_to_sheet(flat);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, t('students.title'));
    XLSX.writeFile(wb, `students-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  async function exportPdf() {
    const flat = await exportRows(true);
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.text(t('students.studentRegisterTitle'), 14, 14);
    autoTable(doc, {
      startY: 20,
      head: [Object.keys(flat[0] ?? { Info: 'No data' })],
      body: flat.map((r) => Object.values(r)),
      styles: { fontSize: 8 },
    });
    doc.save(`students-${new Date().toISOString().slice(0, 10)}.pdf`);
  }

  if (isError) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {t('students.failedToLoad')}: {error?.message ?? t('students.unknownError')}
        <button className="btn btn-sm btn-outline-danger ms-3" onClick={() => refetch()}>
          {t('students.retry')}
        </button>
      </div>
    );
  }

  return (
    <div className="p-3">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h1 className="h4 mb-0">{t('students.title')}</h1>
        <div className="d-flex gap-2">
          <button className="btn btn-outline-secondary" onClick={exportExcel}>
            <FileSpreadsheet size={16} className="me-1" /> {t('students.excel')}
          </button>
          <button className="btn btn-outline-secondary" onClick={exportPdf}>
            <FileText size={16} className="me-1" /> {t('students.pdf')}
          </button>
          <button
            className="btn btn-primary"
            onClick={() => { setEditStudent(null); setFormOpen(true); }}
          >
            <Plus size={16} className="me-1" /> {t('students.newStudent')}
          </button>
        </div>
      </div>

      <FilterBar>
        <input
          type="search"
          className="form-control"
          style={{ maxWidth: 280 }}
          placeholder={t('students.searchPlaceholder')}
          value={filters.search}
          onChange={(e) => updateFilter('search', e.target.value)}
        />
        <div className="dropdown">
          <button className="btn btn-outline-secondary dropdown-toggle" data-bs-toggle="dropdown">
            {t('common.statusColumn')} {filters.status.length ? `(${filters.status.length})` : ''}
          </button>
          <ul className="dropdown-menu p-2" style={{ minWidth: 200 }}>
            {STATUS_OPTIONS.map((s) => (
              <li key={s}>
                <label className="dropdown-item d-flex align-items-center gap-2">
                  <input
                    type="checkbox"
                    className="form-check-input m-0"
                    checked={filters.status.includes(s)}
                    onChange={() => toggleStatus(s)}
                  />
                  {t(`common.status.${s}`)}
                </label>
              </li>
            ))}
          </ul>
        </div>
        <select
          className="form-select"
          style={{ maxWidth: 180 }}
          value={filters.campusId}
          onChange={(e) => updateFilter('campusId', e.target.value)}
        >
          <option value="">{t('students.allCampuses')}</option>
          {campuses.map((c) => <option key={c.CampusId} value={c.CampusId}>{c.CampusName}</option>)}
        </select>
        <select
          className="form-select"
          style={{ maxWidth: 200 }}
          value={filters.programId}
          onChange={(e) => { updateFilter('programId', e.target.value); updateFilter('batchId', ''); }}
        >
          <option value="">{t('students.allPrograms')}</option>
          {programs.map((p) => <option key={p.ProgramId} value={p.ProgramId}>{p.ProgramCode} — {p.ProgramName}</option>)}
        </select>
        <select
          className="form-select"
          style={{ maxWidth: 180 }}
          value={filters.batchId}
          onChange={(e) => updateFilter('batchId', e.target.value)}
          disabled={!filters.programId}
        >
          <option value="">{filters.programId ? t('students.allBatches') : t('students.selectProgramFirst')}</option>
          {batches.map((b) => <option key={b.BatchId} value={b.BatchId}>{b.BatchName}</option>)}
        </select>
      </FilterBar>

      <DataTable
        columns={columns}
        rows={rows}
        loading={isLoading}
        total={total}
        page={page}
        size={size}
        sort={sort}
        rowKey="StudentId"
        selectable
        onSelectionChange={setSelected}
        onPageChange={setPage}
        onSizeChange={setSize}
        onSortChange={setSort}
        actions={actions}
      />

      {formOpen && (
        <StudentFormModal
          student={editStudent}
          onClose={() => setFormOpen(false)}
          onSaved={() => { setFormOpen(false); refetch(); }}
        />
      )}

      {holdStudent && (
        <StudentHoldModal
          studentId={holdStudent.StudentId}
          onClose={() => setHoldStudent(null)}
          onSaved={() => { setHoldStudent(null); refetch(); }}
        />
      )}

      {idCardStudent && (
        <StudentIdCardModal student={idCardStudent} onClose={() => setIdCardStudent(null)} />
      )}
    </div>
  );
}
