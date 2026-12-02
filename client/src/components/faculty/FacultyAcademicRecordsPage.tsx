import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowLeft, BookOpen, CalendarDays, CarFront, Check, CheckCircle2, ChevronDown, CircuitBoard, Clapperboard, Clock, Download, GraduationCap, Monitor, Pencil, Plus, RotateCcw, Save, Search, Trash2, UsersRound, Utensils, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { BackendStudentSearch } from './BackendStudentSearch';
import { AcademicSubject, AcademicTermRecord, approveStudentEnrollment, fetchFacultyEvaluationRoster, fetchFacultyStudentWorkspace, FacultyRosterStudent, FacultyStudentWorkspace, saveAcademicRecord } from '../../lib/api';
import { TECHNOLOGY_PROGRAMS } from '../../lib/academicPrograms';
import { formatAcademicGwa, resolveAcademicGwas, resolvePeriodGwas } from '../../utils/mongoAcademicGwa';
import { formatStatusLabel } from '../../utils/formatStatusLabel';
import { isAllowedAcademicGrade, isAtRiskAcademicGrade, isMajorGwaAtRisk } from '../../utils/academicGrade';
import { StudentProfilePhoto } from '../common/StudentProfilePhoto';
import { useRecordLock } from '../../hooks/useRecordLock';
import { RecordLockBanner } from '../common/RecordLockBanner';

const programDetails: Record<string, { icon: LucideIcon; description: string; color: string }> = {
  'Bachelor of Information Technology': {
    icon: Monitor,
    description: 'Software, networks, and digital systems.',
    color: 'bg-brand-100 text-brand-800',
  },
  'Entertainment and Multimedia Computing': {
    icon: Clapperboard,
    description: 'Interactive media, games, and digital content.',
    color: 'bg-accent-100 text-accent-700',
  },
  Electronics: {
    icon: CircuitBoard,
    description: 'Electronic systems, circuits, and instrumentation.',
    color: 'bg-brand-100 text-brand-800',
  },
  'Food Technology': {
    icon: Utensils,
    description: 'Food processing, quality, and product development.',
    color: 'bg-accent-100 text-accent-700',
  },
  'Automotive Technology': {
    icon: CarFront,
    description: 'Vehicle systems, diagnostics, and service.',
    color: 'bg-brand-100 text-brand-800',
  },
};

const yearOptions = [
  { value: '1', label: '1st year' },
  { value: '2', label: '2nd year' },
  { value: '3', label: '3rd year' },
  { value: '4', label: '4th year' },
];

const normalizeYearLevel = (value: string | number | null | undefined) => {
  const normalized = String(value || '').trim().toLowerCase();
  const matchingOption = yearOptions.find((year) => (
    year.value === normalized || year.label.toLowerCase() === normalized
  ));
  return matchingOption?.value || normalized.match(/\b([1-4])(?:st|nd|rd|th)?(?:\s*year)?\b/)?.[1] || '';
};

const statusLabel = (student: FacultyRosterStudent) => student.isOnProbation
  ? 'Probationary'
  : student.currentStatus.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

const subjectStatusTone = (status: string) => {
  const value = formatStatusLabel(status).toLowerCase();
  if (['regular', 'eligible', 'passed', 'completed'].includes(value)) return 'passed';
  if (['probationary', 'probation', 'on probation', 'under probation', 'fda', 'failure due to absences', 'not eligible', 'failed', 'at-risk', 'at risk'].includes(value)) return 'risk';
  if (['pending', 'incomplete', 'inc', 'for review', 'not evaluated', 'pending evaluation'].includes(value)) return 'pending';
  return 'neutral';
};

const SubjectStatus: React.FC<{ status: string }> = ({ status }) => {
  const tone = subjectStatusTone(status);
  return (
    <span className={`student-status student-status-${tone}`}>
      {tone === 'passed' && <CheckCircle2 className="student-status-icon" aria-hidden="true" />}
      {tone === 'pending' && <Clock className="student-status-icon" aria-hidden="true" />}
      {tone === 'risk' && <AlertCircle className="student-status-icon" aria-hidden="true" />}
      {tone === 'neutral' && <span className="student-status-dot" aria-hidden="true" />}
      <span>{formatStatusLabel(status)}</span>
    </span>
  );
};

interface FacultyAcademicRecordsPageProps {
  fixedProgram?: string;
  canApproveEnrollment?: boolean;
}

export const FacultyAcademicRecordsPage: React.FC<FacultyAcademicRecordsPageProps> = ({
  fixedProgram,
  canApproveEnrollment = false,
}) => {
  const [step, setStep] = useState<'courses' | 'roster' | 'student'>('courses');
  const [selectedProgram, setSelectedProgram] = useState(fixedProgram || '');
  const [selectedYear, setSelectedYear] = useState('');
  const [selectedSection, setSelectedSection] = useState('');
  const [roster, setRoster] = useState<FacultyRosterStudent[]>([]);
  const [studentWorkspace, setStudentWorkspace] = useState<FacultyStudentWorkspace | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingStudent, setLoadingStudent] = useState(false);
  const [approvingEnrollment, setApprovingEnrollment] = useState(false);
  const [editingRecord, setEditingRecord] = useState<AcademicTermRecord | null>(null);
  const [savingRecord, setSavingRecord] = useState(false);
  const [recordMessage, setRecordMessage] = useState('');
  const [uncommittedGradeIndex, setUncommittedGradeIndex] = useState<number | null>(null);
  const [enrollmentMessage, setEnrollmentMessage] = useState('');
  const [error, setError] = useState('');
  const [errorToast, setErrorToast] = useState('');
  const [manualSearchActive, setManualSearchActive] = useState(false);

  const activeLockedStudentId = step === 'student' && studentWorkspace ? studentWorkspace.student.institutionId : '';
  const {
    lockStatus,
    lockToken,
    isOwner,
    isLockedByOther,
    conflictMessage,
    takeoverNotice,
    justReleasedBySave,
    acquire: acquireLock,
    notifyBackendLockReleased,
  } = useRecordLock({
    resourceType: 'STUDENT',
    resourceId: activeLockedStudentId,
    autoAcquire: Boolean(canApproveEnrollment && activeLockedStudentId),
    leaseSeconds: 120,
    reason: 'Enrollment Approval Transaction',
    onLockTakenOver: () => {
      if (!activeLockedStudentId) return;
      void fetchFacultyStudentWorkspace(activeLockedStudentId)
        .then((workspace) => setStudentWorkspace(workspace))
        .catch(() => {});
    },
  });

  useEffect(() => {
    if (!selectedProgram) {
      setRoster([]);
      return;
    }

    let active = true;
    setLoading(true);
    setError('');

    fetchFacultyEvaluationRoster(selectedProgram)
      .then((students) => { if (active) setRoster(students); })
      .catch((requestError) => {
        if (!active) return;
        setRoster([]);
        setError(requestError instanceof Error ? requestError.message : 'Unable to load this course roster.');
      })
      .finally(() => { if (active) setLoading(false); });

    return () => { active = false; };
  }, [selectedProgram]);

  const availableSections = useMemo(() => [...new Set(
    roster
      .filter((student) => String(student.yearLevel || '') === selectedYear)
      .map((student) => student.section)
      .filter((section) => section && section !== 'Unassigned')
  )].sort(), [roster, selectedYear]);

  const visibleStudents = roster.filter((student) => (
    String(student.yearLevel || '') === selectedYear &&
    student.section === selectedSection
  ));

  const confirmedStudents = roster.filter((student) => (
    student.yearLevel === Number(selectedYear) && student.section === selectedSection
  ));

  const toggleProgram = (program: string) => {
    if (fixedProgram) return;
    setSelectedProgram((current) => current === program ? '' : program);
    setSelectedYear('');
    setSelectedSection('');
    setStudentWorkspace(null);
    setStep('courses');
  };

  const confirmClass = () => {
    if (!selectedProgram || !selectedYear || !selectedSection) return;
    setStudentWorkspace(null);
    setStep('roster');
  };

  const openStudent = async (institutionId: string) => {
    setLoadingStudent(true);
    setError('');
    setEnrollmentMessage('');
    setRecordMessage('');
    setEditingRecord(null);
    try {
      const workspace = await fetchFacultyStudentWorkspace(institutionId);
      setStudentWorkspace(workspace);
      setSelectedProgram(workspace.student.classification.program || workspace.student.enrollmentInformation.course || '');
      setSelectedYear(normalizeYearLevel(workspace.student.yearLevel || workspace.student.enrollmentInformation.yearLevel));
      setSelectedSection(workspace.student.section || '');
      setStep('student');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to load this student record.');
    } finally {
      setLoadingStudent(false);
    }
  };

  const returnToFilters = () => {
    setStudentWorkspace(null);
    setEditingRecord(null);
    setError('');
    setRecordMessage('');
    setEnrollmentMessage('');
    setStep('courses');
  };

  const selectedCourse = studentWorkspace?.student.classification.program
    || studentWorkspace?.student.enrollmentInformation.course
    || selectedProgram;
  const selectedCourseLabel = TECHNOLOGY_PROGRAMS.find((program) => program.value === selectedCourse)?.label || selectedCourse;
  const studentYearLevel = studentWorkspace?.student.yearLevel
    || studentWorkspace?.student.enrollmentInformation.yearLevel
    || selectedYear;
  const studentYearLabel = yearOptions.find((year) => year.value === String(studentYearLevel))?.label
    || (studentYearLevel ? `Year ${studentYearLevel}` : 'Year level not recorded');
  const studentSection = studentWorkspace?.student.section || selectedSection;
  const studentName = studentWorkspace
    ? `${studentWorkspace.student.personalInformation.firstName || ''} ${studentWorkspace.student.personalInformation.lastName || ''}`.trim()
    : '';
  const latestRecord = studentWorkspace?.academicRecords[0];
  const latestFallbackGwas = resolvePeriodGwas(latestRecord);
  const reportedLatestPeriod = studentWorkspace?.latestAcademicPeriod;
  const latestAcademicPeriod = reportedLatestPeriod || latestRecord ? {
    academicYear: reportedLatestPeriod?.academicYear || latestRecord?.academicYear || '',
    semester: reportedLatestPeriod?.semester || latestRecord?.semester || '',
    overallGwa: reportedLatestPeriod?.overallGwa ?? latestFallbackGwas.overallGwa ?? undefined,
    majorSubjectGwa: reportedLatestPeriod?.majorSubjectGwa ?? latestFallbackGwas.majorSubjectGwa ?? 0,
  } : null;
  const historicalFallbackGwas = resolveAcademicGwas(studentWorkspace?.academicRecords || []);
  const historicalOverallGwa = studentWorkspace?.overallGwa ?? historicalFallbackGwas.overallGwa;
  const majorSubjectGwa = studentWorkspace?.majorSubjectGwa ?? historicalFallbackGwas.majorSubjectGwa;
  const majorGwaNeedsAttention = isMajorGwaAtRisk(majorSubjectGwa);
  const majorGwaTriggersProbation = Number.isFinite(majorSubjectGwa) && majorSubjectGwa >= 2.75;
  const studentIsProbationary = Boolean(
    studentWorkspace?.student.academicStatus.isOnProbation
      || /probation/i.test(studentWorkspace?.student.academicStatus.currentStatus || '')
      || majorGwaTriggersProbation
  );
  const academicSubjects = studentWorkspace?.academicRecords.flatMap((record) => record.subjects) || [];
  const totalUnits = academicSubjects.reduce((total, subject) => total + Number(subject.units || 0), 0);
  const completedSubjects = academicSubjects.filter((subject) => subject.status.toLowerCase() === 'completed').length;
  const majorSubjects = studentWorkspace?.academicRecords.flatMap((record) => (
    record.subjects
      .filter((subject) => subject.isMajor)
      .map((subject) => ({
        ...subject,
        academicYear: record.academicYear,
        semester: record.semester,
      }))
  )) || [];

  const startEditingRecord = (record: AcademicTermRecord) => {
    setEditingRecord({
      academicYear: record.academicYear,
      semester: record.semester,
      isDemo: record.isDemo,
      subjects: record.subjects.map((subject) => ({ ...subject })),
    });
    setUncommittedGradeIndex(null);
    setRecordMessage('');
    setError('');
  };

  const updateEditingSubject = <K extends keyof AcademicSubject>(index: number, field: K, value: AcademicSubject[K]) => {
    try {
      setEditingRecord((current) => current ? {
        ...current,
        subjects: current.subjects.map((subject, subjectIndex) => {
          if (subjectIndex !== index) return subject;

          const nextSubject = { ...subject, [field]: value };

          if (field === 'status') {
            const nextStatus = String(value).toLowerCase() === 'incomplete' ? 'Incomplete' : 'Completed';
            nextSubject.status = nextStatus;
            if (nextStatus === 'Incomplete') {
              nextSubject.grade = null;
              setError('');
              setErrorToast('');
            }
            return nextSubject;
          }

          if (field === 'grade') {
            setUncommittedGradeIndex(subjectIndex);
            if (value === null || value === undefined || value === '') {
              nextSubject.grade = null;
              return nextSubject;
            }
            const grade = Number(value);
            if (isAllowedAcademicGrade(grade)) {
              nextSubject.grade = grade;
              nextSubject.status = 'Completed';
              setError('');
              setErrorToast('');
            } else if (grade !== 0) {
              nextSubject.grade = grade;
              const message = 'Grade must be 1.00 through 5.00 in increments of 0.25.';
              setErrorToast(message);
              setError('');
              window.setTimeout(() => setErrorToast((current) => current === message ? '' : current), 5000);
            } else {
              nextSubject.grade = null;
            }
          }

          return nextSubject;
        }),
      } : current);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Unable to update this grade.');
    }
  };

  const saveEditedRecord = async () => {
    if (!studentWorkspace || !editingRecord) return;
    try {
      if (uncommittedGradeIndex !== null) {
        setUncommittedGradeIndex(null);
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      }
      const invalidGradeIndex = editingRecord.subjects.findIndex((subject) => {
        const isIncomplete = String(subject.status || '').toLowerCase() === 'incomplete';
        if (isIncomplete) return subject.grade !== null && subject.grade !== undefined;
        return !isAllowedAcademicGrade(subject.grade);
      });
      if (invalidGradeIndex >= 0) {
        const invalidGrade = editingRecord.subjects[invalidGradeIndex];
        const isIncomplete = String(invalidGrade.status || '').toLowerCase() === 'incomplete';
        const message = isIncomplete
          ? `Invalid grade for ${invalidGrade.subjectCode || `subject ${invalidGradeIndex + 1}`}. Grade must be blank when status is Incomplete.`
          : `Invalid grade for ${invalidGrade.subjectCode || `subject ${invalidGradeIndex + 1}`}. Grade must be 1.00 through 5.00 in increments of 0.25.`;
        setErrorToast(message);
        window.setTimeout(() => setErrorToast((current) => current === message ? '' : current), 5000);
        throw new Error(message);
      }
      setSavingRecord(true);
      setError('');
      setRecordMessage('');
      const savedRecord = await saveAcademicRecord(studentWorkspace.student.institutionId, editingRecord);
      setStudentWorkspace((current) => {
        if (!current) return current;
        const academicRecords = current.academicRecords.map((record) => (
          record.academicYear === savedRecord.academicYear && record.semester === savedRecord.semester
            ? savedRecord
            : record
        ));
        const updatedGwas = resolveAcademicGwas(academicRecords);
        const latestRecord = academicRecords[0];
        const latestGwas = resolvePeriodGwas(latestRecord);
        return {
          ...current,
          student: {
            ...current.student,
            academicStatus: savedRecord.academicStatus
          },
          academicRecords,
          overallGwa: updatedGwas.overallGwa,
          majorSubjectGwa: savedRecord.majorSubjectGwa,
          latestAcademicPeriod: latestRecord ? {
            academicYear: latestRecord.academicYear,
            semester: latestRecord.semester,
            overallGwa: latestGwas.overallGwa,
            majorSubjectGwa: latestGwas.majorSubjectGwa,
          } : null,
        };
      });
      setEditingRecord(null);
      setUncommittedGradeIndex(null);
      setRecordMessage('Academic record saved.');
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'Unable to save this academic record.';
      setError('');
      setErrorToast(message);
      window.setTimeout(() => setErrorToast((current) => current === message ? '' : current), 5000);
    } finally {
      setSavingRecord(false);
    }
  };

  const downloadAcademicRecords = () => {
    if (!studentWorkspace) return;
    const document = new jsPDF();
    const pageWidth = document.internal.pageSize.getWidth();
    let cursorY = 20;
    const addLine = (text: string, size = 10, bold = false) => {
      document.setFont('helvetica', bold ? 'bold' : 'normal');
      document.setFontSize(size);
      const lines = document.splitTextToSize(text, pageWidth - 28);
      document.text(lines, 14, cursorY);
      cursorY += lines.length * (size * 0.5 + 2.5);
      if (cursorY > 275) {
        document.addPage();
        cursorY = 20;
      }
    };

    addLine('SAPES - Student Academic Record', 16, true);
    addLine(studentName || studentWorkspace.student.institutionId, 12, true);
    addLine(`Student ID: ${studentWorkspace.student.institutionId}`);
    addLine(`Program: ${selectedCourseLabel} - ${studentYearLabel} - Section ${studentSection || 'Not recorded'}`);
    cursorY += 4;
    addLine('Summary', 12, true);
    addLine(`Total units: ${totalUnits}`);
    addLine(`Total subjects: ${academicSubjects.length}`);
    addLine(`Completed subjects: ${completedSubjects}`);
    addLine(`Cumulative overall GWA: ${formatAcademicGwa(historicalOverallGwa)}`);
    cursorY += 4;

    studentWorkspace.academicRecords.forEach((record) => {
      addLine(`${record.academicYear} - ${record.semester}`, 11, true);
      addLine(`Overall GWA: ${formatAcademicGwa(resolvePeriodGwas(record).overallGwa)} - Major GWA: ${formatAcademicGwa(resolvePeriodGwas(record).majorSubjectGwa)}`);
      record.subjects.forEach((subject) => {
        addLine(`${subject.subjectCode} - ${subject.subjectName} - ${subject.units} units - Grade ${subject.grade == null ? '—' : subject.grade.toFixed(2)} - ${formatStatusLabel(subject.status)}`);
      });
      cursorY += 3;
    });

    document.save(`sapes-academic-record-${studentWorkspace.student.institutionId}.pdf`);
  };

  const downloadAcademicMentoringReferral = () => {
    if (!studentWorkspace || !majorGwaNeedsAttention) return;
    const document = new jsPDF();
    const pageWidth = document.internal.pageSize.getWidth();
    let cursorY = 20;
    const addLine = (text: string, size = 10, bold = false) => {
      document.setFont('helvetica', bold ? 'bold' : 'normal');
      document.setFontSize(size);
      const lines = document.splitTextToSize(text, pageWidth - 28);
      const lineHeight = size * 0.5 + 2.5;
      if (cursorY + lines.length * lineHeight > 280) {
        document.addPage();
        cursorY = 20;
      }
      document.text(lines, 14, cursorY);
      cursorY += lines.length * lineHeight;
    };

    addLine('SAPES - Academic Mentoring Referral', 16, true);
    addLine('Referral slip', 12, true);
    addLine(`Date: ${new Date().toLocaleDateString()}`);
    addLine(`Student: ${studentName || studentWorkspace.student.institutionId}`);
    addLine(`Student ID: ${studentWorkspace.student.institutionId}`);
    addLine(`Program: ${selectedCourseLabel}`);
    addLine(`${studentYearLabel} - Section ${studentSection || 'Not recorded'}`);
    cursorY += 4;
    addLine('Referral reason', 12, true);
    addLine(`Cumulative major-subject GWA is ${formatAcademicGwa(majorSubjectGwa)}, meeting the 2.50 academic mentoring threshold.`);
    addLine('Recommended action: Schedule academic mentoring with the student and review support needs.');
    cursorY += 4;
    addLine('Major-subject grades', 12, true);
    majorSubjects.forEach((subject) => {
      addLine(`${subject.academicYear} - ${subject.semester}: ${subject.subjectCode} - ${subject.subjectName} - Grade ${subject.grade == null ? '—' : Number(subject.grade).toFixed(2)}`);
    });
    cursorY += 6;
    addLine('Referral follow-up', 12, true);
    addLine('Referred by: ______________________________________________');
    addLine('Mentor / office: ___________________________________________');
    addLine('Mentoring schedule: ________________________________________');
    addLine('Student acknowledgement: __________________________________');

    document.save(`sapes-academic-mentoring-referral-${studentWorkspace.student.institutionId}.pdf`);
  };

  const renderClassFilters = (featured = false) => (
    <>
      <div className={`grid sm:grid-cols-2 ${featured ? 'gap-4' : 'gap-3'}`}>
        <label className="block text-xs font-semibold text-slate-700">
          <span className="flex items-center gap-2">
            {featured && <CalendarDays className="h-4 w-4 text-brand-700" aria-hidden="true" />}
            Year Level
          </span>
          <select value={selectedYear} onChange={(event) => { setSelectedYear(event.target.value); setSelectedSection(''); }} className={`mt-2 w-full border border-slate-200 bg-white text-slate-800 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100 ${featured ? 'h-11 rounded-xl px-3.5 text-sm' : 'rounded-md px-3 py-2.5 text-xs'}`}>
            <option value="">Choose year level</option>
            {yearOptions.map((year) => <option key={year.value} value={year.value}>{year.label}</option>)}
          </select>
        </label>
        <label className="block text-xs font-semibold text-slate-700">
          <span className="flex items-center gap-2">
            {featured && <UsersRound className="h-4 w-4 text-brand-700" aria-hidden="true" />}
            Section
          </span>
          <select value={selectedSection} onChange={(event) => setSelectedSection(event.target.value)} disabled={!selectedYear} className={`mt-2 w-full border border-slate-200 bg-white text-slate-800 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:bg-slate-100 disabled:text-slate-400 ${featured ? 'h-11 rounded-xl px-3.5 text-sm' : 'rounded-md px-3 py-2.5 text-xs'}`}>
            <option value="">{selectedYear ? 'Choose section' : 'Select a year first'}</option>
            {availableSections.map((section) => <option key={section} value={section}>{section}</option>)}
          </select>
        </label>
      </div>
      <div className={`flex flex-wrap gap-2 border-t border-slate-100 ${featured ? 'mt-5 pt-4' : 'mt-4 pt-3'}`}>
        <button type="button" onClick={confirmClass} disabled={!selectedYear || !selectedSection || loading} className={`inline-flex items-center justify-center gap-2 font-bold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${featured ? 'min-h-11 rounded-xl bg-brand-900 px-5 text-sm shadow-sm hover:bg-brand-800' : 'rounded-md bg-brand-600 px-4 py-2.5 text-xs hover:bg-brand-700'}`}>
          <Search className="h-4 w-4" aria-hidden="true" /> View Students
        </button>
        <button type="button" onClick={() => { setSelectedYear(''); setSelectedSection(''); }} className={`inline-flex items-center justify-center gap-2 border border-slate-300 font-semibold text-brand-900 transition-colors hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 ${featured ? 'min-h-11 rounded-xl px-5 text-sm' : 'rounded-md px-4 py-2.5 text-xs'}`}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reset Filters
        </button>
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      {loading && <p role="status" className="mt-3 text-xs text-slate-500">Loading course students…</p>}
    </>
  );

  const proceedToEnrollment = async () => {
    if (!studentWorkspace || studentWorkspace.student.enrollmentStatus === 'enrolled' || isLockedByOther) return;
    setApprovingEnrollment(true);
    setError('');
    setEnrollmentMessage('');
    try {
      const enrollmentStatus = await approveStudentEnrollment(
        studentWorkspace.student.institutionId,
        lockToken || undefined
      );
      setStudentWorkspace((current) => current ? {
        ...current,
        student: { ...current.student, enrollmentStatus },
      } : current);
      setRoster((current) => current.map((student) => (
        student.institutionId === studentWorkspace.student.institutionId
          ? { ...student, enrollmentStatus }
          : student
      )));
      setEnrollmentMessage('Enrollment approved. The student status is now enrolled.');
      notifyBackendLockReleased();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to approve this student for enrollment.');
    } finally {
      setApprovingEnrollment(false);
    }
  };

  return (
    <div className="space-y-6">
      <BackendStudentSearch
        displayMode="records"
        onReportChange={setManualSearchActive}
        onStudentSelect={(institutionId) => void openStudent(institutionId)}
      />
      {!manualSearchActive && step === 'courses' && <section aria-labelledby="records-programs-heading" className={fixedProgram ? '' : 'space-y-3'}>
        {!fixedProgram && <div>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">College of Technologies</p>
          <h2 id="records-programs-heading" className="mt-1 text-base font-bold text-slate-900">Select a course</h2>
        </div>}

        {fixedProgram ? (
          <div className="overflow-hidden rounded-2xl border border-brand-100 bg-white shadow-[0_8px_28px_rgba(7,52,116,0.08)]">
            <header className="relative isolate overflow-hidden border-b border-brand-100 bg-gradient-to-r from-[#edf4ff] via-[#f5f9ff] to-[#e4efff] px-5 py-5 sm:px-7 sm:py-6">
              <span className="absolute -right-10 -top-24 -z-10 h-56 w-56 rounded-full border-[22px] border-white/45" aria-hidden="true" />
              <span className="absolute right-20 -top-28 -z-10 h-56 w-56 rounded-full border-[18px] border-white/30" aria-hidden="true" />
              <div className="relative flex items-center gap-4 sm:gap-5">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand-900 text-white shadow-md sm:h-16 sm:w-16">
                  <GraduationCap className="h-8 w-8" aria-hidden="true" />
                </span>
                <span className="hidden h-12 w-px bg-brand-300 sm:block" aria-hidden="true" />
                <span className="min-w-0">
                  <h2 id="records-programs-heading" className="text-lg font-extrabold tracking-tight text-brand-950 sm:text-xl">Find Student Records</h2>
                  <p className="mt-1 max-w-lg text-xs leading-relaxed text-brand-800/80 sm:text-sm">Filter {selectedCourseLabel} by year level and section to view student records.</p>
                </span>
                <span className="pointer-events-none absolute -right-1 bottom-[-18px] hidden text-brand-700/35 sm:block" aria-hidden="true">
                  <BookOpen className="h-16 w-16" strokeWidth={1.5} />
                </span>
              </div>
            </header>
            <div className="p-5 sm:p-7">
              {renderClassFilters(true)}
            </div>
          </div>
        ) : (
          <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {TECHNOLOGY_PROGRAMS.map((program) => {
              const details = programDetails[program.value];
              const Icon = details.icon;
              const isSelected = selectedProgram === program.value;
              return (
                <article key={program.value} className={`overflow-hidden rounded-lg border bg-white transition ${isSelected ? 'border-brand-600 ring-1 ring-brand-600 shadow-sm sm:col-span-2 xl:col-span-1' : 'border-slate-200'}`}>
                  <button
                    type="button"
                    aria-expanded={isSelected}
                    onClick={() => toggleProgram(program.value)}
                    className="flex min-h-28 w-full items-start justify-between gap-3 p-4 text-left hover:bg-slate-50"
                  >
                    <span className="flex min-w-0 gap-3">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${details.color}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold leading-snug text-slate-900">{program.label}</span>
                        <span className="mt-1.5 block text-xs leading-relaxed text-slate-600">{details.description}</span>
                      </span>
                    </span>
                    <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-slate-500 transition-transform ${isSelected ? 'rotate-180' : ''}`} />
                  </button>

                  {isSelected && (
                    <div className="border-t border-slate-200 bg-slate-50/70 p-4">
                      {renderClassFilters()}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>}

      {!manualSearchActive && step === 'roster' && (
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-brand-600">Confirmed class</p>
              <h2 className="mt-1 text-lg font-extrabold text-slate-900">{selectedCourseLabel}</h2>
              <p className="mt-1 text-xs text-slate-600">{yearOptions.find((year) => year.value === selectedYear)?.label} · Section {selectedSection}</p>
            </div>
            <button type="button" onClick={() => setStep('courses')} className="inline-flex items-center gap-2 self-start rounded-md border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:self-auto"><ArrowLeft className="h-4 w-4" /> Change class</button>
          </div>
          {confirmedStudents.length ? <ul className="divide-y divide-slate-100">
            {confirmedStudents.map((student) => (
              <li key={student.institutionId}>
                <button type="button" onClick={() => void openStudent(student.institutionId)} className="flex w-full flex-col justify-between gap-2 rounded-md px-3 py-3 text-left transition hover:bg-brand-50 sm:flex-row sm:items-center">
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">{student.firstName} {student.lastName}</span>
                    <span className="mt-1 block font-mono text-xs text-slate-500">{student.institutionId} · @{student.username}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className={`rounded-md px-2 py-1 text-[10px] font-bold ${student.isOnProbation ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>{statusLabel(student)}</span>
                    <ChevronDown className="h-4 w-4 -rotate-90 text-slate-400" />
                  </span>
                </button>
              </li>
            ))}
          </ul> : <p className="rounded-md bg-slate-50 px-3 py-8 text-center text-sm text-slate-500">No students are assigned to this class.</p>}
        </section>
      )}

      {!manualSearchActive && step === 'student' && studentWorkspace && (
        <section className="space-y-5">
          <button
            type="button"
            onClick={returnToFilters}
            className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to filters
          </button>
          {canApproveEnrollment && (
            <RecordLockBanner
              lockStatus={lockStatus}
              isOwner={isOwner}
              isLockedByOther={isLockedByOther}
              conflictMessage={conflictMessage}
              takeoverNotice={takeoverNotice}
              justReleasedBySave={justReleasedBySave}
              onResumeEditing={() => void acquireLock('EXCLUSIVE')}
            />
          )}
          <div className="flex flex-col justify-between gap-5 rounded-lg border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:p-6">
            <StudentProfilePhoto
              institutionId={studentWorkspace.student.institutionId}
              studentName={studentName || studentWorkspace.student.institutionId}
              className="h-16 w-16 shrink-0 rounded-full border border-slate-200 object-cover"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-extrabold tracking-tight text-slate-900">{studentName || studentWorkspace.student.institutionId}</h2>
                <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[10px] font-semibold text-slate-600">{studentWorkspace.student.institutionId}</span>
                <span className={`rounded-md px-2 py-1 text-[10px] font-bold ${studentIsProbationary ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                  {studentIsProbationary ? 'Probationary' : 'Regular'}
                </span>
              </div>
              <p className="mt-2 text-sm text-slate-600">{selectedCourseLabel}</p>
              <p className="mt-1 text-xs text-slate-500">{studentYearLabel} · Section {studentSection || 'Not recorded'}</p>
            </div>
            <div className="flex flex-col items-start gap-3 sm:items-end lg:ml-auto">
              <div className="min-w-56 rounded-lg bg-brand-700 px-4 py-3 text-white"><p className="text-[10px] font-semibold uppercase tracking-wider text-brand-200">Latest period</p><div className="mt-1 grid grid-cols-2 gap-4"><div><span className="text-[10px] text-brand-200">Overall</span><p className={`text-xl font-black ${typeof latestAcademicPeriod?.overallGwa === 'number' && latestAcademicPeriod.overallGwa >= 2.5 ? 'text-red-300' : ''}`}>{formatAcademicGwa(latestAcademicPeriod?.overallGwa)}</p></div><div><span className="text-[10px] text-brand-200">Major</span><p className={`text-xl font-black ${typeof latestAcademicPeriod?.majorSubjectGwa === 'number' && latestAcademicPeriod.majorSubjectGwa >= 2.5 ? 'text-red-300' : ''}`}>{formatAcademicGwa(latestAcademicPeriod?.majorSubjectGwa)}</p></div></div>{latestAcademicPeriod && <p className="mt-1 text-[10px] text-brand-100">{latestAcademicPeriod.academicYear} · {latestAcademicPeriod.semester}</p>}<p className="mt-2 border-t border-white/15 pt-2 text-[10px] text-brand-200">Cumulative · Overall {formatAcademicGwa(historicalOverallGwa)} · Major {formatAcademicGwa(studentWorkspace.majorSubjectGwa)}</p></div>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-sm font-bold text-slate-900">Academic records</h3>
            {majorGwaNeedsAttention && <div role="alert" className="flex flex-col gap-3 rounded-md border border-rose-200 bg-rose-50 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-rose-900">
                <strong className="block">Major-subject GWA needs attention</strong>
                <span>Cumulative major-subject GWA is {formatAcademicGwa(majorSubjectGwa)} (threshold: 2.50). Academic mentoring is recommended.</span>
              </div>
              <button type="button" onClick={downloadAcademicMentoringReferral} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md bg-rose-700 px-3 py-2 text-xs font-bold text-white hover:bg-rose-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2">
                <Download className="h-4 w-4" aria-hidden="true" /> Download referral slip
              </button>
            </div>}
          </div>
          {majorGwaTriggersProbation && <p role="status" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
            This student is on academic probation because the cumulative Major GWA is {formatAcademicGwa(majorSubjectGwa)}, at or above the 2.75 threshold.
          </p>}
          {recordMessage && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{recordMessage}</p>}
          {studentWorkspace.academicRecords.length ? studentWorkspace.academicRecords.map((term) => {
            const isEditing = editingRecord?.academicYear === term.academicYear && editingRecord.semester === term.semester;
            const displayedTerm = isEditing ? editingRecord : term;
            return (
              <section key={`${term.academicYear}-${term.semester}`} className="rounded-md border border-slate-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2.5">
                  <h3 className="text-xs font-bold text-slate-800">{term.academicYear} · {term.semester}</h3>
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] font-semibold text-slate-500">Overall {formatAcademicGwa(resolvePeriodGwas(displayedTerm).overallGwa)} · Major {formatAcademicGwa(resolvePeriodGwas(displayedTerm).majorSubjectGwa)}</span>
                    {!isEditing && !editingRecord && <button type="button" onClick={() => startEditingRecord(term)} className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-brand-800 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
                      <Pencil className="h-3 w-3" aria-hidden="true" /> Edit
                    </button>}
                  </div>
                </div>
                {isEditing && errorToast && (
                  <div
                    role="alert"
                    aria-live="assertive"
                    className="sticky top-4 z-40 mx-3 mt-3 flex max-w-xl items-start gap-3 rounded-xl border border-rose-300 bg-white px-4 py-3 text-sm font-semibold text-rose-800 shadow-xl"
                  >
                    <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                    <span>{errorToast}</span>
                    <button type="button" aria-label="Dismiss error" onClick={() => setErrorToast('')} className="ml-2 text-rose-500 hover:text-rose-700">
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                )}
                <div className="student-table-scroll overflow-x-auto" tabIndex={0} role="region" aria-label={`Grades for ${term.academicYear}, ${term.semester}. Scroll horizontally to view all columns`}>
                  <table className={`student-grade-table w-full ${isEditing ? 'min-w-[900px]' : 'min-w-[660px]'} text-left text-xs`}>
                  <caption className="sr-only">Grades for {term.academicYear}, {term.semester}</caption>
                  <thead className="border-y border-slate-200 text-[10px] uppercase text-slate-500"><tr>
                    <th scope="col">Code</th>
                    <th scope="col">Subject</th>
                    <th scope="col" className="student-col-center">Units</th>
                    <th scope="col">Type</th>
                    <th scope="col" className="student-col-center">Grade</th>
                    <th scope="col">Status</th>
                  </tr></thead>
                  <tbody>{displayedTerm.subjects.map((subject, index) => <tr key={`${subject.subjectCode}-${index}`}>
                    {isEditing ? <>
                      <th scope="row" className="student-code-cell">{subject.subjectCode}</th>
                      <td className="student-subject-cell">{subject.subjectName}</td>
                      <td className="student-col-center student-units-cell">{subject.units}</td>
                      <td><span className={`student-type-pill ${subject.isMajor ? 'student-badge-major' : 'student-badge-nonmajor'}`}>{subject.isMajor ? 'Major' : 'Non-major'}</span></td>
                      <td className="student-col-center">
                        <input
                          aria-label="Grade"
                          required={String(subject.status || '').toLowerCase() !== 'incomplete'}
                          type="number"
                          min="1"
                          max="5"
                          step="0.25"
                          value={subject.grade ?? ''}
                          disabled={String(subject.status || '').toLowerCase() === 'incomplete'}
                          onChange={(event) => updateEditingSubject(index, 'grade', event.target.value === '' ? null : Number(event.target.value))}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              const isIncomplete = String(subject.status || '').toLowerCase() === 'incomplete';
                              if (!isIncomplete && !isAllowedAcademicGrade(subject.grade)) {
                                const message = 'Grade must be 1.00 through 5.00 in increments of 0.25.';
                                setErrorToast(message);
                                window.setTimeout(() => setErrorToast((current) => current === message ? '' : current), 5000);
                                return;
                              }
                              setUncommittedGradeIndex((current) => current === index ? null : current);
                              event.currentTarget.blur();
                            }
                          }}
                          onBlur={() => {
                            const isIncomplete = String(subject.status || '').toLowerCase() === 'incomplete';
                            if (!isIncomplete && !isAllowedAcademicGrade(subject.grade)) return;
                            setUncommittedGradeIndex((current) => current === index ? null : current);
                          }}
                          className="w-20 rounded border border-slate-200 px-2 py-1.5 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </td>
                      <td>
                        <select
                          aria-label="Status"
                          value={String(subject.status || '').toLowerCase() === 'incomplete' ? 'Incomplete' : 'Completed'}
                          onChange={(event) => updateEditingSubject(index, 'status', event.target.value)}
                          className="w-32 rounded border border-slate-200 px-2 py-1.5"
                        >
                          <option value="Completed">Completed</option>
                          <option value="Incomplete">Incomplete</option>
                        </select>
                      </td>
                    </> : <>
                      <th scope="row" className="student-code-cell">{subject.subjectCode}</th>
                      <td className="student-subject-cell">{subject.subjectName}</td>
                      <td className="student-col-center student-units-cell">{subject.units}</td>
                      <td><span className={`student-type-pill ${subject.isMajor ? 'student-badge-major' : 'student-badge-nonmajor'}`}>{subject.isMajor ? 'Major' : 'Non-major'}</span></td>
                      <td className="student-col-center"><span className={`student-grade-pill ${isAtRiskAcademicGrade(subject.grade) ? 'student-grade-pill-at-risk' : ''}`}>{subject.grade == null ? '—' : subject.grade.toFixed(2)}</span></td>
                      <td><SubjectStatus status={subject.status} /></td>
                    </>}
                  </tr>)}</tbody>
                </table></div>
                {isEditing && <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 p-3">
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { setEditingRecord(null); setUncommittedGradeIndex(null); setError(''); }} disabled={savingRecord} className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                      <X className="h-3.5 w-3.5" aria-hidden="true" /> Cancel
                    </button>
                    <button type="button" onClick={() => void saveEditedRecord()} disabled={savingRecord} title={uncommittedGradeIndex !== null ? 'Press Enter to register the grade before saving' : undefined} className="inline-flex items-center gap-1 rounded-md bg-brand-700 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50">
                      <Save className="h-3.5 w-3.5" aria-hidden="true" /> {savingRecord ? 'Saving…' : 'Save record'}
                    </button>
                  </div>
                </div>}
              </section>
            );
          }) : <p className="rounded-md bg-slate-50 px-3 py-6 text-center text-sm text-slate-500">No academic subjects are recorded for this student.</p>}

          <section aria-labelledby="academic-record-summary-heading" className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <h3 id="academic-record-summary-heading" className="text-sm font-bold text-slate-900">Summary</h3>
            <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div><dt className="text-[11px] text-slate-500">Total units</dt><dd className="mt-1 text-lg font-extrabold text-slate-900">{totalUnits}</dd></div>
              <div><dt className="text-[11px] text-slate-500">Total subjects</dt><dd className="mt-1 text-lg font-extrabold text-slate-900">{academicSubjects.length}</dd></div>
              <div><dt className="text-[11px] text-slate-500">Completed subjects</dt><dd className="mt-1 text-lg font-extrabold text-slate-900">{completedSubjects}</dd></div>
              <div><dt className="text-[11px] text-slate-500">Academic status</dt><dd className="mt-1 text-sm font-bold text-slate-900">{studentIsProbationary ? 'Probationary' : formatStatusLabel(studentWorkspace.student.academicStatus.currentStatus || 'not recorded')}</dd></div>
            </dl>
          </section>

          <div className="flex justify-end border-t border-slate-200 pt-4">
            <button type="button" onClick={downloadAcademicRecords} className="inline-flex items-center gap-2 rounded-md bg-brand-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2">
              <Download className="h-4 w-4" aria-hidden="true" />
              Download records
            </button>
          </div>

          {canApproveEnrollment && <div className="flex flex-col gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
            {enrollmentMessage && <p role="status" className="text-sm font-medium text-emerald-700">{enrollmentMessage}</p>}
            <button
              type="button"
              onClick={() => void proceedToEnrollment()}
              disabled={approvingEnrollment || studentWorkspace.student.enrollmentStatus === 'enrolled' || isLockedByOther}
              className="inline-flex items-center justify-center gap-2 self-start rounded-md bg-brand-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-emerald-700"
            >
              <Check className="h-4 w-4" />
              {approvingEnrollment ? 'Approving enrollment…' : studentWorkspace.student.enrollmentStatus === 'enrolled' ? 'Enrollment approved' : 'Proceed to enrollment'}
            </button>
          </div>}
        </section>
      )}

      {loadingStudent && <div role="status" className="rounded-lg border border-slate-200 bg-white p-5 text-center text-sm text-slate-500">Loading student profile and subjects…</div>}
      {error && step !== 'courses' && <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
    </div>
  );
};
