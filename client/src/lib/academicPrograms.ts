export const TECHNOLOGY_PROGRAMS = [
  { value: 'Bachelor of Information Technology', label: 'Bachelor of Information Technology (IT)' },
  { value: 'Entertainment and Multimedia Computing', label: 'Entertainment and Multimedia Computing (EMC)' },
  { value: 'Electronics', label: 'Electronics' },
  { value: 'Food Technology', label: 'Food Technology' },
  { value: 'Automotive Technology', label: 'Automotive Technology' },
] as const;

export const DEPARTMENT_PROGRAMS: Record<string, string> = {
  IT: 'Bachelor of Information Technology',
  EMC: 'Entertainment and Multimedia Computing',
  ELECTRONICS: 'Electronics',
  FOODTECH: 'Food Technology',
  AUTOMOTIVE: 'Automotive Technology',
};

const DEPARTMENT_NAMES: Record<string, string> = {
  IT: 'Information Technology',
  EMC: 'Entertainment and Multimedia Computing',
  ELECTRONICS: 'Electronics',
  FOODTECH: 'Food Technology',
  AUTOMOTIVE: 'Automotive Technology',
};

export const getDepartmentProgram = (departmentCode?: string, departmentName?: string) => {
  const code = departmentCode?.trim().toUpperCase();
  if (code) return DEPARTMENT_PROGRAMS[code];

  const name = departmentName?.trim().toLowerCase();
  if (!name) return undefined;
  const matchingCode = Object.keys(DEPARTMENT_PROGRAMS).find((key) => (
    [key, DEPARTMENT_NAMES[key], DEPARTMENT_PROGRAMS[key]]
      .some((value) => value.toLowerCase() === name)
  ));
  return matchingCode ? DEPARTMENT_PROGRAMS[matchingCode] : undefined;
};