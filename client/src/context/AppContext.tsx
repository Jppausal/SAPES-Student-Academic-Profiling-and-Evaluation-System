import React, { createContext, useContext, useState, useEffect } from 'react';
import {
  UserAccount,
  UserRole,
  StudentProfile,
  AcademicRecord,
  FacultyEvaluation,
  SystemAuditLog,
  SubjectGrade,
  AcademicStatus,
} from '../types';
import {
  INITIAL_USERS,
  INITIAL_STUDENT_PROFILES,
  INITIAL_ACADEMIC_RECORDS,
  INITIAL_EVALUATIONS,
  INITIAL_AUDIT_LOGS,
} from '../mock/initialData';
import {
  calculateMajorSubjectGWA,
  calculateOverallGWA,
  calculateProfileCompletion,
} from '../utils/academicCalculators';
import {
  checkServerHealth,
  fetchAuditLogs,
  fetchUsers,
  createUser,
  loginRequest,
  googleLoginRequest,
  updateUserStatus,
  updateUser,
  logoutRequest,
  fetchCurrentSession,
  ServerStatus,
  SessionUser,
  SESSION_EXPIRED_EVENT,
} from '../lib/api';

interface AppContextType {
  serverStatus: ServerStatus;
  sessionReady: boolean;
  currentUser: UserAccount | null;
  users: UserAccount[];
  students: StudentProfile[];
  academicRecords: AcademicRecord[];
  evaluations: FacultyEvaluation[];
  auditLogs: SystemAuditLog[];
  login: (username: string, password: string, recaptchaToken?: string) => Promise<{ success: boolean; message?: string }>;
  loginWithGoogle: (credential: string) => Promise<{ success: boolean; message?: string }>;
  logout: () => Promise<void>;
  switchUser: (userId: string) => void;
  updateStudentProfile: (studentNumber: string, updatedProfile: Partial<StudentProfile>) => void;
  submitProfileForReview: (studentNumber: string) => void;
  saveFacultyEvaluation: (evaluationData: Omit<FacultyEvaluation, 'id' | 'evaluatedAt'>) => void;
  updateAcademicRecord: (studentNumber: string, updates: Partial<AcademicRecord>) => void;
  toggleAcademicProbation: (studentNumber: string, isProbation: boolean, reason?: string) => void;
  updateAcademicStatus: (studentNumber: string, newStatus: AcademicStatus) => void;
  addSubjectGrade: (studentNumber: string, newSubject: SubjectGrade) => void;
  updateSubjectGrade: (
    studentNumber: string,
    subjectCode: string,
    updates: Partial<SubjectGrade>
  ) => void;
  deleteSubjectGrade: (studentNumber: string, subjectCode: string) => void;
  createUserAccount: (accountData: { username: string; password: string; role: UserRole; accountStatus?: 'active' | 'inactive' | 'suspended'; firstName?: string; lastName?: string; email?: string; studentNumber?: string; employeeId?: string; department?: string }) => Promise<void>;
  updateUserAccount: (userId: string, updates: Partial<UserAccount>) => void;
  toggleUserActiveStatus: (userId: string) => void;
  deactivateUserAccount: (userId: string, role: UserRole) => Promise<void>;
  reactivateUserAccount: (userId: string, role: UserRole) => Promise<void>;
  updateUserAccountStatus: (userId: string, role: UserRole, status: 'active' | 'inactive' | 'suspended') => Promise<void>;
  saveUserAccount: (userId: string, role: UserRole, updates: { username?: string; password?: string; role?: UserRole; accountStatus?: 'active' | 'inactive' | 'suspended'; firstName?: string; lastName?: string; email?: string; studentNumber?: string; employeeId?: string; department?: string }) => Promise<void>;
  addAuditLog: (action: string, category: SystemAuditLog['category'], details: string) => void;
  resetAllData: () => void;
  currentStudentProfile: StudentProfile | null;
  currentAcademicRecord: AcademicRecord | null;
  currentEvaluation: FacultyEvaluation | null;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const STORAGE_KEYS = {
  USERS: 'seasms_users_v1',
  STUDENTS: 'seasms_students_v1',
  ACADEMICS: 'seasms_academics_v1',
  EVALUATIONS: 'seasms_evaluations_v1',
  LOGS: 'seasms_audit_logs_v1',
  CURRENT_USER_ID: 'seasms_current_user_id_v1',
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [serverStatus, setServerStatus] = useState<ServerStatus>('checking');
  const [sessionReady, setSessionReady] = useState(false);

  useEffect(() => {
    checkServerHealth()
      .then((isOnline) => setServerStatus(isOnline ? 'online' : 'offline'))
      .catch(() => setServerStatus('offline'));
  }, []);

  useEffect(() => {
    const handleSessionExpired = () => {
      setCurrentUserId(null);
      setSessionReady(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
  }, []);

function safeReadStorage<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : fallback;
  } catch {
    localStorage.removeItem(key);
    return fallback;
  }
}

  // Load initial state from LocalStorage or seed data
  const [users, setUsers] = useState<UserAccount[]>(() => safeReadStorage(STORAGE_KEYS.USERS, INITIAL_USERS));

  const [students, setStudents] = useState<StudentProfile[]>(() => safeReadStorage(STORAGE_KEYS.STUDENTS, INITIAL_STUDENT_PROFILES));

  const [academicRecords, setAcademicRecords] = useState<AcademicRecord[]>(() => safeReadStorage(STORAGE_KEYS.ACADEMICS, INITIAL_ACADEMIC_RECORDS));

  const [evaluations, setEvaluations] = useState<FacultyEvaluation[]>(() => safeReadStorage(STORAGE_KEYS.EVALUATIONS, INITIAL_EVALUATIONS));

  const [mockAuditLogs, setMockAuditLogs] = useState<SystemAuditLog[]>(() => safeReadStorage(STORAGE_KEYS.LOGS, INITIAL_AUDIT_LOGS));

  const [auditLogs, setAuditLogs] = useState<SystemAuditLog[]>([]);

  const [currentUserId, setCurrentUserId] = useState<string | null>(() => {
    if (!localStorage.getItem('sapes_jwt')) return null;
    const saved = localStorage.getItem(STORAGE_KEYS.CURRENT_USER_ID);
    return saved || null;
  });

  // Sync legacy demo data to LocalStorage in development only
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(users));
  }, [users]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    localStorage.setItem(STORAGE_KEYS.STUDENTS, JSON.stringify(students));
  }, [students]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    localStorage.setItem(STORAGE_KEYS.ACADEMICS, JSON.stringify(academicRecords));
  }, [academicRecords]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    localStorage.setItem(STORAGE_KEYS.EVALUATIONS, JSON.stringify(evaluations));
  }, [evaluations]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(mockAuditLogs));
  }, [mockAuditLogs]);

  useEffect(() => {
    if (currentUserId) {
      localStorage.setItem(STORAGE_KEYS.CURRENT_USER_ID, currentUserId);
    } else {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_USER_ID);
    }
  }, [currentUserId]);

  const currentUser = users.find((u) => u.id === currentUserId) || null;

  const sessionUserToAccount = (sessionUser: SessionUser, existing?: UserAccount): UserAccount => ({
    ...existing,
    id: sessionUser.id,
    username: sessionUser.username,
    firstName: sessionUser.firstName,
    lastName: sessionUser.lastName,
    fullName: [sessionUser.firstName, sessionUser.lastName].filter(Boolean).join(' ') || sessionUser.username,
    email: sessionUser.email,
    role: sessionUser.role,
    studentNumber: sessionUser.studentNumber,
    employeeId: sessionUser.employeeId,
    department: sessionUser.department || '',
    designation: sessionUser.designation,
    departmentCode: sessionUser.departmentCode,
    isVerifiedEnrollmentOfficer: sessionUser.isVerifiedEnrollmentOfficer,
    isActive: true,
    accountStatus: 'active',
    createdAt: existing?.createdAt || new Date().toISOString(),
  });

  const loadAdminData = async (includeAuditLogs = false, sessionUser?: UserAccount) => {
    const [apiUsers, auditLogsResult] = await Promise.all([
      fetchUsers(),
      includeAuditLogs ? fetchAuditLogs() : Promise.resolve(null),
    ]);
    setUsers((currentUsers) => {
      const localById = new Map(currentUsers.map((item) => [item.id, item]));
      const loadedUsers = apiUsers.map((item) => {
        const local = localById.get(item.id);
        return {
          ...local,
          id: item.id,
          username: item.username,
          firstName: item.firstName,
          lastName: item.lastName,
          fullName: [item.firstName, item.lastName].filter(Boolean).join(' ') || item.username,
          email: item.email || '',
          role: item.role,
          studentNumber: item.studentNumber || undefined,
          employeeId: item.employeeId || undefined,
          department: item.department || '',
          designation: item.designation,
          departmentCode: item.departmentCode,
          isVerifiedEnrollmentOfficer: item.isVerifiedEnrollmentOfficer,
          isActive: item.accountStatus === 'active',
          accountStatus: item.accountStatus,
          createdAt: item.createdAt || local?.createdAt || new Date().toISOString(),
        };
      });
      const signedInUser = sessionUser || currentUsers.find((item) => item.id === currentUserId);
      return signedInUser && !loadedUsers.some((item) => item.id === signedInUser.id)
        ? [...loadedUsers, signedInUser]
        : loadedUsers;
    });
    if (!auditLogsResult) {
      setAuditLogs([]);
      return;
    }

    const apiLogs = auditLogsResult.auditLogs;
    const mapActionToCategory = (action: string): SystemAuditLog['category'] => {
      switch (action) {
        case 'COURSE_EVALUATION_UPDATED':
        case 'UPDATE_FACULTY_EVALUATION':
          return 'FACULTY_EVALUATION';
        case 'ROLE_PERMISSIONS_UPDATED':
        case 'SYSTEM_SETTINGS_UPDATED':
        case 'USER_CREATED':
        case 'USER_UPDATED':
        case 'USER_STATUS_UPDATED':
          return 'USER_MANAGEMENT';
        case 'UPDATE_STUDENT_STATUS':
        case 'ACADEMIC_RECORD_SAVED':
          return 'ACADEMIC_RECORD';
        case 'UPDATE_STUDENT_CLASSIFICATION':
        case 'UPDATE_STUDENT_PROFILE':
        case 'STUDENT_PROFILE_UPDATED':
          return 'PROFILE_UPDATE';
        default:
          return 'SYSTEM';
      }
    };

    setAuditLogs(apiLogs.map((log, index) => ({
      id: `${log.timestamp}-${index}`,
      timestamp: log.timestamp,
      userId: log.userId?.username || 'system',
      userName: log.userId?.username || 'System',
      userRole: log.userId?.role || 'admin',
      action: log.action,
      targetType: log.targetType,
      targetId: log.targetId,
      category: mapActionToCategory(log.action),
      details: JSON.stringify(log.details),
    })));
  };

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      if (!localStorage.getItem('sapes_jwt')) {
        if (active) {
          setCurrentUserId(null);
          setSessionReady(true);
        }
        return;
      }

      try {
        const response = await fetchCurrentSession();
        if (!active) return;
        const existing = users.find((user) => user.id === response.user.id);
        const restoredUser = sessionUserToAccount(response.user, existing);
        setUsers((currentUsers) => existing
          ? currentUsers.map((user) => user.id === restoredUser.id ? restoredUser : user)
          : [...currentUsers, restoredUser]);
        setCurrentUserId(response.user.id);
        if (response.user.role === 'admin' || response.user.role === 'superadmin') {
          await loadAdminData(response.user.role === 'superadmin', restoredUser);
        }
      } catch {
        if (!active) return;
        localStorage.removeItem('sapes_jwt');
        setCurrentUserId(null);
      } finally {
        if (active) setSessionReady(true);
      }
    };

    void restoreSession();
    return () => { active = false; };
  }, []);

  // Helper to add audit log
  const addAuditLog = (
    action: string,
    category: SystemAuditLog['category'],
    details: string
  ) => {
    const newLog: SystemAuditLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      timestamp: new Date().toISOString(),
      userId: currentUser?.id || 'sys-anon',
      userName: currentUser?.fullName || 'Anonymous / Guest',
      userRole: currentUser?.role || 'student',
      action,
      category,
      details,
      ipAddress: '192.168.1.105',
    };
    setMockAuditLogs((prev) => [newLog, ...prev]);
  };

  const login = async (username: string, password: string, recaptchaToken?: string) => {
    try {
      const response = await loginRequest(username, password, recaptchaToken);
      return await completeLogin(response);
    } catch (error) {
      if (localStorage.getItem('sapes_jwt')) {
        try { await logoutRequest(); } catch { /* The token is cleared locally below. */ }
        localStorage.removeItem('sapes_jwt');
        setCurrentUserId(null);
      }
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Login failed',
        retryAfterSeconds: (error as any)?.retryAfterSeconds,
        code: (error as any)?.code
      };
    }
  };

  const completeLogin = async (response: {
    token: string;
    user: SessionUser;
  }) => {
    localStorage.setItem('sapes_jwt', response.token);
    const existingUser = users.find((user) => user.id === response.user.id);
    const user = sessionUserToAccount(response.user, existingUser);
    setUsers((prev) => existingUser
      ? prev.map((item) => item.id === user.id ? user : item)
      : [...prev, user]);
    setCurrentUserId(user.id);
    setSessionReady(true);

    if (response.user.role === 'admin' || response.user.role === 'superadmin') {
      await loadAdminData(response.user.role === 'superadmin', user);
    }
    return { success: true };
  };

  const loginWithGoogle = async (credential: string) => {
    try {
      const response = await googleLoginRequest(credential);
      return await completeLogin(response);
    } catch (error) {
      if (localStorage.getItem('sapes_jwt')) {
        try { await logoutRequest(); } catch { /* The token is cleared locally below. */ }
        localStorage.removeItem('sapes_jwt');
        setCurrentUserId(null);
      }
      return { success: false, message: error instanceof Error ? error.message : 'Google login failed' };
    }
  };

  const logout = async () => {
    if (currentUser) {
      addAuditLog(
        'USER_LOGOUT',
        'SYSTEM',
        `${currentUser.fullName} (${currentUser.role.toUpperCase()}) logged out.`
      );
    }
    try {
      await logoutRequest();
    } catch {
      // Clear local state even when the server is unavailable.
    }
    localStorage.removeItem('sapes_jwt');
    window.google?.accounts.id.disableAutoSelect();
    setCurrentUserId(null);
  };

  const switchUser = (userId: string) => {
    const targetUser = users.find((u) => u.id === userId);
    if (targetUser) {
      setCurrentUserId(userId);
      addAuditLog(
        'USER_ROLE_SWITCH',
        'SYSTEM',
        `Switched session to ${targetUser.fullName} (${targetUser.role.toUpperCase()}).`
      );
    }
  };

  const updateStudentProfile = (
    studentNumber: string,
    updatedData: Partial<StudentProfile>
  ) => {
    setStudents((prev) =>
      prev.map((s) => {
        if (s.studentNumber === studentNumber) {
          const merged: StudentProfile = {
            ...s,
            ...updatedData,
            personalInfo: { ...s.personalInfo, ...(updatedData.personalInfo || {}) },
            classifications: { ...s.classifications, ...(updatedData.classifications || {}) },
            religionProfiling: {
              ...s.religionProfiling,
              ...(updatedData.religionProfiling || {}),
            },
            healthMedicalProfiling: {
              ...s.healthMedicalProfiling,
              ...(updatedData.healthMedicalProfiling || {}),
            },
            lastUpdated: new Date().toISOString(),
          };
          merged.profileCompletionPercentage = calculateProfileCompletion(merged);
          return merged;
        }
        return s;
      })
    );

    addAuditLog(
      'STUDENT_PROFILE_UPDATED',
      'PROFILE_UPDATE',
      `Updated student profile for student #${studentNumber}.`
    );
  };

  const submitProfileForReview = (studentNumber: string) => {
    setStudents((prev) =>
      prev.map((s) => {
        if (s.studentNumber === studentNumber) {
          return {
            ...s,
            submittedForReview: true,
            lastUpdated: new Date().toISOString(),
          };
        }
        return s;
      })
    );

    addAuditLog(
      'PROFILE_SUBMITTED_FOR_REVIEW',
      'PROFILE_UPDATE',
      `Student #${studentNumber} completed and submitted profile for enrollment review.`
    );
  };

  const saveFacultyEvaluation = (
    evaluationData: Omit<FacultyEvaluation, 'id' | 'evaluatedAt'>
  ) => {
    const now = new Date().toISOString();
    const existingIndex = evaluations.findIndex(
      (e) => e.studentNumber === evaluationData.studentNumber
    );

    let finalId = `eval-${Date.now()}`;
    if (existingIndex >= 0) {
      finalId = evaluations[existingIndex].id;
      const updatedList = [...evaluations];
      updatedList[existingIndex] = {
        ...updatedList[existingIndex],
        ...evaluationData,
        updatedAt: now,
      };
      setEvaluations(updatedList);
    } else {
      const newEval: FacultyEvaluation = {
        ...evaluationData,
        id: finalId,
        evaluatedAt: now,
      };
      setEvaluations((prev) => [newEval, ...prev]);
    }

    // Also update Academic Record last evaluated stamp
    setAcademicRecords((prev) =>
      prev.map((rec) =>
        rec.studentNumber === evaluationData.studentNumber
          ? {
              ...rec,
              lastEvaluatedAt: now,
              adviserAssigned: evaluationData.facultyName,
              maxAllowedUnits: evaluationData.recommendedMaxUnits || rec.maxAllowedUnits,
            }
          : rec
      )
    );

    addAuditLog(
      'FACULTY_EVALUATION_RECORDED',
      'FACULTY_EVALUATION',
      `Faculty ${evaluationData.facultyName} evaluated student #${evaluationData.studentNumber} as [${evaluationData.evaluationStatus}]. Remarks: ${evaluationData.remarks.substring(0, 60)}...`
    );
  };

  const updateAcademicRecord = (
    studentNumber: string,
    updates: Partial<AcademicRecord>
  ) => {
    setAcademicRecords((prev) =>
      prev.map((rec) => {
        if (rec.studentNumber === studentNumber) {
          const updated = { ...rec, ...updates };
          // re-calculate GWAs if subjects were touched
          if (updates.subjects) {
            updated.majorSubjectGWA = calculateMajorSubjectGWA(updates.subjects);
            updated.overallGWA = calculateOverallGWA(updates.subjects);
          }
          return updated;
        }
        return rec;
      })
    );

    addAuditLog(
      'ACADEMIC_RECORD_UPDATED',
      'ACADEMIC_RECORD',
      `Updated academic record for student #${studentNumber}.`
    );
  };

  const toggleAcademicProbation = (
    studentNumber: string,
    isProbation: boolean,
    reason?: string
  ) => {
    setAcademicRecords((prev) =>
      prev.map((rec) => {
        if (rec.studentNumber === studentNumber) {
          return {
            ...rec,
            isUnderProbation: isProbation,
            academicStatus: isProbation ? 'Academic Probation' : 'Regular',
            probationReason: isProbation ? (reason || 'Academic deficiency noted') : undefined,
            probationTermCount: isProbation ? (rec.probationTermCount ? rec.probationTermCount + 1 : 1) : 0,
            maxAllowedUnits: isProbation ? 15 : 23,
          };
        }
        return rec;
      })
    );

    addAuditLog(
      isProbation ? 'ACADEMIC_PROBATION_FLAGGED' : 'ACADEMIC_PROBATION_CLEARED',
      'ACADEMIC_RECORD',
      `${isProbation ? 'Placed on Academic Probation' : 'Cleared from Probation'} for student #${studentNumber}. Reason: ${reason || 'N/A'}`
    );
  };

  const updateAcademicStatus = (
    studentNumber: string,
    newStatus: AcademicStatus
  ) => {
    setAcademicRecords((prev) =>
      prev.map((rec) =>
        rec.studentNumber === studentNumber
          ? {
              ...rec,
              academicStatus: newStatus,
              isUnderProbation: newStatus === 'Academic Probation',
            }
          : rec
      )
    );

    addAuditLog(
      'ACADEMIC_STATUS_CHANGED',
      'ACADEMIC_RECORD',
      `Student #${studentNumber} status changed to ${newStatus}.`
    );
  };

  const addSubjectGrade = (studentNumber: string, newSubject: SubjectGrade) => {
    setAcademicRecords((prev) =>
      prev.map((rec) => {
        if (rec.studentNumber === studentNumber) {
          const subjects = [...rec.subjects, newSubject];
          return {
            ...rec,
            subjects,
            majorSubjectGWA: calculateMajorSubjectGWA(subjects),
            overallGWA: calculateOverallGWA(subjects),
            totalUnitsEarned:
              newSubject.remarks === 'Passed'
                ? rec.totalUnitsEarned + newSubject.units
                : rec.totalUnitsEarned,
          };
        }
        return rec;
      })
    );

    addAuditLog(
      'SUBJECT_GRADE_ADDED',
      'ACADEMIC_RECORD',
      `Added course ${newSubject.code} (${newSubject.title}) for student #${studentNumber}.`
    );
  };

  const updateSubjectGrade = (
    studentNumber: string,
    subjectCode: string,
    updates: Partial<SubjectGrade>
  ) => {
    setAcademicRecords((prev) =>
      prev.map((rec) => {
        if (rec.studentNumber === studentNumber) {
          const subjects = rec.subjects.map((s) =>
            s.code === subjectCode ? { ...s, ...updates } : s
          );
          return {
            ...rec,
            subjects,
            majorSubjectGWA: calculateMajorSubjectGWA(subjects),
            overallGWA: calculateOverallGWA(subjects),
          };
        }
        return rec;
      })
    );

    addAuditLog(
      'SUBJECT_GRADE_MODIFIED',
      'ACADEMIC_RECORD',
      `Modified grade for ${subjectCode} in student #${studentNumber} record.`
    );
  };

  const deleteSubjectGrade = (studentNumber: string, subjectCode: string) => {
    setAcademicRecords((prev) =>
      prev.map((rec) => {
        if (rec.studentNumber === studentNumber) {
          const subjects = rec.subjects.filter((s) => s.code !== subjectCode);
          return {
            ...rec,
            subjects,
            majorSubjectGWA: calculateMajorSubjectGWA(subjects),
            overallGWA: calculateOverallGWA(subjects),
          };
        }
        return rec;
      })
    );

    addAuditLog(
      'SUBJECT_GRADE_DELETED',
      'ACADEMIC_RECORD',
      `Removed course ${subjectCode} from student #${studentNumber}.`
    );
  };

  const refreshUsersFromBackend = async () => {
    const apiUsers = await fetchUsers();
    setUsers((prev) => {
      const localById = new Map(prev.map((item) => [item.id, item]));
      const refreshedUsers = apiUsers.map((item) => {
        const local = localById.get(item.id);
        return {
          ...local,
          id: item.id,
          username: item.username,
          firstName: item.firstName,
          lastName: item.lastName,
          fullName: [item.firstName, item.lastName].filter(Boolean).join(' ') || local?.fullName || item.username,
          email: item.email || local?.email || '',
          role: item.role,
          studentNumber: item.studentNumber || local?.studentNumber,
          employeeId: item.employeeId || local?.employeeId,
          department: item.department || local?.department || '',
          designation: item.designation || local?.designation,
          departmentCode: item.departmentCode || local?.departmentCode,
          isVerifiedEnrollmentOfficer: item.isVerifiedEnrollmentOfficer ?? local?.isVerifiedEnrollmentOfficer,
          isActive: item.accountStatus === 'active',
          accountStatus: item.accountStatus,
          createdAt: item.createdAt || local?.createdAt || new Date().toISOString(),
        };
      });
      const signedInUser = prev.find((item) => item.id === currentUserId);
      return signedInUser && !refreshedUsers.some((item) => item.id === signedInUser.id)
        ? [...refreshedUsers, signedInUser]
        : refreshedUsers;
    });
  };

  const createUserAccount = async (accountData: {
    username: string;
    password: string;
    role: UserRole;
    accountStatus?: 'active' | 'inactive' | 'suspended';
    firstName?: string;
    lastName?: string;
    email?: string;
    studentNumber?: string;
    employeeId?: string;
    department?: string;
  }) => {
    await createUser(accountData);
    await refreshUsersFromBackend();
  };

  const updateUserAccount = (userId: string, updates: Partial<UserAccount>) => {
    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, ...updates } : u))
    );
    addAuditLog(
      'USER_ACCOUNT_UPDATED',
      'USER_MANAGEMENT',
      `Updated user account details for ${userId}.`
    );
  };

  const toggleUserActiveStatus = (userId: string) => {
    setUsers((prev) =>
      prev.map((u) => {
        if (u.id === userId) {
          const newStatus = !u.isActive;
          addAuditLog(
            newStatus ? 'USER_ACCOUNT_ACTIVATED' : 'USER_ACCOUNT_DEACTIVATED',
            'USER_MANAGEMENT',
            `${newStatus ? 'Activated' : 'Deactivated'} account for ${u.fullName} (${u.role}).`
          );
          return { ...u, isActive: newStatus };
        }
        return u;
      })
    );
  };

  const deactivateUserAccount = async (userId: string, role: UserRole) => {
    await updateUserStatus(userId, role, 'inactive');
    await refreshUsersFromBackend();
  };

  const reactivateUserAccount = async (userId: string, role: UserRole) => {
    await updateUserStatus(userId, role, 'active');
    await refreshUsersFromBackend();
  };

  const updateUserAccountStatus = async (
    userId: string,
    role: UserRole,
    status: 'active' | 'inactive' | 'suspended'
  ) => {
    await updateUserStatus(userId, role, status);
    await refreshUsersFromBackend();
  };

  const saveUserAccount = async (userId: string, role: UserRole, updates: { username?: string; password?: string; role?: UserRole; accountStatus?: 'active' | 'inactive' | 'suspended'; firstName?: string; lastName?: string; email?: string; studentNumber?: string; employeeId?: string; department?: string }) => {
    await updateUser(userId, role, updates);
    await refreshUsersFromBackend();
  };

  const resetAllData = () => {
    setUsers(INITIAL_USERS);
    setStudents(INITIAL_STUDENT_PROFILES);
    setAcademicRecords(INITIAL_ACADEMIC_RECORDS);
    setEvaluations(INITIAL_EVALUATIONS);
    setMockAuditLogs(INITIAL_AUDIT_LOGS);
    setAuditLogs([]);
    setCurrentUserId(null);
    localStorage.removeItem('sapes_jwt');
    localStorage.clear();
    addAuditLog('SYSTEM_DATA_RESET', 'SYSTEM', 'Reset all system data to initial baseline.');
  };

  // Derived current student info
  const currentStudentProfile =
    currentUser?.role === 'student' && currentUser.studentNumber
      ? students.find((s) => s.studentNumber === currentUser.studentNumber) || null
      : null;

  const currentAcademicRecord =
    currentUser?.role === 'student' && currentUser.studentNumber
      ? academicRecords.find((r) => r.studentNumber === currentUser.studentNumber) || null
      : null;

  const currentEvaluation =
    currentUser?.role === 'student' && currentUser.studentNumber
      ? evaluations.find((e) => e.studentNumber === currentUser.studentNumber) || null
      : null;

  return (
    <AppContext.Provider
      value={{
        serverStatus,
        sessionReady,
        currentUser,
        users,
        students,
        academicRecords,
        evaluations,
        auditLogs,
        login,
        loginWithGoogle,
        logout,
        switchUser,
        updateStudentProfile,
        submitProfileForReview,
        saveFacultyEvaluation,
        updateAcademicRecord,
        toggleAcademicProbation,
        updateAcademicStatus,
        addSubjectGrade,
        updateSubjectGrade,
        deleteSubjectGrade,
        createUserAccount,
        updateUserAccount,
        toggleUserActiveStatus,
        deactivateUserAccount,
        reactivateUserAccount,
        updateUserAccountStatus,
        saveUserAccount,
        addAuditLog,
        resetAllData,
        currentStudentProfile,
        currentAcademicRecord,
        currentEvaluation,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
