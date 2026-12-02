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
    <nav className="flex w-full min-w-0 items-center gap-1.5 overflow-x-auto overflow-y-clip rounded-2xl border border-white/15 bg-brand-900/40 px-3 py-2 backdrop-blur-sm [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:h-0 [&::-webkit-scrollbar]:w-0 [&::-webkit-scrollbar]:hidden" aria-label="Faculty workspace">
      {tabs.map(({ page, label, icon: Icon }) => (
        <button
          key={page}
          type="button"
          onClick={() => onNavigate(page)}
          aria-current={activePage === page ? 'page' : undefined}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-xs font-semibold transition-colors ${
            activePage === page
              ? 'bg-white/15 text-white'
              : 'text-brand-100 hover:bg-white/10 hover:text-white'
          }`}
        >
          <Icon className="student-tab-icon shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  </div>
);
