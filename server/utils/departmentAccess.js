const DEPARTMENTS = [
  {
    code: 'IT',
    name: 'Information Technology',
    program: 'Bachelor of Information Technology'
  },
  {
    code: 'EMC',
    name: 'Entertainment and Multimedia Computing',
    program: 'Entertainment and Multimedia Computing'
  },
  {
    code: 'ELECTRONICS',
    name: 'Electronics',
    program: 'Electronics'
  },
  {
    code: 'FOODTECH',
    name: 'Food Technology',
    program: 'Food Technology'
  },
  {
    code: 'AUTOMOTIVE',
    name: 'Automotive Technology',
    program: 'Automotive Technology'
  }
];

const getAssignedFacultyDepartment = (user) => {
  if (user?.role !== 'faculty') return undefined;

  const code = typeof user.departmentCode === 'string' ? user.departmentCode.trim().toUpperCase() : '';
  if (code) return DEPARTMENTS.find((department) => department.code === code) || null;

  const name = typeof user.department === 'string' ? user.department.trim().toLowerCase() : '';
  if (!name) return null;
  return DEPARTMENTS.find((department) => (
    [department.code, department.name, department.program]
      .some((value) => value.toLowerCase() === name)
  )) || null;
};

const getEnrollmentOfficerDepartment = (user) => {
  if (!user?.isVerifiedEnrollmentOfficer) return undefined;
  return getAssignedFacultyDepartment(user) || null;
};

const buildStudentDepartmentFilter = (user, filter = {}) => {
  if (user?.role !== 'faculty') return filter;
  const department = getAssignedFacultyDepartment(user);
  if (!department) return null;
  return {
    $and: [
      filter,
      { 'classification.program': department.program }
    ]
  };
};

const studentBelongsToDepartment = (user, student) => {
  if (user?.role !== 'faculty') return true;
  const department = getAssignedFacultyDepartment(user);
  return Boolean(department && student?.classification?.program === department.program);
};

module.exports = {
  DEPARTMENTS,
  buildStudentDepartmentFilter,
  getAssignedFacultyDepartment,
  getEnrollmentOfficerDepartment,
  studentBelongsToDepartment
};
