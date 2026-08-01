/**
 * AcademicRecordsPage — PRD module 11 (Academic Records).
 *
 * Student (ACADEMIC_RECORDS.READ/TRANSCRIPTS.READ): own official GPA history,
 *   academic standing, and full transcript.
 * Staff (ACADEMIC_RECORDS.*, e.g. Administrator/Registrar): look up any
 *   student's record via the same staff-shaped /grades/students/:id/* routes
 *   GradingPage's staff tools already rely on.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import StatusBadge from '../../components/common/StatusBadge';
import StudentPicker from '../../components/common/StudentPicker';

function RecordView({ studentId, label }) {
  const { t } = useTranslation();
  const api = useApi();
  const base = studentId ? `/grades/students/${studentId}` : '/grades/my';

  const { data: gpaHistory = [], isLoading: l1 } = useQuery({
    queryKey: ['records-gpa', studentId],
    queryFn: async () => (await api.get(`${base}/gpa-history`)).data?.data ?? [],
  });
  const { data: standing = [] } = useQuery({
    queryKey: ['records-standing', studentId],
    queryFn: async () => (await api.get(`${base}/standing`)).data?.data ?? [],
  });
  const { data: transcript = [], isLoading: l3 } = useQuery({
    queryKey: ['records-transcript', studentId],
    queryFn: async () => (await api.get(`${base}/transcript`)).data?.data ?? [],
  });

  const latest = gpaHistory[gpaHistory.length - 1];
  const currentStanding = standing[standing.length - 1];
  const totalCredits = transcript.reduce((sum, r) => sum + Number(r.CreditHours ?? 0), 0);

  if (l1 || l3) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;

  return (
    <div>
      {label && <h6 className="text-muted mb-3">{label}</h6>}
      <div className="row g-3 mb-4">
        <div className="col-sm-6 col-lg-3">
          <div className="card shadow-sm text-center">
            <div className="card-body">
              <div className="text-muted small">{t('students.cumulativeGpa')}</div>
              <div className="display-6 fw-bold">{latest?.CumulativeGPA ?? '—'}</div>
            </div>
          </div>
        </div>
        <div className="col-sm-6 col-lg-3">
          <div className="card shadow-sm text-center">
            <div className="card-body">
              <div className="text-muted small">{t('students.termGpa')}</div>
              <div className="display-6 fw-bold">{latest?.TermGPA ?? '—'}</div>
            </div>
          </div>
        </div>
        <div className="col-sm-6 col-lg-3">
          <div className="card shadow-sm text-center">
            <div className="card-body">
              <div className="text-muted small">{t('students.academicStanding')}</div>
              <div className="mt-2"><StatusBadge status={currentStanding?.AcademicStanding ?? 'GoodStanding'} /></div>
            </div>
          </div>
        </div>
        <div className="col-sm-6 col-lg-3">
          <div className="card shadow-sm text-center">
            <div className="card-body">
              <div className="text-muted small">{t('students.totalCreditsEarned')}</div>
              <div className="display-6 fw-bold">{totalCredits}</div>
            </div>
          </div>
        </div>
      </div>

      <div className="card shadow-sm">
        <div className="card-header fw-semibold">{t('students.officialTranscript')}</div>
        <div className="table-responsive">
          <table className="table table-sm mb-0">
            <thead className="sis-datatable-head">
              <tr><th>{t('students.term')}</th><th>{t('students.course')}</th><th>{t('students.credits')}</th><th>{t('students.grade')}</th><th>{t('students.gpaPts')}</th></tr>
            </thead>
            <tbody>
              {transcript.length === 0 && (
                <tr><td colSpan={5} className="text-center py-4 text-muted">{t('students.noAcademicHistory')}</td></tr>
              )}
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

export default function AcademicRecordsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isStudent = user?.userType === 'Student';
  const [resolvedStudent, setResolvedStudent] = useState(null);

  return (
    <div className="container-fluid py-3">
      <h4 className="mb-4 d-flex align-items-center gap-2">
        <FileText size={22} /> {t('students.academicRecords')}
      </h4>

      {isStudent ? (
        <RecordView studentId={null} />
      ) : (
        <>
          <div className="card shadow-sm mb-4">
            <div className="card-body">
              <StudentPicker
                label={t('students.lookUpStudent')}
                onResolve={(id, s) => setResolvedStudent({ id, label: `${s.FullName} (${s.StudentNumber})` })}
              />
            </div>
          </div>
          {resolvedStudent ? (
            <RecordView studentId={resolvedStudent.id} label={resolvedStudent.label} />
          ) : (
            <div className="text-muted text-center py-5">{t('students.searchForStudent')}</div>
          )}
        </>
      )}
    </div>
  );
}
