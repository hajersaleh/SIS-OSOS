/**
 * ExaminationsPage — Phase 8 exam scheduling + attendance UI.
 * Staff (EXAMS.*): pick a section, schedule exams, mark exam attendance.
 * Student (EXAMS.READ): own exam schedule, derived from enrolled sections.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { FileSpreadsheet } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import useTermContext from '../../hooks/useTermContext';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import StudentPicker from '../../components/common/StudentPicker';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

function useSectionOptions(term) {
  const api = useApi();
  return useQuery({
    queryKey: ['exam-sections', term.semesterId, term.campusId],
    queryFn: async () =>
      (await api.get('/registration/catalog', { params: { semesterId: term.semesterId, campusId: term.campusId || undefined, size: 200 } })).data?.data ?? [],
    enabled: Boolean(term.semesterId),
  });
}

/* -------------------------------- Staff -------------------------------- */

function StaffExamsTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: sections = [] } = useSectionOptions(term);
  const [sectionId, setSectionId] = useState('');
  const [openModal, setOpenModal] = useState(false);
  const [form, setForm] = useState({ examType: 'Midterm', examDate: '', startTime: '', endTime: '' });
  const [activeExam, setActiveExam] = useState(null);

  const { data: exams = [], isLoading } = useQuery({
    queryKey: ['exam-list', sectionId],
    queryFn: async () => (await api.get('/assessments/exams', { params: { sectionId } })).data?.data ?? [],
    enabled: Boolean(sectionId),
  });

  const createExam = useMutation({
    mutationFn: async () => (await api.post('/assessments/exams', { sectionId, semesterId: term.semesterId, ...form })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['exam-list', sectionId] });
      setOpenModal(false);
      setForm({ examType: 'Midterm', examDate: '', startTime: '', endTime: '' });
      Swal.fire({ icon: 'success', title: t('academic.examinations.examScheduled'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.examinations.couldNotScheduleExam'), text: errText(err, t) }),
  });

  return (
    <div>
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
        <select className="form-select form-select-sm" style={{ width: 320 }} value={sectionId} onChange={(e) => { setSectionId(e.target.value); setActiveExam(null); }}>
          <option value="">{t('academic.examinations.selectSection')}</option>
          {sections.map((s) => (
            <option key={s.SectionId} value={s.SectionId}>{s.CourseCode} {s.SectionCode} — {s.CourseName}</option>
          ))}
        </select>
        {sectionId && <button type="button" className="btn btn-sm btn-primary" onClick={() => setOpenModal(true)}>{t('academic.examinations.scheduleExam')}</button>}
      </div>

      {!sectionId && <div className="text-muted text-center py-5">{t('academic.examinations.selectSectionHint')}</div>}

      {sectionId && (
        <div className="row g-3">
          <div className="col-md-5">
            <div className="card shadow-sm">
              <div className="card-header fw-semibold">{t('academic.examinations.exams')}</div>
              <div className="list-group list-group-flush">
                {isLoading && <div className="p-3 text-muted">{t('common.loading')}</div>}
                {!isLoading && exams.length === 0 && <div className="p-3 text-muted">{t('academic.examinations.noExamsScheduled')}</div>}
                {exams.map((e) => (
                  <button
                    key={e.ExamId}
                    type="button"
                    className={`list-group-item list-group-item-action d-flex justify-content-between align-items-center ${activeExam?.ExamId === e.ExamId ? 'active' : ''}`}
                    onClick={() => setActiveExam(e)}
                  >
                    <span>{t(`academic.examinations.examTypes.${e.ExamType}`, e.ExamType)} — {new Date(e.ExamDate).toLocaleDateString()} {e.StartTime}-{e.EndTime}</span>
                    <StatusBadge status={e.Status} />
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="col-md-7">
            {activeExam ? (
              <>
                <ExamAttendance exam={activeExam} />
                <ExamDepthPanel exam={activeExam} sectionId={sectionId} onMakeupCreated={(e) => setActiveExam(e)} />
              </>
            ) : (
              <div className="text-muted text-center py-5">{t('academic.examinations.selectExamHint')}</div>
            )}
          </div>
        </div>
      )}

      {openModal && (
        <Modal
          title={t('academic.examinations.scheduleExam')}
          onClose={() => setOpenModal(false)}
          footer={<>
            <button type="button" className="btn btn-secondary" onClick={() => setOpenModal(false)}>{t('academic.examinations.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={createExam.isPending} onClick={() => createExam.mutate()}>{t('academic.examinations.schedule')}</button>
          </>}
        >
          <div className="mb-2">
            <label className="form-label">{t('academic.examinations.type')}</label>
            <select className="form-select" value={form.examType} onChange={(e) => setForm({ ...form, examType: e.target.value })}>
              {['Midterm', 'Final', 'Quiz', 'Makeup'].map((type) => <option key={type} value={type}>{t(`academic.examinations.examTypes.${type}`)}</option>)}
            </select>
          </div>
          <div className="mb-2">
            <label className="form-label">{t('academic.examinations.date')}</label>
            <input type="date" className="form-control" value={form.examDate} onChange={(e) => setForm({ ...form, examDate: e.target.value })} />
          </div>
          <div className="row g-2">
            <div className="col"><label className="form-label">{t('academic.examinations.start')}</label><input type="time" className="form-control" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></div>
            <div className="col"><label className="form-label">{t('academic.examinations.end')}</label><input type="time" className="form-control" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ExamAttendance({ exam }) {
  const { t } = useTranslation();
  const api = useApi();
  const [marks, setMarks] = useState({}); // { [studentId]: { status, label } }

  const mark = useMutation({
    mutationFn: async () => {
      const records = Object.entries(marks).map(([studentId, m]) => ({ studentId: Number(studentId), status: m.status }));
      return (await api.post(`/assessments/exams/${exam.ExamId}/attendance`, { records })).data?.data;
    },
    onSuccess: () => {
      setMarks({});
      Swal.fire({ icon: 'success', title: t('academic.examinations.attendanceSaved'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.examinations.saveFailed'), text: errText(err, t) }),
  });

  const [resolvedStudent, setResolvedStudent] = useState(null);
  const [statusInput, setStatusInput] = useState('Present');
  const [pickerResetKey, setPickerResetKey] = useState(0);

  return (
    <div className="card shadow-sm">
      <div className="card-header fw-semibold">{t('academic.examinations.markAttendanceTitle', { type: t(`academic.examinations.examTypes.${exam.ExamType}`, exam.ExamType) })}</div>
      <div className="card-body">
        <div className="row g-2 mb-3 align-items-end">
          <div className="col-4">
            <StudentPicker
              key={pickerResetKey}
              label={t('academic.examinations.student')}
              onResolve={(studentId, s) => setResolvedStudent({ studentId, label: `${s.FullName} (${s.StudentNumber})` })}
            />
          </div>
          <div className="col-4">
            <label className="form-label small">{t('academic.examinations.status')}</label>
            <select className="form-select form-select-sm" value={statusInput} onChange={(e) => setStatusInput(e.target.value)}>
              {['Present', 'Absent', 'Excused'].map((s) => <option key={s} value={s}>{t(`common.status.${s}`)}</option>)}
            </select>
          </div>
          <div className="col-4">
            <button
              type="button"
              className="btn btn-sm btn-outline-primary w-100"
              disabled={!resolvedStudent}
              onClick={() => {
                setMarks({ ...marks, [resolvedStudent.studentId]: { status: statusInput, label: resolvedStudent.label } });
                setResolvedStudent(null);
                setPickerResetKey((k) => k + 1);
              }}
            >
              {t('academic.examinations.add')}
            </button>
          </div>
        </div>
        {Object.keys(marks).length > 0 && (
          <ul className="list-group mb-3">
            {Object.entries(marks).map(([sid, m]) => (
              <li key={sid} className="list-group-item d-flex justify-content-between align-items-center">
                {m.label} <StatusBadge status={m.status} />
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="btn btn-primary" disabled={Object.keys(marks).length === 0 || mark.isPending} onClick={() => mark.mutate()}>
          {t('academic.examinations.saveAttendance')}
        </button>
      </div>
    </div>
  );
}

function ExamDepthPanel({ exam, sectionId, onMakeupCreated }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('roster');

  const { data: roster, isLoading: rosterLoading, refetch: refetchRoster } = useQuery({
    queryKey: ['exam-roster', exam.ExamId],
    queryFn: async () => (await api.get(`/assessments/exams/${exam.ExamId}/roster`)).data?.data,
  });

  /* ---- Seats ---- */
  const [seatForm, setSeatForm] = useState({ studentId: '', roomId: '', seatNumber: '' });
  const assignSeat = useMutation({
    mutationFn: async () =>
      (await api.post(`/assessments/exams/${exam.ExamId}/seats`, {
        assignments: [{ studentId: Number(seatForm.studentId), roomId: seatForm.roomId ? Number(seatForm.roomId) : null, seatNumber: seatForm.seatNumber || null }],
      })).data?.data,
    onSuccess: () => {
      setSeatForm({ studentId: '', roomId: '', seatNumber: '' });
      refetchRoster();
      Swal.fire({ icon: 'success', title: t('academic.examinations.seatAssigned'), timer: 1200, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.examinations.seatAssignFailed'), text: errText(err?.response?.data?.error, t) }),
  });

  /* ---- Invigilators ---- */
  const [invForm, setInvForm] = useState({ staffId: '', role: 'Assistant' });
  const assignInvigilator = useMutation({
    mutationFn: async () =>
      (await api.post(`/assessments/exams/${exam.ExamId}/invigilators`, {
        invigilators: [{ staffId: Number(invForm.staffId), role: invForm.role }],
      })).data?.data,
    onSuccess: () => {
      setInvForm({ staffId: '', role: 'Assistant' });
      refetchRoster();
      Swal.fire({ icon: 'success', title: t('academic.examinations.invigilatorAssigned'), timer: 1200, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.examinations.invigilatorAssignFailed'), text: errText(err?.response?.data?.error, t) }),
  });

  /* ---- Incidents ---- */
  const [incForm, setIncForm] = useState({ studentId: '', incidentType: '', description: '', gradeHold: false });
  const reportIncident = useMutation({
    mutationFn: async () =>
      (await api.post(`/assessments/exams/${exam.ExamId}/incidents`, {
        studentId: incForm.studentId ? Number(incForm.studentId) : null,
        incidentType: incForm.incidentType,
        description: incForm.description || null,
        gradeHold: incForm.gradeHold,
      })).data?.data,
    onSuccess: () => {
      setIncForm({ studentId: '', incidentType: '', description: '', gradeHold: false });
      refetchRoster();
      Swal.fire({ icon: 'success', title: t('academic.examinations.incidentReported'), timer: 1200, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.examinations.incidentReportFailed'), text: errText(err?.response?.data?.error, t) }),
  });

  /* ---- Make-up exam ---- */
  const [showMakeup, setShowMakeup] = useState(false);
  const [makeupForm, setMakeupForm] = useState({ studentId: '', examDate: '', startTime: '', endTime: '' });
  const createMakeup = useMutation({
    mutationFn: async () =>
      (await api.post(`/assessments/exams/${exam.ExamId}/makeup`, {
        studentId: Number(makeupForm.studentId),
        examDate: makeupForm.examDate,
        startTime: makeupForm.startTime,
        endTime: makeupForm.endTime,
      })).data?.data,
    onSuccess: (newExam) => {
      setShowMakeup(false);
      setMakeupForm({ studentId: '', examDate: '', startTime: '', endTime: '' });
      queryClient.invalidateQueries({ queryKey: ['exam-list', sectionId] });
      Swal.fire({ icon: 'success', title: t('academic.examinations.makeupCreated'), timer: 1500, showConfirmButton: false });
      if (newExam) onMakeupCreated(newExam);
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.examinations.makeupFailed'), text: errText(err?.response?.data?.error, t) }),
  });

  const TABS = [
    { id: 'roster', label: t('academic.examinations.roster') },
    { id: 'seats', label: t('academic.examinations.seat') },
    { id: 'invigilators', label: t('academic.examinations.invigilators') },
    { id: 'incidents', label: t('academic.examinations.incidents') },
  ];

  return (
    <div className="card shadow-sm mt-3">
      <div className="card-header d-flex justify-content-between align-items-center">
        <ul className="nav nav-tabs card-header-tabs">
          {TABS.map((tb) => (
            <li className="nav-item" key={tb.id}>
              <button type="button" className={`nav-link ${tab === tb.id ? 'active' : ''}`} onClick={() => setTab(tb.id)}>{tb.label}</button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn btn-sm btn-outline-primary flex-shrink-0" onClick={() => setShowMakeup(true)}>
          {t('academic.examinations.createMakeup')}
        </button>
      </div>
      <div className="card-body">
        {rosterLoading && <div className="text-muted text-center py-3">{t('common.loading')}</div>}

        {!rosterLoading && tab === 'roster' && (
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>{t('academic.examinations.student')}</th>
                  <th>{t('academic.examinations.seat')}</th>
                  <th>{t('common.statusColumn')}</th>
                  <th>{t('academic.examinations.barred')}</th>
                </tr>
              </thead>
              <tbody>
                {(roster?.roster ?? []).map((r) => (
                  <tr key={r.EnrollmentId}>
                    <td>{r.FullName} ({r.StudentNumber})</td>
                    <td>{r.RoomId ? `${t('academic.examinations.room')} ${r.RoomId}${r.SeatNumber ? ` / ${r.SeatNumber}` : ''}` : '—'}</td>
                    <td>{r.AttendanceStatus ? <StatusBadge status={r.AttendanceStatus} /> : '—'}</td>
                    <td>{r.IsBarred ? <span className="badge bg-danger">{t('academic.examinations.barred')}</span> : ''}</td>
                  </tr>
                ))}
                {(roster?.roster ?? []).length === 0 && (
                  <tr><td colSpan={4} className="text-center text-muted py-3">{t('academic.examinations.noStudentsEnrolled')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {!rosterLoading && tab === 'seats' && (
          <div>
            <div className="row g-2 align-items-end mb-3">
              <div className="col-4">
                <label className="form-label small">{t('academic.examinations.student')}</label>
                <input type="number" className="form-control form-control-sm" value={seatForm.studentId} onChange={(e) => setSeatForm({ ...seatForm, studentId: e.target.value })} />
              </div>
              <div className="col-3">
                <label className="form-label small">{t('academic.examinations.roomIdOptional')}</label>
                <input type="number" className="form-control form-control-sm" value={seatForm.roomId} onChange={(e) => setSeatForm({ ...seatForm, roomId: e.target.value })} />
              </div>
              <div className="col-3">
                <label className="form-label small">{t('academic.examinations.seatNumber')}</label>
                <input className="form-control form-control-sm" value={seatForm.seatNumber} onChange={(e) => setSeatForm({ ...seatForm, seatNumber: e.target.value })} />
              </div>
              <div className="col-2">
                <button type="button" className="btn btn-sm btn-primary w-100" disabled={!seatForm.studentId || assignSeat.isPending} onClick={() => assignSeat.mutate()}>
                  {t('academic.examinations.assign')}
                </button>
              </div>
            </div>
            <table className="table table-sm mb-0">
              <thead><tr><th>{t('academic.examinations.student')}</th><th>{t('academic.examinations.room')}</th><th>{t('academic.examinations.seatNumber')}</th></tr></thead>
              <tbody>
                {(roster?.seatAssignments ?? []).map((s) => (
                  <tr key={s.SeatId}><td>{s.StudentNumber ?? s.StudentId}</td><td>{s.RoomId ?? '—'}</td><td>{s.SeatNumber ?? '—'}</td></tr>
                ))}
                {(roster?.seatAssignments ?? []).length === 0 && <tr><td colSpan={3} className="text-center text-muted py-3">{t('academic.examinations.noSeatsAssigned')}</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {!rosterLoading && tab === 'invigilators' && (
          <div>
            <div className="row g-2 align-items-end mb-3">
              <div className="col-5">
                <label className="form-label small">{t('academic.examinations.staffId')}</label>
                <input type="number" className="form-control form-control-sm" value={invForm.staffId} onChange={(e) => setInvForm({ ...invForm, staffId: e.target.value })} />
              </div>
              <div className="col-4">
                <label className="form-label small">{t('academic.examinations.role')}</label>
                <select className="form-select form-select-sm" value={invForm.role} onChange={(e) => setInvForm({ ...invForm, role: e.target.value })}>
                  <option value="Chief">{t('academic.examinations.invigilatorRoles.Chief')}</option>
                  <option value="Assistant">{t('academic.examinations.invigilatorRoles.Assistant')}</option>
                </select>
              </div>
              <div className="col-3">
                <button type="button" className="btn btn-sm btn-primary w-100" disabled={!invForm.staffId || assignInvigilator.isPending} onClick={() => assignInvigilator.mutate()}>
                  {t('academic.examinations.assign')}
                </button>
              </div>
            </div>
            <table className="table table-sm mb-0">
              <thead><tr><th>{t('academic.examinations.staffId')}</th><th>{t('academic.examinations.role')}</th></tr></thead>
              <tbody>
                {(roster?.invigilators ?? []).map((iv) => (
                  <tr key={iv.InvigilatorId}><td>{iv.StaffName ?? iv.StaffId}</td><td>{t(`academic.examinations.invigilatorRoles.${iv.Role}`)}</td></tr>
                ))}
                {(roster?.invigilators ?? []).length === 0 && <tr><td colSpan={2} className="text-center text-muted py-3">{t('academic.examinations.noInvigilators')}</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {!rosterLoading && tab === 'incidents' && (
          <div>
            <div className="row g-2 mb-3">
              <div className="col-3">
                <label className="form-label small">{t('academic.examinations.studentOptional')}</label>
                <input type="number" className="form-control form-control-sm" value={incForm.studentId} onChange={(e) => setIncForm({ ...incForm, studentId: e.target.value })} />
              </div>
              <div className="col-3">
                <label className="form-label small">{t('academic.examinations.incidentType')}</label>
                <input className="form-control form-control-sm" value={incForm.incidentType} onChange={(e) => setIncForm({ ...incForm, incidentType: e.target.value })} />
              </div>
              <div className="col-4">
                <label className="form-label small">{t('academic.examinations.description')}</label>
                <input className="form-control form-control-sm" value={incForm.description} onChange={(e) => setIncForm({ ...incForm, description: e.target.value })} />
              </div>
              <div className="col-2 d-flex flex-column">
                <div className="form-check mt-4">
                  <input className="form-check-input" type="checkbox" id="inc-gradehold" checked={incForm.gradeHold} onChange={(e) => setIncForm({ ...incForm, gradeHold: e.target.checked })} />
                  <label className="form-check-label small" htmlFor="inc-gradehold">{t('academic.examinations.gradeHold')}</label>
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-sm btn-primary mb-3" disabled={!incForm.incidentType || reportIncident.isPending} onClick={() => reportIncident.mutate()}>
              {t('academic.examinations.report')}
            </button>
            <table className="table table-sm mb-0">
              <thead><tr><th>{t('academic.examinations.incidentType')}</th><th>{t('academic.examinations.description')}</th><th>{t('common.statusColumn')}</th><th>{t('academic.examinations.gradeHold')}</th></tr></thead>
              <tbody>
                {(roster?.incidents ?? []).map((ic) => (
                  <tr key={ic.IncidentId}>
                    <td>{ic.IncidentType}</td>
                    <td>{ic.Description ?? '—'}</td>
                    <td><StatusBadge status={ic.Status} /></td>
                    <td>{ic.GradeHold ? <span className="badge bg-warning text-dark">{t('academic.examinations.yes')}</span> : t('academic.examinations.no')}</td>
                  </tr>
                ))}
                {(roster?.incidents ?? []).length === 0 && <tr><td colSpan={4} className="text-center text-muted py-3">{t('academic.examinations.noIncidents')}</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showMakeup && (
        <Modal
          title={t('academic.examinations.createMakeup')}
          onClose={() => setShowMakeup(false)}
          footer={<>
            <button type="button" className="btn btn-secondary" onClick={() => setShowMakeup(false)}>{t('academic.examinations.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={!makeupForm.studentId || !makeupForm.examDate || !makeupForm.startTime || !makeupForm.endTime || createMakeup.isPending} onClick={() => createMakeup.mutate()}>
              {t('academic.examinations.create')}
            </button>
          </>}
        >
          <p className="text-muted small">{t('academic.examinations.makeupEligibilityHint')}</p>
          <div className="mb-2">
            <label className="form-label">{t('academic.examinations.student')}</label>
            <input type="number" className="form-control" value={makeupForm.studentId} onChange={(e) => setMakeupForm({ ...makeupForm, studentId: e.target.value })} />
          </div>
          <div className="mb-2">
            <label className="form-label">{t('academic.examinations.date')}</label>
            <input type="date" className="form-control" value={makeupForm.examDate} onChange={(e) => setMakeupForm({ ...makeupForm, examDate: e.target.value })} />
          </div>
          <div className="row g-2">
            <div className="col"><label className="form-label">{t('academic.examinations.start')}</label><input type="time" className="form-control" value={makeupForm.startTime} onChange={(e) => setMakeupForm({ ...makeupForm, startTime: e.target.value })} /></div>
            <div className="col"><label className="form-label">{t('academic.examinations.end')}</label><input type="time" className="form-control" value={makeupForm.endTime} onChange={(e) => setMakeupForm({ ...makeupForm, endTime: e.target.value })} /></div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* -------------------------------- Student -------------------------------- */

function MyExamsTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const { data: schedule = [], isLoading } = useQuery({
    queryKey: ['exam-my-schedule', term.semesterId],
    queryFn: async () => (await api.get('/registration/schedule', { params: { semesterId: term.semesterId } })).data?.data?.enrollments ?? [],
    enabled: Boolean(term.semesterId),
  });

  const sectionIds = [...new Set(schedule.filter((e) => e.Status === 'Enrolled').map((e) => e.SectionId))];

  const examQueries = useQuery({
    queryKey: ['exam-my-exams', sectionIds],
    queryFn: async () => {
      const results = await Promise.all(sectionIds.map((id) => api.get('/assessments/exams', { params: { sectionId: id } }).then((r) => r.data?.data ?? [])));
      return results.flat();
    },
    enabled: sectionIds.length > 0,
  });

  if (isLoading || examQueries.isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;
  const exams = (examQueries.data ?? []).sort((a, b) => new Date(a.ExamDate) - new Date(b.ExamDate));

  return (
    <div className="card shadow-sm">
      <div className="table-responsive">
        <table className="table mb-0">
          <thead className="sis-datatable-head"><tr><th>{t('academic.examinations.type')}</th><th>{t('academic.examinations.date')}</th><th>{t('academic.examinations.time')}</th><th>{t('common.statusColumn')}</th></tr></thead>
          <tbody>
            {exams.length === 0 && <tr><td colSpan={4} className="text-center py-4 text-muted">{t('academic.examinations.noExamsYet')}</td></tr>}
            {exams.map((e) => (
              <tr key={e.ExamId}>
                <td>{t(`academic.examinations.examTypes.${e.ExamType}`, e.ExamType)}</td>
                <td>{new Date(e.ExamDate).toLocaleDateString()}</td>
                <td>{e.StartTime}–{e.EndTime}</td>
                <td><StatusBadge status={e.Status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function ExaminationsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const term = useTermContext();
  const isStudent = user?.userType === 'Student';

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2"><FileSpreadsheet size={22} /> {t('academic.examinations.title')}</h4>
        <select className="form-select form-select-sm" style={{ width: 200 }} value={term.semesterId} onChange={(e) => term.setSemesterId(e.target.value)}>
          {term.semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterName}{s.IsCurrent ? t('academic.examinations.current') : ''}</option>)}
        </select>
      </div>

      {isStudent ? <MyExamsTab term={term} /> : <StaffExamsTab term={term} />}
    </div>
  );
}
