# SAPES Normalized SQL Database Schema (3NF / BCNF)

This document describes the relational, normalized SQL version of the SAPES MongoDB database, implemented in [sapes_normalized_schema.sql](file:///c:/Projects/SAPES-Student-Academic-Profiling-and-Evaluation-System/docs/database/sapes_normalized_schema.sql).

---

## Normalization Summary

### 1. First Normal Form (1NF) — Atomic Attributes & No Repeating Groups
All embedded arrays and nested structures in MongoDB have been extracted into dedicated child tables with foreign keys:
- `AcademicRecord.subjects[]` $\rightarrow$ `academic_record_grades` + `subjects`
- `CourseEvaluation.assessments[]`, `attendanceLogs[]`, `rubricScores[]`, `facultyRemarks[]` $\rightarrow$ `course_assessments`, `course_attendance_logs`, `course_rubric_scores`, `course_faculty_remarks`
- `FacultyEvaluation.reasons[]` $\rightarrow$ `faculty_evaluation_reasons`
- `Student.addresses.presentAddress` & `homeAddress` $\rightarrow$ `student_addresses` (typed via `address_type`)
- `Student.educationalBackground` $\rightarrow$ `student_education_history` (typed via `education_level`)
- `Student.religiousInformation.spiritualActivities[]` $\rightarrow$ `student_spiritual_activities`
- `Student.healthInformation.conditions[]` & `assistanceNeeds[]` $\rightarrow$ lookup tables (`health_conditions`, `assistance_needs`) + junction tables (`student_health_conditions`, `student_assistance_needs`)
- `RolePermission.permissions[]` $\rightarrow$ `permissions` + `role_permissions`

### 2. Second Normal Form (2NF) — Elimination of Partial Dependencies
- Every child and junction table uses either a single-column surrogate primary key (`id`) with a `UNIQUE` business constraint or a minimal composite key where every non-key column depends on the entire key.
- Subject metadata (`subject_code`, `subject_name`, `units`, `is_major`) is separated into `subjects` rather than repeating per student term in `academic_record_grades`.

### 3. Third Normal Form (3NF) — Elimination of Transitive Dependencies
- **Unified Identity (`users`)**: Replaces the four separate MongoDB account collections (`admin users`, `superadmin users`, `faculty users`, `student users`) using **Class Table Inheritance** (`users` + `admin_profiles`, `faculty_profiles`, `students`).
- **Department Reference (`departments`)**: Eliminates repeated department names/programs across student and faculty records by referencing `departments(id)`.
- **Academic Periods (`academic_periods`)**: Normalizes `school_year` and `semester` combinations into a single referenced entity shared across `academic_records` and `course_evaluations`.
- **Transient Tokens (`password_reset_tokens`, `session_tokens`, `credential_mfa_tokens`)**: Separated from `users` so authentication/security state does not bloat core identity rows.

---

## Entity-Relationship Diagram

```mermaid
erDiagram
    roles ||--o{ users : "assigned to"
    roles ||--o{ role_permissions : has
    permissions ||--o{ role_permissions : "granted in"

    users ||--o| user_notification_preferences : has
    users ||--o{ session_tokens : owns
    users ||--o{ password_reset_tokens : requests
    users ||--o{ credential_mfa_tokens : verifies
    users ||--o| admin_profiles : extends
    users ||--o| faculty_profiles : extends
    users ||--o| students : extends
    users ||--o{ audit_logs : generates
    users ||--o{ record_locks : holds

    departments ||--o{ faculty_profiles : assigns
    departments ||--o{ students : enrolls

    students ||--o| student_personal_info : has
    students ||--o| student_classifications : has
    students ||--o| student_enrollment_details : has
    students ||--o| student_contacts : has
    students ||--o{ student_addresses : "lives at"
    students ||--o{ student_education_history : attended
    students ||--o| student_spiritual_profiles : has
    students ||--o{ student_spiritual_activities : schedules
    students ||--o| student_health_profiles : has
    students ||--o{ student_health_conditions : reports
    health_conditions ||--o{ student_health_conditions : categorizes
    students ||--o{ student_assistance_needs : requires
    assistance_needs ||--o{ student_assistance_needs : categorizes
    students ||--o{ medical_certificates : uploads
    students ||--o| student_academic_status : "current status"
    students ||--o{ student_status_history : "status log"

    academic_periods ||--o{ academic_records : "term for"
    students ||--o{ academic_records : earns
    academic_records ||--o{ academic_record_grades : contains
    subjects ||--o{ academic_record_grades : graded

    academic_periods ||--o{ course_evaluations : "term for"
    students ||--o{ course_evaluations : "evaluated in"
    course_evaluations ||--o{ course_assessments : tracks
    course_evaluations ||--o{ course_attendance_logs : logs
    course_evaluations ||--o{ course_rubric_scores : scores
    course_evaluations ||--o{ course_faculty_remarks : notes

    students ||--o{ faculty_evaluations : receives
    users ||--o{ faculty_evaluations : "evaluated by"
    faculty_evaluations ||--o{ faculty_evaluation_reasons : cites

    system_settings ||--o{ system_integrations : configures
```

---

## MongoDB-to-SQL Mapping

| MongoDB Collection | Normalized SQL Table(s) |
| :--- | :--- |
| `admin users`, `superadmin users`, `faculty users`, `student users` | `users`, `user_notification_preferences`, `password_reset_tokens`, `admin_profiles`, `faculty_profiles`, `students`, `student_personal_info`, `student_classifications`, `student_enrollment_details`, `student_contacts`, `student_addresses`, `student_education_history`, `student_spiritual_profiles`, `student_spiritual_activities`, `student_health_profiles`, `health_conditions`, `student_health_conditions`, `assistance_needs`, `student_assistance_needs`, `medical_certificates`, `student_academic_status` |
| `academic_records` | `academic_records`, `academic_record_grades`, `subjects` |
| `academic_period_settings` | `academic_periods` |
| `course_evaluations` | `course_evaluations`, `course_assessments`, `course_attendance_logs`, `course_rubric_scores`, `course_faculty_remarks` |
| `faculty_evaluations` | `faculty_evaluations`, `faculty_evaluation_reasons` |
| `student_status_history` | `student_status_history` |
| `departments` | `departments` |
| `role_permissions` | `roles`, `permissions`, `role_permissions` |
| `session_tokens` | `session_tokens` |
| `credential_mfa_tokens` | `credential_mfa_tokens` |
| `record_locks` | `record_locks` |
| `system_settings` | `system_settings`, `system_integrations` |
| `audit_logs` | `audit_logs` |
