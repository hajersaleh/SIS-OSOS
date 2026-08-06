/**
 * RegistrationPage — course registration (PRD Phase 5 §6 demand side + the
 * Phase 7 supply slice needed to run it).
 *
 * Tabs:
 *  - Course Catalog: live seats + schedule, self-service Enroll (students) or
 *    Enroll-on-behalf (staff, via a student-number lookup).
 *  - My Schedule: the acting student's own enrollments, credit total, Drop.
 *  - Manage Offerings (staff only, OFFERINGS.CREATE): offer a course for the
 *    selected semester/campus, add sections and timetable slots.
 *
 * All three call the same registration.service enroll/drop paths already
 * verified end-to-end in Phase 5 — this page is a thin, honest client over
 * that contract (REG-E-xxx failures surface via SweetAlert as-is).
 */

import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { UserPlus, Trash2, Plus, CalendarClock, BookOpen, ClipboardList } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useTermContext from '../../hooks/useTermContext';
import DataTable from '../../components/common/DataTable';
import FilterBar from '../../components/common/FilterBar';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import { DAY_NAMES, formatSlotSummary } from '../../utils/timetable';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

/* -------------------------------- Catalog --------------------------------- */

function CatalogTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const { hasPermission, user } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [enrollModal, setEnrollModal] = useState(null); // section row
  const [targetStudentNumber, setTargetStudentNumber] = useState('');

  const isStudent = user?.userType === 'Student';

  const params = useMemo(() => {
    const p = { semesterId: term.semesterId, size: 100 };
    if (term.campusId) p.campusId = term.campusId;
    if (search) p.search = search;
    return p;
  }, [term.semesterId, term.campusId, search]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['reg-catalog', params],
    queryFn: async () => (await api.get('/registration/catalog', { params })).data,
    enabled: Boolean(term.semesterId),
  });

  const enroll = useMutation({
    mutationFn: async ({ sectionId, studentId }) =>
      (await api.post('/registration/enroll', { sectionId, ...(studentId ? { studentId } : {}) })).data?.data,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['reg-catalog'] });
      queryClient.invalidateQueries({ queryKey: ['reg-schedule'] });
      setEnrollModal(null);
      setTargetStudentNumber('');
      Swal.fire({
        icon: 'success',
        title: t('academic.registration.enrolled'),
        text: res?.billing ? t('academic.registration.invoiceUpdated', { number: res.billing.invoiceNumber }) : t('academic.registration.registrationConfirmed'),
        timer: 2200,
        showConfirmButton: false,
      });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.registration.enrollmentFailed'), text: errText(err, t) }),
  });

  async function handleEnroll(row) {
    if (isStudent) {
      enroll.mutate({ sectionId: row.SectionId });
    } else {
      setEnrollModal(row);
    }
  }

  async function submitStaffEnroll(e) {
    e.preventDefault();
    try {
      const lookup = await api.get('/students', { params: { search: targetStudentNumber, size: 1 } });
      const student = lookup.data?.data?.[0];
      if (!student) throw new Error(t('academic.registration.noStudentMatch', { number: targetStudentNumber }));
      enroll.mutate({ sectionId: enrollModal.SectionId, studentId: student.StudentId });
    } catch (err) {
      Swal.fire({ icon: 'error', title: t('academic.registration.enrollmentFailed'), text: err?.message ?? t('common.requestFailed') });
    }
  }

  const columns = [
    { key: 'CourseCode', label: t('academic.registration.course') },
    { key: 'CourseName', label: t('academic.registration.titleCol') },
    { key: 'SectionCode', label: t('academic.registration.section') },
    { key: 'CreditHours', label: t('academic.registration.credits') },
    { key: 'SlotSummary', label: t('academic.registration.schedule'), render: (r) => formatSlotSummary(r.SlotSummary) },
    {
      key: 'SeatsLeft',
      label: t('academic.registration.seats'),
      render: (r) => (
        <span className={r.SeatsLeft <= 0 ? 'text-danger fw-semibold' : 'text-body'}>
          {Math.max(0, r.SeatsLeft)} / {r.MaxCapacity}
        </span>
      ),
    },
    { key: 'IsOpen', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.IsOpen ? 'Active' : 'Inactive'} /> },
  ];

  const actions = hasPermission('REGISTRATION', 'CREATE')
    ? [{ icon: <UserPlus size={14} />, label: isStudent ? t('academic.registration.enroll') : t('academic.registration.enrollStudent'), onClick: handleEnroll }]
    : [];

  if (isError) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {t('common.failedToLoad')}: {error?.message ?? t('common.requestFailed')}
        <button type="button" className="btn btn-sm btn-outline-danger ms-3" onClick={() => refetch()}>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  return (
    <>
      <FilterBar>
        <form className="d-flex gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(searchDraft.trim()); }}>
          <input className="form-control form-control-sm" style={{ width: 260 }} placeholder={t('academic.registration.searchPlaceholder')} value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} />
          <button type="submit" className="btn btn-sm btn-outline-secondary">{t('academic.registration.search')}</button>
        </form>
      </FilterBar>
      <DataTable
        columns={columns}
        rows={data?.data ?? []}
        loading={isLoading}
        total={data?.meta?.total ?? 0}
        page={1}
        size={100}
        rowKey="SectionId"
        actions={actions}
      />

      {enrollModal && !isStudent && (
        <Modal title={t('academic.registration.enrollAStudent', { course: enrollModal.CourseCode, section: enrollModal.SectionCode })} onClose={() => setEnrollModal(null)}>
          <form onSubmit={submitStaffEnroll}>
            <label className="form-label">{t('academic.registration.studentNumberRequired')}</label>
            <input className="form-control" required placeholder="STU-2026-000001" value={targetStudentNumber} onChange={(e) => setTargetStudentNumber(e.target.value)} />
            <div className="d-flex justify-content-end gap-2 mt-4">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setEnrollModal(null)}>{t('academic.registration.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={enroll.isPending}>{enroll.isPending ? t('academic.registration.enrolling') : t('academic.registration.enroll')}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

/* ------------------------------- My Schedule ------------------------------- */

function ScheduleTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['reg-schedule', term.semesterId],
    queryFn: async () => (await api.get('/registration/schedule', { params: { semesterId: term.semesterId } })).data?.data,
    enabled: Boolean(term.semesterId),
  });

  const drop = useMutation({
    mutationFn: async (sectionId) => (await api.post('/registration/drop', { sectionId })).data?.data,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['reg-schedule'] });
      queryClient.invalidateQueries({ queryKey: ['reg-catalog'] });
      Swal.fire({ icon: 'success', title: t('academic.registration.courseOutcome', { outcome: res.outcome }), timer: 1800, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.registration.dropFailed'), text: errText(err, t) }),
  });

  async function confirmDrop(row) {
    const c = await Swal.fire({
      icon: 'warning',
      title: t('academic.registration.dropConfirmTitle', { course: row.CourseCode }),
      text: t('academic.registration.dropConfirmText'),
      showCancelButton: true,
      confirmButtonText: t('academic.registration.dropWithdraw'),
      confirmButtonColor: '#dc3545',
    });
    if (c.isConfirmed) drop.mutate(row.SectionId);
  }

  const enrolled = (data?.enrollments ?? []).filter((e) => e.Status === 'Enrolled');

  return (
    <div>
      <div className="d-flex align-items-center gap-3 mb-3">
        <div className="card px-3 py-2 shadow-sm d-flex flex-row align-items-center gap-2">
          <BookOpen size={16} className="text-primary" />
          <span className="fw-semibold">{t('academic.registration.totalCredits', { count: data?.totalCredits ?? 0 })}</span>
        </div>
      </div>
      <div className="card shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead className="sis-datatable-head">
              <tr><th>{t('academic.registration.course')}</th><th>{t('academic.registration.section')}</th><th>{t('academic.registration.credits')}</th><th>{t('academic.registration.schedule')}</th><th>{t('common.statusColumn')}</th><th style={{ width: 60 }} /></tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={6} className="text-center text-muted py-4">{t('common.loading')}</td></tr>}
              {!isLoading && (data?.enrollments ?? []).length === 0 && (
                <tr><td colSpan={6} className="text-center text-muted py-4">{t('academic.registration.noEnrollmentsYet')}</td></tr>
              )}
              {(data?.enrollments ?? []).map((row) => (
                <tr key={row.EnrollmentId}>
                  <td><strong>{row.CourseCode}</strong><div className="small text-muted">{row.CourseName}</div></td>
                  <td>{row.SectionCode}</td>
                  <td>{row.CreditHours}</td>
                  <td>{formatSlotSummary(row.SlotSummary)}</td>
                  <td><StatusBadge status={row.Status} /></td>
                  <td className="text-end">
                    {row.Status === 'Enrolled' && (
                      <button className="btn btn-sm btn-icon text-danger" title={t('academic.registration.drop')} onClick={() => confirmDrop(row)}>
                        <Trash2 size={15} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {enrolled.length === 0 && !isLoading && (
        <p className="text-muted small mt-2">{t('academic.registration.noCreditLoadNote')}</p>
      )}
    </div>
  );
}

/* ---------------------------- Manage Offerings ----------------------------- */

function OfferingsTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [offerModal, setOfferModal] = useState(false);
  const [offerForm, setOfferForm] = useState({});
  const [slotModal, setSlotModal] = useState(null); // section row
  const [slotForm, setSlotForm] = useState({ dayOfWeek: 2, startTime: '09:00', endTime: '10:00' });

  const { data: courses = [] } = useQuery({
    queryKey: ['courses-lite'],
    queryFn: async () => (await api.get('/masters/courses?size=200')).data?.data ?? [],
  });
  const { data: catalog, isLoading } = useQuery({
    queryKey: ['reg-catalog-admin', term.semesterId],
    queryFn: async () => (await api.get('/registration/catalog', { params: { semesterId: term.semesterId, size: 200 } })).data,
    enabled: Boolean(term.semesterId),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['reg-catalog-admin'] });

  const offerAndSection = useMutation({
    mutationFn: async (f) => {
      const offering = (await api.post('/registration/offerings/ensure', {
        courseId: Number(f.courseId), semesterId: term.semesterId, campusId: Number(f.campusId ?? term.campusId ?? 1),
      })).data?.data;
      return (await api.post(`/registration/offerings/${offering.OfferingId}/sections`, {
        sectionCode: f.sectionCode, maxCapacity: Number(f.maxCapacity), sectionType: f.sectionType ?? 'Lecture',
      })).data?.data;
    },
    onSuccess: () => {
      invalidate();
      setOfferModal(false);
      Swal.fire({ icon: 'success', title: t('academic.registration.sectionCreated'), timer: 1600, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.registration.failed'), text: errText(err, t) }),
  });

  const addSlot = useMutation({
    mutationFn: async (f) => (await api.post(`/registration/sections/${slotModal.SectionId}/slots`, f)).data?.data,
    onSuccess: () => {
      invalidate();
      setSlotModal(null);
      Swal.fire({ icon: 'success', title: t('academic.registration.slotAdded'), timer: 1400, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.registration.failed'), text: errText(err, t) }),
  });

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <p className="text-muted small mb-0">
          {t('academic.registration.offerCourseHint')}
        </p>
        <button className="btn btn-primary btn-sm d-flex align-items-center gap-1" onClick={() => { setOfferForm({ sectionCode: 'S1', maxCapacity: 30 }); setOfferModal(true); }}>
          <Plus size={14} /> {t('academic.registration.offerCourse')}
        </button>
      </div>

      <div className="card shadow-sm">
        <div className="table-responsive">
          <table className="table table-sm table-hover align-middle mb-0">
            <thead className="sis-datatable-head">
              <tr><th>{t('academic.registration.course')}</th><th>{t('academic.registration.section')}</th><th>{t('academic.registration.capacity')}</th><th>{t('academic.registration.enrolled')}</th><th>{t('academic.registration.schedule')}</th><th style={{ width: 60 }} /></tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={6} className="text-center text-muted py-4">{t('common.loading')}</td></tr>}
              {(catalog?.data ?? []).map((row) => (
                <tr key={row.SectionId}>
                  <td>{row.CourseCode} — {row.CourseName}</td>
                  <td>{row.SectionCode}</td>
                  <td>{row.MaxCapacity}</td>
                  <td>{row.EnrolledCount}</td>
                  <td>{formatSlotSummary(row.SlotSummary)}</td>
                  <td className="text-end">
                    <button className="btn btn-sm btn-icon" title={t('academic.registration.addTimetableSlot')} onClick={() => { setSlotForm({ dayOfWeek: 2, startTime: '09:00', endTime: '10:00' }); setSlotModal(row); }}>
                      <CalendarClock size={15} />
                    </button>
                  </td>
                </tr>
              ))}
              {!isLoading && (catalog?.data ?? []).length === 0 && (
                <tr><td colSpan={6} className="text-center text-muted py-4">{t('academic.registration.noSectionsOffered')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {offerModal && (
        <Modal title={t('academic.registration.offerACourse')} onClose={() => setOfferModal(false)}>
          <form onSubmit={(e) => { e.preventDefault(); offerAndSection.mutate(offerForm); }}>
            <div className="mb-3">
              <label className="form-label">{t('academic.registration.courseRequired')}</label>
              <select className="form-select" required value={offerForm.courseId ?? ''} onChange={(e) => setOfferForm({ ...offerForm, courseId: e.target.value })}>
                <option value="">{t('academic.registration.select')}</option>
                {courses.map((c) => <option key={c.CourseId} value={c.CourseId}>{c.CourseCode} — {c.CourseName} ({c.CreditHours}cr)</option>)}
              </select>
            </div>
            <div className="row g-3">
              <div className="col-md-4"><label className="form-label">{t('academic.registration.sectionCodeRequired')}</label><input className="form-control" required value={offerForm.sectionCode ?? ''} onChange={(e) => setOfferForm({ ...offerForm, sectionCode: e.target.value })} /></div>
              <div className="col-md-4"><label className="form-label">{t('academic.registration.capacityRequired')}</label><input type="number" min={1} className="form-control" required value={offerForm.maxCapacity ?? 30} onChange={(e) => setOfferForm({ ...offerForm, maxCapacity: e.target.value })} /></div>
              <div className="col-md-4">
                <label className="form-label">{t('academic.registration.type')}</label>
                <select className="form-select" value={offerForm.sectionType ?? 'Lecture'} onChange={(e) => setOfferForm({ ...offerForm, sectionType: e.target.value })}>
                  {['Lecture', 'Lab', 'Tutorial', 'Online', 'Hybrid'].map((type) => <option key={type} value={type}>{t(`academic.registration.sectionTypes.${type}`)}</option>)}
                </select>
              </div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setOfferModal(false)}>{t('academic.registration.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={offerAndSection.isPending}>{offerAndSection.isPending ? t('academic.registration.saving') : t('academic.registration.createSection')}</button>
            </div>
          </form>
        </Modal>
      )}

      {slotModal && (
        <Modal title={t('academic.registration.addSlotTitle', { course: slotModal.CourseCode, section: slotModal.SectionCode })} onClose={() => setSlotModal(null)}>
          <form onSubmit={(e) => { e.preventDefault(); addSlot.mutate(slotForm); }}>
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label">{t('academic.registration.dayRequired')}</label>
                <select className="form-select" value={slotForm.dayOfWeek} onChange={(e) => setSlotForm({ ...slotForm, dayOfWeek: Number(e.target.value) })}>
                  {Object.entries(DAY_NAMES).map(([v, key]) => <option key={v} value={v}>{t(`common.days.${key}`)}</option>)}
                </select>
              </div>
              <div className="col-md-4"><label className="form-label">{t('academic.registration.startRequired')}</label><input type="time" className="form-control" required value={slotForm.startTime} onChange={(e) => setSlotForm({ ...slotForm, startTime: e.target.value })} /></div>
              <div className="col-md-4"><label className="form-label">{t('academic.registration.endRequired')}</label><input type="time" className="form-control" required value={slotForm.endTime} onChange={(e) => setSlotForm({ ...slotForm, endTime: e.target.value })} /></div>
            </div>
            <div className="d-flex justify-content-end gap-2 mt-4">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setSlotModal(null)}>{t('academic.registration.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={addSlot.isPending}>{addSlot.isPending ? t('academic.registration.saving') : t('academic.registration.addSlot')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/* ---------------------------- Pre-Registration ----------------------------- */
// Student-only intent-capture ahead of real registration (PRD Phase 7 §4):
// no seat commitment, feeds the staff Demand Forecast grid (TimetablePage).
function PreRegistrationTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [courseId, setCourseId] = useState('');

  const { data: win } = useQuery({
    queryKey: ['prereg-window', term.semesterId],
    queryFn: async () => (await api.get(`/preregistration/window/${term.semesterId}`)).data?.data,
    enabled: Boolean(term.semesterId),
  });

  const { data: eligible = [] } = useQuery({
    queryKey: ['prereg-eligible'],
    queryFn: async () => (await api.get('/preregistration/my/eligible-courses')).data?.data ?? [],
  });

  const { data: intents = [], isLoading } = useQuery({
    queryKey: ['prereg-intents', term.semesterId],
    queryFn: async () => (await api.get('/preregistration/my/intents', { params: { semesterId: term.semesterId } })).data?.data ?? [],
    enabled: Boolean(term.semesterId),
  });

  const intentCourseIds = new Set(intents.map((i) => i.CourseId));
  const pickable = eligible.filter((c) => !intentCourseIds.has(c.CourseId));

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['prereg-intents', term.semesterId] });

  const submit = useMutation({
    mutationFn: async () => (await api.post('/preregistration/my/intents', { semesterId: term.semesterId, courseId: Number(courseId) })).data?.data,
    onSuccess: () => {
      invalidate();
      setCourseId('');
      Swal.fire({ icon: 'success', title: t('academic.registration.preReg.intentAdded'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.registration.preReg.couldNotAdd'), text: errText(err, t) }),
  });

  const withdraw = useMutation({
    mutationFn: async (intentId) =>
      (await api.delete(`/preregistration/my/intents/${intentId}`, { params: { semesterId: term.semesterId } })).data?.data,
    onSuccess: () => invalidate(),
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.registration.preReg.couldNotWithdraw'), text: errText(err, t) }),
  });

  if (!win?.IsOpen) {
    return (
      <div className="text-center py-5 text-body-secondary">
        <ClipboardList size={28} className="mb-2 opacity-50" />
        <p className="mb-0">{t('academic.registration.preReg.windowClosed')}</p>
      </div>
    );
  }

  return (
    <div>
      <div className="alert alert-info d-flex align-items-center gap-2 small">
        <ClipboardList size={16} />
        {t('academic.registration.preReg.hint')}
      </div>

      <div className="card mb-3">
        <div className="card-body d-flex gap-2 align-items-end flex-wrap">
          <div className="flex-grow-1" style={{ minWidth: 260 }}>
            <label className="form-label small mb-1">{t('academic.registration.preReg.selectCourse')}</label>
            <select className="form-select form-select-sm" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">{t('academic.registration.select')}</option>
              {pickable.map((c) => (
                <option key={c.CourseId} value={c.CourseId}>
                  {c.CourseCode} — {c.CourseName} ({c.CreditHours}cr){c.SuggestedSemester ? ` — ${t('academic.registration.preReg.term', { n: c.SuggestedSemester })}` : ''}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="btn btn-sm btn-primary" disabled={!courseId || submit.isPending} onClick={() => submit.mutate()}>
            <Plus size={14} className="me-1" /> {t('academic.registration.preReg.addIntent')}
          </button>
        </div>
      </div>

      <div className="card shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead className="sis-datatable-head">
              <tr>
                <th>{t('academic.registration.course')}</th>
                <th>{t('academic.registration.credits')}</th>
                <th style={{ width: 60 }} />
              </tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={3} className="text-center text-muted py-4">{t('common.loading')}</td></tr>}
              {!isLoading && intents.length === 0 && (
                <tr><td colSpan={3} className="text-center text-muted py-4">{t('academic.registration.preReg.noIntentsYet')}</td></tr>
              )}
              {intents.map((row) => (
                <tr key={row.IntentId}>
                  <td><strong>{row.CourseCode}</strong><div className="small text-muted">{row.CourseName}</div></td>
                  <td>{row.CreditHours}</td>
                  <td className="text-end">
                    <button className="btn btn-sm btn-icon text-danger" title={t('academic.registration.preReg.withdraw')} disabled={withdraw.isPending} onClick={() => withdraw.mutate(row.IntentId)}>
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* --------------------------------- Page ---------------------------------- */

export default function RegistrationPage() {
  const { t } = useTranslation();
  const { hasPermission, user } = useAuth();
  const term = useTermContext();
  const [tab, setTab] = useState('Course Catalog');

  const isStudent = user?.userType === 'Student';
  const canManageOfferings = hasPermission('OFFERINGS', 'CREATE');
  const tabs = [
    'Course Catalog',
    'My Schedule',
    ...(isStudent ? ['Pre-Registration'] : []),
    ...(canManageOfferings ? ['Manage Offerings'] : []),
  ];
  const TAB_LABELS = {
    'Course Catalog': t('academic.registration.tabCatalog'),
    'My Schedule': t('academic.registration.tabSchedule'),
    'Pre-Registration': t('academic.registration.tabPreReg'),
    'Manage Offerings': t('academic.registration.tabOfferings'),
  };

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
        <h4 className="mb-0">{t('academic.registration.title')}</h4>
        <div className="d-flex gap-2">
          <select className="form-select form-select-sm" style={{ width: 200 }} value={term.semesterId} onChange={(e) => term.setSemesterId(e.target.value)}>
            {term.semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterName}{s.IsCurrent ? t('academic.registration.current') : ''}</option>)}
          </select>
          <select className="form-select form-select-sm" style={{ width: 160 }} value={term.campusId} onChange={(e) => term.setCampusId(e.target.value)}>
            <option value="">{t('academic.registration.allCampuses')}</option>
            {term.campuses.map((c) => <option key={c.CampusId} value={c.CampusId}>{c.CampusName}</option>)}
          </select>
        </div>
      </div>

      <ul className="nav nav-tabs mb-4">
        {tabs.map((tabName) => (
          <li className="nav-item" key={tabName}>
            <button type="button" className={`nav-link ${tab === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>{TAB_LABELS[tabName]}</button>
          </li>
        ))}
      </ul>

      {!term.semesterId && <div className="text-muted py-5 text-center">{t('academic.registration.loadingSemesters')}</div>}
      {term.semesterId && tab === 'Course Catalog' && <CatalogTab term={term} />}
      {term.semesterId && tab === 'My Schedule' && <ScheduleTab term={term} />}
      {term.semesterId && tab === 'Pre-Registration' && isStudent && <PreRegistrationTab term={term} />}
      {term.semesterId && tab === 'Manage Offerings' && canManageOfferings && <OfferingsTab term={term} />}
    </div>
  );
}
