interface StudentProfileCompletionSource {
  personalInformation?: {
    firstName?: string;
    lastName?: string;
    birthDate?: string;
    sex?: string;
    citizenship?: string;
  };
  contactInformation?: {
    mobileNumber?: string;
    alternateEmail?: string;
    institutionalEmail?: string;
  };
  addresses?: {
    presentAddress?: Record<string, string>;
    homeAddress?: Record<string, string>;
  };
  educationalBackground?: {
    previousSchool?: string;
    seniorHigh?: string;
  };
  classification?: {
    program?: string;
    studentType?: string;
  };
  religiousInformation?: {
    religion?: string;
  };
  healthInformation?: {
    emergencyContactName?: string;
    emergencyContactNumber?: string;
  };
}

export const calculateStudentProfileCompletion = (identity: StudentProfileCompletionSource) => {
  const personal = identity.personalInformation;
  const contact = identity.contactInformation;
  const addresses = identity.addresses;
  const education = identity.educationalBackground;
  const health = identity.healthInformation;
  const hasAddress = (address?: Record<string, string>) =>
    Boolean(address && Object.values(address).some((value) => typeof value === 'string' && value.trim()));

  const sections = [
    Boolean(personal?.firstName?.trim() && personal.lastName?.trim()),
    Boolean(personal?.birthDate && personal.sex && personal.citizenship),
    Boolean(contact?.mobileNumber?.trim() && (contact.alternateEmail?.trim() || contact.institutionalEmail?.trim())),
    hasAddress(addresses?.presentAddress),
    hasAddress(addresses?.homeAddress),
    Boolean(education?.previousSchool?.trim() || education?.seniorHigh?.trim()),
    Boolean(identity.classification?.program?.trim() || identity.classification?.studentType?.trim()),
    Boolean(identity.religiousInformation?.religion?.trim()),
    Boolean(health?.emergencyContactName?.trim() && health.emergencyContactNumber?.trim()),
  ];

  return Math.round((sections.filter(Boolean).length / sections.length) * 100);
};
