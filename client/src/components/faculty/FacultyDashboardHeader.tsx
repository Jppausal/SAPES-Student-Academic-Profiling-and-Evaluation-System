import React from 'react';
import { IdCard } from 'lucide-react';
import dashboardHeader from '../../assets/branding/dashboard-header.png';
import '../student/student-workspace.css';

interface FacultyDashboardHeaderProps {
  facultyName: string;
  facultyId?: string;
  department?: string;
}

export const FacultyDashboardHeader: React.FC<FacultyDashboardHeaderProps> = ({
  facultyName,
  facultyId,
  department,
}) => {
  const firstName = facultyName.trim().split(/\s+/)[0] || 'Faculty';
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <header
      className="student-dashboard-hero"
      style={{ backgroundImage: `url("${dashboardHeader}")` }}
      aria-labelledby="faculty-dashboard-title"
    >
      <div className="student-dashboard-hero-content">
        <span className="student-dashboard-hero-accent" aria-hidden="true" />
        <h1 id="faculty-dashboard-title">
          {greeting}, <span>Prof. {firstName}!</span>
        </h1>
        <p className="student-dashboard-hero-description">
          Here&apos;s an overview of your faculty activities and student records.
        </p>
        <div className="student-dashboard-hero-meta">
          <IdCard aria-hidden="true" />
          <span className="student-dashboard-institution-id">
            <span>Faculty ID</span>
            {facultyId || 'Not assigned'}
          </span>
          <span className="student-dashboard-hero-meta-divider" aria-hidden="true" />
          <span className="student-dashboard-program">
            Department: {department || 'Not assigned'}
          </span>
        </div>
      </div>
    </header>
  );
};
