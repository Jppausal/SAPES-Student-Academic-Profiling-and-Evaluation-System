import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, CalendarDays, CarFront, Check, ChevronDown, CircuitBoard, Clapperboard, Download, GraduationCap, Monitor, Pencil, Plus, RotateCcw, Save, Search, Trash2, UsersRound, Utensils, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { BackendStudentSearch } from './BackendStudentSearch';
import { AcademicSubject, AcademicTermRecord, approveStudentEnrollment, fetchFacultyEvaluationRoster, fetchFacultyStudentWorkspace, FacultyRosterStudent, FacultyStudentWorkspace, saveAcademicRecord } from '../../lib/api';
import { TECHNOLOGY_PROGRAMS } from '../../lib/academicPrograms';
import { formatAcademicGwa, resolveAcademicGwas, resolvePeriodGwas } from '../../utils/mongoAcademicGwa';
import { formatStatusLabel } from '../../utils/formatStatusLabel';
import { StudentProfilePhoto } from '../common/StudentProfilePhoto';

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

type SectionLabel = 'A' | 'B' | 'C' | 'D';
const normalizeSectionLabel = (value?: string): SectionLabel | '' => {
  const section = value?.trim().toUpperCase() || '';
  const legacyMatch = section.match(/(?:^|[-\s])\d+([A-D])$/);
  const label = legacyMatch?.[1] || section;
  return label === 'A' || label === 'B' || label === 'C' || label === 'D' ? label : '';
};

const statusLabel = (student: FacultyRosterStudent) => student.isOnProbation
  ? 'Probationary'
  : student.currentStatus.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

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
  const [enrollmentMessage, setEnrollmentMessage] = useState('');
  const [error, setError] = useState('');
  const [manualSearchActive, setManualSearchActive] = useState(false);
  const [studentSelectionSource, setStudentSelectionSource] = useState<'filter' | 'search' | null>(null);

  useEffect(() => {
    if (!selectedProgram) {
      setRoster([]);
      return;
    }

    let active = true;
    setLoading(true);
    setError('');
    setSelectedYear('');
    setSelectedSection('');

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
      .map((student) => normalizeSectionLabel(student.section))
      .filter((section): section is SectionLabel => Boolean(section))
  )].sort(), [roster, selectedYear]);

  const visibleStudents = roster.filter((student) => (
    String(student.yearLevel || '') === selectedYear &&
    normalizeSectionLabel(student.section) === selectedSection
  ));

  const confirmedStudents = roster.filter((student) => (
    student.yearLevel === Number(selectedYear) && normalizeSectionLabel(student.section) === selectedSection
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

  const openStudent = async (student: FacultyRosterStudent) => {
    setLoadingStudent(true);
    setError('');
    setEnrollmentMessage('');
    setStudentSelectionSource('filter');
    try {
      setStudentWorkspace(await fetchFacultyStudentWorkspace(student.institutionId));
      setStep('student');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to load this student record.');
    } finally {
      setLoadingStudent(false);
    }
  };

  const openSearchedStudent = async (institutionId: string) => {
    setManualSearchActive(true);
    setStudentSelectionSource('search');
    setStudentWorkspace(null);
    setStep('student');
    setLoadingStudent(true);
    setError('');
    setEnrollmentMessage('');
    try {
      setStudentWorkspace(await fetchFacultyStudentWorkspace(institutionId));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to load this student record.');
    } finally {
      setLoadingStudent(false);
    }
  };

  const handleManualSearchChange = useCallback((hasReport: boolean) => {
    if (!hasReport && manualSearchActive) {
      setStudentWorkspace(null);
      setStudentSelectionSource(null);
      setStep('courses');
    }
    setManualSearchActive(hasReport);
  }, [manualSearchActive]);

  const selectedCourseLabel = TECHNOLOGY_PROGRAMS.find((program) => program.value === selectedProgram)?.label || selectedProgram;
  const studentName = studentWorkspace
    ? `${studentWorkspace.student.personalInformation.firstName || ''} ${studentWorkspace.student.personalInformation.lastName || ''}`.trim()
    : '';
  const studentProgramLabel = studentSelectionSource === 'filter' && selectedProgram
    ? selectedCourseLabel
    : studentWorkspace?.student.classification.program || studentWorkspace?.student.enrollmentInformation.course || 'Program not recorded';
  const studentYearLevel = studentSelectionSource === 'filter' && selectedYear
    ? selectedYear
    : String(studentWorkspace?.student.yearLevel || studentWorkspace?.student.enrollmentInformation.yearLevel || '');
  const studentYearLabel = yearOptions.find((year) => year.value === studentYearLevel)?.label
    || (studentYearLevel ? `Year ${studentYearLevel}` : 'Year not recorded');
  const studentSectionLabel = studentSelectionSource === 'filter' && selectedSection
    || normalizeSectionLabel(studentWorkspace?.student.section)
    || studentWorkspace?.student.section
    || 'Not recorded';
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
  const academicSubjects = studentWorkspace?.academicRecords.flatMap((record) => record.subjects) || [];
  const totalUnits = academicSubjects.reduce((total, subject) => total + Number(subject.units || 0), 0);
  const completedSubjects = academicSubjects.filter((subject) => (subject.status || '').toLowerCase() === 'completed').length;

  const startEditingRecord = (record: AcademicTermRecord) => {
    setEditingRecord({
      academicYear: record.academicYear,
      semester: record.semester,
      isDemo: record.isDemo,
      subjects: record.subjects.map((subject) => ({ ...subject })),
    });
    setRecordMessage('');
    setError('');
  };

  const updateEditingSubject = <K extends keyof AcademicSubject>(index: number, field: K, value: AcademicSubject[K]) => {
    setEditingRecord((current) => current ? {
      ...current,
      subjects: current.subjects.map((subject, subjectIndex) => subjectIndex === index
        ? { ...subject, [field]: value }
        : subject),
    } : current);
  };

  const saveEditedRecord = async () => {
    if (!studentWorkspace || !editingRecord) return;
    setSavingRecord(true);
    setError('');
    setRecordMessage('');
    try {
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
          academicRecords,
          overallGwa: updatedGwas.overallGwa,
          majorSubjectGwa: updatedGwas.majorSubjectGwa,
          latestAcademicPeriod: latestRecord ? {
            academicYear: latestRecord.academicYear,
            semester: latestRecord.semester,
            overallGwa: latestGwas.overallGwa,
            majorSubjectGwa: latestGwas.majorSubjectGwa,
          } : null,
        };
      });
      setEditingRecord(null);
      setRecordMessage('Academic record saved.');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save this academic record.');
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
    addLine(`Program: ${studentProgramLabel} - ${studentYearLabel} - Section ${studentSectionLabel}`);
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
        addLine(`${subject.subjectCode} - ${subject.subjectName} - ${subject.units} units - Grade ${subject.grade.toFixed(2)} - ${formatStatusLabel(subject.status)}`);
      });
      cursorY += 3;
    });

    document.save(`sapes-academic-record-${studentWorkspace.student.institutionId}.pdf`);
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
    if (!studentWorkspace || studentWorkspace.student.enrollmentStatus === 'enrolled') return;
    setApprovingEnrollment(true);
    setError('');
    setEnrollmentMessage('');
    try {
      const enrollmentStatus = await approveStudentEnrollment(studentWorkspace.student.institutionId);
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
        showReport={false}
        onReportChange={handleManualSearchChange}
        onStudentSelect={(institutionId) => { void openSearchedStudent(institutionId); }}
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
                <button type="button" onClick={() => void openStudent(student)} className="flex w-full flex-col justify-between gap-2 rounded-md px-3 py-3 text-left transition hover:bg-brand-50 sm:flex-row sm:items-center">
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

      {step === 'student' && studentWorkspace && (
        <section className="space-y-5">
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
                <span className={`rounded-md px-2 py-1 text-[10px] font-bold ${studentWorkspace.student.academicStatus.isOnProbation ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                  {studentWorkspace.student.academicStatus.isOnProbation ? 'Probationary' : 'Regular'}
                </span>
              </div>
              <p className="mt-2 text-sm text-slate-600">{studentProgramLabel}</p>
              <p className="mt-1 text-xs text-slate-500">{studentYearLabel} · Section {studentSectionLabel}</p>
            </div>
            <div className="flex flex-col items-start gap-3 sm:items-end lg:ml-auto">
              <div className="min-w-56 rounded-lg bg-brand-700 px-4 py-3 text-white"><p className="text-[10px] font-semibold uppercase tracking-wider text-brand-200">Latest period</p><div className="mt-1 grid grid-cols-2 gap-4"><div><span className="text-[10px] text-brand-200">Overall</span><p className="text-xl font-black">{formatAcademicGwa(latestAcademicPeriod?.overallGwa)}</p></div><div><span className="text-[10px] text-brand-200">Major</span><p className="text-xl font-black">{formatAcademicGwa(latestAcademicPeriod?.majorSubjectGwa)}</p></div></div>{latestAcademicPeriod && <p className="mt-1 text-[10px] text-brand-100">{latestAcademicPeriod.academicYear} · {latestAcademicPeriod.semester}</p>}<p className="mt-2 border-t border-white/15 pt-2 text-[10px] text-brand-200">Cumulative · Overall {formatAcademicGwa(historicalOverallGwa)} · Major {formatAcademicGwa(studentWorkspace.majorSubjectGwa)}</p></div>
            </div>
          </div>

          <h3 className="text-sm font-bold text-slate-900">Academic records</h3>
          {recordMessage && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{recordMessage}</p>}
          {studentWorkspace.academicRecords.length ? studentWorkspace.academicRecords.map((term) => {
            const isEditing = editingRecord?.academicYear === term.academicYear && editingRecord.semester === term.semester;
            const displayedTerm = isEditing ? editingRecord : term;
            return (
              <section key={`${term.academicYear}-${term.semester}`} className="overflow-hidden rounded-md border border-slate-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2.5">
                  <h3 className="text-xs font-bold text-slate-800">{term.academicYear} · {term.semester}</h3>
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] font-semibold text-slate-500">Overall {formatAcademicGwa(resolvePeriodGwas(displayedTerm).overallGwa)} · Major {formatAcademicGwa(resolvePeriodGwas(displayedTerm).majorSubjectGwa)}</span>
                    {!isEditing && !editingRecord && <button type="button" onClick={() => startEditingRecord(term)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-brand-800 shadow-sm hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                    </button>}
                  </div>
                </div>
                <div className="student-table-scroll" tabIndex={0} role="region" aria-label={`${term.academicYear}, ${term.semester} grade ledger, scroll horizontally to see all columns`}>
                  <table className={`student-grade-table ${isEditing ? 'min-w-[900px]' : ''}`}>
                    <caption className="sr-only">Grades for {term.academicYear}, {term.semester}</caption>
                    <thead><tr>
                      <th scope="col">Code</th>
                      <th scope="col">Subject</th>
                      <th scope="col" className="student-col-center">Units</th>
                      <th scope="col">Type</th>
                      <th scope="col" className="student-col-center">Grade</th>
                      <th scope="col">Status</th>
                    </tr></thead>
                    <tbody>{displayedTerm.subjects.map((subject, index) => {
                      const statusLabel = formatStatusLabel(subject.status);
                      const normalizedStatus = (subject.status || '').trim().toLowerCase();
                      const statusClass = normalizedStatus === 'completed'
                        ? 'student-status-passed'
                        : /(failed|drop|incomplete)/i.test(normalizedStatus)
                          ? 'student-status-risk'
                          : /(progress|ongoing|inc)/i.test(normalizedStatus)
                            ? 'student-status-pending'
                            : 'student-status-neutral';

                      return (
                        <tr key={`${subject.subjectCode}-${index}`}>
                          {isEditing ? <>
                            <th scope="row" className="student-code-cell">{subject.subjectCode}</th>
                            <td className="student-subject-cell">{subject.subjectName}</td>
                            <td className="student-col-center student-units-cell">{subject.units}</td>
                            <td>
                              <span className={`student-type-pill ${subject.isMajor ? 'student-badge-major' : 'student-badge-nonmajor'}`}>
                                {subject.isMajor ? 'Major' : 'Non-major'}
                              </span>
                            </td>
                            <td className="student-col-center"><input aria-label="Grade" required type="number" min="0" max="5" step="0.01" value={normalizedStatus === 'incomplete' ? '' : subject.grade} onChange={(event) => updateEditingSubject(index, 'grade', event.currentTarget.value === '' ? 0 : Number(event.currentTarget.value))} className="w-16 rounded border border-slate-200 px-2 py-1.5 text-center" disabled={normalizedStatus === 'incomplete'} /></td>
                            <td><select aria-label="Status" required value={subject.status || ''} onChange={(event) => {
  const newStatus = event.target.value;
  updateEditingSubject(index, 'status', newStatus);
  if (newStatus.trim().toLowerCase() === 'incomplete') {
    updateEditingSubject(index, 'grade', 0);
  }
}} className="w-28 rounded border border-slate-200 px-2 py-1.5">
  <option value="">Not recorded</option>
  <option value="completed">Completed</option>
  <option value="incomplete">Incomplete</option>
</select></td>
                          </> : <>
                            <th scope="row" className="student-code-cell">{subject.subjectCode}</th>
                            <td className="student-subject-cell">{subject.subjectName}</td>
                            <td className="student-col-center student-units-cell">{subject.units}</td>
                            <td>
                              <span className={`student-type-pill ${subject.isMajor ? 'student-badge-major' : 'student-badge-nonmajor'}`}>
                                {subject.isMajor ? 'Major' : 'Non-major'}
                              </span>
                            </td>
                            <td className="student-col-center">
                              <span className="student-grade-pill">{subject.grade.toFixed(2)}</span>
                            </td>
                            <td>
                              <span className={`student-status ${statusClass}`}>
                                {normalizedStatus === 'completed' && <Check className="student-status-icon" aria-hidden="true" />}
                                {statusLabel}
                              </span>
                            </td>
                          </>}
                        </tr>
                      );
                    })}</tbody>
                </table></div>
                {isEditing && <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 p-3">
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { setEditingRecord(null); setError(''); }} disabled={savingRecord} className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                      <X className="h-3.5 w-3.5" aria-hidden="true" /> Cancel
                    </button>
                    <button type="button" onClick={() => void saveEditedRecord()} disabled={savingRecord} className="inline-flex items-center gap-1 rounded-md bg-brand-700 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-800 disabled:opacity-50">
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
              <div><dt className="text-[11px] text-slate-500">Academic status</dt><dd className="mt-1 text-sm font-bold text-slate-900">{formatStatusLabel(studentWorkspace.student.academicStatus.currentStatus || 'not recorded')}</dd></div>
            </dl>
          </section>

          <div className="flex justify-end border-t border-slate-200 pt-4">
            <button type="button" onClick={downloadAcademicRecords} className="inline-flex items-center gap-2 rounded-md bg-brand-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2">
              <Download className="h-4 w-4" aria-hidden="true" />
              Download records
            </button>
          </div>

          {canApproveEnrollment && studentSelectionSource === 'filter' && <div className="flex flex-col gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
            {enrollmentMessage && <p role="status" className="text-sm font-medium text-emerald-700">{enrollmentMessage}</p>}
            <button
              type="button"
              onClick={() => void proceedToEnrollment()}
              disabled={approvingEnrollment || studentWorkspace.student.enrollmentStatus === 'enrolled'}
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
