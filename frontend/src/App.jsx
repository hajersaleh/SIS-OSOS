import { useEffect } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';

import MainLayout from './components/layout/MainLayout.jsx';
import ProtectedRoute from './components/routing/ProtectedRoute.jsx';
import RoleGuard from './components/routing/RoleGuard.jsx';
import LoginPage from './pages/auth/LoginPage.jsx';
import AdmissionsPortalPage from './pages/public/AdmissionsPortalPage.jsx';
import VerifyTranscriptPage from './pages/public/VerifyTranscriptPage.jsx';
import DashboardPage from './pages/dashboard/DashboardPage.jsx';
import StudentListPage from './pages/students/StudentListPage.jsx';
import StudentDetailPage from './pages/students/StudentDetailPage.jsx';
import AcademicRecordsPage from './pages/students/AcademicRecordsPage.jsx';
import GraduationPage from './pages/students/GraduationPage.jsx';
import AcademicStructurePage from './pages/masters/AcademicStructurePage.jsx';
import CurriculumPage from './pages/academic/CurriculumPage.jsx';
import RegistrationPage from './pages/academic/RegistrationPage.jsx';
import TimetablePage from './pages/academic/TimetablePage.jsx';
import AttendancePage from './pages/academic/AttendancePage.jsx';
import ExaminationsPage from './pages/academic/ExaminationsPage.jsx';
import GradingPage from './pages/academic/GradingPage.jsx';
import FinancePage from './pages/finance/FinancePage.jsx';
import ScholarshipPage from './pages/finance/ScholarshipPage.jsx';
import FeeStructurePage from './pages/finance/FeeStructurePage.jsx';
import FinanceAdminPage from './pages/finance/FinanceAdminPage.jsx';
import AdvisoryPage from './pages/advisory/AdvisoryPage.jsx';
import AppointmentsPage from './pages/appointments/AppointmentsPage.jsx';
import CreditTransferPage from './pages/academic/CreditTransferPage.jsx';
import StudentServicesPage from './pages/students/StudentServicesPage.jsx';
import DegreeAuditPage from './pages/academic/DegreeAuditPage.jsx';
import ReportsPage from './pages/reports/ReportsPage.jsx';
import NotificationsPage from './pages/notifications/NotificationsPage.jsx';
import AuditPage from './pages/admin/AuditPage.jsx';
import IntegrityExceptionsPage from './pages/admin/IntegrityExceptionsPage.jsx';
import SystemConfigPage from './pages/admin/SystemConfigPage.jsx';
import ApplicationsPage from './pages/admissions/ApplicationsPage.jsx';
import ApplicationDetailPage from './pages/admissions/ApplicationDetailPage.jsx';
import OffersPage from './pages/admissions/OffersPage.jsx';
import UsersPage from './pages/admin/UsersPage.jsx';
import RolesPage from './pages/admin/RolesPage.jsx';
import NumberingPage from './pages/admin/NumberingPage.jsx';
import WorkflowsPage from './pages/admin/WorkflowsPage.jsx';
import SecurityPage from './pages/account/SecurityPage.jsx';
import NotFoundPage from './pages/errors/NotFoundPage.jsx';
import { RESOURCES } from './config/permissions.js';

/**
 * Root application component: wires session-expiry handling and top-level routes.
 * Feature modules register their own nested routes; this file owns the shell.
 */
export default function App() {
  const navigate = useNavigate();

  useEffect(() => {
    const onExpired = () => navigate('/auth/login', { replace: true });
    window.addEventListener('sis:session-expired', onExpired);
    return () => window.removeEventListener('sis:session-expired', onExpired);
  }, [navigate]);

  return (
    <Routes>
      <Route path="/auth/login" element={<LoginPage />} />
      <Route path="/main" element={<AdmissionsPortalPage />} />
      <Route path="/verify/:code" element={<VerifyTranscriptPage />} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <MainLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<DashboardPage />} />

        <Route
          path="students"
          element={
            <RoleGuard resource={RESOURCES.STUDENTS} action="READ">
              <StudentListPage />
            </RoleGuard>
          }
        />

        <Route
          path="students/:id"
          element={
            <RoleGuard resource={RESOURCES.STUDENTS} action="READ">
              <StudentDetailPage />
            </RoleGuard>
          }
        />

        <Route
          path="students/records"
          element={
            <RoleGuard resource={RESOURCES.ACADEMIC_RECORDS} action="READ">
              <AcademicRecordsPage />
            </RoleGuard>
          }
        />

        <Route
          path="students/graduation"
          element={
            <RoleGuard resource={RESOURCES.GRADUATION} action="READ">
              <GraduationPage />
            </RoleGuard>
          }
        />

        <Route
          path="students/services"
          element={
            <RoleGuard resource={RESOURCES.SERVICE_REQUEST} action="READ">
              <StudentServicesPage />
            </RoleGuard>
          }
        />

        <Route
          path="admissions/applications"
          element={
            <RoleGuard resource={RESOURCES.APPLICATIONS} action="READ">
              <ApplicationsPage />
            </RoleGuard>
          }
        />
        <Route
          path="admissions/applications/:id"
          element={
            <RoleGuard resource={RESOURCES.APPLICATIONS} action="READ">
              <ApplicationDetailPage />
            </RoleGuard>
          }
        />
        <Route
          path="admissions/offers"
          element={
            <RoleGuard resource={RESOURCES.OFFERS} action="READ">
              <OffersPage />
            </RoleGuard>
          }
        />

        <Route
          path="academic/structure"
          element={
            <RoleGuard resource={RESOURCES.MASTERS} action="READ">
              <AcademicStructurePage />
            </RoleGuard>
          }
        />
        <Route
          path="academic/curriculum"
          element={
            <RoleGuard resource={RESOURCES.COURSE} action="READ">
              <CurriculumPage />
            </RoleGuard>
          }
        />
        <Route
          path="academic/registration"
          element={
            <RoleGuard resource={RESOURCES.REGISTRATION} action="READ">
              <RegistrationPage />
            </RoleGuard>
          }
        />
        <Route
          path="academic/timetable"
          element={
            <RoleGuard resource={RESOURCES.TIMETABLE} action="READ">
              <TimetablePage />
            </RoleGuard>
          }
        />
        <Route
          path="academic/attendance"
          element={
            <RoleGuard resource={RESOURCES.ATTENDANCE} action="READ">
              <AttendancePage />
            </RoleGuard>
          }
        />
        <Route
          path="academic/examinations"
          element={
            <RoleGuard resource={RESOURCES.EXAMS} action="READ">
              <ExaminationsPage />
            </RoleGuard>
          }
        />
        <Route
          path="academic/grading"
          element={
            <RoleGuard resource={RESOURCES.GRADES} action="READ">
              <GradingPage />
            </RoleGuard>
          }
        />
        <Route
          path="finance/billing"
          element={
            <RoleGuard resource={RESOURCES.INVOICES} action="READ">
              <FinancePage />
            </RoleGuard>
          }
        />
        <Route
          path="finance/sponsorship"
          element={
            <RoleGuard resource={RESOURCES.SPONSORSHIP} action="READ">
              <FinancePage />
            </RoleGuard>
          }
        />
        <Route
          path="finance/scholarship"
          element={
            <RoleGuard resource={RESOURCES.SCHOLARSHIP} action="READ">
              <ScholarshipPage />
            </RoleGuard>
          }
        />
        <Route
          path="finance/fee-structure"
          element={
            <RoleGuard resource={RESOURCES.FEE_STRUCTURE} action="READ">
              <FeeStructurePage />
            </RoleGuard>
          }
        />
        <Route
          path="finance/administration"
          element={
            <RoleGuard resource={RESOURCES.DISCOUNTS} action="READ">
              <FinanceAdminPage />
            </RoleGuard>
          }
        />
        <Route
          path="advisory"
          element={
            <RoleGuard resource={RESOURCES.ADVISORY} action="READ">
              <AdvisoryPage />
            </RoleGuard>
          }
        />
        <Route
          path="appointments"
          element={
            <RoleGuard resource={RESOURCES.APPOINTMENTS} action="READ">
              <AppointmentsPage />
            </RoleGuard>
          }
        />
        <Route
          path="academic/credit-transfer"
          element={
            <RoleGuard resource={RESOURCES.CREDIT_TRANSFER} action="READ">
              <CreditTransferPage />
            </RoleGuard>
          }
        />
        <Route
          path="academic/degree-audit"
          element={
            <RoleGuard resource={RESOURCES.ACADEMIC_RECORDS} action="READ">
              <DegreeAuditPage />
            </RoleGuard>
          }
        />
        <Route
          path="notifications"
          element={
            <RoleGuard resource={RESOURCES.NOTIFICATIONS} action="READ">
              <NotificationsPage />
            </RoleGuard>
          }
        />
        <Route
          path="reports"
          element={
            <RoleGuard resource={RESOURCES.REPORTS} action="READ">
              <ReportsPage />
            </RoleGuard>
          }
        />
        <Route
          path="admin/users"
          element={
            <RoleGuard resource={RESOURCES.USERS} action="READ">
              <UsersPage />
            </RoleGuard>
          }
        />
        <Route
          path="admin/roles"
          element={
            <RoleGuard resource={RESOURCES.ROLES} action="READ">
              <RolesPage />
            </RoleGuard>
          }
        />
        <Route
          path="admin/numbering"
          element={
            <RoleGuard resource={RESOURCES.NUMBERING} action="READ">
              <NumberingPage />
            </RoleGuard>
          }
        />
        <Route
          path="admin/audit"
          element={
            <RoleGuard resource={RESOURCES.AUDIT} action="READ">
              <AuditPage />
            </RoleGuard>
          }
        />
        <Route
          path="admin/integrity"
          element={
            <RoleGuard resource={RESOURCES.AUDIT} action="READ">
              <IntegrityExceptionsPage />
            </RoleGuard>
          }
        />
        <Route
          path="admin/workflows"
          element={
            <RoleGuard resource={RESOURCES.WORKFLOW} action="READ">
              <WorkflowsPage />
            </RoleGuard>
          }
        />
        <Route
          path="admin/system"
          element={
            <RoleGuard resource={RESOURCES.SYSTEM_CONFIG} action="READ">
              <SystemConfigPage />
            </RoleGuard>
          }
        />

        <Route path="account/security" element={<SecurityPage />} />

        {/* Feature module routes are appended here by the frontend feature agents. */}

        <Route path="*" element={<NotFoundPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
