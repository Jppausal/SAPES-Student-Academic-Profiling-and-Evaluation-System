-- ============================================================================
-- SAPES (Student Academic Profiling and Evaluation System)
-- Normalized Relational Database Schema (3NF / BCNF)
-- Target Dialect: PostgreSQL 15+
-- ============================================================================

-- Enable UUID generation if needed (PostgreSQL 13+ includes gen_random_uuid())
-- CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. CORE ACCESS CONTROL & IDENTITY (3NF)
-- Consolidates MongoDB collections:
--   - "admin users", "superadmin users", "faculty users", "student users"
--   - "role_permissions", "session_tokens", "credential_mfa_tokens"
-- ============================================================================

CREATE TABLE roles (
    id          SMALLSERIAL PRIMARY KEY,
    name        VARCHAR(30) NOT NULL UNIQUE CHECK (name IN ('student', 'faculty', 'admin', 'superadmin')),
    description TEXT
);

CREATE TABLE permissions (
    id          SMALLSERIAL PRIMARY KEY,
    code        VARCHAR(64) NOT NULL UNIQUE,
    description TEXT
);

CREATE TABLE role_permissions (
    role_id       SMALLINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_id SMALLINT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE departments (
    id                           SERIAL PRIMARY KEY,
    code                         VARCHAR(20) NOT NULL UNIQUE,
    name                         VARCHAR(150) NOT NULL,
    program                      VARCHAR(150) NOT NULL UNIQUE,
    total_students               INTEGER NOT NULL DEFAULT 0 CHECK (total_students >= 0),
    profiles_awaiting_evaluation INTEGER NOT NULL DEFAULT 0 CHECK (profiles_awaiting_evaluation >= 0),
    pending_enrollment_decisions INTEGER NOT NULL DEFAULT 0 CHECK (pending_enrollment_decisions >= 0),
    evaluated_profiles           INTEGER NOT NULL DEFAULT 0 CHECK (evaluated_profiles >= 0),
    last_synced_at               TIMESTAMPTZ,
    created_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
    id             BIGSERIAL PRIMARY KEY,
    username       VARCHAR(100) UNIQUE,
    email          VARCHAR(255),
    first_name     VARCHAR(100) NOT NULL DEFAULT '',
    last_name      VARCHAR(100) NOT NULL DEFAULT '',
    password_hash  TEXT NOT NULL DEFAULT '',
    google_id      VARCHAR(255) UNIQUE,
    role_id        SMALLINT NOT NULL REFERENCES roles(id),
    account_status VARCHAR(20) NOT NULL DEFAULT 'active'
                   CHECK (account_status IN ('active', 'inactive', 'suspended')),
    last_login_at  TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users (LOWER(email));
CREATE INDEX idx_users_role_status ON users (role_id, account_status);

CREATE TABLE user_notification_preferences (
    user_id                      BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    profile_and_academic_updates BOOLEAN NOT NULL DEFAULT TRUE,
    email_alerts                 BOOLEAN NOT NULL DEFAULT TRUE,
    security_alerts              BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE password_reset_tokens (
    id           BIGSERIAL PRIMARY KEY,
    user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash    VARCHAR(128) NOT NULL,
    attempts     INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_password_reset_user ON password_reset_tokens (user_id, expires_at);

CREATE TABLE session_tokens (
    jti        VARCHAR(128) PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
);

CREATE INDEX idx_session_tokens_user ON session_tokens (user_id, expires_at);

CREATE TABLE credential_mfa_tokens (
    id              BIGSERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    integration     VARCHAR(40) NOT NULL
                    CHECK (integration IN ('googleAuth', 'recaptcha', 'passwordGenerator', 'smtp')),
    code_hash       VARCHAR(128) NOT NULL,
    recipient_email VARCHAR(255) NOT NULL,
    attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at      TIMESTAMPTZ NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_credential_mfa_expiry ON credential_mfa_tokens (user_id, expires_at);

-- Role-specific 1:1 profile extensions (eliminates sparse/nullable role columns on users)
CREATE TABLE admin_profiles (
    user_id       BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    employee_id   VARCHAR(50),
    department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL
);

CREATE TABLE faculty_profiles (
    user_id                        BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    employee_id                    VARCHAR(50),
    department_id                  INTEGER REFERENCES departments(id) ON DELETE SET NULL,
    designation                    VARCHAR(120) NOT NULL DEFAULT 'Verified enrollment officer',
    is_verified_enrollment_officer BOOLEAN NOT NULL DEFAULT FALSE
);

-- ============================================================================
-- 2. STUDENT PROFILE & NORMALIZED SUB-DOMAINS (1NF -> 3NF)
-- Decomposes nested subdocuments & arrays from MongoDB "student users"
-- ============================================================================

CREATE TABLE students (
    id                BIGSERIAL PRIMARY KEY,
    user_id           BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    institution_id    VARCHAR(50) NOT NULL UNIQUE,
    department_id     INTEGER REFERENCES departments(id) ON DELETE SET NULL,
    year_level        SMALLINT CHECK (year_level BETWEEN 1 AND 6),
    section           VARCHAR(30),
    enrollment_status VARCHAR(20) NOT NULL DEFAULT 'not_enrolled'
                      CHECK (enrollment_status IN ('enrolled', 'not_enrolled', 'processing')),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_students_department_status ON students (department_id, enrollment_status);

CREATE TABLE student_personal_info (
    student_id       BIGINT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
    middle_name      VARCHAR(100),
    suffix           VARCHAR(20),
    birth_date       DATE,
    birth_place      VARCHAR(150),
    sex              VARCHAR(20),
    civil_status     VARCHAR(30),
    height           VARCHAR(20),
    weight           VARCHAR(20),
    blood_type       VARCHAR(10),
    nationality      VARCHAR(80),
    citizenship      VARCHAR(80),
    dual_citizenship VARCHAR(80),
    minority         VARCHAR(80),
    is_foreigner     BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE student_classifications (
    student_id       BIGINT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
    program          VARCHAR(150),
    student_type     VARCHAR(50),
    is_ip            BOOLEAN NOT NULL DEFAULT FALSE,
    is_pwd           BOOLEAN NOT NULL DEFAULT FALSE,
    is_shifter       BOOLEAN NOT NULL DEFAULT FALSE,
    is_transferee    BOOLEAN NOT NULL DEFAULT FALSE,
    indigenous_group VARCHAR(100)
);

CREATE TABLE student_enrollment_details (
    student_id           BIGINT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
    course               VARCHAR(150),
    level                VARCHAR(50),
    curriculum           VARCHAR(100),
    year_level_label     VARCHAR(30),
    entry_period         VARCHAR(50),
    entry_date           DATE,
    student_type         VARCHAR(50),
    preferred_modality   VARCHAR(50),
    campus               VARCHAR(100),
    learner_reference_no VARCHAR(50),
    nstp_number          VARCHAR(50)
);

CREATE TABLE student_contacts (
    student_id              BIGINT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
    mobile_number           VARCHAR(30),
    alternate_mobile_number VARCHAR(30),
    telephone_number        VARCHAR(30),
    institutional_email     VARCHAR(255),
    alternate_email         VARCHAR(255)
);

-- Eliminates duplicate presentAddress / homeAddress subdocuments
CREATE TABLE student_addresses (
    id           BIGSERIAL PRIMARY KEY,
    student_id   BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    address_type VARCHAR(15) NOT NULL CHECK (address_type IN ('present', 'home')),
    street       VARCHAR(200),
    barangay     VARCHAR(120),
    municipality VARCHAR(120),
    province     VARCHAR(120),
    region       VARCHAR(120),
    country      VARCHAR(100),
    zip_code     VARCHAR(20),
    UNIQUE (student_id, address_type)
);

-- Eliminates repeating previousSchool / seniorHigh / juniorHigh / elementary columns
CREATE TABLE student_education_history (
    id               BIGSERIAL PRIMARY KEY,
    student_id       BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    education_level  VARCHAR(25) NOT NULL
                     CHECK (education_level IN ('elementary', 'junior_high', 'senior_high', 'previous_school')),
    school_name      VARCHAR(200) NOT NULL,
    UNIQUE (student_id, education_level)
);

CREATE TABLE student_spiritual_profiles (
    student_id               BIGINT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
    religion                 VARCHAR(100),
    share_spiritual_schedule BOOLEAN NOT NULL DEFAULT FALSE
);

-- Normalizes religiousInformation.spiritualActivities[] (1NF)
CREATE TABLE student_spiritual_activities (
    id          BIGSERIAL PRIMARY KEY,
    student_id  BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    day_of_week VARCHAR(20) NOT NULL,
    start_time  VARCHAR(20) NOT NULL,
    end_time    VARCHAR(20) NOT NULL
);

CREATE TABLE student_health_profiles (
    student_id                  BIGINT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
    has_relevant_health_concern BOOLEAN NOT NULL DEFAULT FALSE,
    other_condition             VARCHAR(255),
    allergy_details             TEXT,
    condition_description       TEXT,
    accommodation_required      BOOLEAN NOT NULL DEFAULT FALSE,
    accommodation_notes         TEXT,
    physical_activity_clearance VARCHAR(20) NOT NULL DEFAULT 'none'
                                CHECK (physical_activity_clearance IN ('can_attend_all', 'restricted', 'cannot_attend', 'none', '')),
    other_assistance_details    TEXT,
    emergency_contact_name      VARCHAR(150),
    emergency_contact_number    VARCHAR(30),
    last_updated                TIMESTAMPTZ
);

-- Lookup + Junction tables for healthInformation.conditions[] & assistanceNeeds[] (1NF)
CREATE TABLE health_conditions (
    id   SMALLSERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL UNIQUE
);

CREATE TABLE student_health_conditions (
    student_id   BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    condition_id SMALLINT NOT NULL REFERENCES health_conditions(id) ON DELETE RESTRICT,
    PRIMARY KEY (student_id, condition_id)
);

CREATE TABLE assistance_needs (
    id   SMALLSERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL UNIQUE
);

CREATE TABLE student_assistance_needs (
    student_id         BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    assistance_need_id SMALLINT NOT NULL REFERENCES assistance_needs(id) ON DELETE RESTRICT,
    PRIMARY KEY (student_id, assistance_need_id)
);

CREATE TABLE medical_certificates (
    id                   BIGSERIAL PRIMARY KEY,
    student_id           BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    file_name            VARCHAR(255),
    file_data            TEXT,
    file_type            VARCHAR(80),
    file_size            INTEGER CHECK (file_size >= 0),
    cloudinary_public_id VARCHAR(255),
    uploaded_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE student_academic_status (
    student_id       BIGINT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
    current_status   VARCHAR(50),
    is_on_probation  BOOLEAN NOT NULL DEFAULT FALSE,
    probation_reason TEXT,
    status_remarks   TEXT,
    effective_date   TIMESTAMPTZ
);

CREATE TABLE student_status_history (
    id                  BIGSERIAL PRIMARY KEY,
    student_id          BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    status              VARCHAR(50) NOT NULL,
    reason              TEXT,
    effective_date      TIMESTAMPTZ NOT NULL,
    recorded_by_user_id BIGINT NOT NULL REFERENCES users(id),
    remarks             TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_status_history_student ON student_status_history (student_id, effective_date DESC);

-- ============================================================================
-- 3. ACADEMIC PERIODS, SUBJECTS, RECORDS & EVALUATIONS (2NF / 3NF)
-- ============================================================================

CREATE TABLE academic_periods (
    id                     SERIAL PRIMARY KEY,
    school_year            VARCHAR(20) NOT NULL,
    semester               VARCHAR(20) NOT NULL
                           CHECK (semester IN ('1st Semester', '2nd Semester', 'Midyear')),
    is_active              BOOLEAN NOT NULL DEFAULT FALSE,
    is_term_grades_locked  BOOLEAN NOT NULL DEFAULT FALSE,
    evaluation_window_open BOOLEAN NOT NULL DEFAULT TRUE,
    evaluation_deadline    TIMESTAMPTZ,
    announcement_message   TEXT NOT NULL DEFAULT '',
    updated_by_user_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (school_year, semester)
);

-- Subject catalog separated to eliminate transitive dependency of subject_name/units on academic_record_id
CREATE TABLE subjects (
    id           SERIAL PRIMARY KEY,
    subject_code VARCHAR(30) NOT NULL UNIQUE,
    subject_name VARCHAR(200) NOT NULL,
    units        NUMERIC(4, 2) NOT NULL CHECK (units >= 0),
    is_major     BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE academic_records (
    id                 BIGSERIAL PRIMARY KEY,
    student_id         BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    academic_period_id INTEGER NOT NULL REFERENCES academic_periods(id) ON DELETE RESTRICT,
    is_demo            BOOLEAN NOT NULL DEFAULT FALSE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (student_id, academic_period_id)
);

-- Normalizes AcademicRecord.subjects[] (1NF & 2NF)
CREATE TABLE academic_record_grades (
    id                 BIGSERIAL PRIMARY KEY,
    academic_record_id BIGINT NOT NULL REFERENCES academic_records(id) ON DELETE CASCADE,
    subject_id         INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
    grade              NUMERIC(5, 2) NOT NULL,
    status             VARCHAR(30) NOT NULL,
    UNIQUE (academic_record_id, subject_id)
);

-- Course Evaluations & Child Tables (normalizes 4 embedded arrays from CourseEvaluation)
CREATE TABLE course_evaluations (
    id                 BIGSERIAL PRIMARY KEY,
    student_id         BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    academic_period_id INTEGER NOT NULL REFERENCES academic_periods(id) ON DELETE RESTRICT,
    internal_notes     TEXT NOT NULL DEFAULT '',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (student_id, academic_period_id)
);

CREATE TABLE course_assessments (
    id                   BIGSERIAL PRIMARY KEY,
    course_evaluation_id BIGINT NOT NULL REFERENCES course_evaluations(id) ON DELETE CASCADE,
    title                VARCHAR(200) NOT NULL,
    category             VARCHAR(20) NOT NULL CHECK (category IN ('quiz', 'lab', 'exam', 'other')),
    score                NUMERIC(7, 2) NOT NULL CHECK (score >= 0),
    possible_points      NUMERIC(7, 2) NOT NULL CHECK (possible_points >= 1),
    submitted            BOOLEAN NOT NULL DEFAULT TRUE,
    due_date             TIMESTAMPTZ
);

CREATE TABLE course_attendance_logs (
    id                   BIGSERIAL PRIMARY KEY,
    course_evaluation_id BIGINT NOT NULL REFERENCES course_evaluations(id) ON DELETE CASCADE,
    attendance_date      DATE NOT NULL,
    status               VARCHAR(20) NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
    notes                VARCHAR(500),
    excuse_letter        VARCHAR(200)
);

CREATE TABLE course_rubric_scores (
    id                   BIGSERIAL PRIMARY KEY,
    course_evaluation_id BIGINT NOT NULL REFERENCES course_evaluations(id) ON DELETE CASCADE,
    competency           VARCHAR(150) NOT NULL,
    rating               NUMERIC(3, 2) NOT NULL CHECK (rating >= 0 AND rating <= 5),
    max_rating           NUMERIC(3, 2) NOT NULL DEFAULT 5 CHECK (max_rating >= 1 AND max_rating <= 5),
    notes                VARCHAR(1000)
);

CREATE TABLE course_faculty_remarks (
    id                   BIGSERIAL PRIMARY KEY,
    course_evaluation_id BIGINT NOT NULL REFERENCES course_evaluations(id) ON DELETE CASCADE,
    remark_text          VARCHAR(2000) NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Faculty Enrollment Evaluations
CREATE TABLE faculty_evaluations (
    id                BIGSERIAL PRIMARY KEY,
    student_id        BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    faculty_user_id   BIGINT NOT NULL REFERENCES users(id),
    evaluation_status VARCHAR(20) NOT NULL CHECK (evaluation_status IN ('eligible', 'not_eligible', 'for_review')),
    remarks           TEXT,
    evaluated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    version           INTEGER NOT NULL DEFAULT 0, -- Optimistic Concurrency Control (OCC)
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_faculty_evaluations_student ON faculty_evaluations (student_id, evaluated_at DESC);

-- Normalizes FacultyEvaluation.reasons[] (1NF)
CREATE TABLE faculty_evaluation_reasons (
    id                    BIGSERIAL PRIMARY KEY,
    faculty_evaluation_id BIGINT NOT NULL REFERENCES faculty_evaluations(id) ON DELETE CASCADE,
    reason_text           TEXT NOT NULL
);

-- ============================================================================
-- 4. CONCURRENCY LOCKS, SYSTEM SETTINGS & AUDIT LOGS
-- ============================================================================

CREATE TABLE record_locks (
    id                BIGSERIAL PRIMARY KEY,
    resource_type     VARCHAR(30) NOT NULL
                      CHECK (resource_type IN ('STUDENT', 'ACADEMIC_RECORD', 'FACULTY_EVALUATION', 'REPORT')),
    resource_id       VARCHAR(100) NOT NULL,
    lock_mode         VARCHAR(15) NOT NULL CHECK (lock_mode IN ('EXCLUSIVE', 'SHARED')),
    locked_by_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_id    VARCHAR(100) NOT NULL,
    lock_token        VARCHAR(128) NOT NULL UNIQUE,
    reason            VARCHAR(255) NOT NULL DEFAULT 'Transaction in Progress',
    acquired_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at        TIMESTAMPTZ NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_record_locks_resource ON record_locks (resource_type, resource_id, expires_at);
CREATE INDEX idx_record_locks_user ON record_locks (locked_by_user_id);

CREATE TABLE system_settings (
    id                 VARCHAR(30) PRIMARY KEY DEFAULT 'system',
    updated_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE system_integrations (
    integration_key   VARCHAR(40) PRIMARY KEY
                      CHECK (integration_key IN ('googleAuth', 'recaptcha', 'smtp', 'passwordGenerator', 'cloudinary', 'psgcCloud')),
    system_setting_id VARCHAR(30) NOT NULL DEFAULT 'system' REFERENCES system_settings(id) ON DELETE CASCADE,
    enabled           BOOLEAN NOT NULL DEFAULT FALSE,
    custom_client_id  TEXT NOT NULL DEFAULT '',
    custom_site_key   TEXT NOT NULL DEFAULT '',
    custom_secret_key TEXT NOT NULL DEFAULT '',
    custom_api_key    TEXT NOT NULL DEFAULT ''
);

CREATE TABLE audit_logs (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id),
    action      VARCHAR(120) NOT NULL,
    target_type VARCHAR(80) NOT NULL,
    target_id   VARCHAR(100),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    details     JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_audit_logs_user ON audit_logs (user_id, occurred_at DESC);
CREATE INDEX idx_audit_logs_target ON audit_logs (target_type, target_id);
CREATE INDEX idx_audit_logs_occurred_at ON audit_logs (occurred_at DESC);

-- ============================================================================
-- 5. SEED REFERENCE DATA (ROLES & DEFAULT INTEGRATIONS)
-- ============================================================================

INSERT INTO roles (name, description) VALUES
    ('student', 'Enrolled or prospective student user'),
    ('faculty', 'Faculty member or verified enrollment officer'),
    ('admin', 'System administrator'),
    ('superadmin', 'Super administrator managing system settings and admin accounts');

INSERT INTO system_settings (id) VALUES ('system');

INSERT INTO system_integrations (integration_key, enabled) VALUES
    ('googleAuth', TRUE),
    ('recaptcha', FALSE),
    ('smtp', TRUE),
    ('passwordGenerator', TRUE),
    ('cloudinary', TRUE),
    ('psgcCloud', TRUE);
