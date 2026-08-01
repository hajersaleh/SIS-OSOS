/**
 * GradingPage — Phase 8 Grading UI (assessment plans/marks live on the sister
 * Examinations page's "Assessments" tab is NOT here; this page owns the
 * grade-sheet approval workflow, GPA/standing/transcript, and grade-change
 * requests per PRD modules 10-11).
 *
 * Staff (GRADES.*): assessment plan setup + marks, compute/submit/approve/
 *   publish grade sheets, file/approve grade-change requests.
 * Student: own GPA history, academic standing, transcript.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { ClipboardCheck, GraduationCap } from 'lucide-react';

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

const COMPONENT_TYPES = ['Quiz', 'Assignment', 'Midterm', 'Final', 'Project', 'Participation', 'Presentation', 'Lab', 'Other'];

function useSectionOptions(term) {
  const api = useApi();
  return useQuery({
    queryKey: ['grd-sections', term.semesterId, term.campusId],
    queryFn: async () =>
      (await api.get('/registration/catalog', { params: { semesterId: term.semesterId, campusId: term.campusId || undefined, size: 200 } })).data?.data ?? [],
    enabled: Boolean(term.semesterId),
  });
}

/* -------------------------------- Staff: Assessment Plan + Marks -------------------------------- */

function AssessmentTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: sections = [] } = useSectionOptions(term);
  const [sectionId, setSectionId] = useState('');
  const [components, setComponents] = useState([{ componentName: '', componentType: 'Midterm', weight: '', maxMark: 100 }]);

  const { data: plan, isLoading } = useQuery({
    queryKey: ['grd-plan', sectionId],
    queryFn: async () => (await api.get('/assessments/plans', { params: { sectionId } })).data?.data,
    enabled: Boolean(sectionId),
  });

  const { data: marksRows = [] } = useQuery({
    queryKey: ['grd-marks', plan?.plan?.PlanId],
    queryFn: async () => (await api.get(`/assessments/plans/${plan.plan.PlanId}/marks`)).data?.data ?? [],
    enabled: Boolean(plan?.plan?.PlanId),
  });

  const createPlan = useMutation({
    mutationFn: async () =>
      (await api.post('/assessments/plans', {
        sectionId,
        semesterId: term.semesterId,
        components: components.map((c) => ({ ...c, weight: Number(c.weight), maxMark: Number(c.maxMark) })),
      })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['grd-plan', sectionId] });
      Swal.fire({ icon: 'success', title: t('academic.grading.planCreated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.grading.couldNotCreatePlan'), text: errText(err, t) }),
  });

  const publish = useMutation({
    mutationFn: async () => (await api.post(`/assessments/plans/${plan.plan.PlanId}/publish`)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['grd-plan', sectionId] });
      Swal.fire({ icon: 'success', title: t('academic.grading.planPublished'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.grading.publishFailed'), text: errText(err, t) }),
  });

  const [markEdits, setMarkEdits] = useState({});
  const saveMarks = useMutation({
    mutationFn: async () => {
      const marks = Object.entries(markEdits).map(([key, mark]) => {
        const [componentId, studentId] = key.split(':').map(Number);
        const row = marksRows.find((r) => r.ComponentId === componentId && r.StudentId === studentId);
        return { componentId, studentId, enrollmentId: row.EnrollmentId, mark: mark === '' ? null : Number(mark) };
      });
      return (await api.post(`/assessments/plans/${plan.plan.PlanId}/marks`, { marks })).data?.data;
    },
    onSuccess: () => {
      setMarkEdits({});
      queryClient.invalidateQueries({ queryKey: ['grd-marks', plan.plan.PlanId] });
      Swal.fire({ icon: 'success', title: t('academic.grading.marksSaved'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.grading.saveFailed'), text: errText(err, t) }),
  });

  const totalWeight = components.reduce((s, c) => s + (Number(c.weight) || 0), 0);

  // Pivot flat marksRows into student x component grid.
  const students = [...new Map(marksRows.map((r) => [r.StudentId, { StudentId: r.StudentId, StudentNumber: r.StudentNumber, FullName: r.FullName }])).values()];
  const componentCols = [...new Map(marksRows.map((r) => [r.ComponentId, { ComponentId: r.ComponentId, ComponentName: r.ComponentName, MaxMark: r.MaxMark }])).values()];

  return (
    <div>
      <div className="mb-3">
        <select className="form-select form-select-sm" style={{ width: 320 }} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
          <option value="">{t('academic.grading.selectSection')}</option>
          {sections.map((s) => (
            <option key={s.SectionId} value={s.SectionId}>{s.CourseCode} {s.SectionCode} — {s.CourseName}</option>
          ))}
        </select>
      </div>

      {!sectionId && <div className="text-muted text-center py-5">{t('academic.grading.selectSectionHint')}</div>}
      {sectionId && isLoading && <div className="text-muted text-center py-5">{t('common.loading')}</div>}

      {sectionId && !isLoading && !plan && (
        <div className="card shadow-sm">
          <div className="card-header fw-semibold">{t('academic.grading.setUpAssessmentPlan')}</div>
          <div className="card-body">
            {components.map((c, i) => (
              <div className="row g-2 mb-2 align-items-end" key={i}>
                <div className="col-md-3"><input className="form-control form-control-sm" placeholder={t('academic.grading.namePlaceholder')} value={c.componentName} onChange={(e) => setComponents(components.map((x, xi) => xi === i ? { ...x, componentName: e.target.value } : x))} /></div>
                <div className="col-md-3">
                  <select className="form-select form-select-sm" value={c.componentType} onChange={(e) => setComponents(components.map((x, xi) => xi === i ? { ...x, componentType: e.target.value } : x))}>
                    {COMPONENT_TYPES.map((type) => <option key={type} value={type}>{t(`academic.grading.componentTypes.${type}`)}</option>)}
                  </select>
                </div>
                <div className="col-md-2"><input type="number" className="form-control form-control-sm" placeholder={t('academic.grading.weightPlaceholder')} value={c.weight} onChange={(e) => setComponents(components.map((x, xi) => xi === i ? { ...x, weight: e.target.value } : x))} /></div>
                <div className="col-md-2"><input type="number" className="form-control form-control-sm" placeholder={t('academic.grading.maxMarkPlaceholder')} value={c.maxMark} onChange={(e) => setComponents(components.map((x, xi) => xi === i ? { ...x, maxMark: e.target.value } : x))} /></div>
                <div className="col-md-2">
                  {components.length > 1 && <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setComponents(components.filter((_, xi) => xi !== i))}>{t('academic.grading.remove')}</button>}
                </div>
              </div>
            ))}
            <div className="d-flex justify-content-between align-items-center mt-2">
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setComponents([...components, { componentName: '', componentType: 'Quiz', weight: '', maxMark: 100 }])}>{t('academic.grading.addComponent')}</button>
              <span className={`fw-semibold ${totalWeight === 100 ? 'text-success' : 'text-danger'}`}>{t('academic.grading.totalWeight', { percent: totalWeight })}</span>
            </div>
            <button type="button" className="btn btn-primary mt-3" disabled={totalWeight !== 100 || createPlan.isPending} onClick={() => createPlan.mutate()}>
              {t('academic.grading.createPlan')}
            </button>
          </div>
        </div>
      )}

      {sectionId && plan && (
        <div>
          <div className="d-flex justify-content-between align-items-center mb-3">
            <div>
              <StatusBadge status={plan.plan.Status} /> <span className="ms-2 text-muted">{t('academic.grading.totalWeightLabel', { percent: plan.plan.TotalWeight })}</span>
            </div>
            {plan.plan.Status === 'Draft' && (
              <button type="button" className="btn btn-sm btn-success" disabled={publish.isPending} onClick={() => publish.mutate()}>{t('academic.grading.publishPlan')}</button>
            )}
          </div>

          {plan.plan.Status !== 'Draft' && (
            <div className="card shadow-sm">
              <div className="card-header d-flex justify-content-between align-items-center">
                <span className="fw-semibold">{t('academic.grading.marks')}</span>
                <button type="button" className="btn btn-sm btn-outline-primary" disabled={Object.keys(markEdits).length === 0 || saveMarks.isPending} onClick={() => saveMarks.mutate()}>{t('academic.grading.saveMarks')}</button>
              </div>
              <div className="table-responsive">
                <table className="table table-sm mb-0">
                  <thead className="sis-datatable-head">
                    <tr>
                      <th>{t('academic.grading.student')}</th>
                      {componentCols.map((c) => <th key={c.ComponentId}>{c.ComponentName} (/{c.MaxMark})</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((st) => (
                      <tr key={st.StudentId}>
                        <td>{st.StudentNumber} — {st.FullName}</td>
                        {componentCols.map((c) => {
                          const row = marksRows.find((r) => r.StudentId === st.StudentId && r.ComponentId === c.ComponentId);
                          const key = `${c.ComponentId}:${st.StudentId}`;
                          return (
                            <td key={c.ComponentId} style={{ width: 110 }}>
                              <input
                                type="number"
                                className="form-control form-control-sm"
                                value={markEdits[key] ?? row?.Mark ?? ''}
                                onChange={(e) => setMarkEdits({ ...markEdits, [key]: e.target.value })}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* -------------------------------- Staff: Grade Sheets -------------------------------- */

function GradeSheetsTab({ term }) {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: sections = [] } = useSectionOptions(term);
  const [sectionId, setSectionId] = useState('');

  const { data: sheet, isLoading } = useQuery({
    queryKey: ['grd-sheet', sectionId],
    queryFn: async () => (await api.get(`/grades/sections/${sectionId}/sheet`)).data?.data,
    enabled: Boolean(sectionId),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['grd-sheet', sectionId] });

  const compute = useMutation({
    mutationFn: async () => (await api.post(`/grades/sections/${sectionId}/compute`)).data?.data,
    onSuccess: () => { invalidate(); Swal.fire({ icon: 'success', title: t('academic.grading.gradesComputed'), timer: 1500, showConfirmButton: false }); },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.grading.computeFailed'), text: errText(err, t) }),
  });

  const transition = useMutation({
    mutationFn: async (action) => (await api.post(`/grades/sheets/${sheet.sheet.SheetId}/${action}`)).data?.data,
    onSuccess: () => { invalidate(); Swal.fire({ icon: 'success', title: t('academic.grading.updated'), timer: 1500, showConfirmButton: false }); },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.grading.actionFailed'), text: errText(err, t) }),
  });

  return (
    <div>
      <div className="mb-3">
        <select className="form-select form-select-sm" style={{ width: 320 }} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
          <option value="">{t('academic.grading.selectSection')}</option>
          {sections.map((s) => (
            <option key={s.SectionId} value={s.SectionId}>{s.CourseCode} {s.SectionCode} — {s.CourseName}</option>
          ))}
        </select>
      </div>

      {!sectionId && <div className="text-muted text-center py-5">{t('academic.grading.selectSectionHint')}</div>}
      {sectionId && isLoading && <div className="text-muted text-center py-5">{t('common.loading')}</div>}

      {sectionId && !isLoading && !sheet && (
        <div className="text-center py-5">
          <p className="text-muted">{t('academic.grading.noGradeSheetYet')}</p>
          <button type="button" className="btn btn-primary" disabled={compute.isPending} onClick={() => compute.mutate()}>{t('academic.grading.computeGrades')}</button>
        </div>
      )}

      {sectionId && sheet && (
        <div className="card shadow-sm">
          <div className="card-header d-flex justify-content-between align-items-center">
            <StatusBadge status={sheet.sheet.Status} />
            <div className="d-flex gap-2">
              {sheet.sheet.Status === 'Draft' && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => compute.mutate()}>{t('academic.grading.recompute')}</button>}
              {sheet.sheet.Status === 'Draft' && <button type="button" className="btn btn-sm btn-primary" onClick={() => transition.mutate('submit')}>{t('academic.grading.submitAction')}</button>}
              {sheet.sheet.Status === 'Submitted' && <button type="button" className="btn btn-sm btn-success" onClick={() => transition.mutate('approve')}>{t('academic.grading.approve')}</button>}
              {sheet.sheet.Status === 'Approved' && <button type="button" className="btn btn-sm btn-success" onClick={() => transition.mutate('publish')}>{t('academic.grading.publish')}</button>}
            </div>
          </div>
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead className="sis-datatable-head"><tr><th>{t('academic.grading.student')}</th><th>{t('academic.grading.percentCol')}</th><th>{t('academic.grading.grade')}</th><th>{t('academic.grading.gpa')}</th><th>{t('academic.grading.passed')}</th></tr></thead>
              <tbody>
                {sheet.entries.map((e) => (
                  <tr key={e.EntryId}>
                    <td>{e.StudentNumber} — {e.FullName}</td>
                    <td>{e.TotalPercent}</td>
                    <td className="fw-semibold">{e.LetterGrade ?? '—'}</td>
                    <td>{e.GradePoints ?? '—'}</td>
                    <td>{e.IsPassed ? t('academic.grading.yes') : e.IsPassed === false ? t('academic.grading.no') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- Staff: Grade Change Requests -------------------------------- */

function GradeChangeTab() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const [openModal, setOpenModal] = useState(false);
  const [form, setForm] = useState({ sectionId: '', studentId: '', enrollmentId: '', oldGrade: '', newGrade: '', reason: '' });

  const { data, isLoading } = useQuery({
    queryKey: ['grd-change-requests'],
    queryFn: async () => (await api.get('/grades/change-requests')).data?.data,
  });

  const create = useMutation({
    mutationFn: async () => (await api.post('/grades/change-requests', {
      ...form,
      sectionId: Number(form.sectionId),
      studentId: Number(form.studentId),
      enrollmentId: Number(form.enrollmentId),
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['grd-change-requests'] });
      setOpenModal(false);
      setForm({ sectionId: '', studentId: '', enrollmentId: '', oldGrade: '', newGrade: '', reason: '' });
      Swal.fire({ icon: 'success', title: t('academic.grading.requestFiled'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.grading.couldNotFileRequest'), text: errText(err, t) }),
  });

  const decide = useMutation({
    mutationFn: async ({ id, action }) =>
      action === 'approve'
        ? (await api.post(`/grades/change-requests/${id}/approve`)).data?.data
        : (await api.post(`/grades/change-requests/${id}/reject`, { reason: 'Rejected by reviewer' })).data?.data,
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['grd-change-requests'] }); },
    onError: (err) => Swal.fire({ icon: 'error', title: t('academic.grading.actionFailed'), text: errText(err, t) }),
  });

  const canApprove = hasPermission('GRADE_CHANGE', 'APPROVE');

  return (
    <div>
      <div className="d-flex justify-content-end mb-3">
        <button type="button" className="btn btn-sm btn-primary" onClick={() => setOpenModal(true)}>{t('academic.grading.fileGradeChangeRequest')}</button>
      </div>
      <div className="card shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover mb-0">
            <thead className="sis-datatable-head"><tr><th>{t('academic.grading.requestNumber')}</th><th>{t('academic.grading.student')}</th><th>{t('academic.grading.oldToNew')}</th><th>{t('common.statusColumn')}</th>{canApprove && <th />}</tr></thead>
            <tbody>
              {isLoading && <tr><td colSpan={5} className="text-center py-4 text-muted">{t('common.loading')}</td></tr>}
              {!isLoading && (data?.rows ?? []).length === 0 && <tr><td colSpan={5} className="text-center py-4 text-muted">{t('academic.grading.noRequests')}</td></tr>}
              {(data?.rows ?? []).map((r) => (
                <tr key={r.RequestId}>
                  <td>{r.RequestNumber}</td>
                  <td>{r.StudentNumber} — {r.FullName}</td>
                  <td>{r.OldGrade} → {r.NewGrade}</td>
                  <td><StatusBadge status={r.Status} /></td>
                  {canApprove && (
                    <td className="text-end">
                      {(r.Status === 'Submitted' || r.Status === 'UnderReview') && (
                        <>
                          <button type="button" className="btn btn-sm btn-success me-1" onClick={() => decide.mutate({ id: r.RequestId, action: 'approve' })}>{t('academic.grading.approve')}</button>
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => decide.mutate({ id: r.RequestId, action: 'reject' })}>{t('academic.grading.reject')}</button>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {openModal && (
        <Modal
          title={t('academic.grading.fileGradeChangeRequest')}
          onClose={() => setOpenModal(false)}
          footer={<>
            <button type="button" className="btn btn-secondary" onClick={() => setOpenModal(false)}>{t('academic.grading.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={create.isPending} onClick={() => create.mutate()}>{t('academic.grading.submit')}</button>
          </>}
        >
          <div className="row g-2">
            <div className="col-4"><label className="form-label">{t('academic.grading.sectionId')}</label><input className="form-control" value={form.sectionId} onChange={(e) => setForm({ ...form, sectionId: e.target.value })} /></div>
            <div className="col-4"><StudentPicker label={t('academic.grading.student')} onResolve={(studentId) => setForm({ ...form, studentId })} /></div>
            <div className="col-4"><label className="form-label">{t('academic.grading.enrollmentId')}</label><input className="form-control" value={form.enrollmentId} onChange={(e) => setForm({ ...form, enrollmentId: e.target.value })} /></div>
            <div className="col-6"><label className="form-label">{t('academic.grading.oldGrade')}</label><input className="form-control" value={form.oldGrade} onChange={(e) => setForm({ ...form, oldGrade: e.target.value })} /></div>
            <div className="col-6"><label className="form-label">{t('academic.grading.newGrade')}</label><input className="form-control" value={form.newGrade} onChange={(e) => setForm({ ...form, newGrade: e.target.value })} /></div>
            <div className="col-12"><label className="form-label">{t('academic.grading.reason')}</label><textarea className="form-control" rows={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* -------------------------------- Student: GPA / Standing / Transcript -------------------------------- */

function MyGradesTab() {
  const { t } = useTranslation();
  const api = useApi();
  const { data: gpaHistory = [], isLoading: l1 } = useQuery({ queryKey: ['grd-my-gpa'], queryFn: async () => (await api.get('/grades/my/gpa-history')).data?.data ?? [] });
  const { data: standing = [] } = useQuery({ queryKey: ['grd-my-standing'], queryFn: async () => (await api.get('/grades/my/standing')).data?.data ?? [] });
  const { data: transcript = [], isLoading: l3 } = useQuery({ queryKey: ['grd-my-transcript'], queryFn: async () => (await api.get('/grades/my/transcript')).data?.data ?? [] });

  const latest = gpaHistory[gpaHistory.length - 1];
  const currentStanding = standing[standing.length - 1];

  if (l1 || l3) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  return (
    <div>
      <div className="row g-3 mb-4">
        <div className="col-md-4">
          <div className="card shadow-sm text-center"><div className="card-body">
            <div className="text-muted small">{t('academic.grading.cumulativeGpa')}</div>
            <div className="display-5 fw-bold">{latest?.CumulativeGPA ?? '—'}</div>
          </div></div>
        </div>
        <div className="col-md-4">
          <div className="card shadow-sm text-center"><div className="card-body">
            <div className="text-muted small">{t('academic.grading.termGpa')}</div>
            <div className="display-5 fw-bold">{latest?.TermGPA ?? '—'}</div>
          </div></div>
        </div>
        <div className="col-md-4">
          <div className="card shadow-sm text-center"><div className="card-body">
            <div className="text-muted small">{t('academic.grading.academicStanding')}</div>
            <div className="mt-2"><StatusBadge status={currentStanding?.AcademicStanding ?? 'GoodStanding'} /></div>
          </div></div>
        </div>
      </div>

      <div className="card shadow-sm">
        <div className="card-header fw-semibold d-flex align-items-center gap-2"><GraduationCap size={16} /> {t('academic.grading.transcript')}</div>
        <div className="table-responsive">
          <table className="table table-sm mb-0">
            <thead className="sis-datatable-head"><tr><th>{t('academic.grading.term')}</th><th>{t('academic.grading.course')}</th><th>{t('academic.grading.credits')}</th><th>{t('academic.grading.grade')}</th><th>{t('academic.grading.gpaPts')}</th></tr></thead>
            <tbody>
              {transcript.length === 0 && <tr><td colSpan={5} className="text-center py-4 text-muted">{t('academic.grading.noAcademicHistory')}</td></tr>}
              {transcript.map((r, i) => (
                <tr key={i}>
                  <td>{r.SemesterName} {r.AcademicYear}</td>
                  <td>{r.CourseCode} — {r.CourseName}</td>
                  <td>{r.CreditHours}</td>
                  <td className="fw-semibold">{r.FinalGrade ?? '—'}</td>
                  <td>{r.GradePoints ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function GradingPage() {
  const { t } = useTranslation();
  const { hasPermission, user } = useAuth();
  const term = useTermContext();
  const isStudent = user?.userType === 'Student';
  const canManageAssessments = hasPermission('ASSESSMENTS', 'CREATE');
  const canManageGrades = hasPermission('GRADES', 'UPDATE');
  const canFileChange = hasPermission('GRADE_CHANGE', 'CREATE');

  const tabs = isStudent
    ? ['My Grades']
    : [
        ...(canManageAssessments ? ['Assessments'] : []),
        ...(canManageGrades ? ['Grade Sheets'] : []),
        ...(canFileChange ? ['Grade Change Requests'] : []),
      ];
  const [tab, setTab] = useState(tabs[0]);

  const TAB_LABELS = {
    Assessments: t('academic.grading.tabAssessments'),
    'Grade Sheets': t('academic.grading.tabGradeSheets'),
    'Grade Change Requests': t('academic.grading.tabGradeChangeRequests'),
    'My Grades': t('academic.grading.tabMyGrades'),
  };

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2"><ClipboardCheck size={22} /> {t('academic.grading.title')}</h4>
        {!isStudent && tab !== 'Grade Change Requests' && (
          <select className="form-select form-select-sm" style={{ width: 200 }} value={term.semesterId} onChange={(e) => term.setSemesterId(e.target.value)}>
            {term.semesters.map((s) => <option key={s.SemesterId} value={s.SemesterId}>{s.SemesterName}{s.IsCurrent ? t('academic.grading.current') : ''}</option>)}
          </select>
        )}
      </div>

      <ul className="nav nav-tabs mb-4">
        {tabs.map((tabName) => (
          <li className="nav-item" key={tabName}>
            <button type="button" className={`nav-link ${tab === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>{TAB_LABELS[tabName]}</button>
          </li>
        ))}
      </ul>

      {tab === 'Assessments' && <AssessmentTab term={term} />}
      {tab === 'Grade Sheets' && <GradeSheetsTab term={term} />}
      {tab === 'Grade Change Requests' && <GradeChangeTab />}
      {tab === 'My Grades' && <MyGradesTab />}
    </div>
  );
}
