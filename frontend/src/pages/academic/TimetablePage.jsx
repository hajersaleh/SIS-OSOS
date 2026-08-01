import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { CalendarDays, CheckCircle2, Users, UserPlus, Trash2, TrendingUp, Lock, Unlock, Wand2 } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useTermContext from '../../hooks/useTermContext';
import WeeklyTimetableGrid from '../../components/academic/WeeklyTimetableGrid';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import { formatSlotSummary } from '../../utils/timetable';

function errText(err, t) {
  const details = Array.isArray(err?.details) ? err.details.map((d) => d.message).filter(Boolean) : [];
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

/* --------------------------- Manage Lecturers modal -------------------------- */
// Wired into the master timetable's section list (there is no separate
// section-editor screen inside the Timetable module — Manage Offerings owns
// section creation; this modal owns the lecturer<->section assignment slice
// added for WP-3.3, section by section).
function LecturerModal({ section, canApproveOverload, onClose }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [staffId, setStaffId] = useState('');

  const { data: detail, isLoading } = useQuery({
    queryKey: ['timetable-section-lecturers', section.SectionId],
    queryFn: async () => (await api.get(`/timetable/sections/${section.SectionId}/slots`)).data?.data,
  });
  const { data: staffOptions = [] } = useQuery({
    queryKey: ['staff-lecturers-lite'],
    queryFn: async () => (await api.get('/masters/staff', { params: { isLecturer: true, size: 200 } })).data?.data ?? [],
  });

  const lecturers = detail?.lecturers ?? [];
  const assignedIds = new Set(lecturers.map((l) => l.StaffId));
  const available = staffOptions.filter((s) => !assignedIds.has(s.StaffId));

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['timetable-section-lecturers', section.SectionId] });
    queryClient.invalidateQueries({ queryKey: ['timetable-load-report'] });
  };

  const assign = useMutation({
    mutationFn: async (approveOverload) =>
      (await api.post(`/timetable/sections/${section.SectionId}/lecturers`, {
        staffId: Number(staffId),
        ...(approveOverload ? { approveOverload: true } : {}),
      })).data?.data,
    onSuccess: () => {
      invalidate();
      setStaffId('');
      Swal.fire({ icon: 'success', title: t('academic.timetable.lecturerAssigned'), timer: 1500, showConfirmButton: false });
    },
    onError: async (err) => {
      if (err?.details?.type === 'TEACHING_LOAD_OVERLOAD' && canApproveOverload) {
        const confirm = await Swal.fire({
          icon: 'warning',
          title: t('academic.timetable.overloadCapTitle'),
          text: errText(err, t),
          showCancelButton: true,
          confirmButtonText: t('academic.timetable.approveOverload'),
          confirmButtonColor: '#dc3545',
        });
        if (confirm.isConfirmed) assign.mutate(true);
        return;
      }
      Swal.fire({ icon: 'error', title: t('academic.timetable.assignFailed'), text: errText(err, t) });
    },
  });

  const remove = useMutation({
    mutationFn: async (targetStaffId) =>
      (await api.delete(`/timetable/sections/${section.SectionId}/lecturers/${targetStaffId}`)).data?.data,
    onSuccess: () => invalidate(),
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.timetable.removeFailed'), text: errText(err, t) }),
  });

  return (
    <Modal title={t('academic.timetable.manageLecturers', { course: section.CourseCode, section: section.SectionCode })} onClose={onClose}>
      {isLoading ? (
        <div className="text-center text-muted py-3">{t('common.loading')}</div>
      ) : (
        <>
          <ul className="list-group mb-3">
            {lecturers.length === 0 && (
              <li className="list-group-item text-muted small">{t('academic.timetable.noLecturersAssigned')}</li>
            )}
            {lecturers.map((l) => (
              <li key={l.StaffId} className="list-group-item d-flex align-items-center justify-content-between">
                <div>
                  <span className="fw-semibold">{l.FullName}</span>{' '}
                  <span className="badge text-bg-light border">{l.Role}</span>
                  <div className="small text-muted">{l.StaffNumber}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-icon text-danger"
                  title={t('academic.timetable.removeLecturer')}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(l.StaffId)}
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>

          <form className="d-flex gap-2" onSubmit={(e) => { e.preventDefault(); if (staffId) assign.mutate(false); }}>
            <select className="form-select form-select-sm" value={staffId} onChange={(e) => setStaffId(e.target.value)} required>
              <option value="">{t('academic.timetable.selectLecturer')}</option>
              {available.map((s) => (
                <option key={s.StaffId} value={s.StaffId}>{s.FullName} ({s.StaffNumber})</option>
              ))}
            </select>
            <button type="submit" className="btn btn-sm btn-primary d-flex align-items-center gap-1" disabled={!staffId || assign.isPending}>
              <UserPlus size={14} /> {t('academic.timetable.assign')}
            </button>
          </form>
        </>
      )}
    </Modal>
  );
}

/* ---------------------------- Teaching Load tab ------------------------------ */
function TeachingLoadTab({ semesterId }) {
  const { t } = useTranslation();
  const api = useApi();

  const { data, isLoading } = useQuery({
    queryKey: ['timetable-load-report', semesterId],
    queryFn: async () => (await api.get('/timetable/load-report', { params: { semesterId } })).data?.data,
    enabled: Boolean(semesterId),
  });

  const rows = data?.rows ?? [];

  return (
    <div>
      <div className="d-flex flex-wrap gap-3 mb-3 small text-muted">
        <span>{t('academic.timetable.standardLoad', { count: data?.standardCredits ?? 15 })}</span>
        <span>{t('academic.timetable.overloadCap', { count: data?.maxOverloadCredits ?? 21 })}</span>
      </div>
      <div className="card shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead className="sis-datatable-head">
              <tr>
                <th>{t('academic.timetable.lecturer')}</th>
                <th>{t('academic.timetable.sections')}</th>
                <th>{t('academic.timetable.assignedCredits')}</th>
                <th>{t('academic.timetable.standard')}</th>
                <th>{t('academic.timetable.cap')}</th>
                <th>{t('common.statusColumn')}</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={6} className="text-center text-muted py-4">{t('common.loading')}</td></tr>}
              {!isLoading && rows.length === 0 && (
                <tr><td colSpan={6} className="text-center text-muted py-4">{t('academic.timetable.noLoadData')}</td></tr>
              )}
              {rows.map((row) => (
                <tr key={row.StaffId}>
                  <td><strong>{row.FullName}</strong><div className="small text-muted">{row.StaffNumber}</div></td>
                  <td>{row.TotalSections}</td>
                  <td className={row.Status === 'Overload' ? 'text-danger fw-semibold' : undefined}>{row.TotalCreditHours}</td>
                  <td className="text-muted">{data?.standardCredits ?? 15}</td>
                  <td className="text-muted">{data?.maxOverloadCredits ?? 21}</td>
                  <td><StatusBadge status={row.Status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ------------------------- Demand Forecast tab (PRD 7 §4) -------------------- */
// expected = cohort-on-plan (mandatory study-plan courses, matched by the
// student's computed next-term number) + repeaters (failed/withdrawn last
// attempts) + historical elective uptake (fallback average past enrollment
// for courses with no mandatory-cohort tie). See preregistration.repository.js.
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function DemandForecastTab({ semesterId, canManageWindow }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [openDate, setOpenDate] = useState('');
  const [closeDate, setCloseDate] = useState('');

  const { data: window_ } = useQuery({
    queryKey: ['prereg-window', semesterId],
    queryFn: async () => (await api.get(`/preregistration/window/${semesterId}`)).data?.data,
    enabled: Boolean(semesterId),
  });

  useEffect(() => {
    setOpenDate(toLocalInput(window_?.PreRegistrationOpenDate));
    setCloseDate(toLocalInput(window_?.PreRegistrationCloseDate));
  }, [window_?.PreRegistrationOpenDate, window_?.PreRegistrationCloseDate]);

  const { data: forecast = [], isLoading } = useQuery({
    queryKey: ['prereg-forecast', semesterId],
    queryFn: async () => (await api.get('/preregistration/forecast', { params: { semesterId } })).data?.data ?? [],
    enabled: Boolean(semesterId) && canManageWindow,
  });

  const saveWindow = useMutation({
    mutationFn: async () =>
      (await api.put(`/preregistration/window/${semesterId}`, {
        openDate: openDate || null,
        closeDate: closeDate || null,
      })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['prereg-window', semesterId] });
      Swal.fire({ icon: 'success', title: t('academic.timetable.forecast.windowSaved'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.timetable.forecast.couldNotSaveWindow'), text: errText(err, t) }),
  });

  const closeWindow = useMutation({
    mutationFn: async () => (await api.put(`/preregistration/window/${semesterId}`, { openDate: null, closeDate: null })).data?.data,
    onSuccess: () => {
      setOpenDate('');
      setCloseDate('');
      queryClient.invalidateQueries({ queryKey: ['prereg-window', semesterId] });
    },
  });

  return (
    <div>
      <div className="card mb-3">
        <div className="card-body d-flex flex-wrap align-items-end gap-3">
          <div>
            <label className="form-label small mb-1">{t('academic.timetable.forecast.windowOpens')}</label>
            <input type="datetime-local" className="form-control form-control-sm" value={openDate} onChange={(e) => setOpenDate(e.target.value)} />
          </div>
          <div>
            <label className="form-label small mb-1">{t('academic.timetable.forecast.windowCloses')}</label>
            <input type="datetime-local" className="form-control form-control-sm" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />
          </div>
          <button type="button" className="btn btn-sm btn-primary" disabled={saveWindow.isPending} onClick={() => saveWindow.mutate()}>
            <Unlock size={14} className="me-1" /> {t('academic.timetable.forecast.saveWindow')}
          </button>
          {window_?.IsOpen && (
            <button type="button" className="btn btn-sm btn-outline-danger" disabled={closeWindow.isPending} onClick={() => closeWindow.mutate()}>
              <Lock size={14} className="me-1" /> {t('academic.timetable.forecast.closeNow')}
            </button>
          )}
          <span className={`badge ${window_?.IsOpen ? 'text-bg-success' : 'text-bg-secondary'}`}>
            {window_?.IsOpen ? t('academic.timetable.forecast.open') : t('academic.timetable.forecast.closed')}
          </span>
        </div>
      </div>

      <div className="card shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead className="sis-datatable-head">
              <tr>
                <th>{t('academic.registration.course')}</th>
                <th className="text-end">{t('academic.timetable.forecast.cohortOnPlan')}</th>
                <th className="text-end">{t('academic.timetable.forecast.repeaters')}</th>
                <th className="text-end">{t('academic.timetable.forecast.electiveAvg')}</th>
                <th className="text-end">{t('academic.timetable.forecast.expectedDemand')}</th>
                <th className="text-end">{t('academic.timetable.forecast.plannedCapacity')}</th>
                <th>{t('common.statusColumn')}</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={7} className="text-center text-muted py-4">{t('common.loading')}</td></tr>}
              {!isLoading && forecast.length === 0 && (
                <tr><td colSpan={7} className="text-center text-muted py-4">{t('academic.timetable.forecast.noData')}</td></tr>
              )}
              {forecast.map((row) => {
                const capacity = row.PlannedCapacity ?? null;
                const shortfall = capacity != null && row.ExpectedDemand > capacity;
                const surplus = capacity != null && row.ExpectedDemand < capacity * 0.5;
                return (
                  <tr key={row.CourseId}>
                    <td>{row.CourseCode} — {row.CourseName}</td>
                    <td className="text-end">{row.CohortOnPlan}</td>
                    <td className="text-end">{row.Repeaters}</td>
                    <td className="text-end">{row.ElectiveHistoricalAvg}</td>
                    <td className="text-end fw-semibold">{row.ExpectedDemand}</td>
                    <td className="text-end text-muted">{capacity ?? t('academic.timetable.forecast.notOffered')}</td>
                    <td>
                      {capacity == null ? (
                        <span className="badge text-bg-light border">{t('academic.timetable.forecast.notOffered')}</span>
                      ) : shortfall ? (
                        <span className="badge text-bg-danger">{t('academic.timetable.forecast.shortfall')}</span>
                      ) : surplus ? (
                        <span className="badge text-bg-warning">{t('academic.timetable.forecast.surplus')}</span>
                      ) : (
                        <span className="badge text-bg-success">{t('academic.timetable.forecast.balanced')}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/**
 * Weekly grid view of the timetable. Students see only their own enrolled
 * schedule ("My Timetable"); staff see the full section catalog for the
 * selected semester/campus ("Master Timetable"). Both reuse the packed
 * SlotSummary the backend returns from /registration/catalog and
 * /registration/schedule (see utils/timetable.js).
 */
export default function TimetablePage() {
  const { t } = useTranslation();
  const api = useApi();
  const { user, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const isStudent = user?.userType === 'Student';
  const canPublish = hasPermission('TIMETABLE', 'APPROVE');
  const canManageLecturers = hasPermission('TIMETABLE', 'UPDATE');
  const canManagePreReg = hasPermission('PRE_REGISTRATION', 'APPROVE');
  const { semesterId, setSemesterId, campusId, setCampusId, semesters, campuses } = useTermContext();
  const [view, setView] = useState(isStudent ? 'mine' : 'master');
  const [lecturerSection, setLecturerSection] = useState(null); // catalog row

  const { data: versions = [] } = useQuery({
    queryKey: ['timetable-versions', semesterId],
    queryFn: async () => (await api.get('/timetable/versions', { params: { semesterId } })).data?.data ?? [],
    enabled: Boolean(semesterId) && view === 'master',
  });
  const currentVersion = versions.find((v) => v.IsCurrent) ?? versions[0];

  const publish = useMutation({
    mutationFn: async () => (await api.post(`/timetable/versions/${currentVersion.VersionId}/publish`)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['timetable-versions', semesterId] });
      Swal.fire({ icon: 'success', title: t('academic.timetable.timetablePublished'), text: t('academic.timetable.timetablePublishedText'), timer: 1800, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.timetable.couldNotPublish'), text: errText(err, t) }),
  });

  const autoPlace = useMutation({
    mutationFn: async (sectionId) => (await api.post(`/timetable/sections/${sectionId}/auto-place`)).data?.data,
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['timetable-catalog'] });
      if (result.placed) {
        const dayNames = result.days.map((d) => t(`common.days.${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d - 1]}`)).join('/');
        Swal.fire({
          icon: 'success',
          title: t('academic.timetable.autoPlaced'),
          text: t('academic.timetable.autoPlacedText', {
            days: dayNames, start: result.startTime, end: result.endTime,
            room: result.room?.RoomCode ?? t('academic.timetable.online'),
          }),
          timer: 2500, showConfirmButton: false,
        });
      } else {
        Swal.fire({ icon: 'warning', title: t('academic.timetable.autoPlaceFailed'), text: result.reason });
      }
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.timetable.autoPlaceFailed'), text: errText(err, t) }),
  });

  const { data: catalog = [], isLoading: catalogLoading } = useQuery({
    queryKey: ['timetable-catalog', semesterId, campusId],
    queryFn: async () =>
      (
        await api.get('/registration/catalog', {
          params: { semesterId, ...(campusId ? { campusId } : {}), size: 200 },
        })
      ).data?.data ?? [],
    enabled: Boolean(semesterId) && view === 'master',
  });

  const { data: schedule = [], isLoading: scheduleLoading } = useQuery({
    queryKey: ['timetable-schedule', semesterId],
    queryFn: async () =>
      (await api.get('/registration/schedule', { params: { semesterId } })).data?.data?.enrollments ?? [],
    enabled: Boolean(semesterId) && view === 'mine',
  });

  const entries =
    view === 'mine'
      ? schedule
          .filter((e) => e.Status === 'Enrolled')
          .map((e) => ({
            key: `enr-${e.EnrollmentId}`,
            label: e.CourseCode,
            sub: e.CourseName,
            slotSummary: e.SlotSummary,
          }))
      : catalog.map((s) => ({
          key: `sec-${s.SectionId}`,
          label: `${s.CourseCode} ${s.SectionCode}`,
          sub: s.CourseName,
          slotSummary: s.SlotSummary,
        }));

  const loading = view === 'mine' ? scheduleLoading : catalogLoading;

  return (
    <div>
      <div className="d-flex align-items-center justify-content-between mb-3 flex-wrap gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <CalendarDays size={22} /> {t('academic.timetable.title')}
        </h4>

        {isStudent ? null : (
          <div className="d-flex align-items-center gap-2 flex-wrap">
            {view === 'master' && currentVersion && (
              <>
                <span className={`badge ${currentVersion.IsPublished ? 'text-bg-success' : 'text-bg-secondary'}`}>
                  {currentVersion.IsPublished ? t('academic.timetable.published') : t('academic.timetable.draft')}
                </span>
                {canPublish && !currentVersion.IsPublished && (
                  <button
                    type="button"
                    className="btn btn-sm btn-success d-flex align-items-center gap-1"
                    disabled={publish.isPending}
                    onClick={() => publish.mutate()}
                  >
                    <CheckCircle2 size={14} /> {t('academic.timetable.publishTimetable')}
                  </button>
                )}
              </>
            )}
            <div className="btn-group" role="group" aria-label="Timetable view">
              <button
                type="button"
                className={`btn btn-sm ${view === 'master' ? 'btn-primary' : 'btn-outline-primary'}`}
                onClick={() => setView('master')}
              >
                {t('academic.timetable.masterTimetable')}
              </button>
              <button
                type="button"
                className={`btn btn-sm ${view === 'mine' ? 'btn-primary' : 'btn-outline-primary'}`}
                onClick={() => setView('mine')}
              >
                {t('academic.timetable.myTimetable')}
              </button>
              <button
                type="button"
                className={`btn btn-sm d-flex align-items-center gap-1 ${view === 'load' ? 'btn-primary' : 'btn-outline-primary'}`}
                onClick={() => setView('load')}
              >
                <Users size={14} /> {t('academic.timetable.teachingLoad')}
              </button>
              {canManagePreReg && (
                <button
                  type="button"
                  className={`btn btn-sm d-flex align-items-center gap-1 ${view === 'forecast' ? 'btn-primary' : 'btn-outline-primary'}`}
                  onClick={() => setView('forecast')}
                >
                  <TrendingUp size={14} /> {t('academic.timetable.forecast.tabLabel')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="card mb-3">
        <div className="card-body d-flex flex-wrap gap-3 align-items-end">
          <div>
            <label className="form-label small mb-1">{t('academic.timetable.semester')}</label>
            <select
              className="form-select form-select-sm"
              style={{ minWidth: 180 }}
              value={semesterId}
              onChange={(e) => setSemesterId(e.target.value)}
            >
              {semesters.map((s) => (
                <option key={s.SemesterId} value={s.SemesterId}>
                  {s.SemesterName}
                </option>
              ))}
            </select>
          </div>
          {view === 'master' && (
            <div>
              <label className="form-label small mb-1">{t('academic.timetable.campus')}</label>
              <select
                className="form-select form-select-sm"
                style={{ minWidth: 160 }}
                value={campusId}
                onChange={(e) => setCampusId(e.target.value)}
              >
                <option value="">{t('academic.timetable.allCampuses')}</option>
                {campuses.map((c) => (
                  <option key={c.CampusId} value={c.CampusId}>
                    {c.CampusName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {view === 'load' ? (
        <TeachingLoadTab semesterId={semesterId} />
      ) : view === 'forecast' ? (
        <DemandForecastTab semesterId={semesterId} canManageWindow={canManagePreReg} />
      ) : (
        <>
          {loading ? (
            <div className="text-center py-5 text-body-secondary">{t('academic.timetable.loadingTimetable')}</div>
          ) : entries.length === 0 ? (
            <div className="text-center py-5 text-body-secondary">
              {view === 'mine' ? t('academic.timetable.noEnrolledCourses') : t('academic.timetable.noSectionsFound')}
            </div>
          ) : (
            <WeeklyTimetableGrid entries={entries} />
          )}

          {view === 'master' && canManageLecturers && (
            <div className="card mt-3 shadow-sm">
              <div className="card-header bg-transparent d-flex align-items-center gap-2">
                <Users size={16} /> <strong className="small">{t('academic.timetable.sectionsAndLecturers')}</strong>
              </div>
              <div className="table-responsive">
                <table className="table table-sm table-hover align-middle mb-0">
                  <thead className="sis-datatable-head">
                    <tr>
                      <th>{t('academic.registration.course')}</th>
                      <th>{t('academic.registration.section')}</th>
                      <th>{t('academic.registration.credits')}</th>
                      <th>{t('academic.registration.schedule')}</th>
                      <th>{t('academic.timetable.lecturers')}</th>
                      <th style={{ width: 90 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {catalogLoading && <tr><td colSpan={6} className="text-center text-muted py-3">{t('common.loading')}</td></tr>}
                    {!catalogLoading && catalog.length === 0 && (
                      <tr><td colSpan={6} className="text-center text-muted py-3">{t('academic.registration.noSectionsOffered')}</td></tr>
                    )}
                    {catalog.map((row) => (
                      <tr key={row.SectionId}>
                        <td>{row.CourseCode} — {row.CourseName}</td>
                        <td>{row.SectionCode}</td>
                        <td>{row.CreditHours}</td>
                        <td className="small">
                          {row.SlotSummary ? (
                            formatSlotSummary(row.SlotSummary)
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-success d-flex align-items-center gap-1"
                              disabled={autoPlace.isPending}
                              onClick={() => autoPlace.mutate(row.SectionId)}
                            >
                              <Wand2 size={13} /> {t('academic.timetable.autoPlace')}
                            </button>
                          )}
                        </td>
                        <td className="small text-muted">{row.LecturerNames || t('academic.timetable.noLecturersAssigned')}</td>
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1"
                            onClick={() => setLecturerSection(row)}
                          >
                            <UserPlus size={13} /> {t('academic.timetable.manage')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {lecturerSection && (
        <LecturerModal section={lecturerSection} canApproveOverload={canPublish} onClose={() => setLecturerSection(null)} />
      )}
    </div>
  );
}
