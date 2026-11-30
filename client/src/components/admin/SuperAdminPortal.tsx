import React, { useMemo, useState } from 'react';
import { Activity, DatabaseBackup, KeyRound, Plus, Search, Settings, ShieldCheck, Users } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { UserAccount } from '../../types';
import { AdminSettings } from './AdminSettings';
import { BackupRecoveryPanel } from './BackupRecoveryPanel';
import { RolePermissionsPanel } from './RolePermissionsPanel';
import { SystemAuditLogsView } from './SystemAuditLogsView';
import { UserManagementModal } from './UserManagementModal';

type SuperAdminTab = 'admins' | 'permissions' | 'settings' | 'backups' | 'logs';
type ManagedAccountRole = 'admin' | 'superadmin';
const MANAGED_ACCOUNT_ROLES: ManagedAccountRole[] = ['admin', 'superadmin'];

export const SuperAdminPortal: React.FC = () => {
  const { currentUser, users, updateUserAccountStatus } = useApp();
  const [activeTab, setActiveTab] = useState<SuperAdminTab>('admins');
  const [accountRole, setAccountRole] = useState<ManagedAccountRole>('admin');
  const [search, setSearch] = useState('');
  const [userToEdit, setUserToEdit] = useState<UserAccount | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [statusLoadingId, setStatusLoadingId] = useState<string | null>(null);

  const accountCounts = useMemo(() => ({
    admin: users.filter((user) => user.role === 'admin').length,
    superadmin: users.filter((user) => user.role === 'superadmin').length,
  }), [users]);

  const accounts = useMemo(() => users.filter((user) => {
    if (user.role !== accountRole) return false;
    const query = search.trim().toLowerCase();
    return !query || [user.fullName, user.username, user.email]
      .some((value) => value.toLowerCase().includes(query));
  }), [users, accountRole, search]);

  const setAccountStatus = async (user: UserAccount, status: 'active' | 'inactive' | 'suspended') => {
    setStatusLoadingId(user.id);
    setStatusError('');
    try {
      await updateUserAccountStatus(user.id, user.role, status);
    } catch (error) {
      setStatusError(error instanceof Error ? error.message : 'Unable to update administrator status.');
    } finally {
      setStatusLoadingId(null);
    }
  };

  const closeModal = () => {
    setModalOpen(false);
    setUserToEdit(null);
  };

  return (
    <div className="admin-shell space-y-5">
      <header className="admin-workspace-header">
        <div>
          <div className="admin-context-line">
            <span className="admin-context-badge">System Governance</span>
            <span>Superadmin: {currentUser?.fullName || 'Superadmin'}</span>
          </div>
          <h1>Superadmin Workspace</h1>
          <p>Manage administrator access, system policy, integrations, and security oversight.</p>
        </div>
        {activeTab === 'admins' && (
          <button
            type="button"
            className="admin-primary-button"
            onClick={() => {
              setUserToEdit(null);
              setModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Create Admin / Superadmin Account
          </button>
        )}
      </header>

      <div className="admin-navigation-layout">
        <nav className="admin-sidebar" aria-label="Superadmin workspace">
          <div className="admin-nav-group">
            <p>Governance</p>
            {([
              ['admins', 'Admin / Superadmin accounts', Users],
              ['permissions', 'Roles & permissions', KeyRound],
              ['settings', 'System settings', Settings],
              ['backups', 'Backup & security', DatabaseBackup],
              ['logs', 'Security audit logs', Activity],
            ] as const).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                aria-current={activeTab === id ? 'page' : undefined}
                className={activeTab === id ? 'is-active' : ''}
                onClick={() => setActiveTab(id)}
              >
                <Icon aria-hidden="true" />
                <span>{label}</span>
                {id === 'admins' && <small>{accountCounts.admin + accountCounts.superadmin}</small>}
              </button>
            ))}
          </div>
          <p className="admin-sidebar-note">
            Operational student, faculty, and academic-record tasks remain in the Admin workspace.
          </p>
        </nav>

        <main key={activeTab} className="admin-content workspace-page-transition" aria-label="Selected Superadmin section">
          {activeTab === 'admins' && (
            <div className="admin-page-stack" role="tabpanel">
              {statusError && <p role="alert" className="admin-alert admin-alert-error">{statusError}</p>}
              <section className="admin-panel admin-toolbar" aria-label="Admin and Superadmin account search">
                <div className="admin-search-control">
                  <Search />
                  <label htmlFor="superadmin-user-search" className="sr-only">Search admin and superadmin accounts</label>
                  <input
                    id="superadmin-user-search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search by name, username, or email..."
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Account role">
                  {MANAGED_ACCOUNT_ROLES.map((role) => (
                    <button
                      key={role}
                      type="button"
                      aria-pressed={accountRole === role}
                      className={accountRole === role ? 'admin-primary-button' : 'admin-secondary-button'}
                      onClick={() => setAccountRole(role)}
                    >
                      {role === 'admin' ? 'Admins' : 'Superadmins'}
                      <span className="ml-1.5">{accountCounts[role]}</span>
                    </button>
                  ))}
                </div>

              </section>

              <section className="admin-panel overflow-hidden">
                <div className="admin-table-wrap">
                  <table className="admin-table" aria-label={`${accountRole === 'admin' ? 'Admin' : 'Superadmin'} accounts`}>
                    <thead>
                      <tr>
                        <th className="py-3 px-4">{accountRole === 'admin' ? 'Administrator' : 'Superadmin'}</th>
                        <th className="py-3 px-4">Username</th>
                        <th className="py-3 px-4">Email</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {accounts.map((user) => (
                        <tr key={user.id}>
                          <td className="py-3 px-4">{user.fullName}</td>
                          <td className="py-3 px-4">{user.username}</td>
                          <td className="py-3 px-4">{user.email}</td>
                          <td className="py-3 px-4 capitalize">{user.accountStatus || (user.isActive ? 'active' : 'inactive')}</td>
                          <td className="py-3 px-4">
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                className="admin-secondary-button"
                                onClick={() => {
                                  setUserToEdit(user);
                                  setModalOpen(true);
                                }}
                              >
                                Edit
                              </button>
                              <select
                                aria-label={`Set status for ${user.role} ${user.username}`}
                                value={user.accountStatus || (user.isActive ? 'active' : 'inactive')}
                                disabled={statusLoadingId === user.id || user.id === currentUser?.id}
                                onChange={(event) => {
                                  const status = event.target.value;
                                  if (status === 'active' || status === 'inactive' || status === 'suspended') {
                                    void setAccountStatus(user, status);
                                  }
                                }}
                                className="rounded-md border border-slate-300 px-2 py-1 text-xs"
                              >
                                <option value="active">Active</option>
                                <option value="inactive">Inactive</option>
                                <option value="suspended">Suspended</option>
                              </select>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {accounts.length === 0 && (
                        <tr>
                          <td colSpan={5} className="admin-empty-state">
                            <ShieldCheck />
                            <strong>No {accountRole === 'admin' ? 'admin' : 'superadmin'} accounts found</strong>
                            <span>Create an account or adjust the search.</span>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
          {activeTab === 'permissions' && <RolePermissionsPanel />}
          {activeTab === 'settings' && <AdminSettings scope="superadmin" onAudit={() => setActiveTab('logs')} />}
          {activeTab === 'backups' && <BackupRecoveryPanel />}
          {activeTab === 'logs' && <SystemAuditLogsView />}
        </main>
      </div>

      {modalOpen && (
        <UserManagementModal
          isOpen={modalOpen}
          onClose={closeModal}
          userToEdit={userToEdit}
          roleChoices={MANAGED_ACCOUNT_ROLES}
        />
      )}
    </div>
  );
};
