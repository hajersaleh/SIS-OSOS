/**
 * DegreeAuditPage — "what's left to graduate" report (WP-3.1). Computed live
 * server-side from Academic Structure + real enrollment data, no caching
 * table. Student self-service via `/degree-audit/my`; staff/advisor look up
 * any student via the same `StudentPicker` + `/degree-audit/:studentId`
 * pattern already used by AcademicRecordsPage.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { GraduationCap, TriangleAlert, CheckCircle2, Clock, Circle } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import StudentPicker from '../../components/common/StudentPicker';

const STATUS_ICON = {
  completed: <CheckCircle2 size={16} style={{ color: 'var(--sis-success, #198754)' }} />,
  inProgress: <Clock size={16} style={{ color: 'var(--sis-secondary)' }} />,
  notTaken: <Circle size={16} className="text-muted" />,
};

function CategoryCard({ category, t }) {
  const pct = category.requiredCredits > 0
    ? Math.min(100, Math.round((category.earnedCredits / category.requiredCredits) * 100))
    : 0;

  return (
    <div className="card shadow-sm mb-3">
      <div className="card-body">
        <div className="d-flex justify-content-between align-items-start mb-2">
          <div>
            <h6 className="mb-0">{category.categoryName}</h6>
            <span className="text-muted small">{t(`degreeAudit.categoryTypes.${category.categoryType}`, category.categoryType)}</span>
          </div>
          <div className="text-end">
            <div className="fw-bold">{category.earnedCredits} / {category.requiredCredits}</div>
            <div className="text-muted small">{t('degreeAudit.creditsEarned')}</div>
          </div>
        </div>
        <div className="progress mb-3" style={{ height: 8 }}>
          <div
            className="progress-bar"
            role="progressbar"
            style={{ width: `${pct}%`, background: 'var(--sis-primary)' }}
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          />
        </div>
        {category.inProgressCredits > 0 && (
          <div className="text-muted small mb-2">{t('degreeAudit.inProgressCredits', { count: category.inProgressCredits })}</div>
        )}
        <table className="table table-sm mb-0">
          <tbody>
            {category.courses.map((c) => (
              <tr key={c.courseId}>
                <td style={{ width: 24 }}>{STATUS_ICON[c.status] ?? STATUS_ICON.notTaken}</td>
                <td>{c.courseCode} — {c.courseName}</td>
                <td className="text-muted small">{c.creditHours} {t('degreeAudit.cr')}</td>
                <td className="text-muted small">{c.grade ?? (c.status === 'inProgress' ? c.semesterName : '')}</td>
              </tr>
            ))}
            {category.courses.length === 0 && (
              <tr><td colSpan={4} className="text-muted text-center py-2">{t('degreeAudit.noCoursesListed')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AuditView({ studentId, label, t }) {
  const api = useApi();
  const url = studentId ? `/degree-audit/${studentId}` : '/degree-audit/my';

  const { data, isLoading, error } = useQuery({
    queryKey: ['degree-audit', studentId],
    queryFn: async () => (await api.get(url)).data?.data,
  });

  if (isLoading) return <div className="text-muted text-center py-5">{t('common.loading')}</div>;
  if (error) return <div className="alert alert-danger">{error?.response?.data?.error?.message || t('common.requestFailed')}</div>;
  if (!data) return null;

  const { totals, categories, unmetPrerequisites, planCode, planName, programName, programCreditHoursRequired } = data;

  return (
    <div>
      {label && <h6 className="text-muted mb-3">{label}</h6>}
      <div className="card shadow-sm mb-4" style={{ background: 'linear-gradient(155deg, var(--sis-primary) 0%, var(--sis-primary-dark) 100%)', color: 'var(--sis-text-inverse)' }}>
        <div className="card-body">
          <div className="d-flex justify-content-between flex-wrap gap-3">
            <div>
              <div className="small" style={{ color: 'var(--sis-secondary-light)' }}>{programName}</div>
              <div className="fw-bold">{planName ?? planCode ?? t('degreeAudit.noStudyPlan')}</div>
            </div>
            <div className="row g-4 text-center">
              <div className="col-auto">
                <div className="h4 mb-0">{totals.earnedCredits}</div>
                <div className="small" style={{ color: 'var(--sis-secondary-light)' }}>{t('degreeAudit.earned')}</div>
              </div>
              <div className="col-auto">
                <div className="h4 mb-0">{totals.inProgressCredits}</div>
                <div className="small" style={{ color: 'var(--sis-secondary-light)' }}>{t('degreeAudit.inProgress')}</div>
              </div>
              <div className="col-auto">
                <div className="h4 mb-0">{totals.remainingCredits}</div>
                <div className="small" style={{ color: 'var(--sis-secondary-light)' }}>{t('degreeAudit.remaining')}</div>
              </div>
              <div className="col-auto">
                <div className="h4 mb-0">{programCreditHoursRequired ?? '—'}</div>
                <div className="small" style={{ color: 'var(--sis-secondary-light)' }}>{t('degreeAudit.programTotal')}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {unmetPrerequisites?.length > 0 && (
        <div className="alert alert-warning d-flex align-items-start gap-2">
          <TriangleAlert size={18} className="mt-1 flex-shrink-0" />
          <div>
            <strong>{t('degreeAudit.unmetPrerequisites')}</strong>
            <ul className="mb-0 mt-1">
              {unmetPrerequisites.map((u, i) => (
                <li key={i}>{t('degreeAudit.prereqLine', { course: u.courseCode ?? u.CourseCode, prereq: u.prerequisiteCode ?? u.PrerequisiteCode })}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {categories.length === 0 ? (
        <div className="alert alert-secondary">{t('degreeAudit.noCurriculumDefined')}</div>
      ) : (
        categories.map((cat) => <CategoryCard key={cat.categoryId} category={cat} t={t} />)
      )}
    </div>
  );
}

export default function DegreeAuditPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isStudent = user?.userType === 'Student';
  const [resolvedStudent, setResolvedStudent] = useState(null);

  return (
    <div className="container-fluid py-3">
      <h4 className="mb-4 d-flex align-items-center gap-2">
        <GraduationCap size={22} /> {t('degreeAudit.title')}
      </h4>

      {isStudent ? (
        <AuditView studentId={null} t={t} />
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
            <AuditView studentId={resolvedStudent.id} label={resolvedStudent.label} t={t} />
          ) : (
            <div className="text-muted text-center py-5">{t('students.searchForStudent')}</div>
          )}
        </>
      )}
    </div>
  );
}
