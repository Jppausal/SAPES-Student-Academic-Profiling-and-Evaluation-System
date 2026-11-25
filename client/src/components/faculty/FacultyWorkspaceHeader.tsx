import React from 'react';
import { BookOpen, ClipboardCheck, History, LayoutDashboard, Search } from 'lucide-react';
import type { FacultyPage } from '../../types';
import '../student/student-workspace.css';

interface FacultyWorkspaceHeaderProps {
  activePage: FacultyPage;
  onNavigate: (page: FacultyPage) => void;
}

const tabs: Array<{ page: FacultyPage; label: string; icon: typeof LayoutDashboard }> = [
  { page: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { page: 'student-search', label: 'Student search', icon: Search },
  { page: 'evaluations', label: 'Evaluations', icon: ClipboardCheck },
  { page: 'student-records', label: 'Academic records', icon: BookOpen },
  { page: 'activity', label: 'Audit Logs', icon: History },
];

export const FacultyWorkspaceHeader: React.FC<FacultyWorkspaceHeaderProps> = ({ activePage, onNavigate }) => (
  <div className="student-workspace">
    <nav className="overflow-x-auto rounded-2xl border border-white/15 bg-brand-900/40 px-3 py-2 backdrop-blur-sm" aria-label="Faculty workspace">
      {tabs.map(({ page, label, icon: Icon }) => (
        <button
          key={page}
          type="button"
          onClick={() => onNavigate(page)}
          aria-current={activePage === page ? 'page' : undefined}
          className={`shrink-0 whitespace-nowrap ${activePage === page ? 'active' : ''}`}
        >
          <Icon className="student-tab-icon" />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  </div>
);
