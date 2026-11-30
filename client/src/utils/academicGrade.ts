export const isAtRiskAcademicGrade = (grade: number): boolean =>
  Number.isFinite(grade) && grade >= 2.75;
