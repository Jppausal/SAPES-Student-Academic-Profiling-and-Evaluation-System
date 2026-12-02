import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { BookOpen, CheckCircle2, CheckCircle, ChevronRight, ClipboardList, Download, GraduationCap, HeartPulse, History, House, IdCard, Pencil, Phone, Printer, Search, ShieldAlert, Star, TriangleAlert, Info, UserRound } from 'lucide-react';
import { jsPDF } from 'jspdf';
import {
  fetchStudentReport,
  fetchStudentSuggestions,
  saveStudentEvaluation,
  StudentReport,
  StudentSuggestion,
  updateStudentStatus,
  fetchActiveAcademicPeriod,
  type ActiveAcademicPeriod,
} from '../../lib/api';
import { formatAcademicGwa, resolveAcademicGwas, resolvePeriodGwas } from '../../utils/mongoAcademicGwa';
import { formatStatusLabel } from '../../utils/formatStatusLabel';
import { isAtRiskAcademicGrade } from '../../utils/academicGrade';
import { calculateStudentProfileCompletion } from '../../utils/studentProfileCompletion';
import { StudentProfilePhoto } from '../common/StudentProfilePhoto';
import { useRecordLock } from '../../hooks/useRecordLock';
import { RecordLockBanner } from '../common/RecordLockBanner';

interface BackendStudentSearchProps {
  displayMode?: 'consolidated' | 'records';
  initialQuery?: string;
  onReportChange?: (hasReport: boolean) => void;
  onStudentSelect?: (institutionId: string) => void;
}

const dateLabel = (value?: string) => {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleDateString();
};

const profileValue = (value: string | number | boolean | undefined) => {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  return value?.trim() || 'Not provided';
};

const formatAddress = (address?: Record<string, string>) => {
  if (!address) return 'Not provided';
  const value = [
    address.street,
    address.barangay,
    address.municipality,
    address.province,
    address.region,
    address.zipCode,
    address.country,
  ].filter(Boolean).join(', ');
  return value || 'Not provided';
};

export const BackendStudentSearch: React.FC<BackendStudentSearchProps> = ({
  displayMode = 'consolidated',
  initialQuery = '',
  onReportChange,
  onStudentSelect,
}) => {
  const [institutionId, setInstitutionId] = useState(initialQuery);
  const [suggestions, setSuggestions] = useState<StudentSuggestion[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [suggestionsError, setSuggestionsError] = useState('');
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const [report, setReport] = useState<StudentReport | null>(null);
  const [activeReportSection, setActiveReportSection] = useState('student-overview');
  const [evaluationStatus, setEvaluationStatus] = useState('for_review');
  const [reasons, setReasons] = useState('');
  const [remarks, setRemarks] = useState('');
  const [studentStatus, setStudentStatus] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const [evaluationEditorOpen, setEvaluationEditorOpen] = useState(false);
  const [statusEditorOpen, setStatusEditorOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const refreshing = useRef(false);
  const [activePeriod, setActivePeriod] = useState<ActiveAcademicPeriod | null>(null);

  const activeSearchLockId = displayMode === 'consolidated' && report ? report.student.institutionId : '';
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
    resourceId: activeSearchLockId,
    autoAcquire: Boolean(activeSearchLockId),
    leaseSeconds: 120,
    reason: 'Faculty Search Evaluation & Status Update',
    onLockTakenOver: () => {
      if (!activeSearchLockId) return;
      void fetchStudentReport(activeSearchLockId)
        .then((updated) => {
          setReport(updated);
          setEvaluationStatus(updated.facultyEvaluation?.evaluationStatus || 'for_review');
          setReasons(updated.facultyEvaluation?.reasons?.join(', ') || '');
          setRemarks(updated.facultyEvaluation?.remarks || '');
          setStudentStatus(updated.student.academicStatus?.currentStatus || '');
        })
        .catch(() => {});
    },
  });

  useEffect(() => {
    fetchActiveAcademicPeriod()
      .then(setActivePeriod)
      .catch((err) => console.error('Failed to load active academic period:', err));
  }, []);

  const isEvalWindowClosed = Boolean(
    activePeriod &&
    (!activePeriod.evaluationWindowOpen ||
      (activePeriod.evaluationDeadline && new Date() > new Date(activePeriod.evaluationDeadline)))
  );

  const selectStudent = (studentId: string) => {
    if (displayMode !== 'records' || !onStudentSelect) return false;
    setInstitutionId(studentId);
    setSuggestions([]);
    setSuggestionsOpen(false);
    setReport(null);
    onStudentSelect(studentId);
    return true;
  };

  useEffect(() => {
    const query = institutionId.trim();
    if (!query || report || initialQuery.trim()) {
      setSuggestions([]);
      setSuggestionsOpen(false);
      setSuggestionsLoading(false);
      setSuggestionsError('');
      return;
    }

    let active = true;
    const timeout = window.setTimeout(async () => {
      setSuggestionsLoading(true);
      setSuggestionsError('');
      try {
        const matches = await fetchStudentSuggestions(query);
        if (!active) return;
        setSuggestions(matches);
        setSuggestionsOpen(true);
        setActiveSuggestionIndex(-1);
      } catch (requestError) {
        if (!active) return;
        setSuggestions([]);
        setSuggestionsError(requestError instanceof Error ? requestError.message : 'Unable to load suggestions.');
      } finally {
        if (active) setSuggestionsLoading(false);
      }
    }, 220);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [institutionId, report]);

  const findStudent = async (query: string, selectedSuggestion?: StudentSuggestion) => {
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const normalizedQuery = query.trim();
      if (!normalizedQuery) {
        setReport(null);
        setError('Enter a student number or name.');
        return;
      }

      if (displayMode === 'records' && onStudentSelect) {
        let selectedStudent = selectedSuggestion;
        if (!selectedStudent) {
          const matches = await fetchStudentSuggestions(normalizedQuery);
          const normalizedQueryLower = normalizedQuery.toLowerCase();
          const idMatch = matches.find((student) => student.institutionId.toLowerCase() === normalizedQueryLower);
          const usernameMatch = matches.find((student) => student.username.toLowerCase() === normalizedQueryLower);
          const fullNameMatches = matches.filter((student) => (
            `${student.firstName} ${student.lastName}`.trim().toLowerCase() === normalizedQueryLower
          ));
          selectedStudent = idMatch
            || usernameMatch
            || (fullNameMatches.length === 1 ? fullNameMatches[0] : undefined)
            || (matches.length === 1 ? matches[0] : undefined);
          if (!selectedStudent && matches.length) {
            throw new Error('Choose a student from the suggestions.');
          }
          if (!selectedStudent) throw new Error('No matching student was found.');
        }

        selectStudent(selectedStudent.institutionId);
        return;
      }

      let match = selectedSuggestion;
      if (!match) {
        try {
          const exactReport = await fetchStudentReport(normalizedQuery);
          if (selectStudent(exactReport.student.institutionId)) return;
          setInstitutionId(exactReport.student.institutionId);
          setSuggestions([]);
          setSuggestionsOpen(false);
          setReport(exactReport);
          setEvaluationStatus(exactReport.facultyEvaluation?.evaluationStatus || 'for_review');
          setReasons(exactReport.facultyEvaluation?.reasons?.join(', ') || '');
          setRemarks(exactReport.facultyEvaluation?.remarks || '');
          setStudentStatus(exactReport.student.academicStatus?.currentStatus || '');
          return;
        } catch (reportError) {
          if (!(reportError instanceof Error) || reportError.message !== 'Student not found') throw reportError;
        }

        const matches = await fetchStudentSuggestions(normalizedQuery);
        const normalizedQueryLower = normalizedQuery.toLowerCase();
        const idMatch = matches.find((student) => student.institutionId.toLowerCase() === normalizedQueryLower);
        const usernameMatch = matches.find((student) => student.username.toLowerCase() === normalizedQueryLower);
        const fullNameMatches = matches.filter((student) => `${student.firstName} ${student.lastName}`.trim().toLowerCase() === normalizedQueryLower);
        match = idMatch || usernameMatch || (fullNameMatches.length === 1 ? fullNameMatches[0] : undefined);
        if (!match && matches.length === 1) match = matches[0];
        if (!match && matches.length) {
          throw new Error('Choose a student from the suggestions.');
        }
        if (!match) {
          try {
            const result = await fetchStudentReport(normalizedQuery);
            if (selectStudent(result.student.institutionId)) return;
            setInstitutionId(result.student.institutionId);
            setSuggestions([]);
            setSuggestionsOpen(false);
            setReport(result);
            setEvaluationStatus(result.facultyEvaluation?.evaluationStatus || 'for_review');
            setReasons(result.facultyEvaluation?.reasons?.join(', ') || '');
            setRemarks(result.facultyEvaluation?.remarks || '');
            setStudentStatus(result.student.academicStatus?.currentStatus || '');
            return;
          } catch (reportError) {
            const reportMessage = reportError instanceof Error ? reportError.message : '';
            throw new Error(reportMessage && reportMessage !== 'Student not found'
              ? reportMessage
              : 'No matching student was found.');
          }
        }
      }

      if (selectStudent(match.institutionId)) return;

      const result = await fetchStudentReport(match.institutionId);
      setInstitutionId(match.institutionId);
      setSuggestions([]);
      setSuggestionsOpen(false);
      setReport(result);
      setEvaluationStatus(result.facultyEvaluation?.evaluationStatus || 'for_review');
      setReasons(result.facultyEvaluation?.reasons?.join(', ') || '');
      setRemarks(result.facultyEvaluation?.remarks || '');
      setStudentStatus(result.student.academicStatus?.currentStatus || '');
    } catch (requestError) {
      setReport(null);
      setError(requestError instanceof Error ? requestError.message : 'Unable to find student.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialQuery.trim()) void findStudent(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    if (!report) return;

    let active = true;
    const refreshReport = async () => {
      if (document.visibilityState !== 'visible' || loading || refreshing.current) return;
      refreshing.current = true;
      try {
        const updatedReport = await fetchStudentReport(report.student.institutionId);
        if (!active) return;

        const previousEvaluation = report.facultyEvaluation;
        if (evaluationStatus === (previousEvaluation?.evaluationStatus || 'for_review')) {
          setEvaluationStatus(updatedReport.facultyEvaluation?.evaluationStatus || 'for_review');
        }
        if (reasons === (previousEvaluation?.reasons?.join(', ') || '')) {
          setReasons(updatedReport.facultyEvaluation?.reasons?.join(', ') || '');
        }
        if (remarks === (previousEvaluation?.remarks || '')) {
          setRemarks(updatedReport.facultyEvaluation?.remarks || '');
        }
        if (studentStatus === (report.student.academicStatus?.currentStatus || '')) {
          setStudentStatus(updatedReport.student.academicStatus?.currentStatus || '');
        }
        setReport(updatedReport);
        setError('');
      } catch (requestError) {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Unable to refresh this student report.');
      } finally {
        refreshing.current = false;
      }
    };

    window.addEventListener('focus', refreshReport);
    document.addEventListener('visibilitychange', refreshReport);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshReport);
      document.removeEventListener('visibilitychange', refreshReport);
    };
  }, [evaluationStatus, loading, reasons, remarks, report, studentStatus]);

  const searchStudent = async (event: React.FormEvent) => {
    event.preventDefault();
    await findStudent(institutionId);
  };

  const saveEvaluation = async () => {
    if (!report || isLockedByOther) return;
    setLoading(true);
    setError('');
    try {
      await saveStudentEvaluation(report.student.institutionId, {
        evaluationStatus,
        reasons: reasons.split(',').map((reason) => reason.trim()).filter(Boolean),
        remarks,
        lockToken: lockToken || undefined,
      });
      setMessage('Faculty evaluation saved.');
      setEvaluationEditorOpen(false);
      setReport(await fetchStudentReport(report.student.institutionId));
      notifyBackendLockReleased();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save evaluation.');
    } finally {
      setLoading(false);
    }
  };

  const saveStatus = async () => {
    if (!report || !studentStatus.trim() || isLockedByOther) return;
    setLoading(true);
    setError('');
    try {
      await updateStudentStatus(report.student.institutionId, {
        status: studentStatus.trim(),
        reason: statusReason.trim() || undefined,
        remarks: 'Updated from faculty dashboard.',
        lockToken: lockToken || undefined,
      });
      setMessage('Student status updated.');
      setStatusEditorOpen(false);
      setReport(await fetchStudentReport(report.student.institutionId));
      notifyBackendLockReleased();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to update status.');
    } finally {
      setLoading(false);
    }
  };

  const studentName = report?.student.personalInformation
    ? `${report.student.personalInformation.firstName || ''} ${report.student.personalInformation.lastName || ''}`.trim()
    : report?.student.institutionId;
  const latestRecord = report?.academicRecords[0];
  const latestFallbackGwas = resolvePeriodGwas(latestRecord);
  const reportedLatestPeriod = report?.latestAcademicPeriod;
  const latestAcademicPeriod = reportedLatestPeriod || latestRecord ? {
    academicYear: reportedLatestPeriod?.academicYear || latestRecord?.academicYear || '',
    semester: reportedLatestPeriod?.semester || latestRecord?.semester || '',
    overallGwa: reportedLatestPeriod?.overallGwa ?? latestFallbackGwas.overallGwa ?? undefined,
    majorSubjectGwa: reportedLatestPeriod?.majorSubjectGwa ?? latestFallbackGwas.majorSubjectGwa ?? 0,
  } : null;
  const historicalFallbackGwas = resolveAcademicGwas(report?.academicRecords || []);
  const historicalOverallGwa = report?.overallGwa ?? historicalFallbackGwas.overallGwa;
  const academicSubjects = report?.academicRecords.flatMap((record) => record.subjects) || [];
  const totalUnits = academicSubjects.reduce((total, subject) => total + Number(subject.units || 0), 0);
  const completedSubjects = academicSubjects.filter((subject) => subject.status.toLowerCase() === 'completed').length;
  const academicStatus = report?.student.academicStatus;
  const isOnProbation = academicStatus?.isOnProbation === true
    || /probation/i.test(academicStatus?.currentStatus || '');
  const healthInformation = report?.student.healthInformation;
  const student = report?.student;
  const profileCompletion = student ? calculateStudentProfileCompletion(student) : 0;
  const isOverviewSection = activeReportSection === 'student-overview';
  const showAcademicHeader = activeReportSection !== 'student-profile-section';
  const showStudentProfile = isOverviewSection || activeReportSection === 'student-profile-section';
  const showEvaluationStatus = isOverviewSection || activeReportSection === 'evaluation-status-section';
  const showAcademicRecords = displayMode === 'records' || isOverviewSection || activeReportSection === 'academic-records-section';
  const showStatusHistory = displayMode === 'consolidated' && (isOverviewSection || activeReportSection === 'status-history-section');
  const reportSectionTabClass = (sectionId: string) => activeReportSection === sectionId
    ? 'inline-flex shrink-0 items-center gap-2 rounded-md bg-brand-700 px-3 py-2 text-[11px] font-bold text-white transition-colors duration-250'
    : 'inline-flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-[11px] font-semibold text-slate-600 transition-colors duration-250 hover:bg-slate-50 hover:text-brand-800';

  useEffect(() => {
    setActiveReportSection('student-overview');
    setEvaluationEditorOpen(false);
    setStatusEditorOpen(false);
  }, [report?.student.institutionId]);
  useEffect(() => {
    onReportChange?.(Boolean(report));
  }, [onReportChange, report]);

  const downloadAcademicRecords = () => {
    if (!report) return;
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

    addLine(displayMode === 'consolidated' ? 'SAPES - Student Consolidated Report' : 'SAPES - Student Academic Record', 16, true);
    addLine(studentName || report.student.institutionId, 12, true);
    addLine(`Student ID: ${report.student.institutionId}`);
    addLine(`Program: ${report.student.classification?.program || 'Not recorded'} - Year ${report.student.yearLevel || 'â€”'} - Section ${report.student.section || 'Not recorded'}`);
    cursorY += 4;
    addLine('Summary', 12, true);
    addLine(`Total units: ${totalUnits}`);
    addLine(`Total subjects: ${academicSubjects.length}`);
    addLine(`Completed subjects: ${completedSubjects}`);
    addLine(`Academic status: ${formatStatusLabel(report.student.academicStatus?.currentStatus)}`);
    addLine(`Cumulative overall GWA: ${formatAcademicGwa(historicalOverallGwa)}`);
    cursorY += 4;

    report.academicRecords.forEach((record) => {
      addLine(`${record.academicYear} - ${record.semester}`, 11, true);
      addLine(`Overall GWA: ${formatAcademicGwa(resolvePeriodGwas(record).overallGwa)} - Major GWA: ${formatAcademicGwa(resolvePeriodGwas(record).majorSubjectGwa)}`);
      record.subjects.forEach((subject) => {
        addLine(`${subject.subjectCode} - ${subject.subjectName} - ${subject.units} units - Grade ${subject.grade == null ? '—' : Number(subject.grade).toFixed(2)} - ${formatStatusLabel(subject.status)}`);
      });
      cursorY += 3;
    });

    const filenamePrefix = displayMode === 'consolidated' ? 'sapes-student-report' : 'sapes-academic-record';
    document.save(`${filenamePrefix}-${report.student.institutionId}.pdf`);
  };
  const spiritualSchedule = student?.religiousInformation?.shareSpiritualSchedule
    ? student.religiousInformation.spiritualActivities?.map((activity) =>
      `${activity.dayOfWeek} ${activity.startTime}â€“${activity.endTime}`
    ).join(', ')
    : 'Not shared';
  const profileSections = student ? [
    {
      title: 'Personal information',
      icon: UserRound,
      fields: [
        ['First name', profileValue(student.personalInformation?.firstName)],
        ['Middle name', profileValue(student.personalInformation?.middleName)],
        ['Last name', profileValue(student.personalInformation?.lastName)],
        ['Suffix', profileValue(student.personalInformation?.suffix)],
        ['Date of birth', dateLabel(student.personalInformation?.birthDate)],
        ['Place of birth', profileValue(student.personalInformation?.birthPlace)],
        ['Sex', profileValue(student.personalInformation?.sex)],
        ['Civil status', profileValue(student.personalInformation?.civilStatus)],
        ['Height', profileValue(student.personalInformation?.height)],
        ['Weight', profileValue(student.personalInformation?.weight)],
        ['Blood type', profileValue(student.personalInformation?.bloodType)],
        ['Nationality', profileValue(student.personalInformation?.nationality)],
        ['Citizenship', profileValue(student.personalInformation?.citizenship)],
        ['Dual citizenship', profileValue(student.personalInformation?.dualCitizenship)],
        ['Minority group', profileValue(student.personalInformation?.minority)],
        ['Foreigner', profileValue(student.personalInformation?.isForeigner)],
      ],
    },
    {
      title: 'Student classification',
      icon: GraduationCap,
      fields: [
        ['Program', profileValue(student.classification?.program)],
        ['Student type', profileValue(student.classification?.studentType)],
        ['Indigenous Peoples', profileValue(student.classification?.isIP)],
        ['Indigenous group', profileValue(student.classification?.indigenousGroup)],
        ['Person with disability', profileValue(student.classification?.isPWD)],
        ['Shifter', profileValue(student.classification?.isShifter)],
        ['Transferee', profileValue(student.classification?.isTransferee)],
      ],
    },
    {
      title: 'Enrollment information',
      icon: ClipboardList,
      fields: [
        ['Course', profileValue(student.enrollmentInformation?.course)],
        ['Level', profileValue(student.enrollmentInformation?.level)],
        ['Department', profileValue(student.enrollmentInformation?.department)],
        ['Curriculum', profileValue(student.enrollmentInformation?.curriculum)],
        ['Year level', profileValue(student.enrollmentInformation?.yearLevel || student.yearLevel)],
        ['Section', profileValue(student.section)],
        ['Enrollment status', profileValue(student.enrollmentStatus)],
        ['Entry period', profileValue(student.enrollmentInformation?.entryPeriod)],
        ['Entry date', dateLabel(student.enrollmentInformation?.entryDate)],
        ['Student type', profileValue(student.enrollmentInformation?.studentType)],
        ['Preferred modality', profileValue(student.enrollmentInformation?.preferredModality)],
        ['Campus', profileValue(student.enrollmentInformation?.campus)],
        ['Learner reference number', profileValue(student.enrollmentInformation?.learnerReferenceNo)],
        ['NSTP number', profileValue(student.enrollmentInformation?.nstpNumber)],
      ],
    },
    {
      title: 'Contact information',
      icon: Phone,
      fields: [
        ['Mobile number', profileValue(student.contactInformation?.mobileNumber)],
        ['Alternate mobile number', profileValue(student.contactInformation?.alternateMobileNumber)],
        ['Telephone number', profileValue(student.contactInformation?.telephoneNumber)],
        ['Institutional email', profileValue(student.contactInformation?.institutionalEmail)],
        ['Alternate email', profileValue(student.contactInformation?.alternateEmail)],
      ],
    },
    {
      title: 'Addresses and education',
      icon: House,
      fields: [
        ['Present address', formatAddress(student.addresses?.presentAddress)],
        ['Home address', formatAddress(student.addresses?.homeAddress)],
        ['Previous school', profileValue(student.educationalBackground?.previousSchool)],
        ['Senior high school', profileValue(student.educationalBackground?.seniorHigh)],
        ['Junior high school', profileValue(student.educationalBackground?.juniorHigh)],
        ['Elementary school', profileValue(student.educationalBackground?.elementary)],
      ],
    },
    {
      title: 'Religious and health information',
      icon: HeartPulse,
      fields: [
        ['Religion', profileValue(student.religiousInformation?.religion)],
        ['Spiritual schedule shared', profileValue(student.religiousInformation?.shareSpiritualSchedule)],
        ['Shared spiritual activities', spiritualSchedule],
        ['Relevant health concern', profileValue(healthInformation?.hasRelevantHealthConcern)],
        ['Conditions', healthInformation?.conditions?.join(', ') || 'Not provided'],
        ['Other condition', profileValue(healthInformation?.otherCondition)],
        ['Allergy details', profileValue(healthInformation?.allergyDetails)],
        ['Condition description', profileValue(healthInformation?.conditionDescription)],
        ['Physical activity clearance', healthInformation?.physicalActivityClearance === 'can_attend_all' ? 'Cleared for all physical activities & PE' : healthInformation?.physicalActivityClearance === 'restricted' ? 'Restricted â€” Light physical activities only' : healthInformation?.physicalActivityClearance === 'cannot_attend' ? 'Excused â€” Not cleared for physical activities' : 'No restriction specified'],
        ['Accommodation required', profileValue(healthInformation?.accommodationRequired)],
        ['Assistance needs', healthInformation?.assistanceNeeds?.join(', ') || 'None specified'],
        ['Other assistance details', profileValue(healthInformation?.otherAssistanceDetails)],
        ['Medical proof / Certificate', healthInformation?.medicalCertificate?.fileName ? `Attached: ${healthInformation.medicalCertificate.fileName}` : 'None uploaded'],
        ['Accommodation notes', profileValue(healthInformation?.accommodationNotes)],
        ['Emergency contact', profileValue(healthInformation?.emergencyContactName)],
        ['Emergency contact number', profileValue(healthInformation?.emergencyContactNumber)],
        ['Health information last updated', dateLabel(healthInformation?.lastUpdated)],
      ],
    },
  ] : [];

  return (
    <section className="space-y-5">
      {(!report || displayMode === 'records') ? (
      <div className="grid gap-5 border-b border-slate-200 pb-5 lg:grid-cols-[minmax(280px,0.8fr)_minmax(420px,1.2fr)] lg:items-end">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-brand-700">Faculty workspace</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-950">{displayMode === 'records' ? 'Academic Records' : 'Student Search'}</h1>
          <p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">{displayMode === 'records' ? 'Search for a student to view their report card grades.' : 'Find a student by student number, name, or username.'}</p>
        </div>
        <form onSubmit={searchStudent} className="flex min-w-0 flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <input
            value={institutionId}
            onChange={(event) => {
              setInstitutionId(event.target.value);
              setReport(null);
              setError('');
              setSuggestionsOpen(Boolean(event.target.value.trim()));
            }}
            onFocus={() => { if (institutionId.trim()) setSuggestionsOpen(true); }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setSuggestionsOpen(false);
              if (event.key === 'ArrowDown' && suggestions.length) {
                event.preventDefault();
                setSuggestionsOpen(true);
                setActiveSuggestionIndex((index) => Math.min(index + 1, suggestions.length - 1));
              }
              if (event.key === 'ArrowUp' && suggestions.length) {
                event.preventDefault();
                setActiveSuggestionIndex((index) => Math.max(index - 1, 0));
              }
              if (event.key === 'Enter' && suggestionsOpen && activeSuggestionIndex >= 0) {
                event.preventDefault();
                void findStudent(institutionId, suggestions[activeSuggestionIndex]);
              }
            }}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={suggestionsOpen}
            aria-controls="student-search-suggestions"
            aria-activedescendant={activeSuggestionIndex >= 0 ? `student-suggestion-${activeSuggestionIndex}` : undefined}
            aria-label="Search by student number or name"
            placeholder="Search by student number or name"
            className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-3 pl-10 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100"
            required
          />
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" aria-hidden="true" />
          {suggestionsOpen && (
            <ul id="student-search-suggestions" role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
              {suggestionsLoading && <li className="px-3 py-2 text-xs text-slate-500">Searching studentsâ€¦</li>}
              {!suggestionsLoading && suggestionsError && <li role="alert" className="px-3 py-2 text-xs text-rose-600">{suggestionsError}</li>}
              {!suggestionsLoading && !suggestionsError && suggestions.length === 0 && <li className="px-3 py-2 text-xs text-slate-500">No matching students.</li>}
              {suggestions.map((student, index) => (
                <li key={student.institutionId} id={`student-suggestion-${index}`} role="option" aria-selected={activeSuggestionIndex === index}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveSuggestionIndex(index)}
                    onClick={() => void findStudent(institutionId, student)}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left ${activeSuggestionIndex === index ? 'bg-brand-50' : 'hover:bg-slate-50'}`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <StudentProfilePhoto
                        institutionId={student.institutionId}
                        studentName={`${student.firstName} ${student.lastName}`}
                        className="h-9 w-9 shrink-0 rounded-full object-cover"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-slate-800">{student.firstName} {student.lastName}</span>
                        <span className="mt-0.5 block truncate font-mono text-[10px] text-slate-500">{student.institutionId}</span>
                      </span>
                    </span>
                    <span className="shrink-0 text-[10px] text-slate-500">@{student.username}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <button type="submit" disabled={loading} className="inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-brand-600 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-60">
          <Search className="h-4 w-4" /> {loading ? 'Loadingâ€¦' : 'Search Student'}
        </button>
      </form>
      </div>
      ) : (
      <header className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-3 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="mb-1 flex items-center gap-1 text-[11px] text-slate-500">
            <span>Faculty workspace</span>
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
            <span>Student search</span>
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
            <span className="font-medium text-brand-700" aria-current="page">Student report</span>
          </nav>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-950">Student consolidated report</h1>
          <p className="text-xs text-slate-600">View the complete academic and personal information of the student.</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-brand-800 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 print:hidden">
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print Report
          </button>
          <button type="button" onClick={downloadAcademicRecords} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-brand-800 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 print:hidden">
            <Download className="h-4 w-4" aria-hidden="true" />
            Export Report
          </button>
        </div>
      </header>
      )}

      {!report && !loading && !error && <p aria-live="polite" className="text-sm text-slate-500">Search for a student to view their records.</p>}
      {loading && <p aria-live="polite" className="text-sm text-slate-500">Loading student reportâ€¦</p>}
      {error && <p role="alert" aria-live="assertive" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {message && <p role="status" aria-live="polite" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</p>}

      {report && (
        <MotionConfig reducedMotion="user">
        <div className="space-y-5">
          {displayMode === 'consolidated' && (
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
          {displayMode === 'consolidated' && <>
            <motion.div layout transition={{ duration: 0.32, ease: 'easeOut' }} className="grid gap-4 rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)] lg:items-center">
              <div className="flex min-w-0 items-center gap-4">
                <StudentProfilePhoto
                  institutionId={report.student.institutionId}
                  studentName={studentName || 'Student'}
                  className="h-16 w-16 shrink-0 rounded-full border border-slate-200 object-cover sm:h-[68px] sm:w-[68px]"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h2 className="text-lg font-extrabold tracking-tight text-brand-950 sm:text-xl">{studentName || 'Student record'}</h2>
                    {showAcademicHeader && <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-bold ${isOnProbation ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                      {isOnProbation ? <TriangleAlert className="h-3 w-3" aria-hidden="true" /> : <CheckCircle className="h-3 w-3" aria-hidden="true" />}
                      {isOnProbation ? 'Probationary' : 'Regular'}
                    </span>}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1"><IdCard className="h-3 w-3 text-brand-700" aria-hidden="true" />{report.student.institutionId}</span>
                    {report.student.username && <><span aria-hidden="true" className="text-slate-300">|</span><span className="inline-flex items-center gap-1"><UserRound className="h-3 w-3 text-slate-500" aria-hidden="true" />@{report.student.username}</span></>}
                  </div>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-600">
                    <GraduationCap className="h-3.5 w-3.5 shrink-0 text-brand-700" aria-hidden="true" />
                    <span>{report.student.enrollmentInformation?.course || report.student.classification?.program || 'Program not recorded'}</span>
                    {(report.student.yearLevel || report.student.enrollmentInformation?.yearLevel || report.student.enrollmentInformation?.level) && <span>· Year {report.student.yearLevel || report.student.enrollmentInformation?.yearLevel || report.student.enrollmentInformation?.level}</span>}
                    {report.student.section && <span>· Section {report.student.section}</span>}
                  </p>
                </div>
              </div>
              <AnimatePresence initial={false}>
              <motion.div
                key="latest-academic-period"
                layout
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.28, ease: 'easeOut' }}
                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-lg bg-blue-50 px-3 py-3 text-brand-950 sm:px-4"
              >
                <div className="min-w-0">
                  <p className="text-[10px] font-bold text-brand-800">Latest academic period</p>
                  <p className="mt-1 truncate text-[11px] text-slate-600">{latestAcademicPeriod ? `${latestAcademicPeriod.academicYear} · ${latestAcademicPeriod.semester}` : 'Not recorded'}</p>
                </div>
                <div className="border-l border-blue-200 pl-3">
                  <span className="text-[10px] text-slate-600">Overall</span>
                  <p className="text-lg font-extrabold leading-tight">{formatAcademicGwa(latestAcademicPeriod?.overallGwa)}</p>
                </div>
                <div className="border-l border-blue-200 pl-3">
                  <span className="text-[10px] text-slate-600">Major</span>
                  <p className="text-lg font-extrabold leading-tight">{formatAcademicGwa(latestAcademicPeriod?.majorSubjectGwa)}</p>
                </div>
              </motion.div>
              </AnimatePresence>
            </motion.div>

            <AnimatePresence initial={false}>
            {isOverviewSection && <motion.div
              key="overview-metrics"
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
              className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4"
            >
              <div className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /></span>
                <div className="min-w-0"><span className="block text-[10px] text-slate-500">Current standing</span><strong className="block truncate text-xs text-emerald-700">{formatStatusLabel(academicStatus?.currentStatus || 'Regular')}</strong></div>
              </div>
              <div className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700"><BookOpen className="h-4 w-4" aria-hidden="true" /></span>
                <div className="min-w-0"><span className="block text-[10px] text-slate-500">Academic records</span><strong className="block truncate text-xs text-brand-950">{latestAcademicPeriod?.semester || 'Not recorded'}</strong></div>
              </div>
              <div className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700"><Star className="h-4 w-4" aria-hidden="true" /></span>
                <div className="min-w-0"><span className="block text-[10px] text-slate-500">Latest evaluation</span><strong className="block truncate text-xs text-brand-950">{formatStatusLabel(report.facultyEvaluation?.evaluationStatus || 'For review')}</strong></div>
              </div>
              <div className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700"><UserRound className="h-4 w-4" aria-hidden="true" /></span>
                <div className="min-w-0"><span className="block text-[10px] text-slate-500">Profile completeness</span><strong className={`block truncate text-xs ${profileCompletion === 100 ? 'text-emerald-700' : 'text-brand-950'}`}>{profileCompletion === 100 ? 'Reviewed' : `${profileCompletion}% complete`}</strong></div>
              </div>
            </motion.div>}
            </AnimatePresence>
          </>}

          {displayMode === 'consolidated' && <nav aria-label="Student report sections" className="flex overflow-x-auto rounded-lg border border-slate-200 bg-white p-1 shadow-sm">
            <button id="student-overview-tab" type="button" aria-pressed={activeReportSection === 'student-overview'} onClick={() => setActiveReportSection('student-overview')} className={reportSectionTabClass('student-overview')}>
              <UserRound className="h-3.5 w-3.5" aria-hidden="true" />Overview
            </button>
            <button id="student-profile-section-tab" type="button" aria-pressed={activeReportSection === 'student-profile-section'} onClick={() => setActiveReportSection('student-profile-section')} className={reportSectionTabClass('student-profile-section')}>
              <UserRound className="h-3.5 w-3.5" aria-hidden="true" />Student Profile
            </button>
            <button id="evaluation-status-section-tab" type="button" aria-pressed={activeReportSection === 'evaluation-status-section'} onClick={() => setActiveReportSection('evaluation-status-section')} className={reportSectionTabClass('evaluation-status-section')}>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />Evaluation &amp; Status
            </button>
            <button id="academic-records-section-tab" type="button" aria-pressed={activeReportSection === 'academic-records-section'} onClick={() => setActiveReportSection('academic-records-section')} className={reportSectionTabClass('academic-records-section')}>
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />Academic Records
            </button>
            <button id="status-history-section-tab" type="button" aria-pressed={activeReportSection === 'status-history-section'} onClick={() => setActiveReportSection('status-history-section')} className={reportSectionTabClass('status-history-section')}>
              <History className="h-3.5 w-3.5" aria-hidden="true" />Status History
            </button>
          </nav>}

          <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={displayMode === 'consolidated' ? activeReportSection : 'academic-records'}
            layout
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.36, ease: 'easeOut' }}
            id="student-report-content"
            role={displayMode === 'consolidated' ? 'region' : undefined}
            aria-labelledby={displayMode === 'consolidated' ? `${activeReportSection}-tab` : undefined}
            className="space-y-5"
          >
          {displayMode === 'records' && <div className="flex flex-col justify-between gap-5 rounded-lg border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:p-6">
            <div className="flex min-w-0 items-center gap-4">
              <StudentProfilePhoto
                institutionId={report.student.institutionId}
                studentName={studentName || 'Student'}
                className="h-16 w-16 shrink-0 rounded-full border border-slate-200 object-cover"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xl font-extrabold tracking-tight text-slate-950">{studentName || 'Student record'}</p>
                  <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-xs font-semibold text-slate-600">{report.student.institutionId}</span>
                  <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-bold ${isOnProbation ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                    {isOnProbation ? <TriangleAlert className="h-3 w-3" aria-hidden="true" /> : <CheckCircle className="h-3 w-3" aria-hidden="true" />}
                    {isOnProbation ? 'Probationary' : 'Regular'}
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-600">{report.student.enrollmentInformation?.course || report.student.classification?.program || 'Program not recorded'}</p>
                {(report.student.yearLevel || report.student.enrollmentInformation?.yearLevel || report.student.enrollmentInformation?.level || report.student.section) && (
                  <p className="mt-1 text-xs text-slate-500">
                    {report.student.yearLevel || report.student.enrollmentInformation?.yearLevel || report.student.enrollmentInformation?.level ? `Year ${report.student.yearLevel || report.student.enrollmentInformation?.yearLevel || report.student.enrollmentInformation?.level}` : null}
                    {report.student.section ? ` Â· Section ${report.student.section}` : null}
                  </p>
                )}
              </div>
            </div>
            <div className="w-full rounded-xl bg-brand-700 px-4 py-3 text-white sm:w-auto sm:min-w-72">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-brand-200">Latest period</p>
              <div className="mt-1 grid grid-cols-2 gap-4">
                <div><span className="text-[10px] text-brand-200">Overall</span><p className="text-xl font-black">{formatAcademicGwa(latestAcademicPeriod?.overallGwa)}</p></div>
                <div><span className="text-[10px] text-brand-200">Major</span><p className="text-xl font-black">{formatAcademicGwa(latestAcademicPeriod?.majorSubjectGwa)}</p></div>
              </div>
              <p className="mt-1 text-[10px] text-brand-100">{latestAcademicPeriod ? `${latestAcademicPeriod.academicYear} Â· ${latestAcademicPeriod.semester}` : 'Not recorded'}</p>
              <p className="mt-2 border-t border-white/15 pt-2 text-[10px] text-brand-200">Cumulative Â· Overall {formatAcademicGwa(historicalOverallGwa)} Â· Major {formatAcademicGwa(report.majorSubjectGwa)}</p>
            </div>
          </div>}

          {displayMode === 'consolidated' && showStudentProfile && <section id="student-overview" aria-label="Student overview" className="grid scroll-mt-24 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {profileSections.map((section, index) => {
              const SectionIcon = section.icon;
              const title = index === 0 ? 'Student profile information' : section.title;
              return (
                <motion.section
                  key={section.title}
                  id={index === 0 ? 'student-profile-section' : undefined}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.28, delay: index * 0.05, ease: 'easeOut' }}
                  className={`min-w-0 rounded-lg border border-slate-200 bg-white p-3 shadow-sm ${section.title === 'Addresses and education' || section.title === 'Religious and health information' ? 'xl:col-span-2' : ''}`}
                >
                  <h3 className="flex items-center gap-2 border-b border-slate-100 pb-2 text-[11px] font-bold text-brand-950">
                    <SectionIcon className="h-3.5 w-3.5 shrink-0 text-brand-700" aria-hidden="true" />
                    {title}
                  </h3>
                  <dl className="mt-2 grid gap-x-3 gap-y-2 text-[10px] sm:grid-cols-2">
                    {section.fields.map(([label, value]) => (
                      <div key={label} className="grid min-w-0 grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-1">
                        <dt className="text-slate-500">{label}</dt>
                        <dd className="break-words font-medium text-slate-800">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </motion.section>
              );
            })}
          </section>}

          {displayMode === 'consolidated' && showEvaluationStatus && <div id="evaluation-status-section" className="grid scroll-mt-24 gap-3 lg:grid-cols-[1.25fr_1.25fr_1fr]">
            <motion.section layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.28, ease: 'easeOut' }} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-bold text-brand-950"><BookOpen className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />Faculty Evaluation</h3>
                <span className="text-[10px] font-semibold text-slate-500">Term: {activePeriod ? `${activePeriod.schoolYear} · ${activePeriod.semester}` : 'Not set'}</span>
              </div>
              {activePeriod?.announcementMessage && (
                <div className="mt-2 rounded-md border border-indigo-200 bg-indigo-50 p-2 text-[10px] text-indigo-900">
                  <Info className="mr-1 inline h-3 w-3" aria-hidden="true" />{activePeriod.announcementMessage}
                </div>
              )}
              {isEvalWindowClosed && <p className="mt-2 rounded-md bg-rose-50 p-2 text-[10px] text-rose-800">The advising window for this term is closed or expired.</p>}
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[10px]">
                <dt className="text-slate-500">Evaluation status:</dt>
                <dd><span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">{formatStatusLabel(report.facultyEvaluation?.evaluationStatus || 'For review')}</span></dd>
                <dt className="text-slate-500">Reasons:</dt>
                <dd className="break-words text-slate-700">{report.facultyEvaluation?.reasons?.join(', ') || '—'}</dd>
                <dt className="text-slate-500">Notes:</dt>
                <dd className="break-words text-slate-700">{report.facultyEvaluation?.remarks || '—'}</dd>
              </dl>
              <button
                type="button"
                aria-expanded={evaluationEditorOpen}
                aria-controls="evaluation-editor"
                disabled={isLockedByOther}
                onClick={() => setEvaluationEditorOpen((open) => !open)}
                className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-brand-700 px-3 py-1.5 text-[10px] font-bold text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 disabled:opacity-60"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />{evaluationEditorOpen ? 'Close editor' : 'Update Evaluation'}
              </button>
              {evaluationEditorOpen && <div id="evaluation-editor" className="mt-2 space-y-2 border-t border-slate-100 pt-2">
                <select
                  value={evaluationStatus}
                  onChange={(event) => setEvaluationStatus(event.target.value)}
                  disabled={isEvalWindowClosed || isLockedByOther}
                  aria-label="Evaluation status"
                  className="w-full rounded-md border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-100"
                >
                  <option value="eligible">Eligible</option>
                  <option value="not_eligible">Not Eligible</option>
                  <option value="for_review">For review</option>
                </select>
                <input value={reasons} onChange={(event) => setReasons(event.target.value)} disabled={isEvalWindowClosed || isLockedByOther} placeholder="Reasons, separated by commas" aria-label="Evaluation reasons" className="w-full rounded-md border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-100" />
                <textarea value={remarks} onChange={(event) => setRemarks(event.target.value)} disabled={isEvalWindowClosed || isLockedByOther} placeholder="Evaluation notes" aria-label="Evaluation notes" className="min-h-16 w-full rounded-md border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-100" />
                <button type="button" onClick={saveEvaluation} disabled={loading || isEvalWindowClosed || isLockedByOther} className="inline-flex items-center gap-1.5 rounded-md bg-brand-700 px-3 py-1.5 text-[10px] font-bold text-white disabled:opacity-60">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />Save Evaluation
                </button>
              </div>}
            </motion.section>

            <motion.section layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.28, delay: 0.06, ease: 'easeOut' }} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-brand-950"><ShieldAlert className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />Current Academic Status</h3>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[10px]">
                <dt className="text-slate-500">Status:</dt>
                <dd><span className={`rounded-full px-2 py-0.5 font-bold ${isOnProbation ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>{formatStatusLabel(studentStatus || academicStatus?.currentStatus || 'Regular')}</span></dd>
                <dt className="text-slate-500">Reason:</dt>
                <dd className="break-words text-slate-700">{academicStatus?.probationReason || academicStatus?.statusRemarks || '—'}</dd>
              </dl>
              <button
                type="button"
                aria-expanded={statusEditorOpen}
                aria-controls="status-editor"
                disabled={isLockedByOther}
                onClick={() => setStatusEditorOpen((open) => !open)}
                className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-brand-700 px-3 py-1.5 text-[10px] font-bold text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 disabled:opacity-60"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />{statusEditorOpen ? 'Close editor' : 'Update Status'}
              </button>
              {statusEditorOpen && <div id="status-editor" className="mt-2 space-y-2 border-t border-slate-100 pt-2">
                <input value={studentStatus} onChange={(event) => setStudentStatus(event.target.value)} disabled={isLockedByOther} placeholder="e.g. Regular, On Probation" aria-label="Academic status" className="w-full rounded-md border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-100" />
                <input value={statusReason} onChange={(event) => setStatusReason(event.target.value)} disabled={isLockedByOther} placeholder="Reason for status update" aria-label="Status update reason" className="w-full rounded-md border border-slate-200 px-2 py-1.5 text-xs disabled:bg-slate-100" />
                <button type="button" onClick={saveStatus} disabled={loading || !studentStatus.trim() || isLockedByOther} className="inline-flex items-center gap-1.5 rounded-md bg-brand-700 px-3 py-1.5 text-[10px] font-bold text-white disabled:opacity-60">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />Save Status
                </button>
              </div>}
            </motion.section>

            <motion.section layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.28, delay: 0.12, ease: 'easeOut' }} className={`rounded-lg border p-3 shadow-sm ${report.student.schedulingRestrictions?.length ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-800'}`}>
              <h3 className="flex items-center gap-1.5 text-xs font-bold"><ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />Scheduling Restrictions</h3>
              {report.student.schedulingRestrictions?.length ? (
                <p className="mt-2 text-[10px]">Do not enroll the student in meeting times that overlap: {report.student.schedulingRestrictions.map((slot) => `${slot.dayOfWeek} ${slot.startTime}–${slot.endTime}`).join('; ')}.</p>
              ) : (
                <p className="mt-2 text-[10px] text-slate-500">No scheduling restrictions are recorded.</p>
              )}
            </motion.section>
          </div>}

          {(showAcademicRecords || showStatusHistory) && <div className={displayMode === 'consolidated' && showAcademicRecords && showStatusHistory ? 'grid gap-3 xl:grid-cols-2' : 'space-y-3'}>
            {showAcademicRecords && <motion.div id="academic-records-section" layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.28, ease: 'easeOut' }} className="min-w-0 space-y-3 scroll-mt-24">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm">
                <h3 className="flex items-center gap-1.5 text-xs font-bold text-brand-950"><BookOpen className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />Academic Records</h3>
                {displayMode === 'consolidated' && <span className="text-[10px] font-semibold text-slate-600">GPA: {formatAcademicGwa(latestAcademicPeriod?.overallGwa)} | Major GPA: {formatAcademicGwa(latestAcademicPeriod?.majorSubjectGwa)}</span>}
              </div>
              {report.academicRecords.length === 0 && (
                <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">No academic records have been entered.</p>
              )}
              {report.academicRecords.map((term, index) => (
                <motion.div key={`${term.academicYear}-${term.semester}`} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -3 }} transition={{ duration: 0.26, delay: index * 0.04, ease: 'easeOut' }} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-1.5 text-[10px] font-bold text-slate-700"><span>{term.academicYear} · {term.semester}</span><span className="font-medium text-slate-500">Overall {formatAcademicGwa(resolvePeriodGwas(term).overallGwa)} · Major {formatAcademicGwa(resolvePeriodGwas(term).majorSubjectGwa)}</span></div>
                  <div className="overflow-x-auto">
                    <table className="w-full bg-white text-left text-[10px]">
                      <thead className="border-y border-slate-200 text-slate-500"><tr><th className="px-2 py-1.5">Code</th><th className="px-2 py-1.5">Subject</th><th className="px-2 py-1.5">Units</th><th className="px-2 py-1.5">Type</th><th className="px-2 py-1.5">Grade</th><th className="px-2 py-1.5">Status</th></tr></thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {term.subjects.map((subject) => (
                          <tr key={subject.subjectCode} className="bg-white">
                            <td className="px-2 py-1.5 font-mono font-semibold">{subject.subjectCode}</td>
                            <td className="px-2 py-1.5">{subject.subjectName}</td>
                            <td className="px-2 py-1.5">{subject.units}</td>
                            <td className="px-2 py-1.5">{subject.isMajor ? 'Major' : 'Non-major'}</td>
                            <td className="px-2 py-1.5"><span className={`student-grade-pill ${isAtRiskAcademicGrade(Number(subject.grade)) ? 'student-grade-pill-at-risk' : ''}`}>{subject.grade || '—'}</span></td>
                            <td className="px-2 py-1.5">{formatStatusLabel(subject.status)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </motion.div>
              ))}
            </motion.div>}

            {showStatusHistory && <motion.div id="status-history-section" layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.28, delay: 0.06, ease: 'easeOut' }} className="min-w-0 space-y-3 scroll-mt-24">
              <h3 className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-brand-950 shadow-sm"><History className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />Status History</h3>
              {report.statusHistory.length === 0 ? (
                <p className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-500">No status history recorded.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                  <table className="w-full text-left text-[10px]">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <tr><th className="px-2 py-1.5">Date</th><th className="px-2 py-1.5">Previous Status</th><th className="px-2 py-1.5">Updated Status</th><th className="px-2 py-1.5">Reason</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.statusHistory.map((entry, index) => (
                        <tr key={`${entry.effectiveDate}-${index}`}>
                          <td className="whitespace-nowrap px-2 py-1.5">{dateLabel(entry.effectiveDate)}</td>
                          <td className="px-2 py-1.5">{formatStatusLabel(report.statusHistory[index + 1]?.status || '—')}</td>
                          <td className="px-2 py-1.5">{formatStatusLabel(entry.status)}</td>
                          <td className="px-2 py-1.5">{entry.reason || entry.remarks || '—'}{entry.reason && entry.remarks && <span className="block text-slate-500">{entry.remarks}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </motion.div>}
          </div>}

          {displayMode === 'records' && <>
            <section aria-labelledby="search-academic-summary-heading" className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <h3 id="search-academic-summary-heading" className="text-sm font-bold text-slate-900">Summary</h3>
              <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div><dt className="text-[11px] text-slate-500">Total units</dt><dd className="mt-1 text-lg font-extrabold text-slate-900">{totalUnits}</dd></div>
                <div><dt className="text-[11px] text-slate-500">Total subjects</dt><dd className="mt-1 text-lg font-extrabold text-slate-900">{academicSubjects.length}</dd></div>
                <div><dt className="text-[11px] text-slate-500">Completed subjects</dt><dd className="mt-1 text-lg font-extrabold text-slate-900">{completedSubjects}</dd></div>
                <div><dt className="text-[11px] text-slate-500">Academic status</dt><dd className="mt-1 text-sm font-bold text-slate-900">{formatStatusLabel(report.student.academicStatus?.currentStatus)}</dd></div>
              </dl>
            </section>
            <div className="flex justify-end border-t border-slate-200 pt-4">
              <button type="button" onClick={downloadAcademicRecords} className="inline-flex items-center gap-2 rounded-md bg-brand-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2">
                <Download className="h-4 w-4" aria-hidden="true" />
                Download records
              </button>
            </div>
          </>}
          </motion.div>
          </AnimatePresence>
        </div>
        </MotionConfig>
      )}
    </section>
  );
};
