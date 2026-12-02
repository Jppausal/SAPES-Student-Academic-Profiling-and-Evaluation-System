import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  EyeOff,
  FileText,
  MessageSquareText,
  RefreshCw,
  Send,
} from 'lucide-react';
import {
  formatPortalDate,
  useStudentPreferences,
} from '../../hooks/useStudentPreferences';
import {
  AcademicSubject,
  ClarificationNote,
  fetchMyStudentReport,
  StudentIdentity,
  StudentReport,
  submitClarificationNote,
} from '../../lib/api';
import { formatAcademicGwa, resolvePeriodGwas } from '../../utils/mongoAcademicGwa';
import { isAtRiskAcademicGrade } from '../../utils/academicGrade';

interface BackendStudentWorkspaceProps {
  identity: StudentIdentity;
  report: StudentReport;
}

// Color follows recorded text only. Grades and GWA never determine status.
const statusLabel = (status?: string) => typeof status === 'string' && status.trim()
  ? status.trim().replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
  : 'Not recorded';

const statusTone = (status?: string) => {
  const value = statusLabel(status).toLowerCase();
  if (['regular', 'eligible', 'passed', 'completed'].includes(value)) return 'passed';
  if (['probationary', 'probation', 'on probation', 'under probation', 'fda', 'failure due to absences', 'not eligible', 'failed', 'at-risk', 'at risk'].includes(value)) return 'risk';
  if (['pending', 'incomplete', 'inc', 'for review', 'not evaluated', 'pending evaluation'].includes(value)) return 'pending';
  return 'neutral';
};

const RecordedStatus: React.FC<{ value?: string }> = ({ value }) => {
  const tone = statusTone(value);
  const label = statusLabel(value);
  return (
    <span className={`student-status student-status-${tone}`}>
      {tone === 'passed' && <CheckCircle2 className="student-status-icon" />}
      {tone === 'pending' && <Clock className="student-status-icon" />}
      {tone === 'risk' && <AlertCircle className="student-status-icon" />}
      {tone === 'neutral' && <span className="student-status-dot" />}
      <span>{label}</span>
    </span>
  );
};

const isValidAcademicSubject = (subject: unknown): subject is AcademicSubject => {
  if (!subject || typeof subject !== 'object') return false;
  const candidate = subject as Partial<AcademicSubject>;
  return typeof candidate.subjectCode === 'string' &&
    typeof candidate.subjectName === 'string' &&
    Number.isFinite(candidate.units) && Number.isFinite(candidate.grade) &&
    typeof candidate.isMajor === 'boolean' && typeof candidate.status === 'string';
};

export const BackendStudentWorkspace: React.FC<BackendStudentWorkspaceProps> = ({ identity, report }) => {
  const validRecords = useMemo(() => (Array.isArray(report.academicRecords) ? report.academicRecords : []).filter((record) =>
    record && typeof record.academicYear === 'string' && Boolean(record.academicYear.trim()) &&
    typeof record.semester === 'string' && Boolean(record.semester.trim()) && Array.isArray(record.subjects)
  ), [report.academicRecords]);
  const invalidRecordCount = Array.isArray(report.academicRecords) ? report.academicRecords.length - validRecords.length : 0;
  const academicYears = useMemo(() => [...new Set(validRecords.map((record) => record.academicYear))], [validRecords]);
  const [selectedAcademicYear, setSelectedAcademicYear] = useState(academicYears[0] || '');
  const semesters = useMemo(() => [...new Set(validRecords.filter((record) => record.academicYear === selectedAcademicYear).map((record) => record.semester))], [selectedAcademicYear, validRecords]);
  const [selectedSemester, setSelectedSemester] = useState(semesters[0] || '');

  useEffect(() => {
    if (!academicYears.includes(selectedAcademicYear)) setSelectedAcademicYear(academicYears[0] || '');
  }, [academicYears, selectedAcademicYear]);
  useEffect(() => {
    if (!semesters.includes(selectedSemester)) setSelectedSemester(semesters[0] || '');
  }, [selectedSemester, semesters]);

  const selectedRecord = validRecords.find((record) => record.academicYear === selectedAcademicYear && record.semester === selectedSemester);
  const selectedSubjects = selectedRecord?.subjects.filter(isValidAcademicSubject) || [];
  const invalidSubjectCount = (selectedRecord?.subjects.length || 0) - selectedSubjects.length;
  const periodGwas = resolvePeriodGwas(selectedRecord);
  const evaluation = report.facultyEvaluation;
  const evaluationDate = evaluation?.evaluatedAt ? new Date(evaluation.evaluatedAt) : null;
  const reasons = Array.isArray(evaluation?.reasons) ? evaluation.reasons.filter((reason) => typeof reason === 'string' && reason.trim()) : [];
  const [clarificationDraft, setClarificationDraft] = useState('');
  const [clarificationStatus, setClarificationStatus] = useState(evaluation?.evaluationStatus || '');
  const [clarificationNotes, setClarificationNotes] = useState<ClarificationNote[]>(evaluation?.clarificationNotes || []);
  const [clarificationSubmitting, setClarificationSubmitting] = useState(false);
  const [clarificationRefreshing, setClarificationRefreshing] = useState(false);
  const [clarificationError, setClarificationError] = useState('');
  const [clarificationMessage, setClarificationMessage] = useState('');
  const { compactGrades, gwaPrivacyShield, dateFormat, setCompactGrades, setGwaPrivacyShield } = useStudentPreferences();
  const isNotEligible = clarificationStatus.toLowerCase().replace(/[\s-]+/g, '_') === 'not_eligible';

  useEffect(() => {
    setClarificationStatus(evaluation?.evaluationStatus || '');
    setClarificationNotes(evaluation?.clarificationNotes || []);
  }, [evaluation?.clarificationNotes, evaluation?.evaluationStatus]);

  const refreshClarificationThread = async () => {
    setClarificationRefreshing(true);
    setClarificationError('');
    setClarificationMessage('');
    try {
      const updatedReport = await fetchMyStudentReport();
      setClarificationStatus(updatedReport.facultyEvaluation?.evaluationStatus || '');
      setClarificationNotes(updatedReport.facultyEvaluation?.clarificationNotes || []);
      setClarificationMessage('Clarification thread refreshed.');
    } catch (requestError) {
      setClarificationError(requestError instanceof Error ? requestError.message : 'Unable to refresh the clarification thread.');
    } finally {
      setClarificationRefreshing(false);
    }
  };

  const handleClarificationSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = clarificationDraft.trim();
    if (!text || text.length > 1000) return;

    setClarificationSubmitting(true);
    setClarificationError('');
    setClarificationMessage('');
    try {
      const response = await submitClarificationNote(identity.institutionId, text);
      setClarificationNotes((current) => [...current, response.data.note]);
      setClarificationDraft('');
      setClarificationMessage('Your clarification request was sent to faculty.');
    } catch (requestError) {
      setClarificationError(requestError instanceof Error ? requestError.message : 'Unable to submit your clarification request.');
    } finally {
      setClarificationSubmitting(false);
    }
  };

  return (
    <div className={`student-record-workspace ${compactGrades ? 'is-compact' : ''} ${gwaPrivacyShield ? 'is-gwa-shielded' : ''}`}>
      <section className="student-transcript" aria-labelledby="student-record-heading">
        <div className="student-section-heading">
          <div className="student-heading-title-group">
            <div className="student-heading-icon-tile">
              <BookOpen className="student-tile-icon" />
            </div>
            <div>
              <h2 id="student-record-heading">Academic records</h2>
              <p>Review your subjects and grades by academic period.</p>
            </div>
          </div>
          {(compactGrades || gwaPrivacyShield) && (
            <div className="student-active-pref-badges">
              {compactGrades && (
                <button
                  type="button"
                  onClick={() => setCompactGrades(false)}
                  className="student-pref-tag student-pref-tag-brand"
                  title="Compact View is active. Click to switch to standard spacing."
                >
                  <span>Compact Mode</span>
                  <span className="student-tag-close">×</span>
                </button>
              )}
              {gwaPrivacyShield && (
                <button
                  type="button"
                  onClick={() => setGwaPrivacyShield(false)}
                  className="student-pref-tag student-pref-tag-amber"
                  title="GWA Privacy Shield is active. Hover over GWA or grades to view. Click to disable shield."
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>GWA Shielded</span>
                  <span className="student-tag-close">×</span>
                </button>
              )}
            </div>
          )}
        </div>

        {(invalidRecordCount > 0 || !Array.isArray(report.academicRecords)) && (
          <p role="alert" className="student-notice">
            Some academic records could not be displayed because their period information is incomplete.
          </p>
        )}

        {validRecords.length === 0 ? (
          <div className="student-empty">
            <h3>No academic records yet</h3>
            <p>Your subjects and grades will appear here when they are recorded. Contact your department if you expect to see a record.</p>
          </div>
        ) : (
          <>
            <div className="student-period-toolbar">
              <div className="student-period-control">
                <label htmlFor="student-academic-year">
                  <Calendar className="student-input-icon" />
                  <span>Academic year</span>
                </label>
                <div className="student-select-wrapper">
                  <select
                    id="student-academic-year"
                    value={selectedAcademicYear}
                    onChange={(event) => {
                      const nextYear = event.target.value;
                      setSelectedAcademicYear(nextYear);
                      setSelectedSemester(validRecords.find((record) => record.academicYear === nextYear)?.semester || '');
                    }}
                  >
                    {academicYears.map((year) => <option key={year} value={year}>{year}</option>)}
                  </select>
                  <ChevronDown className="student-select-chevron" />
                </div>
              </div>
              <div className="student-period-control">
                <label htmlFor="student-semester">
                  <Calendar className="student-input-icon" />
                  <span>Semester</span>
                </label>
                <div className="student-select-wrapper">
                  <select
                    id="student-semester"
                    value={selectedSemester}
                    onChange={(event) => setSelectedSemester(event.target.value)}
                  >
                    {semesters.map((semester) => <option key={semester} value={semester}>{semester}</option>)}
                  </select>
                  <ChevronDown className="student-select-chevron" />
                </div>
              </div>
            </div>

            {selectedRecord ? (
              <div aria-live="polite">
                <div className="student-period-summary">
                  <div className="student-summary-meta">
                    <h3>{selectedRecord.academicYear}, {selectedRecord.semester}</h3>
                    <p>{selectedSubjects.length} {selectedSubjects.length === 1 ? 'subject' : 'subjects'} recorded</p>
                  </div>
                  <div className="student-gwa-metrics">
                    <div
                      className={`student-gwa-panel ${gwaPrivacyShield ? 'gwa-privacy-shield is-active' : ''}`}
                      tabIndex={gwaPrivacyShield ? 0 : undefined}
                      title={gwaPrivacyShield ? 'GWA Privacy Shield: Hover or focus to reveal' : undefined}
                    >
                      <div className="student-gwa-label-group">
                        <BarChart3 className="student-gwa-icon" />
                        <span>Overall GWA</span>
                        {gwaPrivacyShield && <span className="student-shield-badge">Shielded</span>}
                      </div>
                      <div className="student-gwa-value">{formatAcademicGwa(periodGwas.overallGwa)}</div>
                    </div>
                    <div
                      className={`student-gwa-panel ${gwaPrivacyShield ? 'gwa-privacy-shield is-active' : ''}`}
                      tabIndex={gwaPrivacyShield ? 0 : undefined}
                      title={gwaPrivacyShield ? 'GWA Privacy Shield: Hover or focus to reveal' : undefined}
                    >
                      <div className="student-gwa-label-group">
                        <BookOpen className="student-gwa-icon" />
                        <span>Major GWA</span>
                        {gwaPrivacyShield && <span className="student-shield-badge">Shielded</span>}
                      </div>
                      <div className="student-gwa-value">{formatAcademicGwa(periodGwas.majorSubjectGwa)}</div>
                    </div>
                  </div>
                </div>

                {invalidSubjectCount > 0 && (
                  <p role="alert" className="student-notice">
                    {invalidSubjectCount} malformed subject {invalidSubjectCount === 1 ? 'entry was' : 'entries were'} omitted.
                  </p>
                )}

                {selectedSubjects.length === 0 ? (
                  <div className="student-empty">
                    <h3>No subjects recorded</h3>
                    <p>No subjects are recorded for this period.</p>
                  </div>
                ) : (
                  <div className="student-table-scroll" tabIndex={0} role="region" aria-label="Semester grades, scroll horizontally to see all columns">
                    <table className="student-grade-table">
                      <caption className="sr-only">Grades for {selectedRecord.academicYear}, {selectedRecord.semester}</caption>
                      <thead>
                        <tr>
                          <th scope="col">Code</th>
                          <th scope="col">Subject</th>
                          <th scope="col" className="student-col-center">Units</th>
                          <th scope="col">Type</th>
                          <th scope="col" className="student-col-center">Grade</th>
                          <th scope="col">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedSubjects.map((subject, index) => {
                          const badgeClass = subject.isMajor
                            ? 'student-badge-major'
                            : 'student-badge-nonmajor';
                          const typeLabel = subject.isMajor ? 'Major' : 'Non-major';

                          return (
                            <tr key={`${subject.subjectCode}-${index}`}>
                              <th scope="row" className="student-code-cell">{subject.subjectCode}</th>
                              <td className="student-subject-cell">{subject.subjectName}</td>
                              <td className="student-col-center student-units-cell">{subject.units}</td>
                              <td>
                                <span className={`student-type-pill ${badgeClass}`}>{typeLabel}</span>
                              </td>
                              <td className="student-col-center">
                                <span
                                  className={`student-grade-pill ${isAtRiskAcademicGrade(subject.grade) ? 'student-grade-pill-at-risk' : ''} ${gwaPrivacyShield ? 'student-grade-shielded' : ''}`}
                                  tabIndex={gwaPrivacyShield ? 0 : undefined}
                                  title={gwaPrivacyShield ? 'Grade Shielded: Hover to reveal' : undefined}
                                >
                                  {subject.grade == null ? '—' : subject.grade.toFixed(2)}
                                </span>
                              </td>
                              <td>
                                <RecordedStatus value={subject.status} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="student-record-note">
                  Grades and GWA are shown as recorded for this period. Contact your department about corrections.
                </p>
              </div>
            ) : (
              <div className="student-notice">No record exists for the selected academic period.</div>
            )}
          </>
        )}
      </section>

      <aside className="student-standing" aria-label="Academic standing and evaluation">
        {/* Academic Standing Card */}
        <section className="student-side-card student-standing-card" aria-labelledby="student-standing-heading">
          <div className="student-side-header">
            <div className="student-side-icon-tile student-tile-blue">
              <BarChart3 className="student-tile-icon" />
            </div>
            <div>
              <h2 id="student-standing-heading">Academic standing</h2>
              <p className="student-muted">Current recorded status</p>
            </div>
          </div>
          <div className="student-standing-body">
            <div className={`student-standing-badge${identity.academicStatus?.isOnProbation || /probation/i.test(identity.academicStatus?.currentStatus || '') ? ' student-standing-badge-risk' : ''}`}>
              <span className="student-standing-indicator" />
              <span>{identity.academicStatus?.currentStatus ? statusLabel(identity.academicStatus.currentStatus) : 'Not recorded'}</span>
            </div>
            <p className="student-standing-attribution">Recorded by authorized faculty or administrators.</p>
            {identity.academicStatus?.statusRemarks && (
              <p className="student-standing-remarks">{identity.academicStatus.statusRemarks}</p>
            )}
            {identity.academicStatus?.effectiveDate && !Number.isNaN(Date.parse(identity.academicStatus.effectiveDate)) && (
              <p className="student-standing-remarks">Effective: {formatPortalDate(identity.academicStatus.effectiveDate, dateFormat)}</p>
            )}
            {identity.academicStatus?.isOnProbation && (
              <div className="student-probation">
                <strong>At-risk: on probation</strong>
                <p>{identity.academicStatus.probationReason || 'Contact your adviser to discuss your recorded probation status.'}</p>
              </div>
            )}
          </div>
        </section>

        {/* Faculty Evaluation Card */}
        <section className="student-side-card student-evaluation-card" aria-labelledby="student-evaluation-heading">
          <div className="student-side-header">
            <div className="student-side-icon-tile student-tile-amber">
              <FileText className="student-tile-icon" />
            </div>
            <div>
              <h2 id="student-evaluation-heading">Faculty evaluation</h2>
            </div>
          </div>
          <div className="student-evaluation-body">
            {evaluation ? (
              <>
                <div className="student-eval-badge">
                  <Clock className="student-eval-icon" />
                  <span>{statusLabel(clarificationStatus || evaluation.evaluationStatus)}</span>
                </div>
                {evaluationDate && !Number.isNaN(evaluationDate.getTime()) && (
                  <p className="student-muted student-eval-date">
                    Evaluated {formatPortalDate(evaluationDate, dateFormat)}
                  </p>
                )}
                {reasons.length > 0 && (
                  <ul className="student-evaluation-reasons">
                    {reasons.map((reason, index) => <li key={index}>{reason}</li>)}
                  </ul>
                )}
                {typeof evaluation.remarks === 'string' && evaluation.remarks && (
                  <p className="student-eval-remarks">{evaluation.remarks}</p>
                )}
                {(isNotEligible || clarificationNotes.length > 0) && (
                  <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" aria-hidden="true" />
                        <div>
                          <h3 className="text-sm font-semibold text-amber-950">Clarification thread</h3>
                          <p className="mt-1 text-xs leading-5 text-amber-900">
                            {isNotEligible
                              ? 'Ask faculty about your not eligible status and check for replies here.'
                              : 'Review your clarification conversation and faculty replies here.'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void refreshClarificationThread()}
                        disabled={clarificationRefreshing}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <RefreshCw className={`h-3 w-3 ${clarificationRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                        {clarificationRefreshing ? 'Refreshing…' : 'Refresh'}
                      </button>
                    </div>
                    {clarificationNotes.length > 0 && (
                      <ul className="mt-3 space-y-3" aria-label="Clarification conversation">
                        {clarificationNotes.map((note, index) => (
                          <li key={`${note.createdAt}-${index}`} className="rounded-md border border-amber-100 bg-white px-3 py-2">
                            <p className="text-[10px] font-semibold text-slate-500">Your question</p>
                            <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-slate-700">{note.text}</p>
                            {!Number.isNaN(Date.parse(note.createdAt)) && <p className="mt-1 text-[10px] text-slate-500">{formatPortalDate(note.createdAt, dateFormat)}</p>}
                            {(note.replies || []).map((reply, replyIndex) => (
                              <div key={`${reply.createdAt}-${replyIndex}`} className="mt-2 border-l-2 border-brand-300 pl-2.5">
                                <p className="text-[10px] font-semibold text-brand-800">Faculty reply</p>
                                <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-slate-700">{reply.text}</p>
                                {!Number.isNaN(Date.parse(reply.createdAt)) && <p className="mt-1 text-[10px] text-slate-500">{formatPortalDate(reply.createdAt, dateFormat)}</p>}
                              </div>
                            ))}
                          </li>
                        ))}
                      </ul>
                    )}
                    {clarificationError && <p role="alert" className="mt-3 text-xs font-medium text-rose-700">{clarificationError}</p>}
                    {clarificationMessage && <p role="status" className="mt-3 text-xs font-medium text-emerald-700">{clarificationMessage}</p>}
                    {isNotEligible && <form onSubmit={(event) => void handleClarificationSubmit(event)} className="mt-3 space-y-2">
                      <label htmlFor="student-clarification-note" className="block text-xs font-semibold text-amber-950">
                        Your question
                      </label>
                      <textarea
                        id="student-clarification-note"
                        value={clarificationDraft}
                        onChange={(event) => setClarificationDraft(event.target.value)}
                        maxLength={1000}
                        rows={3}
                        required
                        placeholder="Ask faculty to explain the eligibility decision..."
                        className="block w-full resize-y rounded-md border border-amber-200 bg-white px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-100"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] text-slate-500">{clarificationDraft.length}/1000</span>
                        <button
                          type="submit"
                          disabled={clarificationSubmitting || !clarificationDraft.trim()}
                          className="inline-flex items-center gap-1.5 rounded-md bg-amber-800 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-900 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          {clarificationSubmitting ? 'Sending…' : 'Submit clarification'}
                        </button>
                      </div>
                    </form>}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="student-eval-badge">
                  <Clock className="student-eval-icon" />
                  <span>Pending evaluation</span>
                </div>
                <p className="student-eval-empty">No faculty evaluation is available yet.</p>
              </>
            )}
            <p className="student-record-note student-eval-note">
              This is the available evaluation for your account and may cover a different period.
            </p>
          </div>
        </section>
      </aside>
    </div>
  );
};
