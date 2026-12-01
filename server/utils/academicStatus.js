const getAcademicStatus = (student) => {
  const academicStatus = student?.academicStatus || {};
  const currentStatus = academicStatus.currentStatus || 'Not recorded';
  const isOnProbation = academicStatus.isOnProbation === true || /probation/i.test(currentStatus);

  return {
    currentStatus,
    isOnProbation,
    probationReason: academicStatus.probationReason,
    statusRemarks: academicStatus.statusRemarks,
    effectiveDate: academicStatus.effectiveDate
  };
};

const syncMajorGwaProbation = (student, majorSubjectGwa, effectiveDate = new Date()) => {
  if (!student || !Number.isFinite(majorSubjectGwa)) return null;

  student.academicStatus = student.academicStatus || {};
  const academicStatus = student.academicStatus;
  const probationState = student.majorGwaProbation;
  const automaticProbationActive = probationState?.active === true;
  const manuallyOnProbation = !automaticProbationActive && (
    academicStatus.isOnProbation === true || /probation/i.test(academicStatus.currentStatus || '')
  );

  if (majorSubjectGwa >= 2.75) {
    if (manuallyOnProbation) return null;

    const probationReason = `Cumulative Major GWA ${majorSubjectGwa.toFixed(2)} meets the 2.75 probation threshold.`;
    const changed = !automaticProbationActive
      || academicStatus.currentStatus !== 'Probationary'
      || academicStatus.isOnProbation !== true
      || academicStatus.probationReason !== probationReason
      || academicStatus.statusRemarks !== 'Automatically set based on cumulative Major GWA.';

    if (!automaticProbationActive) {
      student.majorGwaProbation = {
        active: true,
        previousCurrentStatus: academicStatus.currentStatus,
        previousIsOnProbation: academicStatus.isOnProbation,
        previousProbationReason: academicStatus.probationReason,
        previousStatusRemarks: academicStatus.statusRemarks,
        previousEffectiveDate: academicStatus.effectiveDate
      };
    }

    academicStatus.currentStatus = 'Probationary';
    academicStatus.isOnProbation = true;
    academicStatus.probationReason = probationReason;
    academicStatus.statusRemarks = 'Automatically set based on cumulative Major GWA.';
    academicStatus.effectiveDate = effectiveDate;

    return {
      changed,
      transition: automaticProbationActive ? null : 'activated',
      status: academicStatus.currentStatus,
      reason: probationReason,
      remarks: academicStatus.statusRemarks,
      effectiveDate
    };
  }

  if (!automaticProbationActive) return null;

  academicStatus.currentStatus = probationState.previousCurrentStatus || 'Regular';
  academicStatus.isOnProbation = probationState.previousIsOnProbation === true;
  academicStatus.probationReason = probationState.previousProbationReason;
  academicStatus.statusRemarks = probationState.previousStatusRemarks;
  academicStatus.effectiveDate = probationState.previousEffectiveDate;
  student.majorGwaProbation = undefined;

  return {
    changed: true,
    transition: 'cleared',
    status: academicStatus.currentStatus,
    reason: `Automatic probation cleared because cumulative Major GWA ${majorSubjectGwa.toFixed(2)} is below 2.75.`,
    remarks: 'Automatic probation ended after the cumulative Major GWA fell below the threshold.',
    effectiveDate
  };
};

module.exports = { getAcademicStatus, syncMajorGwaProbation };
