const apiBaseUrl = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const SESSION_EXPIRED_EVENT = 'sapes:session-expired';
export const RATE_LIMITED_EVENT = 'sapes:rate-limited';
export class RateLimitError extends Error {
  constructor() {
    super('');
    this.name = 'RateLimitError';
  }
}

const publicAuthPaths = new Set([
  '/api/auth/sessions',
  '/api/auth/google-identities',
  '/api/auth/password-resets/requests',
  '/api/auth/password-resets/verifications',
  '/api/auth/password-resets',
  '/api/auth/passwords/check-breach',
]);

export type ServerStatus = 'checking' | 'online' | 'offline';

function notifyRateLimited(response: Response, payload?: { retryAfterSeconds?: number }) {
  const retryAfterSeconds = payload?.retryAfterSeconds
    || Number(response.headers.get('Retry-After'))
    || 60;
  window.dispatchEvent(new CustomEvent(RATE_LIMITED_EVENT, {
    detail: { retryAfterSeconds },
  }));
}

export interface ApiUser {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  email: string;
  studentNumber: string;
  employeeId: string;
  department: string;
  designation?: string;
  departmentCode?: string;
  isVerifiedEnrollmentOfficer?: boolean;
  role: 'student' | 'faculty' | 'admin' | 'superadmin';
  accountStatus: 'active' | 'inactive' | 'suspended';
  createdAt?: string;
}

export interface SessionUser {
  id: string;
  username: string;
  role: ApiUser['role'];
  firstName: string;
  lastName: string;
  email: string;
  studentNumber?: string;
  employeeId?: string;
  department?: string;
  designation?: string;
  departmentCode?: string;
  isVerifiedEnrollmentOfficer?: boolean;
}

export interface ApiAuditGeoInfo {
  resolvedIp?: string;
  isLocalFallback?: boolean;
  city?: string;
  region?: string;
  country?: string;
  countryCode?: string;
  flag?: string;
  isp?: string;
  asn?: number | null;
  timezone?: string;
  summary?: string;
  riskLevel?: 'normal' | 'elevated' | 'unknown';
  riskLabel?: string;
}

export interface ApiAuditLog {
  _id?: string;
  userId: { username: string; role: 'student' | 'faculty' | 'admin' | 'superadmin' } | null;
  userRole?: string;
  userModel?: string;
  action: string;
  targetType: string;
  targetId: string | null;
  timestamp: string;
  title?: string;
  description?: string;
  category?: string;
  actor?: string;
  isSecuritySensitive?: boolean;
  deviceInfo?: {
    browser?: string;
    os?: string;
    ip?: string;
    summary?: string;
  } | null;
  geo?: ApiAuditGeoInfo | null;
  details: Record<string, unknown> | unknown;
}

export class ApiError extends Error {
  status: number;
  payload: any;
  retryAfterSeconds?: number;
  code?: string;

  constructor(message: string, status: number, payload?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
    this.code = payload?.code;
    this.retryAfterSeconds = typeof payload?.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : undefined;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const isPublicAuthRequest =
    (path === '/api/auth/sessions' && method === 'POST')
    || (path !== '/api/auth/sessions' && publicAuthPaths.has(path));
  const token = isPublicAuthRequest ? null : localStorage.getItem('sapes_jwt');
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 20000);
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      signal: init.signal ?? controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch (err) {
    const isTimeout = err instanceof DOMException && err.name === 'AbortError';
    throw new ApiError(
      isTimeout
        ? 'Request timed out. Please try again.'
        : 'Cannot reach the SAPES server. Please check your network connection.',
      0
    );
  } finally {
    window.clearTimeout(timeoutId);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 429) {
      notifyRateLimited(response, payload);
      throw new RateLimitError();
    }
    if (
      response.status === 401
      && token
      && localStorage.getItem('sapes_jwt') === token
    ) {
      localStorage.removeItem('sapes_jwt');
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    throw new ApiError(payload?.message || `Request failed with status ${response.status}`, response.status, payload);
  }
  return payload;
}

export async function loginRequest(username: string, password: string, recaptchaToken?: string) {
  return request<{
    success: true;
    token: string;
    user: SessionUser;
  }>('/api/auth/sessions', {
    method: 'POST',
    body: JSON.stringify({ username, password, recaptchaToken }),
  });
}

export async function googleLoginRequest(credential: string) {
  return request<{
    success: true;
    token: string;
    user: SessionUser;
  }>('/api/auth/google-identities', {
    method: 'POST',
    body: JSON.stringify({ credential }),
  });
}

export async function logoutRequest() {
  return request<{ success: true; message: string }>('/api/auth/sessions', {
    method: 'DELETE',
  });
}

export async function requestPasswordReset(username: string, recaptchaToken?: string) {
  return request<{ success: true; message: string }>('/api/auth/password-resets/requests', {
    method: 'POST', body: JSON.stringify({ username, recaptchaToken })
  });
}
export interface UserNotificationPreferences {
  profileAndAcademicUpdates: boolean;
  emailAlerts?: boolean;
  securityAlerts?: boolean;
}

export async function fetchUserSettings() {
  const response = await request<{ success: true; data: { notificationPreferences: UserNotificationPreferences } }>('/api/auth/settings');
  return response.data;
}

export async function saveUserSettings(preferences: UserNotificationPreferences | boolean) {
  const notificationPreferences = typeof preferences === 'boolean'
    ? { profileAndAcademicUpdates: preferences }
    : preferences;
  return request<{ success: true; data: { notificationPreferences: UserNotificationPreferences } }>('/api/auth/settings', {
    method: 'PUT',
    body: JSON.stringify({ notificationPreferences })
  });
}

export async function changePassword(currentPassword: string, newPassword: string) {
  return request<{ success: boolean; message: string }>('/api/auth/passwords', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword })
  });
}

export async function verifyPasswordReset(username: string, code: string) { return request<{ success: true; resetAuthorization: string }>('/api/auth/password-resets/verifications', { method: 'POST', body: JSON.stringify({ username, code }) }); }
export async function confirmPasswordReset(resetAuthorization: string, newPassword: string) {
  return request<{ success: true; message: string }>('/api/auth/password-resets', {
    method: 'POST', body: JSON.stringify({ resetAuthorization, newPassword })
  });
}

export async function completePasswordReset(username: string, code: string, newPassword: string) {
  const { resetAuthorization } = await verifyPasswordReset(username, code);
  return confirmPasswordReset(resetAuthorization, newPassword);
}

export async function fetchUsers() {
  const response = await request<{ success: true; data: { users: ApiUser[] } }>('/api/users?limit=100');
  return response.data.users;
}

export async function createUser(payload: {
  username: string;
  password: string;
  role: ApiUser['role'];
  firstName?: string;
  lastName?: string;
  email?: string;
  studentNumber?: string;
  employeeId?: string;
  department?: string;
}) {
  const response = await request<{ success: true; data: { user: ApiUser } }>('/api/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return response.data.user;
}

export async function updateUserStatus(userId: string, role: ApiUser['role'], accountStatus: ApiUser['accountStatus']) {
  const response = await request<{ success: true; data: { user: ApiUser } }>(
    `/api/users/${encodeURIComponent(userId)}/statuses?role=${encodeURIComponent(role)}`,
    {
      method: 'PUT',
      body: JSON.stringify({ accountStatus }),
    }
  );
  return response.data.user;
}

export async function updateUser(userId: string, role: ApiUser['role'], payload: {
  username?: string;
  password?: string;
  role?: ApiUser['role'];
  accountStatus?: ApiUser['accountStatus'];
  firstName?: string;
  lastName?: string;
  email?: string;
  studentNumber?: string;
  employeeId?: string;
  department?: string;
}) {
  const response = await request<{ success: true; data: { user: ApiUser } }>(
    `/api/users/${encodeURIComponent(userId)}?role=${encodeURIComponent(role)}`,
    { method: 'PUT', body: JSON.stringify(payload) }
  );
  return response.data.user;
}

export interface AuditLogsResponse {
  auditLogs: ApiAuditLog[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export async function fetchAuditLogs(params?: {
  page?: number;
  limit?: number;
  action?: string;
  targetType?: string;
  category?: string;
  search?: string;
}) {
  const query = new URLSearchParams();
  if (params?.page) query.set('page', String(params.page));
  if (params?.limit) query.set('limit', String(params.limit));
  if (params?.action) query.set('action', params.action);
  if (params?.targetType) query.set('targetType', params.targetType);
  if (params?.category && params.category !== 'ALL') query.set('category', params.category);
  if (params?.search) query.set('search', params.search);

  const queryStr = query.toString();
  const url = '/api/audit-logs' + (queryStr ? '?' + queryStr : '');
  const response = await request<{
    success: true;
    data: AuditLogsResponse;
  }>(url);
  return response.data;
}

export async function fetchMyAuditLogs(page = 1, limit = 20, category = 'all') {
  const categoryParam = category && category !== 'all' ? `&category=${encodeURIComponent(category)}` : '';
  const response = await request<{
    success: true;
    data: AuditLogsResponse;
  }>(`/api/audit-logs/personal?page=${page}&limit=${limit}${categoryParam}`);
  return response.data;
}

export interface RolePermissionConfig {
  role: 'student' | 'faculty' | 'admin';
  permissions: string[];
}

export async function fetchRolePermissions() {
  const response = await request<{
    success: true;
    data: { availablePermissions: string[]; roles: RolePermissionConfig[] };
  }>('/api/permissions');
  return response.data;
}

export async function updateRolePermissions(role: RolePermissionConfig['role'], permissions: string[]) {
  const response = await request<{ success: true; data: RolePermissionConfig }>(
    `/api/permissions/${role}`,
    { method: 'PUT', body: JSON.stringify({ permissions }) }
  );
  return response.data;
}

export interface AcademicSubject {
  subjectCode: string;
  subjectName: string;
  units: number;
  grade: number | null;
  isMajor: boolean;
  status: string;
}

export async function fetchCurrentSession() {
  return request<{ success: true; user: SessionUser }>('/api/auth/session');
}

export interface AcademicTermRecord {
  academicYear: string;
  semester: string;
  isDemo?: boolean;
  subjects: AcademicSubject[];
  overallGwa?: number | null;
  majorSubjectGwa?: number | null;
}

export interface ClarificationNote {
  id: string;
  text: string;
  createdAt: string;
  replies: Array<{
    text: string;
    createdAt: string;
  }>;
}

export interface StudentReport {
  student: {
    institutionId: string;
    username?: string;
    personalInformation?: {
      firstName?: string;
      middleName?: string;
      lastName?: string;
      suffix?: string;
      birthDate?: string;
      birthPlace?: string;
      sex?: string;
      civilStatus?: string;
      height?: string;
      weight?: string;
      bloodType?: string;
      nationality?: string;
      citizenship?: string;
      dualCitizenship?: string;
      minority?: string;
      isForeigner?: boolean;
    };
    classification?: {
      program?: string;
      studentType?: string;
      isIP?: boolean;
      isPWD?: boolean;
      isShifter?: boolean;
      isTransferee?: boolean;
      indigenousGroup?: string;
    };
    enrollmentInformation?: {
      course?: string;
      yearLevel?: string;
      level?: string;
      department?: string;
      curriculum?: string;
      entryPeriod?: string;
      entryDate?: string;
      studentType?: string;
      preferredModality?: string;
      campus?: string;
      learnerReferenceNo?: string;
      nstpNumber?: string;
    };
    contactInformation?: {
      mobileNumber?: string;
      alternateMobileNumber?: string;
      telephoneNumber?: string;
      institutionalEmail?: string;
      alternateEmail?: string;
    };
    addresses?: {
      presentAddress?: Record<string, string>;
      homeAddress?: Record<string, string>;
    };
    educationalBackground?: {
      previousSchool?: string;
      seniorHigh?: string;
      juniorHigh?: string;
      elementary?: string;
    };
    religiousInformation?: {
      religion?: string;
      shareSpiritualSchedule?: boolean;
      spiritualActivities?: Array<{ dayOfWeek: string; startTime: string; endTime: string }>;
    };
    academicStatus?: {
      currentStatus?: string;
      isOnProbation?: boolean;
      probationReason?: string;
      statusRemarks?: string;
      effectiveDate?: string;
    };
    healthInformation?: {
      hasRelevantHealthConcern?: boolean;
      conditions?: string[];
      otherCondition?: string;
      allergyDetails?: string;
      conditionDescription?: string;
      accommodationRequired?: boolean;
      accommodationNotes?: string;
      physicalActivityClearance?: 'can_attend_all' | 'restricted' | 'cannot_attend' | 'none' | string;
      assistanceNeeds?: string[];
      otherAssistanceDetails?: string;
      medicalCertificate?: MedicalCertificateAttachment | null;
      emergencyContactName?: string;
      emergencyContactNumber?: string;
      lastUpdated?: string;
    };
    yearLevel?: number | string;
    section?: string;
    enrollmentStatus?: string;
    schedulingRestrictions?: Array<{ dayOfWeek: string; startTime: string; endTime: string }>;
  };
  academicRecords: AcademicTermRecord[];
  overallGwa?: number | null;
  majorSubjectGwa: number | null;
  latestAcademicPeriod?: {
    academicYear: string;
    semester: string;
    overallGwa: number | null;
    majorSubjectGwa: number | null;
  } | null;
  facultyEvaluation?: {
    evaluationStatus: string;
    reasons: string[];
    remarks?: string;
    evaluatedAt?: string;
    clarificationNotes?: ClarificationNote[];
    faculty?: { username?: string; role?: string } | null;
    facultyId?: { username?: string; role?: string } | string | null;
  } | null;
  statusHistory: Array<{
    status: string;
    reason?: string;
    effectiveDate: string;
    remarks?: string;
  }>;
}

export async function fetchStudentReport(institutionId: string) {
  const response = await request<{ success: true; data: StudentReport }>(
    `/api/students/${encodeURIComponent(institutionId)}/report`
  );
  return response.data;
}

export interface StudentSuggestion {
  institutionId: string;
  username: string;
  firstName: string;
  lastName: string;
}

export async function fetchStudentSuggestions(query: string) {
  const params = new URLSearchParams({ q: query });
  const response = await request<{ success: true; data: { students: StudentSuggestion[] } }>(
    `/api/students/student-results?${params.toString()}`
  );
  return response.data.students;
}

export interface CourseEnrollmentSummary {
  programs: Array<{ program: string; count: number }>;
  totalActiveStudents: number;
  pendingEnrollmentCount: number;
  pendingEnrollmentStudents: Array<{
    institutionId: string;
    name: string;
    program: string;
    yearLevel: number | null;
    enrollmentStatus: 'not_enrolled' | 'processing';
  }>;
  unassignedCount: number;
}

export type AssessmentCategory = 'quiz' | 'lab' | 'exam' | 'other';
export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused';

export interface CourseEvaluationProgress {
  _id?: string;
  academicYear: string;
  semester: string;
  assessments: Array<{
    _id?: string;
    title: string;
    category: AssessmentCategory;
    score: number;
    possiblePoints: number;
    submitted: boolean;
    dueDate?: string;
  }>;
  attendanceLogs: Array<{
    _id?: string;
    date: string;
    status: AttendanceStatus;
    notes?: string;
    excuseLetter?: string;
  }>;
  rubricScores: Array<{
    _id?: string;
    competency: string;
    rating: number;
    maxRating: number;
    notes?: string;
  }>;
  facultyRemarks: Array<{ _id?: string; text: string; createdAt?: string }>;
  internalNotes: string;
}

export interface CourseMetrics {
  attendanceRate: number | null;
  classPercentile: number | null;
  runningGrade: number | null;
  submissionRate: number | null;
}

export interface FacultyRosterStudent {
  institutionId: string;
  username: string;
  firstName: string;
  lastName: string;
  program: string;
  yearLevel: number | null;
  section: string;
  enrollmentStatus: string;
  currentStatus: string;
  isOnProbation: boolean;
  metrics: CourseMetrics;
}

export interface FacultyStudentWorkspace {
  student: {
    institutionId: string;
    username: string;
    personalInformation: {
      firstName?: string;
      middleName?: string;
      lastName?: string;
      suffix?: string;
      birthDate?: string;
      birthPlace?: string;
      sex?: string;
      civilStatus?: string;
      height?: string;
      weight?: string;
      bloodType?: string;
      nationality?: string;
      citizenship?: string;
      dualCitizenship?: string;
      minority?: string;
      isForeigner?: boolean;
    };
    classification: {
      program?: string;
      studentType?: string;
      isIP?: boolean;
      indigenousGroup?: string;
      isPWD?: boolean;
      isShifter?: boolean;
      isTransferee?: boolean;
    };
    enrollmentInformation: {
      course?: string;
      level?: string;
      department?: string;
      curriculum?: string;
      yearLevel?: string;
      entryPeriod?: string;
      entryDate?: string;
      studentType?: string;
      preferredModality?: string;
      campus?: string;
      learnerReferenceNo?: string;
      nstpNumber?: string;
    };
    contactInformation: {
      mobileNumber?: string;
      alternateMobileNumber?: string;
      telephoneNumber?: string;
      institutionalEmail?: string;
      alternateEmail?: string;
    };
    addresses: {
      presentAddress?: {
        street?: string;
        barangay?: string;
        municipality?: string;
        province?: string;
        region?: string;
        country?: string;
        zipCode?: string;
      };
      homeAddress?: {
        street?: string;
        barangay?: string;
        municipality?: string;
        province?: string;
        region?: string;
        country?: string;
        zipCode?: string;
      };
    };
    educationalBackground: {
      previousSchool?: string;
      seniorHigh?: string;
      juniorHigh?: string;
      elementary?: string;
    };
    religiousInformation: {
      religion?: string;
      shareSpiritualSchedule?: boolean;
      spiritualActivities: Array<{ dayOfWeek: string; startTime: string; endTime: string }>;
    };
    healthInformation: {
      hasRelevantHealthConcern?: boolean;
      conditions?: string[];
      otherCondition?: string;
      allergyDetails?: string;
      conditionDescription?: string;
      accommodationRequired?: boolean;
      accommodationNotes?: string;
      physicalActivityClearance?: 'can_attend_all' | 'restricted' | 'cannot_attend' | 'none' | string;
      assistanceNeeds?: string[];
      otherAssistanceDetails?: string;
      medicalCertificate?: MedicalCertificateAttachment | null;
      emergencyContactName?: string;
      emergencyContactNumber?: string;
      lastUpdated?: string | null;
    };
    academicStatus: {
      currentStatus?: string;
      isOnProbation: boolean;
      probationReason?: string;
      statusRemarks?: string;
      effectiveDate?: string;
    };
    yearLevel: number | string | null;
    section: string;
    enrollmentStatus: string;
  };
  academicRecords: AcademicTermRecord[];
  overallGwa: number | null;
  majorSubjectGwa: number;
  latestAcademicPeriod: {
    academicYear: string;
    semester: string;
    overallGwa: number | null;
    majorSubjectGwa: number | null;
  } | null;
  facultyEvaluation: {
    evaluationStatus: string;
    reasons: string[];
    remarks?: string;
    evaluatedAt?: string;
    clarificationNotes?: ClarificationNote[];
  } | null;
  statusHistory: Array<{
    status: string;
    reason?: string;
    effectiveDate: string;
    remarks?: string;
  }>;
  courseEvaluation: CourseEvaluationProgress;
  metrics: CourseMetrics;
  peerCount: number;
}

export async function fetchFacultyEvaluationRoster(program: string) {
  const params = new URLSearchParams({ program });
  const response = await request<{ success: true; data: { students: FacultyRosterStudent[] } }>(
    `/api/faculty-evaluations/roster?${params.toString()}`
  );
  return response.data.students;
}

export interface DepartmentEnrollmentDashboard {
  code: string;
  name: string;
  program: string;
  totalStudents: number;
  profilesAwaitingEvaluation: number;
  pendingEnrollmentDecisions: number;
  evaluatedProfiles: number;
  lastSyncedAt: string | null;
  recentStudents: Array<{
    institutionId: string;
    name: string;
    program: string;
    yearLevel: number | null;
    enrollmentStatus: string;
  }>;
  recentEvaluations: Array<{
    institutionId: string;
    name: string;
    evaluationStatus: string;
    evaluatedAt: string;
  }>;
}

export async function fetchDepartmentEnrollmentDashboard() {
  const response = await request<{ success: true; data: DepartmentEnrollmentDashboard }>(
    '/api/faculty-evaluations/department-dashboard'
  );
  return response.data;
}

export async function fetchFacultyStudentWorkspace(institutionId: string) {
  const response = await request<{ success: true; data: FacultyStudentWorkspace }>(
    `/api/faculty-evaluations/students/${encodeURIComponent(institutionId)}`
  );
  return response.data;
}

export async function approveStudentEnrollment(institutionId: string, lockToken?: string) {
  const headers: Record<string, string> = {};
  if (lockToken) {
    headers['x-lock-token'] = lockToken;
  }
  const response = await request<{ success: true; data: { enrollmentStatus: string } }>(
    `/api/faculty-evaluations/students/${encodeURIComponent(institutionId)}/enrollment-approvals`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ lockToken }),
    }
  );
  return response.data.enrollmentStatus;
}

export async function saveFacultyCourseEvaluation(
  institutionId: string,
  progress: CourseEvaluationProgress,
  options?: { lockToken?: string }
) {
  const headers: Record<string, string> = {};
  if (options?.lockToken) {
    headers['x-lock-token'] = options.lockToken;
  }
  const response = await request<{ success: true; data: { courseEvaluation: CourseEvaluationProgress } }>(
    `/api/faculty-evaluations/students/${encodeURIComponent(institutionId)}/progress`,
    {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...progress, lockToken: options?.lockToken }),
    }
  );
  return response.data.courseEvaluation;
}

export async function fetchCourseEnrollmentSummary() {
  const response = await request<{ success: true; data: CourseEnrollmentSummary }>(
    '/api/students/courses/enrollment-summary'
  );
  return response.data;
}

export interface InstitutionalStudentSummary {
  institutionId: string;
  personalInformation: {
    firstName?: string;
    middleName?: string;
    lastName?: string;
    suffix?: string;
  };
  classification: {
    studentType?: string;
    program?: string;
    isIP?: boolean;
    isPWD?: boolean;
    isShifter?: boolean;
    isTransferee?: boolean;
  };
  enrollmentInformation?: {
    course?: string;
    department?: string;
    yearLevel?: string;
    level?: string;
    entryDate?: string;
    entryPeriod?: string;
  };
  yearLevel?: number | string;
  section?: string;
  enrollmentStatus?: string;
  program?: string;
  department?: string;
  religiousInformation: { religion?: string };
  academicStatus: { currentStatus?: string; isOnProbation?: boolean; probationReason?: string; statusRemarks?: string };
  academicRecordCount: number;
  subjectCount: number;
  overallGwa: number | null;
  majorSubjectGwa: number | null;
  latestAcademicPeriod: {
    academicYear: string;
    semester: string;
    overallGwa: number | null;
    majorSubjectGwa: number | null;
  } | null;
  academicPeriods?: Array<{
    academicYear: string;
    semester: string;
    subjectCount: number;
    overallGwa: number | null;
    majorSubjectGwa: number | null;
  }>;
  facultyEvaluation: {
    evaluationStatus: string;
    reasons?: string[];
    remarks?: string;
    evaluatedAt?: string;
    faculty?: { username?: string; role?: string } | null;
  } | null;
  createdAt?: string;
}

export interface EnrollmentReportFilters {
  academicYear?: string;
  semester?: string;
  department?: string;
  program?: string;
  yearLevel?: string;
  enrollmentStatus?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
}

export interface EnrollmentAggregations {
  byProgram: Array<{ program: string; departmentCode?: string; total: number; enrolled: number }>;
  byYearLevel: Array<{ yearLevel: number | string; label: string; total: number; enrolled: number }>;
  byAcademicPeriod: Array<{ academicYear: string; semester: string; studentCount: number; recordCount: number }>;
  byEnrollmentStatus: { enrolled: number; processing: number; not_enrolled: number };
  overall: {
    totalStudents: number;
    enrolledCount: number;
    ipCount: number;
    pwdCount: number;
    probationCount: number;
    evaluatedCount: number;
  };
}

export async function fetchInstitutionalStudentSummary(
  page = 1,
  limit = 25,
  all = false,
  filters: EnrollmentReportFilters = {}
) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (all) {
    query.set('all', 'true');
  }
  if (filters.academicYear && filters.academicYear !== 'all') {
    query.set('academicYear', filters.academicYear);
  }
  if (filters.semester && filters.semester !== 'all') {
    query.set('semester', filters.semester);
  }
  if (filters.department && filters.department !== 'all') {
    query.set('department', filters.department);
  }
  if (filters.program && filters.program !== 'all') {
    query.set('program', filters.program);
  }
  if (filters.yearLevel && filters.yearLevel !== 'all') {
    query.set('yearLevel', filters.yearLevel);
  }
  if (filters.enrollmentStatus && filters.enrollmentStatus !== 'all') {
    query.set('enrollmentStatus', filters.enrollmentStatus);
  }
  if (filters.startDate) {
    query.set('startDate', filters.startDate);
  }
  if (filters.endDate) {
    query.set('endDate', filters.endDate);
  }
  if (filters.search) {
    query.set('search', filters.search);
  }

  const response = await request<{
    success: true;
    data: {
      students: InstitutionalStudentSummary[];
      pagination: { page: number; limit: number; total: number; totalPages: number };
      statistics: { ip: number; pwd: number; probation: number; evaluated: number; enrolled?: number };
      aggregations?: EnrollmentAggregations;
    };
    schedulingRestrictions?: Array<{ dayOfWeek: string; startTime: string; endTime: string }>;
  }>(`/api/students/reports/summary?${query.toString()}`);
  return response.data;
}

export interface ExportAuditPayload {
  reportName?: string;
  format: 'csv' | 'excel' | 'pdf' | 'print' | string;
  recordCount: number;
  exportScope?: 'all' | 'filtered';
  filters?: EnrollmentReportFilters | Record<string, unknown>;
  fileName?: string;
  status?: 'completed' | 'failed';
  errorMessage?: string;
}

export interface SystemExportNotification {
  id: string;
  type: 'DATA_EXPORT_COMPLETED' | 'DATA_EXPORT_FAILED';
  title: string;
  message: string;
  format: string;
  recordCount: number;
  timestamp: string;
  isRead?: boolean;
}

export async function recordReportExportAudit(payload: ExportAuditPayload) {
  return request<{
    success: true;
    notification: SystemExportNotification;
    data: { auditLog: ApiAuditLog };
  }>('/api/students/report-exports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function recordReportModifyAudit(payload: {
  reportName?: string;
  modificationType?: string;
  details?: Record<string, unknown>;
}) {
  return request<{
    success: true;
    data: { auditLog: ApiAuditLog };
  }>('/api/students/report-modifications', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function saveAcademicRecord(
  institutionId: string,
  record: AcademicTermRecord
) {
  const response = await request<{
    success: true;
    data: AcademicTermRecord & {
      academicStatus: FacultyStudentWorkspace['student']['academicStatus'];
      majorSubjectGwa: number;
    };
  }>(
    `/api/students/${encodeURIComponent(institutionId)}/academic-records`,
    {
      method: 'PUT',
      body: JSON.stringify({
        academicYear: record.academicYear,
        semester: record.semester,
        subjects: record.subjects,
      }),
    }
  );
  return response.data;
}

export interface MedicalCertificateAttachment {
  fileName: string;
  fileData: string;
  fileType: string;
  fileSize: number;
  uploadedAt?: string;
  cloudinaryPublicId?: string;
}

export interface StudentIdentity {
  institutionId: string;
  personalInformation?: {
    firstName?: string;
    middleName?: string;
    lastName?: string;
    suffix?: string;
    birthDate?: string;
    birthPlace?: string;
    sex?: string;
    civilStatus?: string;
    nationality?: string;
    citizenship?: string;
    height?: string;
    weight?: string;
    bloodType?: string;
    dualCitizenship?: string;
    minority?: string;
    isForeigner?: boolean;
  };
  enrollmentInformation?: Record<string, string>;
  contactInformation?: Record<string, string>;
  addresses?: { presentAddress?: Record<string, string>; homeAddress?: Record<string, string> };
  educationalBackground?: Record<string, string>;
  healthInformation?: { hasRelevantHealthConcern?: boolean; conditions?: string[]; otherCondition?: string; allergyDetails?: string; conditionDescription?: string; accommodationRequired?: boolean; accommodationNotes?: string; physicalActivityClearance?: 'can_attend_all' | 'restricted' | 'cannot_attend' | 'none' | string; assistanceNeeds?: string[]; otherAssistanceDetails?: string; medicalCertificate?: MedicalCertificateAttachment | null; emergencyContactName?: string; emergencyContactNumber?: string; lastUpdated?: string };
  classification?: {
    program?: string;
    studentType?: string;
    isIP?: boolean;
    isPWD?: boolean;
    isShifter?: boolean;
    isTransferee?: boolean;
    indigenousGroup?: string;
  };
  religiousInformation?: { religion?: string; shareSpiritualSchedule?: boolean; spiritualActivities?: Array<{ dayOfWeek: string; startTime: string; endTime: string }> };
  academicStatus?: {
    currentStatus?: string;
    isOnProbation?: boolean;
    probationReason?: string;
    statusRemarks?: string;
    effectiveDate?: string;
  };
}

export async function fetchMyStudentIdentity() {
  const response = await request<{ success: true; data: StudentIdentity }>('/api/me/student');
  return response.data;
}

export type StudentProfileUpdate = {
  personalInformation?: {
    firstName?: string;
    middleName?: string;
    lastName?: string;
    suffix?: string;
    birthDate?: string;
    birthPlace?: string;
    sex?: string;
    civilStatus?: string;
    nationality?: string;
    citizenship?: string;
    height?: string;
    weight?: string;
    bloodType?: string;
    dualCitizenship?: string;
    minority?: string;
    isForeigner?: boolean;
  };
  enrollmentInformation?: Record<string, string>;
  contactInformation?: Record<string, string>;
  addresses?: { presentAddress?: Record<string, string>; homeAddress?: Record<string, string> };
  educationalBackground?: Record<string, string>;
  healthInformation?: { hasRelevantHealthConcern?: boolean; conditions?: string[]; otherCondition?: string; allergyDetails?: string; conditionDescription?: string; accommodationRequired?: boolean; accommodationNotes?: string; physicalActivityClearance?: 'can_attend_all' | 'restricted' | 'cannot_attend' | 'none' | string; assistanceNeeds?: string[]; otherAssistanceDetails?: string; medicalCertificate?: MedicalCertificateAttachment | null; emergencyContactName?: string; emergencyContactNumber?: string; lastUpdated?: string };
  classification?: {
    program?: string;
    studentType?: string;
    isIP?: boolean;
    isPWD?: boolean;
    isShifter?: boolean;
    isTransferee?: boolean;
    indigenousGroup?: string;
  };
  religiousInformation?: { religion?: string; shareSpiritualSchedule?: boolean; spiritualActivities?: Array<{ dayOfWeek: string; startTime: string; endTime: string }> };
};

export async function updateMyStudentProfile(payload: StudentProfileUpdate) {
  const response = await request<{ success: true; data: StudentIdentity }>(
    '/api/me/student/profile',
    { method: 'PUT', body: JSON.stringify(payload) }
  );
  return response.data;
}

export async function updateStudentProfile(institutionId: string, payload: StudentProfileUpdate) {
  const response = await request<{ success: true; data: StudentIdentity }>(
    `/api/students/${encodeURIComponent(institutionId)}`,
    { method: 'PUT', body: JSON.stringify(payload) }
  );
  return response.data;
}

export async function fetchMyStudentReport() {
  const response = await request<{ success: true; data: StudentReport }>(
    '/api/me/student/report'
  );
  return response.data;
}

export async function submitClarificationNote(institutionId: string, text: string) {
  return request<{ success: true; data: { note: ClarificationNote } }>(`/api/faculty-evaluations/students/${encodeURIComponent(institutionId)}/clarification`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
}

export async function replyToClarificationNote(institutionId: string, noteId: string, text: string) {
  return request<{ success: true; data: { note: ClarificationNote } }>(
    `/api/faculty-evaluations/students/${encodeURIComponent(institutionId)}/clarification/${encodeURIComponent(noteId)}/replies`,
    {
      method: 'POST',
      body: JSON.stringify({ text }),
    }
  );
}

export async function saveStudentEvaluation(
  institutionId: string,
  payload: { evaluationStatus: string; reasons: string[]; remarks: string; lockToken?: string }
) {
  const headers: Record<string, string> = {};
  if (payload.lockToken) {
    headers['x-lock-token'] = payload.lockToken;
  }
  return request(`/api/students/${encodeURIComponent(institutionId)}/evaluations`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
}

export async function updateStudentStatus(
  institutionId: string,
  payload: { status: string; reason?: string; remarks?: string; lockToken?: string }
) {
  const headers: Record<string, string> = {};
  if (payload.lockToken) {
    headers['x-lock-token'] = payload.lockToken;
  }
  return request(`/api/students/${encodeURIComponent(institutionId)}/statuses`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
}

export async function checkStudentScheduleConflicts(institutionId: string, meetings: Array<{ dayOfWeek: string; startTime: string; endTime: string }>) {
  const response = await request<{ success: true; data: { eligible: boolean; conflicts: Array<{ meeting: { dayOfWeek: string; startTime: string; endTime: string } }> } }>(`/api/students/${encodeURIComponent(institutionId)}/schedule-conflicts`, { method: 'POST', body: JSON.stringify({ meetings }) });
  return response.data;
}

export async function checkServerHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${apiBaseUrl}/api/health`, {
      headers: { Accept: 'application/json' },
    });
    if (response.status === 429) {
      notifyRateLimited(response);
    }
    return response.ok;
  } catch {
    return false;
  }
}

export type IntegrationName =
  | 'googleAuth'
  | 'recaptcha'
  | 'smtp'
  | 'passwordGenerator'
  | 'hibpPwnedPasswords'
  | 'ipGeolocation'
  | 'cloudinary'
  | 'psgcCloud';
export interface IntegrationSettingItem {
  enabled: boolean;
  configured: boolean;
  available: boolean;
  siteKey?: string;
  clientId?: string;
  maskedKey?: string;
  maskedDefaultKey?: string;
  hasKey?: boolean;
  isCustomized?: boolean;
  keyLabel?: string;
  canCustomize?: boolean;
}

export interface IntegrationSettings {
  integrations: Record<IntegrationName, IntegrationSettingItem>;
}
export async function fetchIntegrationSettings(admin = false): Promise<IntegrationSettings> {
  const response = await request<{success: true; data: IntegrationSettings}>(admin ? '/api/settings' : '/api/settings/public');
  return response.data;
}
export async function saveIntegrationSettings(integrations: Partial<Record<IntegrationName, {enabled: boolean}>>): Promise<IntegrationSettings> {
  const response = await request<{success: true; data: IntegrationSettings}>('/api/settings', { method: 'PUT', body: JSON.stringify({integrations}) });
  return response.data;
}

export interface CredentialVerificationResult {
  valid: boolean;
  status: 'connected' | 'rejected' | 'format_error' | 'network_error';
  message: string;
  details?: {
    provider?: string;
    responseTimeMs?: number;
    httpStatus?: number;
    providerResponse?: string;
    errorCodes?: string[];
  };
}

export async function verifyIntegrationCredential(payload: {
  integration: IntegrationName;
  customKey?: string;
  customSecretKey?: string;
  useActive?: boolean;
}): Promise<CredentialVerificationResult> {
  const response = await request<{ success: true; data: CredentialVerificationResult }>(
    '/api/settings/credential-verifications',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return response.data;
}

export interface SendMfaResponse {
  maskedEmail: string;
  expiresInSeconds: number;
}

export async function sendCredentialMfa(integration: IntegrationName): Promise<SendMfaResponse> {
  const response = await request<{ success: true; message: string; data: SendMfaResponse }>(
    '/api/settings/credential-mfa-requests',
    {
      method: 'POST',
      body: JSON.stringify({ integration }),
    }
  );
  return response.data;
}

export interface UpdateCredentialPayload {
  integration: IntegrationName;
  customKey?: string;
  customSecretKey?: string;
  reset?: boolean;
  mfaCode: string;
}

export async function updateIntegrationCredential(payload: UpdateCredentialPayload): Promise<IntegrationSettings> {
  const response = await request<{ success: true; message: string; data: IntegrationSettings }>('/api/settings/credentials', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return response.data;
}

export interface GeneratePasswordResult {
  password: string;
  source: 'api-ninjas' | 'fallback' | 'local';
  message: string;
}

export async function generateApiPassword(length = 12): Promise<GeneratePasswordResult> {
  const response = await request<{ success: true; data: GeneratePasswordResult }>(
    `/api/settings/passwords?length=${encodeURIComponent(length)}`,
    { method: 'POST' }
  );
  return response.data;
}

export interface PasswordBreachCheckResult {
  checked: boolean;
  enabled: boolean;
  pwned: boolean;
  count: number;
  prefix: string;
  maskedSuffix?: string;
  rangeEntries: number;
  padded: boolean;
  cached: boolean;
  failOpen: boolean;
  responseTimeMs: number;
  reason?: string;
}

export async function checkPasswordBreach(
  password: string,
  signal?: AbortSignal
): Promise<PasswordBreachCheckResult> {
  const response = await request<{ success: true; data: PasswordBreachCheckResult }>(
    '/api/auth/passwords/check-breach',
    {
      method: 'POST',
      body: JSON.stringify({ password }),
      signal,
    }
  );
  return response.data;
}

export async function inspectHibpPassword(password: string): Promise<PasswordBreachCheckResult> {
  const response = await request<{ success: true; data: PasswordBreachCheckResult }>(
    '/api/settings/hibp-test',
    {
      method: 'POST',
      body: JSON.stringify({ password }),
    }
  );
  return response.data;
}

export interface IpGeolocationInspectResult {
  resolved: boolean;
  enabled: boolean;
  ip: string;
  resolvedIp?: string;
  isLocalFallback?: boolean;
  type?: string;
  city?: string;
  region?: string;
  country?: string;
  countryCode?: string;
  flag?: string;
  isp?: string;
  asn?: number | null;
  timezone?: string;
  utcOffset?: string;
  latitude?: number | null;
  longitude?: number | null;
  summary: string;
  riskLevel?: 'normal' | 'elevated' | 'unknown';
  riskLabel?: string;
  cached?: boolean;
  failOpen?: boolean;
  responseTimeMs: number;
  reason?: string;
}

export async function inspectIpGeolocation(ip = ''): Promise<IpGeolocationInspectResult> {
  const response = await request<{ success: true; data: IpGeolocationInspectResult }>(
    '/api/settings/ip-geo-test',
    {
      method: 'POST',
      body: JSON.stringify({ ip }),
    }
  );
  return response.data;
}

export interface ActiveAcademicPeriod {
  schoolYear: string;
  semester: string;
  isTermGradesLocked: boolean;
  evaluationWindowOpen: boolean;
  evaluationDeadline: string | null;
  announcementMessage: string;
  updatedAt?: string | null;
}

export async function fetchActiveAcademicPeriod(): Promise<ActiveAcademicPeriod> {
  const response = await request<{ success: true; data: ActiveAcademicPeriod }>('/api/academic-periods/active');
  return response.data;
}

export async function saveActiveAcademicPeriod(
  payload: Partial<ActiveAcademicPeriod>
): Promise<ActiveAcademicPeriod> {
  const response = await request<{ success: true; data: ActiveAcademicPeriod; message?: string }>(
    '/api/academic-periods/active',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return response.data;
}

export interface BulkImportStudentPayload {
  institutionId: string;
  firstName: string;
  lastName: string;
  middleName?: string;
  email?: string;
  program?: string;
  yearLevel?: number;
  section?: string;
  studentType?: string;
  religion?: string;
  isIP?: boolean | string;
  isPWD?: boolean | string;
  isShifter?: boolean | string;
  isTransferee?: boolean | string;
  academicStatus?: string;
  academicYear?: string;
  semester?: string;
  subjects?: Array<{
    subjectCode: string;
    subjectName: string;
    units: number;
    grade: number;
    isMajor: boolean;
    status: string;
  }>;
}

export interface BulkImportResults {
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  errors: Array<{ row: number; institutionId: string; error: string }>;
}

export async function bulkImportStudents(students: BulkImportStudentPayload[]): Promise<BulkImportResults> {
  const response = await request<{
    success: true;
    message: string;
    data: BulkImportResults;
  }>('/api/students/student-imports', {
    method: 'POST',
    body: JSON.stringify({ students }),
  });
  return response.data;
}

export interface ExecutiveAnalyticsData {
  metrics: {
    totalStudents: number;
    totalEvaluated: number;
    evaluationCompletionRate: number;
    averageCollegeGwa: number;
    probationCount: number;
    ipCount: number;
    pwdCount: number;
    shifterCount: number;
    transfereeCount: number;
  };
  evaluationProgress: {
    evaluated: number;
    pending: number;
    completionRate: number;
    breakdown: {
      eligible: number;
      forReview: number;
      notEligible: number;
      pending: number;
    };
  };
  gwaDistribution: {
    averageGwa: number;
    gradedCount: number;
    buckets: {
      deansList: number;
      goodStanding: number;
      satisfactory: number;
      atRisk: number;
      deficient: number;
      ungraded: number;
    };
  };
  demographics: {
    ip: number;
    pwd: number;
    shifter: number;
    transferee: number;
    probation: number;
    regular: number;
  };
  programBreakdown: Array<{
    program: string;
    total: number;
    probationCount: number;
  }>;
  yearLevelBreakdown: Array<{
    yearLevel: number;
    count: number;
  }>;
}

export async function fetchExecutiveAnalytics(): Promise<ExecutiveAnalyticsData> {
  const response = await request<{ success: true; data: ExecutiveAnalyticsData }>(
    '/api/students/executive-analytics'
  );
  return response.data;
}

export interface RecordLockUser {
  userId: string;
  username: string;
  role: string;
  fullName?: string;
  requestedAt?: string;
}

export interface RecordLockStatus {
  isLocked: boolean;
  lockMode?: 'EXCLUSIVE' | 'SHARED' | null;
  lockedBy?: RecordLockUser | null;
  waitingUsers?: RecordLockUser[];
  waitingCount?: number;
  isOwner: boolean;
  isWaiting?: boolean;
  lockToken?: string;
  transactionId?: string;
  acquiredAt?: string;
  expiresAt?: string;
  remainingSeconds: number;
  reason?: string;
  activeLockCount?: number;
}

export interface AcquireLockResponse {
  success: boolean;
  lockToken?: string;
  transactionId?: string;
  lockMode?: 'EXCLUSIVE' | 'SHARED';
  lockedBy?: RecordLockUser;
  remainingSeconds?: number;
  isRenewed?: boolean;
  status?: string;
  code?: string;
  message?: string;
  conflict?: {
    lockMode: 'EXCLUSIVE' | 'SHARED';
    lockedBy?: RecordLockUser;
    waitingUsers?: RecordLockUser[];
    remainingSeconds: number;
    reason?: string;
  };
}

export async function fetchRecordLockStatus(
  resourceType: string,
  resourceId: string
): Promise<RecordLockStatus> {
  const response = await request<{ success: true; data: RecordLockStatus }>(
    `/api/locks/status/${encodeURIComponent(resourceType)}/${encodeURIComponent(resourceId)}`
  );
  return response.data;
}

export async function acquireRecordLock(
  resourceType: string,
  resourceId: string,
  lockMode: 'EXCLUSIVE' | 'SHARED' = 'EXCLUSIVE',
  durationSeconds = 120,
  reason = 'Evaluation in progress'
): Promise<AcquireLockResponse> {
  try {
    return await request<AcquireLockResponse>('/api/locks/acquisitions', {
      method: 'POST',
      body: JSON.stringify({ resourceType, resourceId, lockMode, durationSeconds, reason })
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 423 && err.payload) {
      return err.payload as AcquireLockResponse;
    }
    throw err;
  }
}

export async function releaseRecordLock(
  resourceType: string,
  resourceId: string,
  lockToken?: string
): Promise<{ success: boolean; message: string }> {
  return request<{ success: boolean; message: string }>('/api/locks/releases', {
    method: 'POST',
    body: JSON.stringify({ resourceType, resourceId, lockToken })
  });
}

export function releaseRecordLockKeepalive(
  resourceType: string,
  resourceId: string,
  lockToken?: string
): void {
  const token = localStorage.getItem('sapes_jwt');
  if (!token || !resourceId) return;
  try {
    void fetch(`${apiBaseUrl}/api/locks/releases`, {
      method: 'POST',
      keepalive: true,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ resourceType, resourceId, lockToken }),
    });
  } catch {
    // Non-fatal on page unload
  }
}

export async function renewRecordLock(
  resourceType: string,
  resourceId: string,
  lockToken: string,
  durationSeconds = 120
): Promise<{ success: boolean; expiresAt?: string; remainingSeconds?: number }> {
  return request('/api/locks/renewals', {
    method: 'POST',
    body: JSON.stringify({ resourceType, resourceId, lockToken, durationSeconds })
  });
}

export interface BackupSnapshotMetadata {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  trigger: string;
  reason?: string;
  encrypted?: boolean;
  checksum?: string;
  collectionCounts?: Record<string, number>;
}

export interface BackupOverviewResponse {
  backups: BackupSnapshotMetadata[];
  securitySummary: {
    blockedInjectionCount: number;
    recentSecurityEvents: ApiAuditLog[];
  };
}

export async function fetchBackupOverview(): Promise<BackupOverviewResponse> {
  const response = await request<{ success: true; data: BackupOverviewResponse }>('/api/backups');
  return response.data;
}

export async function exportDatabaseBackup(options?: {
  passphrase?: string;
  saveLocalCopy?: boolean;
  reason?: string;
}): Promise<{ filename: string; snapshot: Record<string, unknown> }> {
  const response = await request<{
    success: true;
    data: { filename: string; snapshot: Record<string, unknown> };
  }>('/api/backups/exports', {
    method: 'POST',
    body: JSON.stringify(options || {}),
  });
  return response.data;
}

export async function downloadSavedBackupFile(filename: string): Promise<string> {
  const token = localStorage.getItem('sapes_jwt');
  const response = await fetch(`${apiBaseUrl}/api/backups/${encodeURIComponent(filename)}/download`, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) {
    throw new Error('Unable to download backup file.');
  }
  return response.text();
}

export async function verifyDatabaseBackup(
  snapshot: Record<string, unknown>,
  passphrase = ''
): Promise<{
  valid: boolean;
  encrypted: boolean;
  createdAt: string;
  trigger: string;
  database: string;
  checksum: string;
  collectionCounts: Record<string, number>;
  totalRecords: number;
}> {
  const response = await request<{
    success: true;
    data: {
      valid: boolean;
      encrypted: boolean;
      createdAt: string;
      trigger: string;
      database: string;
      checksum: string;
      collectionCounts: Record<string, number>;
      totalRecords: number;
    };
  }>('/api/backups/verifications', {
    method: 'POST',
    body: JSON.stringify({ snapshot, passphrase }),
  });
  return response.data;
}

export async function restoreDatabaseBackup(
  snapshot: Record<string, unknown>,
  passphrase = ''
): Promise<{
  success: boolean;
  restoredCounts: Record<string, number>;
  preRestoreBackup: string | null;
  checksum: string;
}> {
  const response = await request<{
    success: true;
    data: {
      success: boolean;
      restoredCounts: Record<string, number>;
      preRestoreBackup: string | null;
      checksum: string;
    };
  }>('/api/backups/restores', {
    method: 'POST',
    body: JSON.stringify({ snapshot, passphrase }),
  });
  return response.data;
}
