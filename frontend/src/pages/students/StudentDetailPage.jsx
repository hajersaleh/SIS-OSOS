/**
 * StudentDetailPage
 * ----------------------------------------------------------------------------
 * Full profile view for a single student, reached from the Student Directory's
 * row-actions ("View" / "Change Status"). Tabs: Profile, Timeline (status),
 * Enrollments, Holds. `?tab=` selects a tab; `?action=status` (used by the
 * "Change Status" row action) auto-opens the status-change form on load.
 */
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { ArrowLeft, Pencil, Plus, Undo2, IdCard } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import { RESOURCES } from '../../config/permissions.js';
import StatusBadge from '../../components/common/StatusBadge';
import StudentFormModal from './StudentFormModal';
import StudentHoldModal from './StudentHoldModal';
import StudentIdCardModal from './StudentIdCardModal';

const TABS = ['profile', 'timeline', 'enrollments', 'holds'];

function Field({ label, value }) {
  return (
    <div className="col-md-4 col-sm-6 mb-3">
      <div className="text-muted small">{label}</div>
      <div className="fw-medium">{value ?? '—'}</div>
    </div>
  );
}

function fmtDate(d) {
  return d ? new Date(d).toLocaleDateString() : '—';
}

export default function StudentDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const api = useApi();
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();

  const initialTab = TABS.includes(searchParams.get('tab')) ? searchParams.get('tab') : 'profile';
  const [tab, setTab] = useState(initialTab);
  const [editOpen, setEditOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [idCardOpen, setIdCardOpen] = useState(false);
  const [statusFormOpen, setStatusFormOpen] = useState(searchParams.get('action') === 'status');
  const [newStatus, setNewStatus] = useState('');
  const [statusReason, setStatusReason] = useState('');

  const canUpdate = hasPermission(RESOURCES.STUDENTS, 'UPDATE');

  const { data: student, isLoading, isError } = useQuery({
    queryKey: ['student', id],
    queryFn: async () => (await api.get(`/students/${id}`)).data?.data,
  });

  const { data: enrollments = [] } = useQuery({
    queryKey: ['student-enrollments', id],
    queryFn: async () => (await api.get(`/students/${id}/enrollments`)).data?.data ?? [],
    enabled: tab === 'enrollments',
  });

  const { data: holds = [] } = useQuery({
    queryKey: ['student-holds', id],
    queryFn: async () => (await api.get(`/students/${id}/holds`)).data?.data ?? [],
    enabled: tab === 'holds',
  });

  useEffect(() => {
    // Keep the URL's ?tab= in sync so a bookmarked/shared link lands on the right tab.
    const next = new URLSearchParams(searchParams);
    if (tab === 'profile') next.delete('tab');
    else next.set('tab', tab);
    next.delete('action');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const statusMutation = useMutation({
    mutationFn: async () =>
      (await api.put(`/students/${id}/status`, { newStatus, reason: statusReason || undefined })).data,
    onSuccess: () => {
      Swal.fire({ icon: 'success', title: t('students.statusChanged'), timer: 1800, showConfirmButton: false });
      setStatusFormOpen(false);
      setNewStatus('');
      setStatusReason('');
      queryClient.invalidateQueries({ queryKey: ['student', id] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
    },
    onError: (err) => {
      Swal.fire({
        icon: 'error',
        title: t('students.statusChangeFailed'),
        text: err?.response?.data?.error?.message ?? err.message,
      });
    },
  });

  const releaseMutation = useMutation({
    mutationFn: async (holdId) => (await api.put(`/students/${id}/holds/${holdId}/release`)).data,
    onSuccess: () => {
      Swal.fire({ icon: 'success', title: t('students.holdReleased'), timer: 1600, showConfirmButton: false });
      queryClient.invalidateQueries({ queryKey: ['student-holds', id] });
    },
    onError: (err) => {
      Swal.fire({ icon: 'error', title: t('students.holdReleaseFailed'), text: err?.response?.data?.error?.message ?? err.message });
    },
  });

  const confirmReleaseHold = async (holdId) => {
    const confirmed = await Swal.fire({
      icon: 'warning',
      title: t('students.releaseConfirmTitle'),
      text: t('students.releaseConfirmText'),
      showCancelButton: true,
      confirmButtonText: t('students.release'),
      confirmButtonColor: '#dc3545',
    });
    if (!confirmed.isConfirmed) return;
    releaseMutation.mutate(holdId);
  };

  const statusOptions = useMemo(
    () => ['Active', 'OnLeave', 'Suspended', 'Withdrawn', 'Dismissed', 'GraduationPending', 'Graduated', 'Alumni'],
    [],
  );

  if (isLoading) {
    return <div className="container-fluid py-3 text-muted text-center py-5">{t('common.loading')}</div>;
  }
  if (isError || !student) {
    return (
      <div className="container-fluid py-3">
        <Link to="/students" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 mb-3">
          <ArrowLeft size={14} /> {t('students.backToDirectory')}
        </Link>
        <div className="alert alert-danger">{t('students.studentNotFound')}</div>
      </div>
    );
  }

  return (
    <div className="container-fluid py-3">
      <Link to="/students" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 mb-3">
        <ArrowLeft size={14} /> {t('students.backToDirectory')}
      </Link>

      <div className="d-flex flex-wrap justify-content-between align-items-start mb-3 gap-2">
        <div className="d-flex align-items-center gap-3">
          <div
            className="rounded-circle overflow-hidden bg-light d-flex align-items-center justify-content-center flex-shrink-0"
            style={{ width: 64, height: 64, border: '1px solid var(--bs-border-color)' }}
          >
            {student.Photo ? (
              <img src={student.Photo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <span className="fw-bold text-muted fs-5">
                {(student.FirstName?.[0] ?? '') + (student.LastName?.[0] ?? '')}
              </span>
            )}
          </div>
          <div>
            <h4 className="mb-1">{student.FullName}</h4>
            <div className="text-muted d-flex align-items-center gap-2 flex-wrap">
              <span>{student.StudentNumber}</span>
              <StatusBadge status={student.CurrentStatus} />
              <span>{student.ProgramName}</span>
              {student.CampusName && <span>• {student.CampusName}</span>}
            </div>
          </div>
        </div>
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-outline-secondary btn-sm d-flex align-items-center gap-1" onClick={() => setIdCardOpen(true)}>
            <IdCard size={14} /> {t('students.idCard')}
          </button>
          {canUpdate && (
            <button type="button" className="btn btn-primary btn-sm d-flex align-items-center gap-1" onClick={() => setEditOpen(true)}>
              <Pencil size={14} /> {t('students.edit')}
            </button>
          )}
        </div>
      </div>

      <ul className="nav nav-tabs mb-4">
        {TABS.map((tabName) => (
          <li className="nav-item" key={tabName}>
            <button type="button" className={`nav-link ${tab === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>
              {t(`students.tabs.${tabName}`)}
            </button>
          </li>
        ))}
      </ul>

      {tab === 'profile' && (
        <div>
          <h6 className="text-uppercase text-muted small fw-bold mb-2">{t('students.personalInfo')}</h6>
          <div className="row">
            <Field label={t('students.firstNameEn')} value={student.FirstName} />
            <Field label={t('students.lastNameEn')} value={student.LastName} />
            <Field label={t('students.dateOfBirth')} value={fmtDate(student.DateOfBirth)} />
            <Field label={t('students.gender')} value={student.Gender ? t(`students.${student.Gender.toLowerCase()}`) : null} />
            <Field label={t('students.nationalId')} value={student.NationalId} />
            <Field label={t('students.passportNumber')} value={student.PassportNumber} />
          </div>

          <h6 className="text-uppercase text-muted small fw-bold mt-4 mb-2">{t('students.academicPlacement')}</h6>
          <div className="row">
            <Field label={t('students.program')} value={student.ProgramName} />
            <Field label={t('students.major')} value={student.MajorName} />
            <Field label={t('students.batch')} value={student.BatchCode} />
            <Field label={t('students.campus')} value={student.CampusName} />
            <Field label={t('students.enrolled')} value={fmtDate(student.EnrollmentDate)} />
            <Field label={t('students.expectedGraduationYear')} value={student.ExpectedGraduationYear} />
            <Field label={t('students.gpa')} value={student.CumulativeGPA != null ? Number(student.CumulativeGPA).toFixed(2) : null} />
          </div>

          <h6 className="text-uppercase text-muted small fw-bold mt-4 mb-2">{t('students.contact')}</h6>
          <div className="row">
            <Field label={t('students.institutionalEmail')} value={student.Email} />
            <Field label={t('students.personalEmail')} value={student.PersonalEmail} />
            <Field label={t('students.phone')} value={student.Phone} />
          </div>
        </div>
      )}

      {tab === 'timeline' && (
        <div>
          <div className="card shadow-sm mb-3" style={{ maxWidth: 480 }}>
            <div className="card-body d-flex justify-content-between align-items-center">
              <div>
                <div className="text-muted small">{t('students.currentStatus')}</div>
                <StatusBadge status={student.CurrentStatus} />
              </div>
              {canUpdate && !statusFormOpen && (
                <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setStatusFormOpen(true)}>
                  {t('students.changeStatus')}
                </button>
              )}
            </div>
          </div>

          {statusFormOpen && (
            <div className="card shadow-sm" style={{ maxWidth: 480 }}>
              <div className="card-body">
                <div className="mb-3">
                  <label className="form-label">{t('students.newStatus')}</label>
                  <select className="form-select" value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
                    <option value="">{t('common.selectDash')}</option>
                    {statusOptions
                      .filter((s) => s !== student.CurrentStatus)
                      .map((s) => (
                        <option key={s} value={s}>{t(`common.status.${s}`, s)}</option>
                      ))}
                  </select>
                </div>
                <div className="mb-3">
                  <label className="form-label">{t('students.statusReason')}</label>
                  <textarea className="form-control" rows={2} value={statusReason} onChange={(e) => setStatusReason(e.target.value)} />
                </div>
                <div className="d-flex justify-content-end gap-2">
                  <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setStatusFormOpen(false)}>
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!newStatus || statusMutation.isPending}
                    onClick={() => statusMutation.mutate()}
                  >
                    {statusMutation.isPending ? `${t('students.saving')}…` : t('students.changeStatus')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'enrollments' && (
        <div className="card shadow-sm">
          <div className="table-responsive">
            <table className="table table-sm table-hover align-middle mb-0">
              <thead className="sis-datatable-head">
                <tr>
                  <th>{t('students.course')}</th>
                  <th>{t('students.section')}</th>
                  <th>{t('students.semester')}</th>
                  <th>{t('common.statusColumn')}</th>
                  <th>{t('students.grade')}</th>
                </tr>
              </thead>
              <tbody>
                {enrollments.map((e) => (
                  <tr key={e.EnrollmentId}>
                    <td>{e.CourseCode ? `${e.CourseCode} — ${e.CourseName}` : '—'}</td>
                    <td>{e.SectionCode ?? '—'}</td>
                    <td>{e.SemesterName ?? '—'}</td>
                    <td><StatusBadge status={e.Status} /></td>
                    <td>{e.FinalGrade ?? '—'}</td>
                  </tr>
                ))}
                {enrollments.length === 0 && (
                  <tr><td colSpan={5} className="text-muted text-center py-3">{t('students.noEnrollments')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'holds' && (
        <div>
          <div className="d-flex justify-content-end mb-2">
            {canUpdate && (
              <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => setHoldOpen(true)}>
                <Plus size={14} /> {t('students.placeHold')}
              </button>
            )}
          </div>
          <div className="card shadow-sm">
            <div className="table-responsive">
              <table className="table table-sm table-hover align-middle mb-0">
                <thead className="sis-datatable-head">
                  <tr>
                    <th>{t('students.holdType')}</th>
                    <th>{t('common.description')}</th>
                    <th>{t('students.placed')}</th>
                    <th>{t('students.released')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {holds.map((h) => (
                    <tr key={h.HoldId}>
                      <td>{t(`students.holdTypes.${h.HoldType}`, h.HoldType)}</td>
                      <td>{h.HoldDescription ?? '—'}</td>
                      <td>{fmtDate(h.PlacedDate)}</td>
                      <td>{h.ReleasedDate ? fmtDate(h.ReleasedDate) : <StatusBadge status="Active" />}</td>
                      <td className="text-end">
                        {!h.ReleasedDate && canUpdate && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                            onClick={() => confirmReleaseHold(h.HoldId)}
                            disabled={releaseMutation.isPending}
                          >
                            <Undo2 size={12} /> {t('students.release')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {holds.length === 0 && (
                    <tr><td colSpan={5} className="text-muted text-center py-3">{t('students.noHolds')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {editOpen && (
        <StudentFormModal
          student={student}
          onClose={() => setEditOpen(false)}
          onSaved={() => {
            setEditOpen(false);
            queryClient.invalidateQueries({ queryKey: ['student', id] });
          }}
        />
      )}
      {holdOpen && (
        <StudentHoldModal
          studentId={id}
          onClose={() => setHoldOpen(false)}
          onSaved={() => {
            setHoldOpen(false);
            queryClient.invalidateQueries({ queryKey: ['student-holds', id] });
          }}
        />
      )}
      {idCardOpen && <StudentIdCardModal student={student} onClose={() => setIdCardOpen(false)} />}
    </div>
  );
}
