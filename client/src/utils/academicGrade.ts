export const ACADEMIC_GRADE_OPTIONS = Array.from({ length: 17 }, (_, index) => 1 + index * 0.25);

export const isAllowedAcademicGrade = (grade: number | null | undefined): boolean =>
  typeof grade === 'number' && Number.isFinite(grade) && ACADEMIC_GRADE_OPTIONS.includes(grade);

export const isMajorGwaAtRisk = (majorGwa: number | null | undefined): boolean =>
  typeof majorGwa === 'number' && Number.isFinite(majorGwa) && majorGwa >= 2.5;

export const isAtRiskAcademicGrade = (grade: number | null | undefined): boolean =>
  typeof grade === 'number' && Number.isFinite(grade) && grade >= 2.75;
