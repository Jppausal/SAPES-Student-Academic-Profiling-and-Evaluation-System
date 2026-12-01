/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { AppProvider, useApp } from './context/AppContext';
import { Navbar } from './components/layout/Navbar';
import { RateLimitNotice } from './components/layout/RateLimitNotice';
import { StudentPortal } from './components/student/StudentPortal';
import { StudentSearchPage } from './components/faculty/StudentSearchPage';
import { FacultyAcademicRecordsPage } from './components/faculty/FacultyAcademicRecordsPage';
import { FacultyEvaluationPage } from './components/faculty/FacultyEvaluationPage';
import { FacultyDashboardPage } from './components/faculty/FacultyDashboardPage';
import { DepartmentEnrollmentDashboard } from './components/faculty/DepartmentEnrollmentDashboard';
import { FacultyActivityLogs } from './components/faculty/FacultyActivityLogs';
import { FacultyWorkspaceHeader } from './components/faculty/FacultyWorkspaceHeader';
import { AdminPortal } from './components/admin/AdminPortal';
import { SuperAdminPortal } from './components/admin/SuperAdminPortal';
import { AuthLandingPage } from './pages/auth/AuthLandingPage';
import LoginPage from './pages/auth/LoginPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { EvaluationTarget, FacultyPage } from './types';
import { getDepartmentProgram } from './lib/academicPrograms';
import sapesBackground from './assets/branding/sapesbg.png';
import { useWorkspaceNotifications } from './hooks/useWorkspaceNotifications';

type AuthView = 'landing' | 'login' | 'forgot-password' | 'dashboard';
type StudentTab = 'dashboard' | 'records' | 'profile' | 'audit';

const UI_SESSION_KEYS = {
  AUTH_VIEW: 'sapes_auth_view_v1',
  ACTIVE_PAGE: 'sapes_active_page_v1',
} as const;

const isAuthView = (value: string | null): value is AuthView =>
  value === 'landing' || value === 'login' || value === 'forgot-password' || value === 'dashboard';

const isFacultyPage = (value: string | null): value is FacultyPage =>
  value === 'dashboard' || value === 'student-search' || value === 'evaluations' || value === 'student-records' || value === 'activity';

const AppContent: React.FC = () => {
  const { currentUser, sessionReady, serverStatus, login, loginWithGoogle } = useApp();
  const [authView, setAuthView] = useState<AuthView>(() => {
    const savedView = sessionStorage.getItem(UI_SESSION_KEYS.AUTH_VIEW);
    return currentUser ? 'dashboard' : (isAuthView(savedView) ? savedView : 'landing');
  });
  const [activePage, setActivePage] = useState<FacultyPage>(() => {
    const savedPage = sessionStorage.getItem(UI_SESSION_KEYS.ACTIVE_PAGE);
    return isFacultyPage(savedPage) ? savedPage : 'dashboard';
  });

  useEffect(() => {
    sessionStorage.setItem(UI_SESSION_KEYS.AUTH_VIEW, authView);
  }, [authView]);

  useEffect(() => {
    sessionStorage.setItem(UI_SESSION_KEYS.ACTIVE_PAGE, activePage);
  }, [activePage]);
  const [studentSearchQuery, setStudentSearchQuery] = useState('');
  const [studentActiveTab, setStudentActiveTab] = useState<StudentTab>('dashboard');
  const [studentNotificationsOpen, setStudentNotificationsOpen] = useState(false);
  const [facultyNotificationsOpen, setFacultyNotificationsOpen] = useState(false);
  const [evaluationTarget, setEvaluationTarget] = useState<EvaluationTarget | null>(null);
  const {
    notifications: workspaceNotifications,
    unreadCount: unreadNotificationsCount,
    notificationError,
    markAllRead: markWorkspaceNotificationsRead,
  } = useWorkspaceNotifications(currentUser?.id, currentUser?.role);

  useEffect(() => {
    if (!sessionReady) return;
    if (currentUser) {
      setAuthView('dashboard');
    } else if (authView === 'dashboard') {
      setAuthView('landing');
    }
  }, [authView, currentUser, sessionReady]);

  if (!sessionReady) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-screen min-h-[100dvh] items-center justify-center bg-slate-100 text-sm font-medium text-slate-500"
      >
        Validating your session…
      </div>
    );
  }

  if (authView === 'forgot-password') {
    return <ForgotPasswordPage onBack={() => setAuthView('login')} />;
  }

  if (authView === 'login' || authView === 'landing' || !currentUser) {
    return (
      <div className="relative min-h-screen min-h-[100dvh] bg-brand-950">
        <MotionConfig reducedMotion="user">
          <AnimatePresence initial={false}>
            {authView === 'login' ? (
              <motion.div
                key="login"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35, ease: 'easeInOut' }}
                className="absolute inset-0 min-h-screen min-h-[100dvh] bg-brand-950"
              >
                <LoginPage
                  onLogin={async (username, password, recaptchaToken) => {
                    const result = await login(username, password, recaptchaToken);
                    if (result.success) setAuthView('dashboard');
                    return result;
                  }}
                  onGoogleLogin={async (credential) => {
                    const result = await loginWithGoogle(credential);
                    if (result.success) setAuthView('dashboard');
                    return result;
                  }}
                  onBack={() => setAuthView('landing')}
                  onForgotPassword={() => setAuthView('forgot-password')}
                />
              </motion.div>
            ) : (
              <motion.div
                key="landing"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35, ease: 'easeInOut' }}
                className="absolute inset-0 min-h-screen min-h-[100dvh] bg-brand-950"
              >
                <AuthLandingPage onLogin={() => setAuthView('login')} />
              </motion.div>
            )}
          </AnimatePresence>
        </MotionConfig>
      </div>
    );
  }

  const navigateFacultyPage = (page: FacultyPage) => {
    setEvaluationTarget(null);
    setActivePage(page);
  };
  const departmentProgram = currentUser?.role === 'faculty'
    ? getDepartmentProgram(currentUser.departmentCode, currentUser.department)
    : undefined;
  const hasWorkspaceBackground = currentUser?.role === 'student' || currentUser?.role === 'faculty';

  return (
    <div
      className={`min-h-screen min-h-[100dvh] bg-slate-100/70 text-slate-900 flex flex-col font-sans selection:bg-brand-600 selection:text-white ${hasWorkspaceBackground ? 'bg-center bg-no-repeat bg-cover bg-scroll md:bg-fixed' : ''}`}
      style={hasWorkspaceBackground ? {
        backgroundImage: `url("${sapesBackground}")`,
      } : undefined}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-brand-600 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      {serverStatus === 'offline' && (
        <div
          role="alert"
          className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-center text-xs font-medium text-amber-900"
        >
          Unable to reach the SAPES API server. Some actions may fail until connectivity is restored.
        </div>
      )}
      <Navbar
        activePage={activePage}
        onNavigate={navigateFacultyPage}
        studentActiveTab={currentUser?.role === 'student' ? studentActiveTab : undefined}
        onStudentNavigate={currentUser?.role === 'student' ? setStudentActiveTab : undefined}
        onStudentNotificationsToggle={currentUser?.role === 'student'
          ? () => {
            if (!studentNotificationsOpen) markWorkspaceNotificationsRead();
            setStudentNotificationsOpen(!studentNotificationsOpen);
          }
          : undefined}
        studentNotificationsOpen={studentNotificationsOpen}
        unreadNotificationsCount={unreadNotificationsCount}
        activityNotifications={workspaceNotifications}
        notificationError={notificationError}
        facultyNotificationsOpen={facultyNotificationsOpen}
        onFacultyNotificationsToggle={currentUser?.role === 'faculty'
          ? () => {
            if (!facultyNotificationsOpen) markWorkspaceNotificationsRead();
            setFacultyNotificationsOpen(!facultyNotificationsOpen);
          }
          : undefined}
        onStudentSearch={(query) => {
          setStudentSearchQuery(query);
          setActivePage('student-search');
        }}
      />

      {currentUser?.role === 'faculty' && (
        <div className="border-b border-slate-200 bg-white px-4 sm:px-6 lg:hidden">
          <div className="mx-auto max-w-[1500px]">
            <FacultyWorkspaceHeader activePage={activePage} onNavigate={navigateFacultyPage} />
          </div>
        </div>
      )}

      <main id="main-content" className={`flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 ${currentUser?.role === 'admin' || currentUser?.role === 'superadmin' ? 'max-w-7xl' : 'max-w-[1500px]'}`}>
        {currentUser?.role === 'student' && (
          <StudentPortal
            activeTab={studentActiveTab}
            onActiveTabChange={setStudentActiveTab}
            notificationsOpen={studentNotificationsOpen}
            onNotificationsOpenChange={setStudentNotificationsOpen}
            activityNotifications={workspaceNotifications}
            notificationError={notificationError}
          />
        )}
        {currentUser?.role === 'faculty' && (
          !departmentProgram ? (
            <section role="alert" className="mx-auto max-w-2xl rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
              Your faculty account does not have a valid assigned department. Contact an administrator to update your account.
            </section>
          ) : <div key={activePage} className="workspace-page-transition">
            {activePage === 'student-search' ? <StudentSearchPage initialQuery={studentSearchQuery} />
              : activePage === 'student-records' ? <FacultyAcademicRecordsPage fixedProgram={departmentProgram} canApproveEnrollment={currentUser.isVerifiedEnrollmentOfficer} />
                : activePage === 'evaluations' ? <FacultyEvaluationPage initialTarget={evaluationTarget} fixedProgram={departmentProgram} />
                  : activePage === 'activity' ? <FacultyActivityLogs />
                    : (
                      currentUser.isVerifiedEnrollmentOfficer
                      ? <DepartmentEnrollmentDashboard
                          facultyName={currentUser.fullName}
                          facultyId={currentUser.facultyId || currentUser.employeeId || currentUser.id}
                          departmentName={currentUser.department}
                          onNavigate={navigateFacultyPage}
                        />
                      : <FacultyDashboardPage
                          facultyName={currentUser.fullName}
                          facultyId={currentUser.facultyId || currentUser.employeeId || currentUser.id}
                          department={currentUser.department}
                          fixedProgram={departmentProgram}
                          onNavigate={navigateFacultyPage}
                          onOpenEvaluation={(target) => {
                            setEvaluationTarget(target);
                            setActivePage('evaluations');
                          }}
                        />
                  )}
          </div>
        )}
        {currentUser?.role === 'admin' && <AdminPortal />}
        {currentUser?.role === 'superadmin' && <SuperAdminPortal />}
      </main>

      <footer className="mt-auto border-t border-slate-200 bg-white py-5">
        <div className="mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-1 px-4 text-xs text-slate-500 sm:flex-row sm:px-6 lg:px-8">
          <span>© 2026 Bukidnon State University · SAPES</span>
          <span>Student Enrollment & Academic Status Management System</span>
        </div>
      </footer>
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <AppContent />
      <RateLimitNotice />
    </AppProvider>
  );
}
