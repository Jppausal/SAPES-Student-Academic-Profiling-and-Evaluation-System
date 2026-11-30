-- ============================================================================
-- SAPES (Student Academic Profiling and Evaluation System)
-- Normalized Relational Database Schema (3NF / BCNF)
-- Target Dialect: MySQL 8.0+ / MariaDB 10.4+ (XAMPP Compatible)
-- ============================================================================

DROP DATABASE IF EXISTS sapes_normalized;
CREATE DATABASE sapes_normalized
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE sapes_normalized;

-- ============================================================================
-- 1. CORE ACCESS CONTROL & IDENTITY (3NF)
-- ============================================================================

CREATE TABLE roles (
    id          SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(30) NOT NULL UNIQUE,
    description TEXT,
    CONSTRAINT chk_roles_name CHECK (name IN ('student', 'faculty', 'admin', 'superadmin'))
) ENGINE=InnoDB;

CREATE TABLE permissions (
    id          SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code        VARCHAR(64) NOT NULL UNIQUE,
    description TEXT
) ENGINE=InnoDB;

CREATE TABLE role_permissions (
    role_id       SMALLINT UNSIGNED NOT NULL,
    permission_id SMALLINT UNSIGNED NOT NULL,
    created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (role_id, permission_id),
    CONSTRAINT fk_rp_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
    CONSTRAINT fk_rp_perm FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE departments (
    id                           INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code                         VARCHAR(20) NOT NULL UNIQUE,
    name                         VARCHAR(150) NOT NULL,
    program                      VARCHAR(150) NOT NULL UNIQUE,
    total_students               INT UNSIGNED NOT NULL DEFAULT 0,
    profiles_awaiting_evaluation INT UNSIGNED NOT NULL DEFAULT 0,
    pending_enrollment_decisions INT UNSIGNED NOT NULL DEFAULT 0,
    evaluated_profiles           INT UNSIGNED NOT NULL DEFAULT 0,
    last_synced_at               DATETIME NULL,
    created_at                   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at                   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE users (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    username       VARCHAR(100) UNIQUE,
    email          VARCHAR(255),
    first_name     VARCHAR(100) NOT NULL DEFAULT '',
    last_name      VARCHAR(100) NOT NULL DEFAULT '',
    password_hash  VARCHAR(255) NOT NULL DEFAULT '',
    google_id      VARCHAR(255) UNIQUE,
    role_id        SMALLINT UNSIGNED NOT NULL,
    account_status VARCHAR(20) NOT NULL DEFAULT 'active',
    last_login_at  DATETIME NULL,
    created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles(id),
    CONSTRAINT chk_users_status CHECK (account_status IN ('active', 'inactive', 'suspended')),
    INDEX idx_users_email (email),
    INDEX idx_users_role_status (role_id, account_status)
) ENGINE=InnoDB;

CREATE TABLE user_notification_preferences (
    user_id                      BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    profile_and_academic_updates TINYINT(1) NOT NULL DEFAULT 1,
    email_alerts                 TINYINT(1) NOT NULL DEFAULT 1,
    security_alerts              TINYINT(1) NOT NULL DEFAULT 1,
    CONSTRAINT fk_unp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE password_reset_tokens (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id      BIGINT UNSIGNED NOT NULL,
    code_hash    VARCHAR(128) NOT NULL,
    attempts     INT UNSIGNED NOT NULL DEFAULT 0,
    requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at   DATETIME NOT NULL,
    CONSTRAINT fk_prt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_password_reset_user (user_id, expires_at)
) ENGINE=InnoDB;

CREATE TABLE session_tokens (
    jti        VARCHAR(128) NOT NULL PRIMARY KEY,
    user_id    BIGINT UNSIGNED NOT NULL,
    expires_at DATETIME NOT NULL,
    revoked_at DATETIME NULL,
    CONSTRAINT fk_st_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_session_tokens_user (user_id, expires_at)
) ENGINE=InnoDB;

CREATE TABLE credential_mfa_tokens (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id         BIGINT UNSIGNED NOT NULL,
    integration     VARCHAR(40) NOT NULL,
    code_hash       VARCHAR(128) NOT NULL,
    recipient_email VARCHAR(255) NOT NULL,
    attempts        INT UNSIGNED NOT NULL DEFAULT 0,
    expires_at      DATETIME NOT NULL,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_cmt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT chk_cmt_integration CHECK (integration IN ('googleAuth', 'recaptcha', 'passwordGenerator', 'smtp')),
    INDEX idx_credential_mfa_expiry (user_id, expires_at)
) ENGINE=InnoDB;

CREATE TABLE admin_profiles (
    user_id       BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    employee_id   VARCHAR(50),
    department_id INT UNSIGNED NULL,
    CONSTRAINT fk_ap_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_ap_dept FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE faculty_profiles (
    user_id                        BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    employee_id                    VARCHAR(50),
    department_id                  INT UNSIGNED NULL,
    designation                    VARCHAR(120) NOT NULL DEFAULT 'Verified enrollment officer',
    is_verified_enrollment_officer TINYINT(1) NOT NULL DEFAULT 0,
    CONSTRAINT fk_fp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_fp_dept FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ============================================================================
-- 2. STUDENT PROFILE & NORMALIZED SUB-DOMAINS (1NF -> 3NF)
-- ============================================================================

CREATE TABLE students (
    id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id           BIGINT UNSIGNED NOT NULL UNIQUE,
    institution_id    VARCHAR(50) NOT NULL UNIQUE,
    department_id     INT UNSIGNED NULL,
    year_level        TINYINT UNSIGNED NULL,
    section           VARCHAR(30),
    enrollment_status VARCHAR(20) NOT NULL DEFAULT 'not_enrolled',
    created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_students_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_students_dept FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
    CONSTRAINT chk_students_year CHECK (year_level IS NULL OR (year_level BETWEEN 1 AND 6)),
    CONSTRAINT chk_students_enroll_status CHECK (enrollment_status IN ('enrolled', 'not_enrolled', 'processing')),
    INDEX idx_students_department_status (department_id, enrollment_status)
) ENGINE=InnoDB;

CREATE TABLE student_personal_info (
    student_id       BIGINT UNSIGNED NOT NULL PRIMARY KEY,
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
    is_foreigner     TINYINT(1) NOT NULL DEFAULT 0,
    CONSTRAINT fk_spi_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE student_classifications (
    student_id       BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    program          VARCHAR(150),
    student_type     VARCHAR(50),
    is_ip            TINYINT(1) NOT NULL DEFAULT 0,
    is_pwd           TINYINT(1) NOT NULL DEFAULT 0,
    is_shifter       TINYINT(1) NOT NULL DEFAULT 0,
    is_transferee    TINYINT(1) NOT NULL DEFAULT 0,
    indigenous_group VARCHAR(100),
    CONSTRAINT fk_sc_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE student_enrollment_details (
    student_id           BIGINT UNSIGNED NOT NULL PRIMARY KEY,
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
    nstp_number          VARCHAR(50),
    CONSTRAINT fk_sed_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE student_contacts (
    student_id              BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    mobile_number           VARCHAR(30),
    alternate_mobile_number VARCHAR(30),
    telephone_number        VARCHAR(30),
    institutional_email     VARCHAR(255),
    alternate_email         VARCHAR(255),
    CONSTRAINT fk_scon_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE student_addresses (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    student_id   BIGINT UNSIGNED NOT NULL,
    address_type VARCHAR(15) NOT NULL,
    street       VARCHAR(200),
    barangay     VARCHAR(120),
    municipality VARCHAR(120),
    province     VARCHAR(120),
    region       VARCHAR(120),
    country      VARCHAR(100),
    zip_code     VARCHAR(20),
    UNIQUE KEY uq_student_address_type (student_id, address_type),
    CONSTRAINT fk_sa_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT chk_sa_type CHECK (address_type IN ('present', 'home'))
) ENGINE=InnoDB;

CREATE TABLE student_education_history (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    student_id      BIGINT UNSIGNED NOT NULL,
    education_level VARCHAR(25) NOT NULL,
    school_name     VARCHAR(200) NOT NULL,
    UNIQUE KEY uq_student_edu_level (student_id, education_level),
    CONSTRAINT fk_seh_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT chk_seh_level CHECK (education_level IN ('elementary', 'junior_high', 'senior_high', 'previous_school'))
) ENGINE=InnoDB;

CREATE TABLE student_spiritual_profiles (
    student_id               BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    religion                 VARCHAR(100),
    share_spiritual_schedule TINYINT(1) NOT NULL DEFAULT 0,
    CONSTRAINT fk_ssp_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE student_spiritual_activities (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    student_id  BIGINT UNSIGNED NOT NULL,
    day_of_week VARCHAR(20) NOT NULL,
    start_time  VARCHAR(20) NOT NULL,
    end_time    VARCHAR(20) NOT NULL,
    CONSTRAINT fk_ssa_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE student_health_profiles (
    student_id                  BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    has_relevant_health_concern TINYINT(1) NOT NULL DEFAULT 0,
    other_condition             VARCHAR(255),
    allergy_details             TEXT,
    condition_description       TEXT,
    accommodation_required      TINYINT(1) NOT NULL DEFAULT 0,
    accommodation_notes         TEXT,
    physical_activity_clearance VARCHAR(20) NOT NULL DEFAULT 'none',
    other_assistance_details    TEXT,
    emergency_contact_name      VARCHAR(150),
    emergency_contact_number    VARCHAR(30),
    last_updated                DATETIME NULL,
    CONSTRAINT fk_shp_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT chk_shp_clearance CHECK (physical_activity_clearance IN ('can_attend_all', 'restricted', 'cannot_attend', 'none', ''))
) ENGINE=InnoDB;

CREATE TABLE health_conditions (
    id   SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE student_health_conditions (
    student_id   BIGINT UNSIGNED NOT NULL,
    condition_id SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (student_id, condition_id),
    CONSTRAINT fk_shc_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_shc_cond FOREIGN KEY (condition_id) REFERENCES health_conditions(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE assistance_needs (
    id   SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE student_assistance_needs (
    student_id         BIGINT UNSIGNED NOT NULL,
    assistance_need_id SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (student_id, assistance_need_id),
    CONSTRAINT fk_san_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_san_need FOREIGN KEY (assistance_need_id) REFERENCES assistance_needs(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE medical_certificates (
    id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    student_id           BIGINT UNSIGNED NOT NULL,
    file_name            VARCHAR(255),
    file_data            LONGTEXT,
    file_type            VARCHAR(80),
    file_size            INT UNSIGNED NULL,
    cloudinary_public_id VARCHAR(255),
    uploaded_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_mc_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE student_academic_status (
    student_id       BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    current_status   VARCHAR(50),
    is_on_probation  TINYINT(1) NOT NULL DEFAULT 0,
    probation_reason TEXT,
    status_remarks   TEXT,
    effective_date   DATETIME NULL,
    CONSTRAINT fk_sas_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE student_status_history (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    student_id          BIGINT UNSIGNED NOT NULL,
    status              VARCHAR(50) NOT NULL,
    reason              TEXT,
    effective_date      DATETIME NOT NULL,
    recorded_by_user_id BIGINT UNSIGNED NOT NULL,
    remarks             TEXT,
    created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_ssh_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_ssh_user FOREIGN KEY (recorded_by_user_id) REFERENCES users(id),
    INDEX idx_status_history_student (student_id, effective_date)
) ENGINE=InnoDB;

-- ============================================================================
-- 3. ACADEMIC PERIODS, SUBJECTS, RECORDS & EVALUATIONS (2NF / 3NF)
-- ============================================================================

CREATE TABLE academic_periods (
    id                     INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    school_year            VARCHAR(20) NOT NULL,
    semester               VARCHAR(20) NOT NULL,
    is_active              TINYINT(1) NOT NULL DEFAULT 0,
    is_term_grades_locked  TINYINT(1) NOT NULL DEFAULT 0,
    evaluation_window_open TINYINT(1) NOT NULL DEFAULT 1,
    evaluation_deadline    DATETIME NULL,
    announcement_message   VARCHAR(1000) NOT NULL DEFAULT '',
    updated_by_user_id     BIGINT UNSIGNED NULL,
    created_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_academic_period (school_year, semester),
    CONSTRAINT fk_ap_period_user FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT chk_ap_semester CHECK (semester IN ('1st Semester', '2nd Semester', 'Midyear'))
) ENGINE=InnoDB;

CREATE TABLE subjects (
    id           INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    subject_code VARCHAR(30) NOT NULL UNIQUE,
    subject_name VARCHAR(200) NOT NULL,
    units        DECIMAL(4, 2) NOT NULL,
    is_major     TINYINT(1) NOT NULL DEFAULT 0,
    CONSTRAINT chk_subjects_units CHECK (units >= 0)
) ENGINE=InnoDB;

CREATE TABLE academic_records (
    id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    student_id         BIGINT UNSIGNED NOT NULL,
    academic_period_id INT UNSIGNED NOT NULL,
    is_demo            TINYINT(1) NOT NULL DEFAULT 0,
    created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_student_period_record (student_id, academic_period_id),
    CONSTRAINT fk_ar_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_ar_period FOREIGN KEY (academic_period_id) REFERENCES academic_periods(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE academic_record_grades (
    id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    academic_record_id BIGINT UNSIGNED NOT NULL,
    subject_id         INT UNSIGNED NOT NULL,
    grade              DECIMAL(5, 2) NOT NULL,
    status             VARCHAR(30) NOT NULL,
    UNIQUE KEY uq_record_subject (academic_record_id, subject_id),
    CONSTRAINT fk_arg_record FOREIGN KEY (academic_record_id) REFERENCES academic_records(id) ON DELETE CASCADE,
    CONSTRAINT fk_arg_subject FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE course_evaluations (
    id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    student_id         BIGINT UNSIGNED NOT NULL,
    academic_period_id INT UNSIGNED NOT NULL,
    internal_notes     TEXT,
    created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_course_eval_student_period (student_id, academic_period_id),
    CONSTRAINT fk_ce_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_ce_period FOREIGN KEY (academic_period_id) REFERENCES academic_periods(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE course_assessments (
    id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    course_evaluation_id BIGINT UNSIGNED NOT NULL,
    title                VARCHAR(200) NOT NULL,
    category             VARCHAR(20) NOT NULL,
    score                DECIMAL(7, 2) NOT NULL,
    possible_points      DECIMAL(7, 2) NOT NULL,
    submitted            TINYINT(1) NOT NULL DEFAULT 1,
    due_date             DATETIME NULL,
    CONSTRAINT fk_ca_eval FOREIGN KEY (course_evaluation_id) REFERENCES course_evaluations(id) ON DELETE CASCADE,
    CONSTRAINT chk_ca_category CHECK (category IN ('quiz', 'lab', 'exam', 'other')),
    CONSTRAINT chk_ca_score CHECK (score >= 0),
    CONSTRAINT chk_ca_possible CHECK (possible_points >= 1)
) ENGINE=InnoDB;

CREATE TABLE course_attendance_logs (
    id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    course_evaluation_id BIGINT UNSIGNED NOT NULL,
    attendance_date      DATE NOT NULL,
    status               VARCHAR(20) NOT NULL,
    notes                VARCHAR(500),
    excuse_letter        VARCHAR(200),
    CONSTRAINT fk_cal_eval FOREIGN KEY (course_evaluation_id) REFERENCES course_evaluations(id) ON DELETE CASCADE,
    CONSTRAINT chk_cal_status CHECK (status IN ('present', 'late', 'absent', 'excused'))
) ENGINE=InnoDB;

CREATE TABLE course_rubric_scores (
    id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    course_evaluation_id BIGINT UNSIGNED NOT NULL,
    competency           VARCHAR(150) NOT NULL,
    rating               DECIMAL(3, 2) NOT NULL,
    max_rating           DECIMAL(3, 2) NOT NULL DEFAULT 5.00,
    notes                VARCHAR(1000),
    CONSTRAINT fk_crs_eval FOREIGN KEY (course_evaluation_id) REFERENCES course_evaluations(id) ON DELETE CASCADE,
    CONSTRAINT chk_crs_rating CHECK (rating >= 0 AND rating <= 5),
    CONSTRAINT chk_crs_max CHECK (max_rating >= 1 AND max_rating <= 5)
) ENGINE=InnoDB;

CREATE TABLE course_faculty_remarks (
    id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    course_evaluation_id BIGINT UNSIGNED NOT NULL,
    remark_text          VARCHAR(2000) NOT NULL,
    created_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_cfr_eval FOREIGN KEY (course_evaluation_id) REFERENCES course_evaluations(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE faculty_evaluations (
    id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    student_id        BIGINT UNSIGNED NOT NULL,
    faculty_user_id   BIGINT UNSIGNED NOT NULL,
    evaluation_status VARCHAR(20) NOT NULL,
    remarks           TEXT,
    evaluated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    version           INT NOT NULL DEFAULT 0,
    created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_fe_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_fe_faculty FOREIGN KEY (faculty_user_id) REFERENCES users(id),
    CONSTRAINT chk_fe_status CHECK (evaluation_status IN ('eligible', 'not_eligible', 'for_review')),
    INDEX idx_faculty_evaluations_student (student_id, evaluated_at)
) ENGINE=InnoDB;

CREATE TABLE faculty_evaluation_reasons (
    id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    faculty_evaluation_id BIGINT UNSIGNED NOT NULL,
    reason_text           TEXT NOT NULL,
    CONSTRAINT fk_fer_eval FOREIGN KEY (faculty_evaluation_id) REFERENCES faculty_evaluations(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ============================================================================
-- 4. CONCURRENCY LOCKS, SYSTEM SETTINGS & AUDIT LOGS
-- ============================================================================

CREATE TABLE record_locks (
    id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    resource_type     VARCHAR(30) NOT NULL,
    resource_id       VARCHAR(100) NOT NULL,
    lock_mode         VARCHAR(15) NOT NULL,
    locked_by_user_id BIGINT UNSIGNED NOT NULL,
    transaction_id    VARCHAR(100) NOT NULL,
    lock_token        VARCHAR(128) NOT NULL UNIQUE,
    reason            VARCHAR(255) NOT NULL DEFAULT 'Transaction in Progress',
    acquired_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at        DATETIME NOT NULL,
    created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_rl_user FOREIGN KEY (locked_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT chk_rl_res_type CHECK (resource_type IN ('STUDENT', 'ACADEMIC_RECORD', 'FACULTY_EVALUATION', 'REPORT')),
    CONSTRAINT chk_rl_mode CHECK (lock_mode IN ('EXCLUSIVE', 'SHARED')),
    INDEX idx_record_locks_resource (resource_type, resource_id, expires_at),
    INDEX idx_record_locks_user (locked_by_user_id)
) ENGINE=InnoDB;

CREATE TABLE system_settings (
    id                 VARCHAR(30) NOT NULL PRIMARY KEY DEFAULT 'system',
    updated_by_user_id BIGINT UNSIGNED NULL,
    created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_ss_user FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE system_integrations (
    integration_key   VARCHAR(40) NOT NULL PRIMARY KEY,
    system_setting_id VARCHAR(30) NOT NULL DEFAULT 'system',
    enabled           TINYINT(1) NOT NULL DEFAULT 0,
    custom_client_id  VARCHAR(500) NOT NULL DEFAULT '',
    custom_site_key   VARCHAR(500) NOT NULL DEFAULT '',
    custom_secret_key VARCHAR(500) NOT NULL DEFAULT '',
    custom_api_key    VARCHAR(500) NOT NULL DEFAULT '',
    CONSTRAINT fk_si_settings FOREIGN KEY (system_setting_id) REFERENCES system_settings(id) ON DELETE CASCADE,
    CONSTRAINT chk_si_key CHECK (integration_key IN ('googleAuth', 'recaptcha', 'smtp', 'passwordGenerator', 'cloudinary', 'psgcCloud'))
) ENGINE=InnoDB;

CREATE TABLE audit_logs (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id     BIGINT UNSIGNED NOT NULL,
    action      VARCHAR(120) NOT NULL,
    target_type VARCHAR(80) NOT NULL,
    target_id   VARCHAR(100),
    occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    details     LONGTEXT NOT NULL,
    CONSTRAINT fk_al_user FOREIGN KEY (user_id) REFERENCES users(id),
    INDEX idx_audit_logs_user (user_id, occurred_at),
    INDEX idx_audit_logs_target (target_type, target_id),
    INDEX idx_audit_logs_occurred_at (occurred_at)
) ENGINE=InnoDB;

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
    ('googleAuth', 1),
    ('recaptcha', 0),
    ('smtp', 1),
    ('passwordGenerator', 1),
    ('cloudinary', 1),
    ('psgcCloud', 1);
