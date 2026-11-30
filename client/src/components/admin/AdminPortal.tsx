import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { UserAccount, UserRole } from '../../types';
import { UserManagementModal } from './UserManagementModal';
import { BackendAcademicRecordManager } from './BackendAcademicRecordManager';
import { AdminReportsView } from './AdminReportsView';
import { AdminSettings } from './AdminSettings';
import { ExecutiveAnalyticsDashboard } from './ExecutiveAnalyticsDashboard';
import { BulkStudentImportModal } from './BulkStudentImportModal';
import './admin-ui.css';
import {
  Users,
  Settings,
  GraduationCap,
  FileCheck2,
  Plus,
  Edit3,
  UserX,
  UserCheck,
  Search,
  AlertTriangle,
  BarChart3,
  Upload,
} from 'lucide-react';

export const AdminPortal: React.FC = () => {
  const {
    currentUser,
    users,
    deactivateUserAccount,
    reactivateUserAccount,
    updateUserAccountStatus,
  } = useApp();

  const [activeTab, setActiveTab] = useState<
    'users' | 'academic-records' | 'reports' | 'executive-dashboard' | 'settings'
  >('users');

  // User Management Modal State
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [userToEdit, setUserToEdit] = useState<UserAccount | null>(null);
  const [statusLoadingId, setStatusLoadingId] = useState<string | null>(null);
  const [userActionError, setUserActionError] = useState('');
  const [isBulkImportModalOpen, setIsBulkImportModalOpen] = useState(false);

  // User search
  const [userSearch, setUserSearch] = useState('');
  const operationalUsers = users.filter((u) => u.role === 'student' || u.role === 'faculty');
  const studentUsers = operationalUsers.filter((u) => u.role === 'student');
  const facultyUsers = operationalUsers.filter((u) => u.role === 'faculty');
  const [selectedAccountType, setSelectedAccountType] = useState<'student' | 'faculty'>('student');
  const accountTypeUsers = selectedAccountType === 'student' ? studentUsers : facultyUsers;
  const filteredUsers = accountTypeUsers.filter((u) => {
    const q = userSearch.toLowerCase();
    return (
      !q ||
      (u.fullName || '').toLowerCase().includes(q) ||
      (u.username || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q)
    );
  });
  const accountTypeLabel = selectedAccountType === 'student' ? 'Student' : 'Faculty';

  const handleUserStatus = async (userId: string, role: UserRole, active: boolean) => {
    setStatusLoadingId(userId);
    setUserActionError('');
    try {
      if (active) {
        await deactivateUserAccount(userId, role);
      } else {
        await reactivateUserAccount(userId, role);
      }
    } catch (error) {
      setUserActionError(error instanceof Error ? error.message : 'Unable to update user status.');
    } finally {
      setStatusLoadingId(null);
    }
  };

  const handleStatusSelect = async (
    userId: string,
    role: UserRole,
    status: 'active' | 'inactive' | 'suspended'
  ) => {
    setStatusLoadingId(userId);
    setUserActionError('');
    try {
      await updateUserAccountStatus(userId, role, status);
    } catch (error) {
      setUserActionError(error instanceof Error ? error.message : 'Unable to update user status.');
    } finally {
      setStatusLoadingId(null);
    }
  };

  return (
    <div className="admin-shell space-y-5">
      {/* Top Banner */}
      <header className="admin-workspace-header">
        <div>
          <div className="admin-context-line">
            <span className="admin-context-badge">
              Registrar Operations
            </span>
            <span>
              Admin: {currentUser?.fullName || 'Registrar Admin'}
            </span>
          </div>
          <h1>
            Administration
          </h1>
          <p>
            Manage student records, operational accounts, and academic reporting.
          </p>
        </div>

        <div className="shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsBulkImportModalOpen(true)}
            className="admin-secondary-button"
            title="Import student masterlists and demographic profiles via CSV or Excel"
          >
            <Upload className="w-4 h-4 text-indigo-600" />
            Bulk Import (CSV/Excel)
          </button>
          {activeTab === 'users' && (
            <button
              type="button"
              onClick={() => {
                setUserToEdit(null);
                setIsUserModalOpen(true);
              }}
              className="admin-primary-button"
            >
              <Plus className="w-4 h-4" />
              Create User Account
            </button>
          )}
        </div>
      </header>

      <div className="admin-navigation-layout">
        <nav className="admin-sidebar" aria-label="Administration">
          {[
            {
              title: 'Student records',
              items: [
                { id: 'academic-records', label: 'Academic records', icon: GraduationCap },
                { id: 'reports', label: 'Reports & masterlist', icon: FileCheck2 },
                { id: 'executive-dashboard', label: 'Executive analytics', icon: BarChart3 },
              ],
            },
            {
              title: 'Operations',
              items: [
                { id: 'users', label: 'Operational accounts', icon: Users },
                { id: 'settings', label: 'Academic period', icon: Settings },
              ],
            },
          ].map(group => <div className="admin-nav-group" key={group.title}>
            <p>{group.title}</p>
            {group.items.map(item => <button key={item.id} type="button" aria-current={activeTab === item.id ? 'page' : undefined} className={activeTab === item.id ? 'is-active' : ''} onClick={() => setActiveTab(item.id as typeof activeTab)}><item.icon aria-hidden="true" /><span>{item.label}</span>{item.id === 'users' && <small>{operationalUsers.length}</small>}</button>)}
          </div>)}
          <p className="admin-sidebar-note">Personal password and notification preferences are in <strong>My account</strong>, under your profile menu.</p>
        </nav>
        <main key={activeTab} className="admin-content workspace-page-transition" aria-label="Selected administration section">
      {/* TAB 1: USERS & ACCESS CONTROL */}
      {activeTab === 'settings' && <AdminSettings scope="admin" />}
      {activeTab === 'users' && (
        <div
          id="admin-accounts-panel"
          className="admin-page-stack"
          role="tabpanel"
          aria-labelledby={`admin-${selectedAccountType}-accounts-tab`}
        >
        <div className="admin-tabs" role="tablist" aria-label="Account type">
          <button
            id="admin-student-accounts-tab"
            type="button"
            role="tab"
            aria-selected={selectedAccountType === 'student'}
            aria-controls="admin-accounts-panel"
            className={`admin-tab ${selectedAccountType === 'student' ? 'is-active' : ''}`}
            onClick={() => setSelectedAccountType('student')}
          >
            <GraduationCap aria-hidden="true" />
            <span>Students</span>
            <span className="admin-count">{studentUsers.length}</span>
          </button>
          <button
            id="admin-faculty-accounts-tab"
            type="button"
            role="tab"
            aria-selected={selectedAccountType === 'faculty'}
            aria-controls="admin-accounts-panel"
            className={`admin-tab ${selectedAccountType === 'faculty' ? 'is-active' : ''}`}
            onClick={() => setSelectedAccountType('faculty')}
          >
            <Users aria-hidden="true" />
            <span>Faculty</span>
            <span className="admin-count">{facultyUsers.length}</span>
          </button>
        </div>
          {userActionError && (
            <p role="alert" className="admin-alert admin-alert-error">
              {userActionError}
            </p>
          )}
        <section className="admin-panel admin-toolbar" aria-label={`${accountTypeLabel} account search`}>
            <div className="admin-search-control">
              <Search />
            <label htmlFor="admin-user-search" className="sr-only">Search {accountTypeLabel.toLowerCase()} accounts</label>
              <input
                id="admin-user-search"
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
              placeholder={`Search ${accountTypeLabel.toLowerCase()} accounts by name, username, or email...`}
              />
            </div>
            <span className="admin-count">
            {accountTypeLabel} Accounts: <strong className="text-slate-900">{accountTypeUsers.length}</strong>
            </span>
          </section>

          <section className="admin-panel overflow-hidden">
            <div className="admin-table-wrap">
            <table className="admin-table" aria-label={`${accountTypeLabel} accounts`}>
                <thead>
                  <tr>
                    <th className="py-3 px-4">User Details</th>
                    <th className="py-3 px-4">Role & Access Tier</th>
                    <th className="py-3 px-4">Identifier / ID</th>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4">Account Status</th>
                    <th className="py-3 px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((u) => (
                    <tr
                      key={u.id}
                      className={!u.isActive ? 'admin-table-row-muted' : undefined}
                    >
                      <td className="py-3 px-4">
                        <span className="admin-table-primary">{u.fullName}</span>
                        <span className="admin-table-secondary">{u.email}</span>
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={`admin-badge ${
                            u.role === 'admin'
                              ? 'admin-badge-violet'
                              : u.role === 'faculty'
                              ? 'admin-badge-blue'
                              : 'admin-badge-green'
                          }`}
                        >
                          {u.role === 'admin' ? 'Registrar Admin' : u.role}
                        </span>
                      </td>

                      <td className="admin-mono font-semibold">
                        {u.studentNumber || u.facultyId || u.employeeId || 'N/A'}
                      </td>

                      <td className="py-3 px-4 text-slate-600">{u.department}</td>

                      <td className="py-3 px-4">
                        {u.accountStatus === 'suspended' ? (
                          <span className="admin-badge admin-badge-amber">
                            <AlertTriangle className="h-3 w-3 text-amber-600" /> Suspended
                          </span>
                        ) : u.isActive ? (
                          <span className="admin-badge admin-badge-green">
                            <UserCheck className="w-3 h-3 text-emerald-600" /> Active
                          </span>
                        ) : (
                          <span className="admin-badge admin-badge-red">
                            <UserX className="w-3 h-3 text-rose-600" /> Inactive
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center">
                        <div className="admin-row-actions">
                          <button
                            onClick={() => {
                              setUserToEdit(u);
                              setIsUserModalOpen(true);
                            }}
                            className="admin-icon-button"
                            title="Edit User Information"
                            aria-label={`Edit ${u.fullName || u.username}`}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>

                          {u.isActive ? (
                            <button
                              onClick={() => handleUserStatus(u.id, u.role, true)}
                              disabled={statusLoadingId === u.id}
                              className="admin-danger-button min-h-0 px-2.5 py-1.5 text-[11px]"
                              title="Deactivate Account"
                            >
                              Deactivate
                            </button>
                          ) : (
                            <button
                              onClick={() => handleUserStatus(u.id, u.role, false)}
                              disabled={statusLoadingId === u.id}
                              className="admin-success-button min-h-0 px-2.5 py-1.5 text-[11px]"
                              title="Reactivate Account"
                            >
                              Reactivate
                            </button>
                          )}
                          {u.accountStatus !== 'suspended' && (
                            <button
                              onClick={() => handleStatusSelect(u.id, u.role, 'suspended')}
                              disabled={statusLoadingId === u.id}
                              className="admin-warning-button min-h-0 px-2.5 py-1.5 text-[11px]"
                              title="Suspend Account"
                            >
                              Suspend
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredUsers.length === 0 && (
                    <tr>
                      <td colSpan={6} className="admin-empty-state">
                        <Users />
                        <strong>
                          {userSearch
                            ? `No matching ${accountTypeLabel.toLowerCase()} accounts`
                            : `No ${accountTypeLabel.toLowerCase()} accounts yet`}
                        </strong>
                        <span>
                          {userSearch
                            ? 'Try a different name, email, or username.'
                            : `Create a ${accountTypeLabel.toLowerCase()} account to get started.`}
                        </span>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          </div>
        </div>
      )}

      {/* TAB 2: ACADEMIC RECORDS & MAJOR GWA CONFIGURATION */}
      {activeTab === 'academic-records' && <BackendAcademicRecordManager />}
      {/* TAB 3: INSTITUTIONAL REPORTS */}
      {activeTab === 'reports' && <AdminReportsView />}
      {/* TAB 4: EXECUTIVE ANALYTICS (DEAN'S OVERVIEW) */}
      {activeTab === 'executive-dashboard' && <ExecutiveAnalyticsDashboard />}

      </main>
      </div>
      {/* MODALS */}
      {isUserModalOpen && (
        <UserManagementModal
          isOpen={isUserModalOpen}
          onClose={() => {
            setIsUserModalOpen(false);
            setUserToEdit(null);
          }}
          userToEdit={userToEdit}
        />
      )}

      {isBulkImportModalOpen && (
        <BulkStudentImportModal
          isOpen={isBulkImportModalOpen}
          onClose={() => setIsBulkImportModalOpen(false)}
        />
      )}

    </div>
  );
};
