import React, { useEffect, useState } from 'react';
import { AlertCircle, BookOpen, Plus, Save, Search, Trash2, Upload, X } from 'lucide-react';
import {
  AcademicSubject,
  AcademicTermRecord,
  fetchStudentReport,
  fetchStudentSuggestions,
  saveAcademicRecord,
  StudentReport,
  StudentSuggestion,
  updateStudentStatus,
} from '../../lib/api';
import { formatAcademicGwa, resolveAcademicGwas, resolvePeriodGwas } from '../../utils/mongoAcademicGwa';
import { formatStatusLabel } from '../../utils/formatStatusLabel';
import { AdminStudentProfileSetup } from './AdminStudentProfileSetup';
import { AdminStudentReport } from './AdminStudentReport';
import { StudentProfilePhoto } from '../common/StudentProfilePhoto';
import { BulkStudentImportModal } from './BulkStudentImportModal';
import { isAllowedAcademicGrade } from '../../utils/academicGrade';

const emptySubject = (): AcademicSubject => ({
  subjectCode: '', subjectName: '', units: 3, grade: 1, isMajor: false, status: 'Completed',
});

const emptyRecord = (): AcademicTermRecord => ({ academicYear: '', semester: '', subjects: [] });

export const BackendAcademicRecordManager: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'academic' | 'profile' | 'report'>('academic');
  const [institutionId, setInstitutionId] = useState('');
  const [suggestions, setSuggestions] = useState<StudentSuggestion[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [suggestionsError, setSuggestionsError] = useState('');
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const [report, setReport] = useState<StudentReport | null>(null);
  const [record, setRecord] = useState<AcademicTermRecord>(emptyRecord);
  const [status, setStatus] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const [statusRemarks, setStatusRemarks] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [errorToast, setErrorToast] = useState('');
  const [message, setMessage] = useState('');
  const [isBulkImportModalOpen, setIsBulkImportModalOpen] = useState(false);

  useEffect(() => {
    const query = institutionId.trim();
    if (!query || report) {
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

  const loadReport = async (studentId = institutionId.trim(), selectedSuggestion?: StudentSuggestion) => {
    if (!studentId) return;
    setLoading(true); setError(''); setMessage('');
    try {
      let match = selectedSuggestion;
      if (!match) {
        const matches = await fetchStudentSuggestions(studentId);
        const normalizedQuery = studentId.toLowerCase();
        const idMatch = matches.find((student) => student.institutionId.toLowerCase() === normalizedQuery);
        const usernameMatch = matches.find((student) => student.username.toLowerCase() === normalizedQuery);
        const fullNameMatches = matches.filter((student) => `${student.firstName} ${student.lastName}`.trim().toLowerCase() === normalizedQuery);
        match = idMatch || usernameMatch || (fullNameMatches.length === 1 ? fullNameMatches[0] : undefined);
        if (!match && matches.length === 1) match = matches[0];
        if (!match && matches.length) {
          throw new Error('Choose a student from the suggestions.');
        }
      }
      
      const targetId = match ? match.institutionId : studentId;
      const nextReport = await fetchStudentReport(targetId);
      setReport(nextReport);
      setInstitutionId(nextReport.student.institutionId);
      setSuggestions([]);
      setSuggestionsOpen(false);
      setRecord(nextReport.academicRecords[0]
        ? { ...nextReport.academicRecords[0], subjects: nextReport.academicRecords[0].subjects.map((subject) => ({ ...subject })) }
        : emptyRecord());
      setStatus(nextReport.student.academicStatus?.currentStatus || 'regular');
      setStatusRemarks(nextReport.student.academicStatus?.statusRemarks || '');
      setStatusReason('');
    } catch (requestError) {
      setReport(null); setRecord(emptyRecord());
      setError(requestError instanceof Error ? requestError.message : 'Unable to load student record.');
    } finally { setLoading(false); }
  };

  const selectRecord = (selected: AcademicTermRecord) => {
    setRecord({ ...selected, subjects: selected.subjects.map((subject) => ({ ...subject })) });
    setError(''); setMessage('');
  };

  const updateSubject = <K extends keyof AcademicSubject>(index: number, field: K, value: AcademicSubject[K]) => {
    try {
      setRecord((current) => ({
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
      }));
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Unable to update this grade.');
    }
  };

  const handleSaveRecord = async () => {
    if (!report) return;
    try {
      const invalidGradeIndex = record.subjects.findIndex((subject) => {
        const isIncomplete = String(subject.status || '').toLowerCase() === 'incomplete';
        if (isIncomplete) return subject.grade !== null && subject.grade !== undefined;
        return !isAllowedAcademicGrade(subject.grade);
      });
      if (invalidGradeIndex >= 0) {
        const invalidGrade = record.subjects[invalidGradeIndex];
        const isIncomplete = String(invalidGrade.status || '').toLowerCase() === 'incomplete';
        const message = isIncomplete
          ? `Invalid grade for ${invalidGrade.subjectCode || `subject ${invalidGradeIndex + 1}`}. Grade must be blank when status is Incomplete.`
          : `Invalid grade for ${invalidGrade.subjectCode || `subject ${invalidGradeIndex + 1}`}. Grade must be 1.00 through 5.00 in increments of 0.25.`;
        setErrorToast(message);
        window.setTimeout(() => setErrorToast((current) => current === message ? '' : current), 5000);
        throw new Error(message);
      }
      setSaving(true); setError(''); setMessage('');
      await saveAcademicRecord(report.student.institutionId, record);
      await loadReport(report.student.institutionId);
      setMessage('Academic record saved to the shared student record.');
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'Unable to save academic record.';
      setError('');
      setErrorToast(message);
      window.setTimeout(() => setErrorToast((current) => current === message ? '' : current), 5000);
    } finally { setSaving(false); }
  };

  const handleSaveStatus = async () => {
    if (!report || !status.trim()) return;
    setSaving(true); setError(''); setMessage('');
    try {
      await updateStudentStatus(report.student.institutionId, { status: status.trim(), reason: statusReason.trim() || undefined, remarks: statusRemarks.trim() });
      await loadReport(report.student.institutionId);
      setMessage('Academic status saved with a history entry.');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save academic status.');
    } finally { setSaving(false); }
  };

  const studentName = report
    ? [report.student.personalInformation?.firstName, report.student.personalInformation?.lastName].filter(Boolean).join(' ')
    : '';
  const selectedPeriodLabel = record.academicYear && record.semester
    ? `${record.academicYear} / ${record.semester}` : 'No saved period selected';
  const selectedPeriodGwas = resolvePeriodGwas(record);
  const historicalFallbackGwas = resolveAcademicGwas(report?.academicRecords || []);
  const historicalOverallGwa = report?.overallGwa ?? historicalFallbackGwas.overallGwa;

  return (
    <div className="admin-page-stack" role="tabpanel">
      <section className="admin-panel admin-panel-body">
        <div className="admin-section-heading">
          <div className="flex items-start gap-3">
            <span className="admin-heading-icon"><BookOpen className="h-4 w-4" /></span>
            <div><h2>Shared academic record</h2><p>Search the authoritative MongoDB student record by institution ID.</p></div>
          </div>
          <button
            type="button"
            onClick={() => setIsBulkImportModalOpen(true)}
            className="admin-secondary-button text-xs py-1.5 px-3 min-h-0 text-indigo-700 hover:text-indigo-900"
            title="Import student masterlists and demographic profiles via CSV or Excel"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Bulk Import (CSV/Excel)</span>
          </button>
        </div>
        <form onSubmit={async (event) => { event.preventDefault(); await loadReport(); }} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <label htmlFor="admin-student-id-search" className="sr-only">Student institution ID</label>
            <input
              id="admin-student-id-search"
              value={institutionId}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={suggestionsOpen}
              aria-controls="admin-student-search-suggestions"
              aria-activedescendant={activeSuggestionIndex >= 0 ? `admin-student-suggestion-${activeSuggestionIndex}` : undefined}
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
                  void loadReport(institutionId, suggestions[activeSuggestionIndex]);
                }
              }}
              placeholder="Enter a 10-digit student ID number or student's name"
              className="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100"
              required
            />
            {suggestionsOpen && (
              <ul id="admin-student-search-suggestions" role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
                {suggestionsLoading && <li className="px-3 py-2 text-xs text-slate-500">Searching students...</li>}
                {!suggestionsLoading && suggestionsError && <li role="alert" className="px-3 py-2 text-xs text-rose-600">{suggestionsError}</li>}
                {!suggestionsLoading && !suggestionsError && suggestions.length === 0 && <li className="px-3 py-2 text-xs text-slate-500">No matching students.</li>}
                {suggestions.map((student, index) => (
                  <li
                    key={student.institutionId}
                    id={`admin-student-suggestion-${index}`}
                    role="option"
                    aria-selected={index === activeSuggestionIndex}
                    onClick={() => void loadReport(institutionId, student)}
                    onMouseEnter={() => setActiveSuggestionIndex(index)}
                    className={`cursor-pointer px-3 py-2 transition-colors ${index === activeSuggestionIndex ? 'bg-brand-50' : 'hover:bg-slate-50'}`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <StudentProfilePhoto
                          institutionId={student.institutionId}
                          studentName={`${student.firstName} ${student.lastName}`}
                          className="h-9 w-9 shrink-0 rounded-full object-cover"
                        />
                        <span className="truncate text-sm font-medium text-slate-900">{student.firstName} {student.lastName}</span>
                      </span>
                      <span className="text-xs text-slate-500">({student.institutionId})</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button disabled={loading} className="admin-primary-button whitespace-nowrap"><Search className="h-4 w-4 shrink-0" /> {loading ? 'Loading...' : 'Load Student'}</button>
        </form>
        {error && <p role="alert" className="admin-alert admin-alert-error mt-3">{error}</p>}
        {message && <p role="status" className="admin-alert admin-alert-success mt-3">{message}</p>}
      </section>

      {!report && !loading && !error && (
        <section className="admin-panel admin-empty-state"><Search /><strong>Find a student record</strong><span>Enter an institution ID to manage academic records or the student profile.</span></section>
      )}

      {report && <>
        <section className="admin-panel admin-record-summary">
          <div>
            <p className="text-lg font-bold text-slate-950">{studentName || 'Student record'}</p>
            <p className="admin-mono mt-1 text-xs text-slate-500">{report.student.institutionId}</p>
            <p className="mt-3 text-sm text-slate-600">Current status:<span className="admin-badge admin-badge-navy ml-2">{formatStatusLabel(report.student.academicStatus?.currentStatus)}</span></p>
          </div>
          <div className="admin-record-gwas">
            <div className="admin-gwa-block is-current">
              <p className="admin-gwa-title">Selected period GWA</p>
              <div className="admin-gwa-values"><div><span>Overall</span><strong>{formatAcademicGwa(selectedPeriodGwas.overallGwa)}</strong></div><div><span>Major</span><strong>{formatAcademicGwa(selectedPeriodGwas.majorSubjectGwa)}</strong></div></div>
              <p className="mt-2 text-[10px] font-semibold text-brand-700">{selectedPeriodLabel}</p>
            </div>
            <div className="admin-gwa-block">
              <p className="admin-gwa-title">Historical cumulative GWA</p>
              <div className="admin-gwa-values"><div><span>Overall</span><strong>{formatAcademicGwa(historicalOverallGwa)}</strong></div><div><span>Major</span><strong>{formatAcademicGwa(report.majorSubjectGwa)}</strong></div></div>
              <p className="mt-2 text-[10px] text-slate-500">All recorded periods combined</p>
            </div>
          </div>
        </section>

        <nav className="admin-subtabs" aria-label="Student management sections">
          <button type="button" aria-current={activeTab === 'report' ? 'page' : undefined} onClick={() => setActiveTab('report')} className={`admin-subtab ${activeTab === 'report' ? 'is-active' : ''}`}>Consolidated Report</button>
          <button type="button" aria-current={activeTab === 'academic' ? 'page' : undefined} onClick={() => setActiveTab('academic')} className={`admin-subtab ${activeTab === 'academic' ? 'is-active' : ''}`}>Academic Records</button>
          <button type="button" aria-current={activeTab === 'profile' ? 'page' : undefined} onClick={() => setActiveTab('profile')} className={`admin-subtab ${activeTab === 'profile' ? 'is-active' : ''}`}>Student Profile</button>
        </nav>

        {activeTab === 'report' && <AdminStudentReport report={report} />}
        {activeTab === 'academic' && <>
          <section className="admin-panel admin-panel-body">
            <div className="admin-section-heading"><div><h3>Academic status</h3><p>Save an authorized standing update with its reason.</p></div></div>
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_2fr_auto]">
              <input aria-label="Academic status" value={status ? formatStatusLabel(status) : ''} onChange={(event) => setStatus(event.target.value)} placeholder="e.g. Regular, Probation" className="px-3 py-2 text-sm" />
              <input aria-label="Reason for academic status" value={statusReason} onChange={(event) => setStatusReason(event.target.value)} placeholder="Reason for this status update" className="px-3 py-2 text-sm" />
              <input aria-label="Remarks for academic status" value={statusRemarks} onChange={(event) => setStatusRemarks(event.target.value)} placeholder="Status remarks (optional)" className="px-3 py-2 text-sm" />
              <button type="button" disabled={saving} onClick={handleSaveStatus} className="admin-primary-button">Save Status</button>
            </div>
          </section>

          <section className="admin-panel admin-panel-body">
            <div className="admin-section-heading">
              <div><h3>Term records</h3><p>Select an existing term or create another one.</p></div>
              <button type="button" onClick={() => setRecord(emptyRecord())} className="admin-secondary-button"><Plus className="h-4 w-4" /> New Term</button>
            </div>
            <div className="admin-period-list mt-4">
              {report.academicRecords.map((term) => {
                const selected = record.academicYear === term.academicYear && record.semester === term.semester;
                return <button key={`${term.academicYear}-${term.semester}`} type="button" onClick={() => selectRecord(term)} className={`admin-period-button ${selected ? 'is-selected' : ''}`} aria-pressed={selected}>{term.academicYear} / {term.semester}</button>;
              })}
              {report.academicRecords.length === 0 && <span className="text-xs text-slate-500">No academic terms recorded.</span>}
            </div>
          </section>

          <section className="admin-panel admin-panel-body">
            <div className="admin-section-heading mb-4"><div><h3>Selected academic period</h3><p>{selectedPeriodLabel}</p></div></div>
            {errorToast && (
              <div
                role="alert"
                aria-live="assertive"
                className="sticky top-4 z-40 mb-4 flex max-w-xl items-start gap-3 rounded-xl border border-rose-300 bg-white px-4 py-3 text-sm font-semibold text-rose-800 shadow-xl"
              >
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{errorToast}</span>
                <button type="button" aria-label="Dismiss error" onClick={() => setErrorToast('')} className="ml-2 text-rose-500 hover:text-rose-700">
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
            <div className="admin-form-grid">
              <label className="admin-control-label">Academic year<input value={record.academicYear} onChange={(event) => setRecord((current) => ({ ...current, academicYear: event.target.value }))} placeholder="2026-2027" className="mt-1 w-full px-3 py-2 text-sm" /></label>
              <label className="admin-control-label">Semester<input value={record.semester} onChange={(event) => setRecord((current) => ({ ...current, semester: event.target.value }))} placeholder="1st Semester" className="mt-1 w-full px-3 py-2 text-sm" /></label>
            </div>
            <div className="mt-5 space-y-3">
              {record.subjects.map((subject, index) => <div key={index} className="admin-table-wrap"><div className="admin-subject-grid">
                <input aria-label={`Subject code ${index + 1}`} value={subject.subjectCode} onChange={(event) => updateSubject(index, 'subjectCode', event.target.value)} placeholder="Code" />
                <input aria-label={`Subject name ${index + 1}`} value={subject.subjectName} onChange={(event) => updateSubject(index, 'subjectName', event.target.value)} placeholder="Subject name" />
                <input type="number" min="0.5" max="30" step="0.5" value={subject.units} onChange={(event) => updateSubject(index, 'units', Number(event.target.value))} aria-label={`Units for subject ${index + 1}`} />
                <input type="number" min="1" max="5" step="0.25" value={subject.grade ?? ''} disabled={String(subject.status || '').toLowerCase() === 'incomplete'} onChange={(event) => updateSubject(index, 'grade', event.target.value === '' ? null : Number(event.target.value))} aria-label={`Grade for subject ${index + 1}`} />
                <label className="flex items-center gap-1 text-xs font-semibold"><input type="checkbox" checked={subject.isMajor} onChange={(event) => updateSubject(index, 'isMajor', event.target.checked)} /> Major</label>
                <select aria-label={`Status for subject ${index + 1}`} value={String(subject.status || '').toLowerCase() === 'incomplete' ? 'Incomplete' : 'Completed'} onChange={(event) => updateSubject(index, 'status', event.target.value)}>
                  <option value="Completed">Completed</option>
                  <option value="Incomplete">Incomplete</option>
                </select>
                <button type="button" aria-label={`Remove subject ${index + 1}`} onClick={() => setRecord((current) => ({ ...current, subjects: current.subjects.filter((_, subjectIndex) => subjectIndex !== index) }))} className="admin-icon-button border-rose-200 text-rose-600"><Trash2 className="h-4 w-4" /></button>
              </div></div>)}
              {record.subjects.length === 0 && <div className="admin-empty-state py-8"><BookOpen /><strong>No subjects in this period</strong><span>Add a subject to begin the record.</span></div>}
            </div>
            <div className="mt-4 flex flex-col justify-between gap-3 sm:flex-row">
              <button type="button" onClick={() => setRecord((current) => ({ ...current, subjects: [...current.subjects, emptySubject()] }))} className="admin-secondary-button"><BookOpen className="h-4 w-4" /> Add Subject</button>
              <button type="button" disabled={saving || !record.academicYear.trim() || !record.semester.trim()} onClick={handleSaveRecord} className="admin-primary-button"><Save className="h-4 w-4" /> {saving ? 'Saving...' : 'Save Shared Record'}</button>
            </div>
          </section>
        </>}

        {activeTab === 'profile' && <div className="admin-profile-workspace mt-1"><AdminStudentProfileSetup identity={report.student} onSaved={async () => { await loadReport(); }} /></div>}
      </>}

      {isBulkImportModalOpen && (
        <BulkStudentImportModal
          isOpen={isBulkImportModalOpen}
          onClose={() => setIsBulkImportModalOpen(false)}
          onSuccess={async () => {
            if (institutionId.trim()) {
              await loadReport();
            }
          }}
        />
      )}
    </div>
  );
};
