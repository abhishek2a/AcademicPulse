/**
 * Activity Tracker & Study Manager v3.0
 */

// ==========================================
// CONSTANTS & STATE
// ==========================================
const STORAGE_KEYS = {
    SUBJECTS: 'cseb_study_subjects',
    ATTENDANCE: 'cseb_study_attendance',
    SESSIONS: 'cseb_session_history',
    GOALS: 'cseb_study_goals',
    ACCA_TOPICS: 'cseb_acca_topics',
    AIA_TOPICS: 'cseb_aia_topics',
    MOCKS: 'cseb_mock_tests',
    PRACTICE: 'cseb_question_practice',
    CSEB_SYLLABUS: 'cseb_syllabus_tracker',
    NOTIFICATIONS: 'cseb_notifications',
    SCHEDULE: 'cseb_study_schedule',
    SYSTEM_STATE: 'cseb_system_state',
    ACHIEVEMENTS: 'cseb_achievements',
    WORKOUT: 'cseb_workout_questions',
    UPCOMING_MOCKS: 'cseb_upcoming_mocks',
    // Device-local only — never cloud-synced.
    // Tracks the last version the user installed so sign-out/re-login
    // never re-triggers the update popup for an already-seen version.
    LAST_SEEN_VERSION: 'cseb_last_seen_version'
};

const DEFAULT_GOALS = { daily: 8, weekly: 40, monthly: 160 };
const CUTOFF_DATE = new Date() >= new Date('2026-09-11T00:00:00') ? new Date('2026-09-11T00:00:00') : new Date('2026-02-15T00:00:00');

const generateId = () => crypto.randomUUID?.() ?? Math.random().toString(36).slice(2);

// ── Performance helpers ────────────────────────────────────────────────────
/** Returns a debounced version of fn that fires after `wait` ms of silence */
const debounce = (fn, wait = 150) => {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
};

/** Schedules fn in the next animation frame (keeps heavy renders off the main thread) */
const nextFrame = (fn) => requestAnimationFrame(fn);

// Debounced wrappers for the three heaviest render functions
// (safe to call many times in quick succession – only the last call fires)
const debouncedRenderOverview  = debounce(() => renderOverview(),  80);
const debouncedRenderAnalytics = debounce(() => renderAnalytics(), 200);
const debouncedRenderAttendance= debounce(() => renderAttendance(),120);


const DEFAULT_SUBJECTS = [
    // ACCA Subjects
    { id: generateId(), name: 'Audit & Assurance (AA)', course: 'ACCA', color: '#0A84FF', priority: 'High', targetHours: 38, totalHours: 0 },
    // Advanced AI for Accountants (AIA)
    { id: generateId(), name: 'Advanced AI for Accountants', course: 'AIA', color: '#30D158', priority: 'High', targetHours: 40, totalHours: 0 }
];

const EXAMS = [
    { category: 'ACCA · FINAL EXAM', date: '2027-03-01T00:00:00', title: 'Audit & Assurance (AA)', subtext: 'Mar 2027 Exam Session' }
];

const AppState = {
    subjects: [],
    attendance: {},
    sessions: [],
    goals: DEFAULT_GOALS,
    accaTopics: {},
    aiaTopics: {},
    mockTests: [],
    questionPractice: { attempted: 0, correct: 0 },
    csebSyllabus: {},
    notifications: [],
    schedule: [],
    achievements: [],
    workoutQuestions: [],
    workoutStats: { totalDone: 0, totalCorrect: 0 },
    upcomingMocks: [],
    currentVersion: 'v1.2.05',
    dataVersion: 4,
    aaFreshPurged: false,
    aaScheduleSeeded: false,
    aiaSeeded: false,
    availableUpdate: null,
    analyticsCache: null
};

// Global Memory Cache for expensive parsed data
const appCache = {
    analytics: null,
    sessionsHash: null,
    analyticsVersion: 1
};

// ==========================================
// UTILITIES
// ==========================================
// Safely escape user-supplied strings before inserting into innerHTML
function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// Allow only http:/https: URLs in href attributes
function safeUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
        const parsed = new URL(trimmed, window.location.href);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return escapeHtml(parsed.href);
        }
    } catch (e) {}
    return '';
}

// Resolve CSS custom properties for Canvas/Chart.js rendering
function cssVar(name, fallback = '') {
    if (typeof getComputedStyle !== 'function' || !document.body) return fallback;
    return getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;
}

// Parse YYYY-MM-DD strictly in local time (avoid UTC day shift)
function parseLocalDate(str) {
    if (!str) return null;
    if (str instanceof Date) return isNaN(str.getTime()) ? null : new Date(str.getTime());
    const m = String(str).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(str);
    return isNaN(d.getTime()) ? null : d;
}

const Storage = {
    get(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            if (raw === null || raw === undefined) return fallback;
            return JSON.parse(raw) ?? fallback;
        } catch (e) { return fallback; }
    },
    set(key, val) {
        try { 
            localStorage.setItem(key, JSON.stringify(val)); 
        } catch(e) {
            console.error('Storage error saving', key, ':', e);
            if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
                if (window.addNotification) {
                    window.addNotification('Storage Full', 'Your device storage is full. Some data could not be saved.', 'error');
                }
            }
        }
    }
};

const TimeUtils = {
    formatDisplay(seconds) {
        const m = Math.floor(seconds / 60).toString().padStart(2, '0');
        const s = (seconds % 60).toString().padStart(2, '0');
        return `${m}:${s}`;
    },
    formatHours(seconds) {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        return h > 0 ? `${h}h ${m}m` : `${m}m`;
    },
    getDateKey(d = new Date()) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },
    getWeekKey(d = new Date()) {
        const d1 = new Date(d);
        d1.setHours(0, 0, 0, 0);
        // Shift date back to Sunday (0) to group from Sunday to Saturday
        d1.setDate(d1.getDate() - d1.getDay());
        return `${d1.getFullYear()}-W-${String(d1.getMonth() + 1).padStart(2, '0')}-${String(d1.getDate()).padStart(2, '0')}`;
    },
    getMonthKey(d = new Date()) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
};

// ==========================================
// DATA MANAGEMENT
// ==========================================
let _subjectCacheMap = null;
function getSubjectById(id) {
    if (!id) return null;
    if (!_subjectCacheMap) {
        _subjectCacheMap = new Map();
        (AppState.subjects || []).forEach(s => {
            if (s && s.id) _subjectCacheMap.set(s.id, s);
        });
    }
    return _subjectCacheMap.get(id) || null;
}
function invalidateSubjectCache() {
    _subjectCacheMap = null;
}
window.getSubjectById = getSubjectById;

const FR_LEGACY_CATEGORIES = new Set([
    'Standards', 'Core Topics', 'IAS Standards', 'IFRS Standards', 'Consolidation', 'Interpretation'
]);

const FR_TOPIC_NAMES = new Set([
    'IAS 2 (Inventories)', 'IAS 10 (Events After Reporting)', 'IAS 27 (Separate FS)',
    'IAS 41 (Agriculture)', 'IFRS 13 (Fair Value)', 'IFRS 5 (Non-current Assets)',
    'IFRS 18 (Presentation)', 'IAS 36 (Impairment)', 'IAS 37 (Provisions)',
    'IFRS 16 (Leases)', 'IFRS 9 (Financial Instruments)', 'IFRS 9 (Hedging)',
    'IAS 8 (Accounting Policies)', 'IAS 12 (Deferred Tax)', 'IFRS 15 (Revenue)',
    'IAS 16 (PPE)', 'IAS 38 (Intangibles)', 'IAS 40 (Investment Property)',
    'IAS 23 (Borrowing Costs)', 'IAS 33 (EPS)', 'IAS 20 (Gov Grants)',
    'IAS 21 (Foreign Exchange)', 'CONCEPTUAL FRAMEWORK', 'FS PREPARATION',
    'CONSOLIDATION', 'CASHFLOW STATEMENT', 'INTERPRETATION'
]);

function isCsebSubject(s) {
    if (!s) return false;
    if (s.course === 'CSEB') return true;
    const name = (s.name || '').toLowerCase();
    if (name.includes('cseb')) return true;
    const csebKeywords = [
        'banking', 'cooperation', 'co-operation', 'act & rules', 'act and rules',
        'kcs act', 'general english', 'general knowledge', 'reasoning'
    ];
    return csebKeywords.some(k => name.includes(k));
}

function isFrSubject(s) {
    if (!s) return false;
    if (s.course === 'FR') return true;
    const name = (s.name || '').toLowerCase();
    return name.includes('financial reporting') || name.includes('(fr)') || /\bfr\b/i.test(name);
}

function isHiddenSubject(s) {
    return isCsebSubject(s) || isFrSubject(s);
}

function isHiddenSession(s) {
    if (!s) return true;
    if (s.course === 'CSEB' || s.course === 'FR') return true;
    const subj = getSubjectById(s.subjectId);
    if (subj && isHiddenSubject(subj)) return true;
    if (!subj) {
        const topics = [s.topic, ...(Array.isArray(s.topics) ? s.topics : [])].filter(Boolean);
        if (topics.some(t => FR_TOPIC_NAMES.has(t))) return true;
        if (/\bfinancial reporting\b|\(fr\)|\bcseb\b/i.test((s.notes || '') + ' ' + (s.topic || ''))) return true;
    }
    return false;
}

function isHiddenScheduleItem(item) {
    if (!item) return true;
    if (item.course === 'CSEB' || item.course === 'FR') return true;
    if (item.subjectId) {
        const subj = getSubjectById(item.subjectId);
        if (subj && isHiddenSubject(subj)) return true;
    }
    if (/\bfinancial reporting\b|\(fr\)|\bcseb\b/i.test(item.title || '')) return true;
    return false;
}

function isHiddenMock(m) {
    if (!m) return true;
    if (m.course === 'CSEB' || m.course === 'FR') return true;
    if (m.subjectId && isHiddenSubject(getSubjectById(m.subjectId))) return true;
    if (m.syllabusArea && FR_LEGACY_CATEGORIES.has(m.syllabusArea)) return true;
    if (m.topic && FR_TOPIC_NAMES.has(m.topic)) return true;
    if (Array.isArray(m.topicsCovered) && m.topicsCovered.length > 0 && m.topicsCovered.every(t => FR_TOPIC_NAMES.has(t))) return true;
    if (/\bfinancial reporting\b|\(fr\)|\bcseb\b/i.test(m.name || '')) return true;
    return false;
}

function isHiddenPractice(p) {
    if (!p) return true;
    if (p.course === 'CSEB' || p.course === 'FR') return true;
    if (p.syllabusArea && FR_LEGACY_CATEGORIES.has(p.syllabusArea)) return true;
    if (p.topic && FR_TOPIC_NAMES.has(p.topic)) return true;
    return false;
}

function isHiddenWorkoutQuestion(q) {
    if (!q) return true;
    if (q.course === 'CSEB' || q.course === 'FR') return true;
    if (q.subject && (FR_LEGACY_CATEGORIES.has(q.subject) || FR_TOPIC_NAMES.has(q.subject))) return true;
    if (q.subtopic && FR_TOPIC_NAMES.has(q.subtopic)) return true;
    if (/\bfinancial reporting\b|\(fr\)|\bcseb\b/i.test(q.subject || '')) return true;
    return false;
}

function getAaSubject() {
    const visible = (AppState.subjects || []).filter(s => s && !isHiddenSubject(s) && (s.course || 'ACCA') === 'ACCA');
    return visible.find(s => /audit|\(aa\)|\baa\b/i.test(s.name || '')) || visible[0] || null;
}

function getAiaSubject() {
    const visible = (AppState.subjects || []).filter(s => s && !isHiddenSubject(s) && s.course === 'AIA');
    return visible.find(s => /advanced ai|\(aia\)|\baia\b/i.test(s.name || '')) || visible[0] || null;
}

function getCourseSyllabusObj(course) {
    if (course === 'CSEB') return AppState.csebSyllabus || {};
    if (course === 'AIA') return AppState.aiaTopics || {};
    return AppState.accaTopics || {};
}

function getCourseSyllabusKey(course) {
    if (course === 'CSEB') return 'csebSyllabus';
    if (course === 'AIA') return 'aiaTopics';
    return 'accaTopics';
}

const COURSE_PLATFORMS = {
    ACCA: ['YouTube', 'Instill Learning Hub', 'Entri ACCA'],
    AIA: ['Inskill Learning']
};

function populatePlatformSelect(selectId, course, selectedValue = '') {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const isAia = course === 'AIA';
    const list = isAia ? COURSE_PLATFORMS.AIA : COURSE_PLATFORMS.ACCA;
    sel.innerHTML = '';
    if (!isAia) {
        const blank = document.createElement('option');
        blank.value = '';
        blank.textContent = '-- Select Platform --';
        sel.appendChild(blank);
    }
    list.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = p;
        sel.appendChild(opt);
    });
    if (isAia) {
        sel.value = list[0];
    } else if (selectedValue && list.includes(selectedValue)) {
        sel.value = selectedValue;
    } else {
        sel.value = '';
    }
}

const AIA_SEED_KEY = 'cseb_aia_seeded_v1';

window.isHiddenSession = isHiddenSession;
window.isHiddenSubject = isHiddenSubject;

const AA_SCHEDULE_SEED_KEY = 'cseb_aa_schedule_seeded_v1';
const AA_FRESH_PURGE_KEY = 'cseb_aa_fresh_purge_v1';
const AA_FRESH_START_ISO = '2026-12-21';
const AA_FRESH_START_DATE = new Date('2026-12-21T00:00:00');

const AA_CLASS_SCHEDULE_PHASES = [
    {
        title: 'Phase 1 · 21 Dec 2026 – 17 Jan 2027',
        shiftLabel: 'Afternoon Shift · 2:00 PM – 5:30 PM',
        rows: [
            { kind: 'class', date: '2026-12-21', label: '21-12-26', title: 'Audit Risk', topics: ['Audit Risk'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2026-12-22', label: '22-12-26', title: 'Audit Risk', topics: ['Audit Risk'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2026-12-23', label: '23-12-26', title: 'Audit Risk', topics: ['Audit Risk'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2026-12-24', label: '24-12-26', title: 'Audit Risk', topics: ['Audit Risk'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'catchup', startDate: '2026-12-25', endDate: '2027-01-03', label: '25-12-26 TO 03-01-27', title: 'Catchup Days' },
            { kind: 'class', date: '2027-01-04', label: '04-01-27', title: 'Audit Risk, Weekly Exam', topics: ['Audit Risk'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: true },
            { kind: 'class', date: '2027-01-05', label: '05-01-27', title: 'Audit Risk, Substantive Procedure', topics: ['Audit Risk', 'Substantive Procedure'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2027-01-06', label: '06-01-27', title: 'Substantive Procedure', topics: ['Substantive Procedure'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2027-01-07', label: '07-01-27', title: 'Substantive Procedure', topics: ['Substantive Procedure'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2027-01-08', label: '08-01-27', title: 'Substantive Procedure', topics: ['Substantive Procedure'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2027-01-09', label: '09-01-27', title: 'Substantive Procedure, Weekly Exam', topics: ['Substantive Procedure'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: true },
            { kind: 'catchup', startDate: '2027-01-10', endDate: '2027-01-17', label: '10-01-27 TO 17-01-27', title: 'Catchup Days' }
        ]
    },
    {
        title: 'Phase 2 · 18 Jan 2027 – 02 Feb 2027',
        shiftLabel: '2:00 PM – 5:30 PM → switches to 9:30 AM – 1:00 PM on 29 Jan',
        rows: [
            { kind: 'class', date: '2027-01-18', label: '18-01-27', title: 'Substantive Procedure, Weekly Exam', topics: ['Substantive Procedure'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: true },
            { kind: 'class', date: '2027-01-19', label: '19-01-27', title: 'Substantive Procedure', topics: ['Substantive Procedure'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2027-01-20', label: '20-01-27', title: 'Substantive Procedure, Reporting', topics: ['Substantive Procedure', 'Reporting'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2027-01-21', label: '21-01-27', title: 'Reporting', topics: ['Reporting'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2027-01-22', label: '22-01-27', title: 'Reporting, Internal Control', topics: ['Reporting', 'Internal Control'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: false },
            { kind: 'class', date: '2027-01-23', label: '23-01-27', title: 'Internal Control, Weekly Exam', topics: ['Internal Control'], startTime: '14:00', endTime: '17:30', hasWeeklyExam: true },
            { kind: 'catchup', startDate: '2027-01-24', endDate: '2027-01-28', label: '24-01-27 TO 28-01-27', title: 'Catchup Days' },
            { kind: 'class', date: '2027-01-29', label: '29-01-27', title: 'Internal Control', topics: ['Internal Control'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: false, shiftChange: true },
            { kind: 'class', date: '2027-01-30', label: '30-01-27', title: 'Internal Control, Weekly Exam', topics: ['Internal Control'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: true },
            { kind: 'catchup', startDate: '2027-01-31', endDate: '2027-01-31', label: '31-01-27', title: 'Catchup Day' },
            { kind: 'class', date: '2027-02-01', label: '01-02-27', title: 'Internal Control', topics: ['Internal Control'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: false },
            { kind: 'class', date: '2027-02-02', label: '02-02-27', title: 'Internal Control', topics: ['Internal Control'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: false }
        ]
    },
    {
        title: 'Phase 3 · 03 Feb 2027 – 10 Feb 2027',
        shiftLabel: 'Morning Shift · 9:30 AM – 1:00 PM',
        rows: [
            { kind: 'class', date: '2027-02-03', label: '03-02-27', title: 'Internal Control', topics: ['Internal Control'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: false },
            { kind: 'class', date: '2027-02-04', label: '04-02-27', title: 'Internal Control', topics: ['Internal Control'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: false },
            { kind: 'class', date: '2027-02-05', label: '05-02-27', title: 'Internal Control', topics: ['Internal Control'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: false },
            { kind: 'class', date: '2027-02-06', label: '06-02-27', title: 'Ethics, Weekly Exam', topics: ['Ethics'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: true },
            { kind: 'catchup', startDate: '2027-02-07', endDate: '2027-02-07', label: '07-02-27', title: 'Catchup Day' },
            { kind: 'class', date: '2027-02-08', label: '08-02-27', title: 'Ethics', topics: ['Ethics'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: false },
            { kind: 'class', date: '2027-02-09', label: '09-02-27', title: 'Corporate Governance', topics: ['Corporate Governance'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: false },
            { kind: 'class', date: '2027-02-10', label: '10-02-27', title: 'Quality Management', topics: ['Quality Management'], startTime: '09:30', endTime: '13:00', hasWeeklyExam: false }
        ]
    }
];

function buildAaScheduleEntries(aaSubjId) {
    const entries = [];
    const expandDates = (startStr, endStr) => {
        const out = [];
        const [sy, sm, sd] = startStr.split('-').map(Number);
        const [ey, em, ed] = endStr.split('-').map(Number);
        const cur = new Date(sy, sm - 1, sd, 12, 0, 0);
        const end = new Date(ey, em - 1, ed, 12, 0, 0);
        while (cur <= end) {
            out.push(TimeUtils.getDateKey(cur));
            cur.setDate(cur.getDate() + 1);
        }
        return out;
    };

    AA_CLASS_SCHEDULE_PHASES.forEach(phase => {
        phase.rows.forEach(row => {
            if (row.kind === 'class') {
                entries.push({
                    id: 'aa_sched_' + row.date + '_class',
                    type: 'class',
                    course: 'ACCA',
                    subjectId: aaSubjId,
                    topics: [...row.topics],
                    topic: row.topics[0] || '',
                    title: row.title,
                    date: row.date,
                    startTime: row.startTime,
                    endTime: row.endTime,
                    hasWeeklyExam: !!row.hasWeeklyExam,
                    classPlatform: '',
                    classLink: '',
                    status: 'pending'
                });
            } else if (row.kind === 'catchup') {
                const dates = expandDates(row.startDate, row.endDate);
                dates.forEach(dk => {
                    entries.push({
                        id: 'aa_sched_' + dk + '_catchup',
                        type: 'revision',
                        course: 'ACCA',
                        subjectId: aaSubjId,
                        topics: [],
                        topic: '',
                        title: row.title + ' (' + row.label + ')',
                        date: dk,
                        startTime: '00:00',
                        endTime: '00:00',
                        isCatchup: true,
                        revisionMethod: 'practice_problems',
                        revisionIntensity: 'active',
                        status: 'pending'
                    });
                });
            }
        });
    });
    return entries;
}

function seedAaClassSchedule(forceRestore = false) {
    if (!forceRestore && (AppState.aaScheduleSeeded || localStorage.getItem(AA_SCHEDULE_SEED_KEY) === '1')) return 0;
    const aaSubj = getAaSubject();
    if (!aaSubj) return 0;
    if (!Array.isArray(AppState.schedule)) AppState.schedule = [];
    const existingIds = new Set(AppState.schedule.map(s => s && s.id).filter(Boolean));
    const entries = buildAaScheduleEntries(aaSubj.id);
    let added = 0;
    entries.forEach(entry => {
        if (!existingIds.has(entry.id)) {
            AppState.schedule.push(entry);
            added++;
        }
    });
    const newlySeeded = !AppState.aaScheduleSeeded;
    AppState.aaScheduleSeeded = true;
    localStorage.setItem(AA_SCHEDULE_SEED_KEY, '1');
    if (added > 0) {
        saveData('schedule');
    }
    if (newlySeeded) {
        saveData('system');
    }
    return added;
}

function loadData() {
    invalidateSubjectCache();
    AppState.subjects = Storage.get(STORAGE_KEYS.SUBJECTS, []);
    
    // Normalization & migration of subjects
    let changed = false;
    AppState.subjects.forEach(s => {
        if (s.name === 'Co-operation (CSEB)') { s.name = 'Cooperation (CSEB)'; changed = true; }
        if (s.name === 'KCS Act and Rules (CSEB)') { s.name = 'Act & Rules (CSEB)'; changed = true; }
        if (s.name === 'English (CSEB)') { s.name = 'General English (CSEB)'; changed = true; }
        if (s.name === 'GK (CSEB)') { s.name = 'General Knowledge (CSEB)'; changed = true; }
        if (s.name === 'Accountancy (CSEB)') { s.name = 'Accounting (CSEB)'; changed = true; }

        if (isCsebSubject(s)) {
            if (s.course !== 'CSEB') { s.course = 'CSEB'; changed = true; }
        } else if (isFrSubject(s)) {
            if (s.course !== 'FR') { s.course = 'FR'; changed = true; }
        } else if (!s.course) {
            s.course = 'ACCA';
            changed = true;
        }
    });

    // Ensure Audit & Assurance (AA) default subject exists when no visible ACCA subject is present
    const hasVisibleAcca = AppState.subjects.some(s => s && !isHiddenSubject(s) && (s.course || 'ACCA') === 'ACCA');
    if (!hasVisibleAcca) {
        const aaDefault = DEFAULT_SUBJECTS.find(d => d.course === 'ACCA');
        if (aaDefault) { AppState.subjects.push({ ...aaDefault, id: generateId() }); changed = true; }
    }
    if (changed) saveData('subjects');

    AppState.attendance = Storage.get(STORAGE_KEYS.ATTENDANCE, {});
    AppState.sessions = Storage.get(STORAGE_KEYS.SESSIONS, []);
    AppState.goals = Storage.get(STORAGE_KEYS.GOALS, DEFAULT_GOALS);
    
    // New tracking keys
    AppState.mockTests = Storage.get(STORAGE_KEYS.MOCKS, []);
    AppState.questionPractice = Storage.get(STORAGE_KEYS.PRACTICE, { attempted: 0, correct: 0 });
    AppState.csebSyllabus = Storage.get(STORAGE_KEYS.CSEB_SYLLABUS, {});
    AppState.accaTopics = Storage.get(STORAGE_KEYS.ACCA_TOPICS, {});
    AppState.aiaTopics = Storage.get(STORAGE_KEYS.AIA_TOPICS, {});
    
    // Force reset if accaTopics/aiaTopics is an old legacy array to trigger the fallback builder
    if (Array.isArray(AppState.accaTopics)) {
        AppState.accaTopics = {};
    }
    if (Array.isArray(AppState.aiaTopics)) {
        AppState.aiaTopics = {};
    }

    AppState.notifications = Storage.get(STORAGE_KEYS.NOTIFICATIONS, []);
    AppState.schedule = Storage.get(STORAGE_KEYS.SCHEDULE, []);
    AppState.achievements = Storage.get(STORAGE_KEYS.ACHIEVEMENTS, []);
    AppState.workoutQuestions = Storage.get(STORAGE_KEYS.WORKOUT, []);
    AppState.upcomingMocks = Storage.get(STORAGE_KEYS.UPCOMING_MOCKS, []);
    
    // Sort workout questions permanently by topic (delimited key prevents collisions)
    AppState.workoutQuestions.sort((a, b) => {
        const topicA = [a.course || '', a.subject || '', a.subtopic || ''].join('|');
        const topicB = [b.course || '', b.subject || '', b.subtopic || ''].join('|');
        if (topicA === topicB) {
            return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
        }
        return topicA.localeCompare(topicB);
    });

    AppState.workoutStats = Storage.get('cseb_workout_stats', { totalDone: 0, totalCorrect: 0 });
    
    const sysState = Storage.get(STORAGE_KEYS.SYSTEM_STATE, { currentVersion: 'v1.0.87', availableUpdate: null, dataVersion: 1 });
    
    // If the code version is newer than the stored version, update the stored version
    if (sysState.currentVersion !== AppState.currentVersion) {
        sysState.currentVersion = AppState.currentVersion;
        Storage.set(STORAGE_KEYS.SYSTEM_STATE, sysState);
    }
    localStorage.removeItem('academicpulse_beta_opt_in');
    AppState.availableUpdate = sysState.availableUpdate;
    // Push version to UI immediately (before renderUpdateBadge fires)
    const _vEl = document.getElementById('appVersionTextProfile');
    if (_vEl) _vEl.textContent = AppState.currentVersion;
    AppState.dataVersion = sysState.dataVersion || 1;

    // V3 Migration: Retroactively merge existing cards from the same chapter
    if (AppState.dataVersion < 3) {
        const topicGroups = {};
        const toDelete = new Set();
        
        AppState.workoutQuestions.forEach(q => {
            const key = `${q.course}|${q.subject}|${q.subtopic}`;
            if (!topicGroups[key]) topicGroups[key] = [];
            topicGroups[key].push(q);
        });
        
        let changed = false;
        const isRefLine = l => /^\[.+\]\s+Q[\d\s,\-tToO]+/.test(l.trim()) || /^\(Refer to .+ Question Bank for .+\)$/.test(l.trim());
        
        Object.values(topicGroups).forEach(group => {
            if (group.length > 1) {
                // Pick the earliest created as master
                group.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
                const master = group[0];
                
                for (let i = 1; i < group.length; i++) {
                    const other = group[i];
                    
                    // Initialize refsBySource if missing
                    if (!master.refsBySource) {
                        master.refsBySource = {};
                        if (master.sourceBank && master.sourceBank !== 'Mixed' && master.ref) {
                            const oldKey = master.section ? `${master.sourceBank} (Sec ${master.section})` : master.sourceBank;
                            master.refsBySource[oldKey] = master.ref;
                        }
                    }
                    if (!other.refsBySource) {
                        other.refsBySource = {};
                        if (other.sourceBank && other.sourceBank !== 'Mixed' && other.ref) {
                            const oldKey = other.section ? `${other.sourceBank} (Sec ${other.section})` : other.sourceBank;
                            other.refsBySource[oldKey] = other.ref;
                        }
                    }
                    
                    // Merge refs
                    Object.entries(other.refsBySource).forEach(([k, v]) => {
                        master.refsBySource[k] = window.mergeAndSortRefs ? window.mergeAndSortRefs(master.refsBySource[k] || '', v) : (master.refsBySource[k] ? master.refsBySource[k] + ', ' + v : v);
                    });
                    
                    // Determine if texts are pure auto-text
                    const masterAutoQ = (master.question || '').split('\n').filter(l => l.trim()).every(isRefLine);
                    const masterAutoA = (master.answer || '').split('\n').filter(l => l.trim()).every(isRefLine);
                    const otherAutoQ = (other.question || '').split('\n').filter(l => l.trim()).every(isRefLine);
                    const otherAutoA = (other.answer || '').split('\n').filter(l => l.trim()).every(isRefLine);
                    
                    // Generate new auto text for merged refs
                    const newAutoLinesQ = [];
                    const newAutoLinesA = [];
                    Object.entries(master.refsBySource).forEach(([k, v]) => {
                        newAutoLinesQ.push(`[${k}] ${v}`);
                        newAutoLinesA.push(`(Refer to ${k} Question Bank for ${v})`);
                    });
                    
                    // Safely merge Question
                    if (masterAutoQ && otherAutoQ) {
                        master.question = newAutoLinesQ.join('\n\n');
                    } else if (!otherAutoQ && other.question && master.question !== other.question) {
                        master.question = masterAutoQ ? other.question : master.question + '\n\n' + other.question;
                    }
                    
                    // Safely merge Answer
                    if (masterAutoA && otherAutoA) {
                        master.answer = newAutoLinesA.join('\n\n');
                    } else if (!otherAutoA && other.answer && master.answer !== other.answer) {
                        master.answer = masterAutoA ? other.answer : master.answer + '\n\n' + other.answer;
                    }
                    
                    master.sourceBank = 'Mixed';
                    if (master.section && master.section !== other.section) master.section = '';
                    master.ref = Object.entries(master.refsBySource).map(([k, v]) => `${k}: ${v}`).join(' | ');
                    master.updatedAt = new Date().toISOString();
                    
                    toDelete.add(other.id);
                    changed = true;
                }
            }
        });
        
        if (changed) {
            AppState.workoutQuestions = AppState.workoutQuestions.filter(q => !toDelete.has(q.id));
            AppState.dataVersion = 3;
            saveData('all');
        } else {
            AppState.dataVersion = 3;
            saveData('system');
        }
    }

    // V4 Migration: Fix dropped answer references on merged mixed cards
    if (AppState.dataVersion < 4) {
        let changed = false;
        AppState.workoutQuestions.forEach(q => {
            if (q.sourceBank === 'Mixed' && q.refsBySource) {
                const qLines = (q.question || '').split('\n').filter(l => l.trim());
                const isAutoQ = qLines.length > 0 && qLines.every(l => /^\[.+\]\s+Q[\d\s,\-tToO]+/.test(l.trim()));
                
                if (isAutoQ) {
                    const aLines = (q.answer || '').split('\n').filter(l => l.trim());
                    const isAutoA = aLines.length === 0 || aLines.every(l => /^\(Refer to .+ Question Bank for /i.test(l.trim()));
                    
                    if (isAutoA) {
                        const newA = [];
                        Object.entries(q.refsBySource).forEach(([k, v]) => {
                            newA.push(`(Refer to ${k} Question Bank for ${v})`);
                        });
                        const generatedAnswer = newA.join('\n\n');
                        if (q.answer !== generatedAnswer) {
                            q.answer = generatedAnswer;
                            changed = true;
                        }
                    }
                }
            }
        });
        
        AppState.dataVersion = 4;
        if (changed) {
            saveData('all');
        } else {
            saveData('system');
        }
    }
    
    if (Object.keys(AppState.csebSyllabus).length === 0) {
        AppState.csebSyllabus = {
            "Act & Rules": [
                { name: "KCS Act 1969: Registration of Societies & Membership", completed: false },
                { name: "KCS Act 1969: Management, Share Capital & Funds", completed: false },
                { name: "KCS Act 1969: Audit - Section 28", completed: false },
                { name: "KCS Act 1969: Inspection (S.68) & Surcharge (S.65)", completed: false },
                { name: "KCS Act 1969: Disputes (S.70) & Arbitration (S.69)", completed: false },
                { name: "KCS Act 1969: Liquidation & Winding Up", completed: false },
                { name: "Kerala Co-operative Societies Rules 1969 (As Amended) — Full", completed: false }
            ],
            "General English": [
                { name: "Types of Sentences, Interchange, Parts of Speech", completed: false },
                { name: "Subject-Verb Agreement, Articles", completed: false },
                { name: "Primary & Modal Auxiliary Verbs, Question Tags", completed: false },
                { name: "Infinitive & Gerunds, Tenses, Conditional Sentences", completed: false },
                { name: "Prepositions & Correlatives", completed: false },
                { name: "Direct/Indirect Speech, Active/Passive Voice, Correction of Sentences", completed: false },
                { name: "Singular/Plural, Gender, Collective Nouns, Compound Words", completed: false },
                { name: "Synonyms, Antonyms, Phrasal Verbs, Words Often Confused", completed: false },
                { name: "Foreign Words & Phrases, One Word Substitutes", completed: false },
                { name: "Spelling Test, Idioms & Meanings, Common Abbreviations", completed: false }
            ],
            "Reasoning": [
                { name: "Numbers, Basic Operations, Fractions, Decimals, Percentage", completed: false },
                { name: "Profit & Loss, Simple & Compound Interest", completed: false },
                { name: "Ratio & Proportion, Average", completed: false },
                { name: "Time & Distance, Time & Work", completed: false },
                { name: "Series, Math Signs, Position Determination Test", completed: false },
                { name: "Analogy (Word, Alphabet, Number), Odd Man Out", completed: false },
                { name: "Coding & Decoding, Number Review System, Clerical Ability", completed: false },
                { name: "Family Relations, Sense of Direction", completed: false },
                { name: "Time & Angles, Clock Reflection, Date & Calendar", completed: false }
            ],
            "General Knowledge": [
                { name: "United Nations: Structure, Organs, Specialised Agencies", completed: false },
                { name: "History: Freedom Struggle, Travancore, Social Reform Movements", completed: false },
                { name: "Political History (India & Kerala), Indian Constitution", completed: false },
                { name: "Five-Year Plans, Economic Reforms, Reorganisation of States", completed: false },
                { name: "Governance & Systems (India/Kerala), Indian States & Characteristics", completed: false },
                { name: "Oceans, Continents, Global Warming — Kerala Geography, Districts, Rivers", completed: false },
                { name: "Agricultural Crops, Minerals, Green Revolution", completed: false },
                { name: "Art, Sports, Literature & Culture (World, India, Kerala)", completed: false },
                { name: "Current Affairs", completed: false }
            ],
            "Banking": [
                { name: "Banking System: Scheduled/Non-Scheduled, RRBs, Co-op Banks, Foreign, Small Finance, Payment Banks", completed: false },
                { name: "CRR, SLR, Repo, Reverse Repo, Bank Rates — NABARD & NBFC", completed: false },
                { name: "Banker & Customer Relationship — Types of Customers", completed: false },
                { name: "Special Customers: Minors, Pardanashan Ladies, Blind, Lunatic, Insolvent", completed: false },
                { name: "KYC — Know Your Customer Guidelines", completed: false },
                { name: "Anti Money Laundering (AML) Guidelines of RBI", completed: false },
                { name: "Regulatory & Supervisory Functions of RBI", completed: false },
                { name: "NI Act 1881: Promissory Notes, Bills of Exchange, Cheques", completed: false },
                { name: "Types of Crossings: General, Special, Non-Negotiable", completed: false },
                { name: "Endorsements: Blank, Full, Conditional, Restrictive, Sans Recourse, Facultative", completed: false },
                { name: "Payment Systems: RTGS, NEFT, UPI, ATMs, POS, QR Code, CBS, Debit/Credit Cards", completed: false },
                { name: "Grievance: Integrated Ombudsman Scheme 2021 & COPRA 2019", completed: false },
                { name: "Deposits: Savings, BSBDA, PMJDY, Small Accounts, FD, RD, Current A/c", completed: false },
                { name: "Demand Drafts, Safe Deposit Lockers, Safe Custody of Articles", completed: false },
                { name: "Nomination, Garnishee, Lien, Set Off, Power of Attorney, Pledge, Mortgage", completed: false },
                { name: "Priority Sector (Agri, KCC, MSME) — Loan Types, SMA & NPA Norms", completed: false }
            ],
            "Accounting": [
                { name: "Definition, Objects, Branches, Advantages & Limitations of Financial Accounting", completed: false },
                { name: "Accounting Principles, Concepts & Conventions", completed: false },
                { name: "Journal, Ledger, Subsidiary Books, Trial Balance", completed: false },
                { name: "Errors & Rectification, Final Accounts & Adjustments", completed: false },
                { name: "Depreciation Methods, Bills of Exchange, Consignment", completed: false },
                { name: "Non-Trading Concern Accounts + Co-op Accounting (Day Book, Ledger, R&D, BRS)", completed: false },
                { name: "Cost Types: Marginal, Standard, Opportunity, Sunk, Differential Cost", completed: false },
                { name: "Material Control: Bin Card, Stores Ledger, EOQ, Methods of Valuing Issues", completed: false },
                { name: "Labour Cost & Systems of Wage Payment", completed: false },
                { name: "Financial Planning: SWOT, Budgeting, Capital Budgeting, Cost of Capital", completed: false },
                { name: "Analysis: T&P&L, Balance Sheet, Ratio Analysis, Working Capital", completed: false },
                { name: "CVP: Break-Even, Margin of Safety, Comparative, Trend, Common Size Analysis", completed: false },
                { name: "Cash & Fund Flow Analysis", completed: false },
                { name: "Fraud: Causes, Fraud Triangle, Prevention — Statutory Audit", completed: false }
            ],
            "Cooperation": [
                { name: "ICA Principles, Values, Ethics, Co-op Commonwealth, Distinctive Features", completed: false },
                { name: "Co-op vs Joint Stock — Balancing Capitalism, Socialism, Communism", completed: false },
                { name: "Foreign Co-ops: England (Robert Owen), Germany (Raiffeisen/Schulze), Denmark Dairy", completed: false },
                { name: "Committees: AIRCS, VL Metha, AIRCRC, CRAFICARD, ACRC", completed: false },
                { name: "State Aid: NCDC, NDDB, NHB, NABARD", completed: false },
                { name: "Education & Training: NCUI, SCU, NCCT, VAMNICOM, ICM, CAPE, Co-op Week", completed: false },
                { name: "PACS, KSCB, KCC, Principal State Partnership Fund, NAFSCOB, COBI", completed: false },
                { name: "PCARDB, KSCARDB, Debenture Redemption Fund, NFARDB (Long Term Loans)", completed: false },
                { name: "Urban Co-op Banks, Employee Credit Societies, Housing Co-ops, Housefed, NFUCB", completed: false },
                { name: "Marketing & Processing: Market Fed, Kerafed, Rubco, RAIDCO, CAMPCO", completed: false },
                { name: "Consumer Co-ops: Consumerfed, Neethi Stores, Student Stores, NCCF", completed: false },
                { name: "Dairy Co-ops: APCOS, Primary Milk Societies, KCMMF", completed: false },
                { name: "Industrial Co-ops: Handloom, Coir, Beedi, Handicrafts — Hantex, Coirfed, Dinesh Beedi", completed: false },
                { name: "SC/ST Fed, Matsyafed, Vanithafed, Hospitalfed, Tourfed, Labourfed, ULCCS", completed: false },
                { name: "Schemes: Risk Fund, Deposit Guarantee, Pension, Ombudsman, Member Relief, Welfare Board", completed: false },
                { name: "Co-op Management: HRM, TNA, Budgeting, Asset/Liability Mgt, Leadership, Decision Making", completed: false },
                { name: "Co-operatives Departmental Set Up in Kerala", completed: false }
            ]
        };
        saveData('csebSyllabus');
    }

    AppState.aaFreshPurged = !!sysState.aaFreshPurged || localStorage.getItem(AA_FRESH_PURGE_KEY) === '1';
    AppState.aaScheduleSeeded = !!sysState.aaScheduleSeeded || localStorage.getItem(AA_SCHEDULE_SEED_KEY) === '1';
    AppState.aiaSeeded = !!sysState.aiaSeeded || localStorage.getItem(AIA_SEED_KEY) === '1';

    // Check if any FR data remains (e.g. first load on v1.2.01 or synced from older device)
    const hasLegacyFrTopics = Object.keys(AppState.accaTopics || {}).some(c => FR_LEGACY_CATEGORIES.has(c)) ||
        Object.values(AppState.accaTopics || {}).flat().some(t => t && FR_TOPIC_NAMES.has(t.name));
    const hasLegacyFrRecords = (AppState.subjects || []).some(isFrSubject) ||
        (AppState.sessions || []).some(s => s && !isCsebSessionCheck(s) && (isFrSubject(getSubjectById(s.subjectId)) || s.course === 'FR')) ||
        (AppState.mockTests || []).some(m => m && m.course !== 'CSEB' && (m.course === 'FR' || FR_LEGACY_CATEGORIES.has(m.syllabusArea) || FR_TOPIC_NAMES.has(m.topic))) ||
        (AppState.workoutQuestions || []).some(q => q && q.course !== 'CSEB' && (q.course === 'FR' || FR_LEGACY_CATEGORIES.has(q.subject) || FR_TOPIC_NAMES.has(q.subject) || FR_TOPIC_NAMES.has(q.subtopic))) ||
        hasLegacyFrTopics ||
        !!localStorage.getItem('cseb_fr_topics_backup');

    if (!AppState.aaFreshPurged || hasLegacyFrRecords) {
        purgeFrDataForAaFreshStart(false);
    } else {
        localStorage.setItem(AA_FRESH_PURGE_KEY, '1');
        // Ensure all core AA categories/topics exist without wiping user-added AA topics
        const defaults = buildDefaultAccaTopics();
        let topicsChanged = false;
        if (Object.keys(AppState.accaTopics || {}).length === 0) {
            AppState.accaTopics = defaults;
            topicsChanged = true;
        } else {
            Object.entries(defaults).forEach(([cat, topics]) => {
                if (!Array.isArray(AppState.accaTopics[cat])) {
                    AppState.accaTopics[cat] = topics.map(t => ({ ...t }));
                    topicsChanged = true;
                } else {
                    topics.forEach(dt => {
                        if (!AppState.accaTopics[cat].some(t => t && t.name === dt.name)) {
                            AppState.accaTopics[cat].push({ ...dt });
                            topicsChanged = true;
                        }
                    });
                }
            });
        }
        if (topicsChanged) saveData('accaTopics');
        seedAaClassSchedule(false);
    }
    ensureAiaCourseSeeded();
}

function ensureAiaCourseSeeded() {
    let aiaTopicsChanged = false;
    const aiaDefaults = buildDefaultAiaTopics();
    if (!AppState.aiaTopics || Object.keys(AppState.aiaTopics).length === 0) {
        AppState.aiaTopics = aiaDefaults;
        aiaTopicsChanged = true;
    } else {
        Object.entries(aiaDefaults).forEach(([cat, topics]) => {
            if (!Array.isArray(AppState.aiaTopics[cat])) {
                AppState.aiaTopics[cat] = topics.map(t => ({ ...t }));
                aiaTopicsChanged = true;
            } else {
                topics.forEach(dt => {
                    if (!AppState.aiaTopics[cat].some(t => t && t.name === dt.name)) {
                        AppState.aiaTopics[cat].push({ ...dt });
                        aiaTopicsChanged = true;
                    }
                });
            }
        });
    }
    if (aiaTopicsChanged) saveData('aiaTopics');

    const hasVisibleAia = (AppState.subjects || []).some(s => s && !isHiddenSubject(s) && s.course === 'AIA');
    if (!AppState.aiaSeeded && !hasVisibleAia) {
        const aiaDefault = DEFAULT_SUBJECTS.find(d => d.course === 'AIA');
        if (aiaDefault) {
            AppState.subjects.push({ ...aiaDefault, id: generateId() });
            invalidateSubjectCache();
            saveData('subjects');
        }
        AppState.aiaSeeded = true;
        localStorage.setItem(AIA_SEED_KEY, '1');
        saveData('system');
    } else if (!AppState.aiaSeeded && hasVisibleAia) {
        AppState.aiaSeeded = true;
        localStorage.setItem(AIA_SEED_KEY, '1');
        saveData('system');
    }
}

function isCsebSessionCheck(s) {
    if (!s) return false;
    if (s.course === 'CSEB') return true;
    const subj = getSubjectById(s.subjectId);
    return !!(subj && isCsebSubject(subj));
}

function purgeFrDataForAaFreshStart(resetAllAaProgress = false) {
    const frSubjectIds = new Set((AppState.subjects || []).filter(isFrSubject).map(s => s.id));
    const csebSubjectIds = new Set((AppState.subjects || []).filter(isCsebSubject).map(s => s.id));
    const aiaSubjectIds = new Set((AppState.subjects || []).filter(s => s && s.course === 'AIA').map(s => s.id));

    const isPreAaDate = (raw) => {
        if (!raw) return true;
        const d = new Date(raw);
        if (isNaN(d.getTime())) return true;
        return d < AA_FRESH_START_DATE;
    };

    const hasFrText = (str) => /\bfinancial reporting\b|\(fr\)|\bfr\b/i.test(str || '');

    // 1. Sessions: remove ALL FR and pre-AA non-CSEB sessions
    AppState.sessions = (AppState.sessions || []).filter(s => {
        if (!s) return false;
        if (csebSubjectIds.has(s.subjectId) || s.course === 'CSEB') return true; // keep CSEB hidden untouched
        if (!resetAllAaProgress && (aiaSubjectIds.has(s.subjectId) || s.course === 'AIA')) return true; // keep AIA untouched
        if (resetAllAaProgress) return false;
        if (frSubjectIds.has(s.subjectId) || s.course === 'FR') return false;
        const subj = getSubjectById(s.subjectId);
        if (!subj) return false; // drop orphan legacy sessions
        const topics = [s.topic, ...(Array.isArray(s.topics) ? s.topics : [])].filter(Boolean);
        if (topics.some(t => FR_TOPIC_NAMES.has(t))) return false;
        if (hasFrText((s.notes || '') + ' ' + (s.topic || ''))) return false;
        if (isPreAaDate(s.startTime || s.date)) return false;
        return true;
    });

    // 2. Mock tests: remove ALL FR and pre-AA non-CSEB mocks
    AppState.mockTests = (AppState.mockTests || []).filter(m => {
        if (!m) return false;
        if (m.course === 'CSEB') return true;
        if (!resetAllAaProgress && m.course === 'AIA') return true;
        if (resetAllAaProgress) return false;
        if (frSubjectIds.has(m.subjectId) || m.course === 'FR') return false;
        if (m.syllabusArea && FR_LEGACY_CATEGORIES.has(m.syllabusArea)) return false;
        if (m.topic && FR_TOPIC_NAMES.has(m.topic)) return false;
        if (Array.isArray(m.topicsCovered) && m.topicsCovered.length > 0 && m.topicsCovered.every(t => FR_TOPIC_NAMES.has(t))) return false;
        if (hasFrText(m.name)) return false;
        if (isPreAaDate(m.date)) return false;
        return true;
    });

    // 3. Upcoming mocks: remove ALL FR mocks
    AppState.upcomingMocks = (AppState.upcomingMocks || []).filter(m => {
        if (!m) return false;
        if (m.course === 'CSEB') return true;
        if (!resetAllAaProgress && m.course === 'AIA') return true;
        if (resetAllAaProgress) return false;
        if (frSubjectIds.has(m.subjectId) || m.course === 'FR') return false;
        if (m.syllabusArea && FR_LEGACY_CATEGORIES.has(m.syllabusArea)) return false;
        if (m.topic && FR_TOPIC_NAMES.has(m.topic)) return false;
        if (hasFrText(m.name)) return false;
        return true;
    });

    // 4. Question practice: remove ALL FR and legacy practice logs
    if (!Array.isArray(AppState.questionPractice)) {
        AppState.questionPractice = [];
    } else {
        AppState.questionPractice = AppState.questionPractice.filter(p => {
            if (!p) return false;
            if (p.course === 'CSEB') return true;
            if (!resetAllAaProgress && p.course === 'AIA') return true;
            if (resetAllAaProgress) return false;
            if (p.course === 'FR' || p.course === 'Legacy') return false;
            if (p.syllabusArea && FR_LEGACY_CATEGORIES.has(p.syllabusArea)) return false;
            if (p.topic && FR_TOPIC_NAMES.has(p.topic)) return false;
            if (isPreAaDate(p.date)) return false;
            return true;
        });
    }

    // 5. Question Bank & stats: remove ALL FR questions and reset stats
    AppState.workoutQuestions = (AppState.workoutQuestions || []).filter(q => {
        if (!q) return false;
        if (q.course === 'CSEB') return true;
        if (!resetAllAaProgress && q.course === 'AIA') return true;
        if (resetAllAaProgress) return false;
        if (q.course === 'FR') return false;
        if (q.subject && (FR_LEGACY_CATEGORIES.has(q.subject) || FR_TOPIC_NAMES.has(q.subject))) return false;
        if (q.subtopic && FR_TOPIC_NAMES.has(q.subtopic)) return false;
        if (hasFrText(q.subject)) return false;
        return true;
    });
    if (resetAllAaProgress || !AppState.workoutQuestions.some(q => q.course !== 'CSEB')) {
        AppState.workoutStats = { totalDone: 0, totalCorrect: 0 };
    }

    // 6. Schedule: remove ALL FR & pre-AA non-CSEB entries (keep AA timetable entries)
    AppState.schedule = (AppState.schedule || []).filter(item => {
        if (!item) return false;
        if (csebSubjectIds.has(item.subjectId) || item.course === 'CSEB') return true;
        if (!resetAllAaProgress && (aiaSubjectIds.has(item.subjectId) || item.course === 'AIA')) return true;
        if (item.id && item.id.startsWith('aa_sched_')) return !resetAllAaProgress ? true : false;
        if (resetAllAaProgress) return false;
        if (frSubjectIds.has(item.subjectId) || item.course === 'FR') return false;
        if (hasFrText(item.title)) return false;
        if (item.date && item.date < AA_FRESH_START_ISO) return false;
        return true;
    });

    // 7. Attendance: keep ONLY dates (>= 2026-12-21) that have a surviving AA session
    const aaSessionDates = new Set();
    AppState.sessions.forEach(s => {
        if (csebSubjectIds.has(s.subjectId) || s.course === 'CSEB') return;
        const raw = s.startTime || s.date;
        if (!raw) return;
        const d = new Date(raw);
        if (!isNaN(d.getTime())) {
            const dk = TimeUtils.getDateKey(d);
            if (dk >= AA_FRESH_START_ISO) aaSessionDates.add(dk);
        }
    });
    const freshAttendance = {};
    Object.entries(AppState.attendance || {}).forEach(([dk, status]) => {
        if (aaSessionDates.has(dk)) freshAttendance[dk] = status;
    });
    AppState.attendance = freshAttendance;

    // 8. Achievements & notifications & focus state: fresh slate only on initial purge or explicit full reset
    const shouldResetAaRuntime = resetAllAaProgress || !AppState.aaFreshPurged;
    if (shouldResetAaRuntime) {
        AppState.achievements = [];
        localStorage.removeItem('focus_timer_state');
    }
    AppState.notifications = (AppState.notifications || []).filter(n => {
        if (!n) return false;
        if (resetAllAaProgress) return false;
        const txt = (n.title || '') + ' ' + (n.message || '');
        if (hasFrText(txt)) return false;
        if (n.timestamp && new Date(n.timestamp) < AA_FRESH_START_DATE) return false;
        return true;
    });
    localStorage.removeItem('cseb_fr_topics_backup');

    // 9. Remove FR subjects permanently and ensure clean Audit & Assurance (AA) subject exists
    AppState.subjects = (AppState.subjects || []).filter(s => s && !isFrSubject(s));
    invalidateSubjectCache();
    if (!AppState.subjects.some(s => s && !isHiddenSubject(s) && (s.course || 'ACCA') === 'ACCA')) {
        const aaDefault = DEFAULT_SUBJECTS.find(d => d.course === 'ACCA');
        if (aaDefault) AppState.subjects.push({ ...aaDefault, id: generateId() });
        invalidateSubjectCache();
    }
    if (!resetAllAaProgress && !AppState.aiaSeeded && !AppState.subjects.some(s => s && !isHiddenSubject(s) && s.course === 'AIA')) {
        const aiaDefault = DEFAULT_SUBJECTS.find(d => d.course === 'AIA');
        if (aiaDefault) AppState.subjects.push({ ...aiaDefault, id: generateId() });
        AppState.aiaSeeded = true;
        localStorage.setItem(AIA_SEED_KEY, '1');
        invalidateSubjectCache();
    }

    // 10. Reset AA syllabus to fresh unchecked topics (all 33 topics)
    const freshAaTopics = buildDefaultAccaTopics();
    if (!resetAllAaProgress && AppState.accaTopics && !Object.keys(AppState.accaTopics).some(c => FR_LEGACY_CATEGORIES.has(c))) {
        // Preserve any AA topic completions already ticked on AA topics
        const doneMap = {};
        Object.values(AppState.accaTopics).flat().forEach(t => {
            if (t && t.name && !FR_TOPIC_NAMES.has(t.name) && t.completed) doneMap[t.name] = true;
        });
        Object.values(freshAaTopics).forEach(arr => {
            arr.forEach(t => { if (doneMap[t.name]) t.completed = true; });
        });
    }
    AppState.accaTopics = freshAaTopics;

    // 11. Re-seed fresh AA class schedule
    AppState.aaScheduleSeeded = false;
    localStorage.removeItem(AA_SCHEDULE_SEED_KEY);
    seedAaClassSchedule(true);

    // 12. Mark purge complete & persist + immediately sync clean slate to Firestore
    AppState.aaFreshPurged = true;
    localStorage.setItem(AA_FRESH_PURGE_KEY, '1');
    saveData('all');
    if (window.firebaseAuth && window.firebaseAuth.currentUser && typeof syncDataToCloud === 'function') {
        syncDataToCloud(window.firebaseAuth.currentUser.uid);
    }
}

window.resetAaFreshStart = function() {
    if (!confirm('This will permanently delete ALL FR and previous study data (sessions, attendance, mocks, practice logs, Question Bank, achievements & syllabus progress) and start fresh for ACCA Audit & Assurance (AA) with your class schedule. Continue?')) return;
    purgeFrDataForAaFreshStart(true);
    renderOverview();
    renderSubjects();
    renderAttendance();
    renderAnalytics();
    renderMocksHistory();
    renderUpcomingMocksInMocks();
    renderPracticeTotals();
    renderPracticeHistory();
    renderWorkoutBank();
    setScheduleTab('timetable');
    addNotification('Fresh AA Start Complete', 'All old data has been removed and your AA class schedule is ready.', 'success');
};

function buildDefaultAccaTopics() {
    // Complete ACCA Audit & Assurance (AA) topic list aligned with class schedule & syllabus Areas A-E
    return {
        "Audit Framework & Ethics": [
            { name: "Ethics",                                       completed: false, difficulty: "Medium" },
            { name: "Corporate Governance",                         completed: false, difficulty: "Medium" },
            { name: "Quality Management",                           completed: false, difficulty: "Medium" },
            { name: "ISA 200 (Assurance & Objectives)",             completed: false, difficulty: "Easy"   },
            { name: "ISA 210 (Engagement Letters & Acceptance)",    completed: false, difficulty: "Easy"   },
            { name: "ISA 250 (Laws & Regulations)",                 completed: false, difficulty: "Medium" },
            { name: "ISA 610 (Internal Audit)",                     completed: false, difficulty: "Medium" }
        ],
        "Planning & Risk Assessment": [
            { name: "Audit Risk",                                   completed: false, difficulty: "Hard"   },
            { name: "ISA 300 (Audit Planning)",                     completed: false, difficulty: "Easy"   },
            { name: "ISA 320 (Materiality)",                        completed: false, difficulty: "Medium" },
            { name: "ISA 240 (Fraud & Error)",                      completed: false, difficulty: "Medium" },
            { name: "ISA 520 (Analytical Procedures)",              completed: false, difficulty: "Medium" },
            { name: "ISA 230 (Audit Documentation)",                completed: false, difficulty: "Easy"   }
        ],
        "Internal Control Systems": [
            { name: "Internal Control",                             completed: false, difficulty: "Hard"   },
            { name: "Sales & Receivables Cycle",                    completed: false, difficulty: "Hard"   },
            { name: "Purchases & Payables Cycle",                   completed: false, difficulty: "Hard"   },
            { name: "Payroll Cycle",                                completed: false, difficulty: "Medium" },
            { name: "Inventory & Cash Cycle",                       completed: false, difficulty: "Medium" },
            { name: "ISA 265 (Control Deficiencies)",               completed: false, difficulty: "Medium" }
        ],
        "Audit Evidence & Testing": [
            { name: "Substantive Procedure",                        completed: false, difficulty: "Hard"   },
            { name: "ISA 500 & 501 (Evidence, Inventory & Litigation)", completed: false, difficulty: "Hard" },
            { name: "ISA 505 (External Confirmations)",             completed: false, difficulty: "Medium" },
            { name: "ISA 530 (Audit Sampling)",                     completed: false, difficulty: "Medium" },
            { name: "ISA 540 (Accounting Estimates)",               completed: false, difficulty: "Medium" },
            { name: "ISA 620 (Using an Expert)",                    completed: false, difficulty: "Easy"   },
            { name: "Automated Tools & CAATs",                      completed: false, difficulty: "Medium" },
            { name: "Not-for-Profit Organisations",                 completed: false, difficulty: "Easy"   }
        ],
        "Review & Reporting": [
            { name: "Reporting",                                    completed: false, difficulty: "Hard"   },
            { name: "ISA 560 (Subsequent Events)",                  completed: false, difficulty: "Hard"   },
            { name: "ISA 570 (Going Concern)",                      completed: false, difficulty: "Hard"   },
            { name: "ISA 580 (Written Representations)",            completed: false, difficulty: "Easy"   },
            { name: "ISA 450 (Misstatements Evaluation)",           completed: false, difficulty: "Medium" },
            { name: "ISA 701 (Key Audit Matters)",                  completed: false, difficulty: "Medium" }
        ]
    };
}

function buildDefaultAiaTopics() {
    return {
        "Data Analytics with AI": [
            { name: "Data Analytics with AI", completed: false, difficulty: "Medium" }
        ],
        "Agentic AI in Accounting & Finance": [
            { name: "Agentic AI in Accounting & Finance", completed: false, difficulty: "Hard" }
        ],
        "RPA Workflow Automation": [
            { name: "RPA Workflow Automation", completed: false, difficulty: "Medium" }
        ],
        "Machine Learning for Finance": [
            { name: "Machine Learning for Finance", completed: false, difficulty: "Hard" }
        ]
    };
}

window.showWhatsNewPopup = async function() {
    let title = 'Release Notes (' + (AppState.currentVersion || 'v1.2.05') + ')';
    let description = "You're on <b>" + (AppState.currentVersion || 'v1.2.05') + "</b> \u2014 Advanced AI for Accountants & Multi-Course Hub!";
    let features = [
        "<div style='margin-bottom:8px'><b>\uD83E\uDD16 New Course: Advanced AI for Accountants (AIA)</b></div>Dedicated AIA course with 4 syllabus modules: Data Analytics with AI, Agentic AI in Accounting &amp; Finance, RPA Workflow Automation, and Machine Learning for Finance.",
        "<div style='margin-bottom:8px'><b>\uD83D\uDCDA Multi-Course Hub &amp; Tracking</b></div>Switch cleanly between ACCA Audit &amp; Assurance (AA) and Advanced AI for Accountants (AIA) across Course Hub, Sessions, Schedule, Practice, Mock Exams, Upcoming Mocks, Question Bank, and PDF exports.",
        "<div style='margin-bottom:8px'><b>\uD83D\uDCCA AIA Readiness &amp; Analytics</b></div>Added an AIA tab in Mock Exam Performance, live AIA Readiness gauge alongside ACCA AA, and isolated AA standard-level recommendations.",
        "<div style='margin-bottom:8px'><b>\u2601\uFE0F Full Cloud Sync</b></div>AIA syllabus progress and seed state sync bidirectionally with Firestore while preserving all existing ACCA AA records and schedule entries."
    ];

    try {
        const res = await fetch('./version.json?t=' + Date.now());
        if (res.ok) {
            const data = await res.json();
            if (data.title) title = data.title;
            if (data.description) description = data.description;
            if (Array.isArray(data.features) && data.features.length > 0) features = data.features;
        }
    } catch (e) {
        // Fallback to local variables
    }

    const titleEl = document.getElementById('whatsNewModalTitle');
    if (titleEl) titleEl.textContent = '\uD83D\uDE80 ' + title;

    const contentDiv = document.getElementById('whatsNewModalContent');
    if(contentDiv) {
        let html = '';
        if (description) {
            html += '<p style="margin-bottom: 20px; color: var(--text-muted); font-size: 0.95rem; line-height: 1.5;">' + description + '</p>';
        }
        html += '<ul style="list-style-type: none; padding-left: 0; display: grid; gap: 12px;">';
        html += features.map(f => '<li style="background: var(--glass-bg); padding: 14px 18px; border-radius: 12px; border: 1px solid var(--glass-border); line-height: 1.55;">' + f + '</li>').join('');
        html += '</ul>';
        contentDiv.innerHTML = html;
        const modal = document.getElementById('whatsNewModal');
        if (modal) modal.classList.add('active');
    }
};
function saveData(key) {
    if (key === 'subjects' || key === 'all') { Storage.set(STORAGE_KEYS.SUBJECTS, AppState.subjects); invalidateSubjectCache(); }
    if (key === 'attendance' || key === 'all') Storage.set(STORAGE_KEYS.ATTENDANCE, AppState.attendance);
        if (key === 'sessions' || key === 'all') {
        Storage.set(STORAGE_KEYS.SESSIONS, AppState.sessions);
        markAnalyticsDirty();
        rebuildAnalyticsCache(true);
    }
    if (key === 'goals' || key === 'all') Storage.set(STORAGE_KEYS.GOALS, AppState.goals);
    if (key === 'accaTopics' || key === 'all') Storage.set(STORAGE_KEYS.ACCA_TOPICS, AppState.accaTopics);
    if (key === 'aiaTopics' || key === 'all') Storage.set(STORAGE_KEYS.AIA_TOPICS, AppState.aiaTopics);
    if (key === 'mocks' || key === 'all') Storage.set(STORAGE_KEYS.MOCKS, AppState.mockTests);
    if (key === 'practice' || key === 'all') Storage.set(STORAGE_KEYS.PRACTICE, AppState.questionPractice);
    if (key === 'csebSyllabus' || key === 'all') Storage.set(STORAGE_KEYS.CSEB_SYLLABUS, AppState.csebSyllabus);
    if (key === 'notifications' || key === 'all') Storage.set(STORAGE_KEYS.NOTIFICATIONS, AppState.notifications);
    if (key === 'schedule' || key === 'all') Storage.set(STORAGE_KEYS.SCHEDULE, AppState.schedule);
    if (key === 'achievements' || key === 'all') Storage.set(STORAGE_KEYS.ACHIEVEMENTS, AppState.achievements);
    if (key === 'workout' || key === 'all') Storage.set(STORAGE_KEYS.WORKOUT, AppState.workoutQuestions);
    if (key === 'workoutStats' || key === 'all') Storage.set('cseb_workout_stats', AppState.workoutStats);
    if (key === 'upcomingMocks' || key === 'all') Storage.set(STORAGE_KEYS.UPCOMING_MOCKS, AppState.upcomingMocks);
    if (key === 'system' || key === 'all') Storage.set(STORAGE_KEYS.SYSTEM_STATE, {
        currentVersion: AppState.currentVersion,
        availableUpdate: AppState.availableUpdate,
        dataVersion: AppState.dataVersion,
        aaFreshPurged: !!AppState.aaFreshPurged,
        aaScheduleSeeded: !!AppState.aaScheduleSeeded,
        aiaSeeded: !!AppState.aiaSeeded
    });

    if (key === 'sessions' || key === 'mocks' || key === 'all') {
        setTimeout(checkAchievements, 100);
    }

    if (typeof window.triggerCloudSync === 'function') {
        window.triggerCloudSync();
    }
}

function checkAchievements() {
    const hasAchievement = (id) => AppState.achievements.some(a => a.id === id);
    const unlock = (id, title, desc, icon) => {
        if (!hasAchievement(id)) {
            AppState.achievements.push({ id, title, desc, icon, dateUnlocked: new Date().toISOString() });
            saveData('achievements');
            addNotification('🏆 Achievement Unlocked!', `${title}: ${desc}`, 'success');
            updateAchievementsBanners();
        }
    };

    // 1. The 100-Hour Club
    let totalMinutes = AppState.sessions.filter(s => !isHiddenSession(s)).reduce((acc, s) => {
        if(s.durationMinutes !== undefined) return acc + s.durationMinutes;
        if(s.duration) return acc + Math.floor(s.duration / 60);
        return acc;
    }, 0);
    if (totalMinutes >= 6000) {
        unlock('100_hours', 'The 100-Hour Club', 'You have logged over 100 hours of study time.', '💯');
    }

    // 2. Flawless Week
    const streaks = calculateStreaks();
    if (streaks.current >= 7) {
        unlock('flawless_week', 'Flawless Week', 'You hit your daily goal 7 days in a row.', '🔥');
    }

    // 3. Mock Master (Single Subject)
    const mocksBySubj = {};
    AppState.mockTests.filter(m => !isHiddenMock(m)).forEach(m => {
        if (!m.subjectId) return;
        if (!mocksBySubj[m.subjectId]) mocksBySubj[m.subjectId] = [];
        mocksBySubj[m.subjectId].push(m);
    });
    
    Object.keys(mocksBySubj).forEach(subjId => {
        const mocks = mocksBySubj[subjId].sort((a,b) => new Date(a.date) - new Date(b.date));
        if (mocks.length >= 3) {
            const last3 = mocks.slice(-3);
            const allAbove85 = last3.every(m => m.maxScore > 0 && (m.score / m.maxScore) >= 0.85);
            if (allAbove85) {
                const subj = getSubjectById(subjId);
                const subjName = subj ? subj.name : 'a subject';
                unlock(`mock_master_${subjId}`, 'Mock Master', `Scored 85%+ on 3 consecutive mocks in ${subjName}.`, '🎓');
            }
        }
    });
}

function updateAchievementsBanners() {
    const bannerOverview = document.getElementById('achievementsBannerOverview');
    const bannerProfile = document.getElementById('achievementsBannerProfile');
    
    const now = new Date();
    const recent = AppState.achievements.filter(a => {
        const diff = now - new Date(a.dateUnlocked);
        return diff < 24 * 60 * 60 * 1000;
    });

    const renderHtml = (items, showDate = false) => {
        if (items.length === 0) return '';
        let html = '<div style="display:flex; flex-direction:column; gap:10px; margin-bottom: 25px;">';
        items.forEach(a => {
            const dateStr = showDate ? `<div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 5px;">Unlocked: ${new Date(a.dateUnlocked).toLocaleDateString()}</div>` : '';
            html += `
                <div style="background: linear-gradient(135deg, rgba(255,215,0,0.1) 0%, rgba(255,215,0,0.05) 100%); border: 1px solid var(--neon-gold); border-radius: 12px; padding: 15px; display:flex; align-items:center; gap:15px; box-shadow: 0 0 15px rgba(255,215,0,0.1); text-align: left;">
                    <div style="font-size: 2.5rem; filter: drop-shadow(0 0 5px rgba(255,215,0,0.5));">${escapeHtml(a.icon)}</div>
                    <div style="flex: 1;">
                        <div style="color: var(--neon-gold); font-weight: 700; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 3px;">Achievement Unlocked</div>
                        <div style="font-size: 1.1rem; font-weight: 600; color: var(--text-main); margin-bottom: 2px;">${escapeHtml(a.title)}</div>
                        <div style="font-size: 0.85rem; color: var(--text-muted);">${escapeHtml(a.desc)}</div>
                        ${dateStr}
                    </div>
                </div>
            `;
        });
        html += '</div>';
        return html;
    };

    if(bannerOverview) {
        if (recent.length > 0) bannerOverview.innerHTML = renderHtml(recent);
        else bannerOverview.innerHTML = '';
    }
    
    if(bannerProfile) {
        if (AppState.achievements.length > 0) {
            const allSorted = [...AppState.achievements].sort((a,b) => new Date(b.dateUnlocked) - new Date(a.dateUnlocked));
            bannerProfile.innerHTML = renderHtml(allSorted, true);
        } else {
            bannerProfile.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">No achievements unlocked yet. Keep studying!</p>';
        }
    }
}

// ==========================================
// NAVIGATION
// ==========================================
// Lazy loading Chart.js — with race-condition guard
let _chartJsLoadPromise = null;
function loadChartJS() {
    if (window.Chart) return Promise.resolve();
    if (_chartJsLoadPromise) return _chartJsLoadPromise;
    _chartJsLoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/chart.js';
        script.onload = resolve;
        script.onerror = (e) => { _chartJsLoadPromise = null; reject(e); };
        document.head.appendChild(script);
    });
    return _chartJsLoadPromise;
}

window.navigateTo = function(targetId, context = null) {
    if (context) {
        sessionStorage.setItem('navigationContext', JSON.stringify(context));
    } else {
        sessionStorage.removeItem('navigationContext');
    }
    const navItem = document.querySelector(`.nav-item[data-target="${targetId}"]`);
    if (navItem) navItem.click();
};

function initNavigation() {
    const navItems = document.querySelectorAll('.nav-item');
    const sections = document.querySelectorAll('.view-section');

    navItems.forEach(item => {
        item.addEventListener('click', () => {
            const targetId = item.getAttribute('data-target');
            
            navItems.forEach(nav => nav.classList.remove('active'));
            item.classList.add('active');

            // Redirect view-analyzer to view-analytics (analyzer is now embedded there)
            const resolvedTarget = targetId === 'view-analyzer' ? 'view-analytics' : targetId;

            sections.forEach(sec => sec.classList.remove('active'));
            const targetEl = document.getElementById(resolvedTarget);
            if (targetEl) targetEl.classList.add('active');
            
            // Give focus to scroll area for keyboard navigation
            const mainContent = document.getElementById('mainContentArea');
            if (mainContent) mainContent.focus();

            // Re-render views on switch
            if (targetId === 'view-overview') debouncedRenderOverview();
            if (targetId === 'view-analytics' || targetId === 'view-analyzer') {
                const overlay = document.getElementById('loadingOverlay');
                if (overlay) overlay.classList.add('active');
                const hideOverlay = () => { if (overlay) overlay.classList.remove('active'); };

                loadChartJS()
                    .catch(err => console.warn('Chart.js failed to load — showing analytics without charts:', err))
                    .finally(() => {
                        requestAnimationFrame(() => {
                            try {
                                renderAnalytics();
                            } catch (e) {
                                console.error('renderAnalytics error:', e);
                            } finally {
                                hideOverlay();
                            }
                        });
                    });
            }
            if (targetId === 'view-attendance') debouncedRenderAttendance();
            if (targetId === 'view-workout') renderWorkoutBank();
            if (targetId === 'view-schedule') {
                const todayTab = document.getElementById('tabScheduleToday');
                if(todayTab) todayTab.click();
            }
            if (targetId === 'view-mocks') {
                renderUpcomingMocksInMocks();
            }
            if (targetId === 'view-subjects') {
                window.backToCourses();
            }
            if (targetId === 'view-focus') {
                try {
                    const ctxStr = sessionStorage.getItem('navigationContext');
                    if (ctxStr) {
                        const ctx = JSON.parse(ctxStr);
                        if (ctx.subjectId) {
                            window._focusContextSubjectId = ctx.subjectId;
                            
                            let display = document.getElementById('focusContextDisplay');
                            if (!display) {
                                display = document.createElement('div');
                                display.id = 'focusContextDisplay';
                                display.style.cssText = 'color: var(--neon-blue); font-weight: bold; margin-bottom: 15px; font-size: 0.9rem; text-transform: uppercase; letter-spacing: 1px;';
                                const container = document.querySelector('.session-setup');
                                if (container) container.insertBefore(display, container.firstChild);
                            }
                            const subj = getSubjectById(ctx.subjectId);
                            display.textContent = subj ? `Focusing on: ${subj.name}` : '';
                            display.style.display = 'block';
                        }
                        sessionStorage.removeItem('navigationContext');
                    }
                } catch(e) {}
            }
        });
    });
}

// ==========================================
// SUBJECTS MANAGEMENT
// ==========================================
function initSubjects() {
    renderSubjects();
    
    document.getElementById('openSubjectModalBtn').addEventListener('click', () => {
        document.getElementById('subjectModalTitle').textContent = 'Add Subject';
        document.getElementById('subjectIdInput').value = '';
        document.getElementById('subjectNameInput').value = '';
        document.getElementById('subjectCourseInput').value = currentViewCourse || 'ACCA';
        document.getElementById('subjectColorInput').value = '#2997FF';
        document.getElementById('subjectPriorityInput').value = 'Medium';
        document.getElementById('subjectTargetInput').value = '5';
        document.getElementById('subjectModal').classList.add('active');
    });

    document.getElementById('closeSubjectModalBtn').addEventListener('click', () => {
        document.getElementById('subjectModal').classList.remove('active');
    });

    document.getElementById('saveSubjectBtn').addEventListener('click', () => {
        const id = document.getElementById('subjectIdInput').value;
        const name = (document.getElementById('subjectNameInput').value || '').trim();
        const course = document.getElementById('subjectCourseInput').value;
        const color = document.getElementById('subjectColorInput').value;
        const priority = document.getElementById('subjectPriorityInput').value;
        const rawTarget = parseFloat(document.getElementById('subjectTargetInput').value);
        const target = (isNaN(rawTarget) || !isFinite(rawTarget) || rawTarget < 0) ? 0 : rawTarget;

        if (!name) return alert("Subject name required!");

        if (id) {
            const s = getSubjectById(id);
            if (s) {
                s.name = name;
                s.course = course;
                s.color = color;
                s.priority = priority;
                s.targetHours = target;
            }
            addNotification('Subject Updated', `Subject "${name}" has been updated.`, 'success');
        } else {
            AppState.subjects.push({ id: generateId(), name, course, color, priority, targetHours: target, totalHours: 0 });
            addNotification('Subject Added', `New subject "${name}" added to ${course}.`, 'success');
        }

        saveData('subjects');
        renderSubjects();
        document.getElementById('subjectModal').classList.remove('active');
    });
}

let currentViewCourse = 'ACCA';

function renderCourseSelectionStats() {
    const updateCard = (course, elId, syllabusObj) => {
        const el = document.getElementById(elId);
        if (!el) return;
        const count = (AppState.subjects || []).filter(s => s && !isHiddenSubject(s) && (s.course || 'ACCA') === course).length;
        const topics = Object.values(syllabusObj || {}).flat().filter(Boolean);
        const done = topics.filter(t => t.completed).length;
        const pct = topics.length > 0 ? Math.round((done / topics.length) * 100) : 0;
        el.textContent = `${count} subject${count === 1 ? '' : 's'} \u00B7 ${pct}% syllabus (${done}/${topics.length})`;
    };
    updateCard('ACCA', 'courseCardAccaMeta', AppState.accaTopics);
    updateCard('AIA', 'courseCardAiaMeta', AppState.aiaTopics);
}

window.selectCourseView = function(course) {
    currentViewCourse = course || 'ACCA';
    const cView = document.getElementById('courseSelectionView');
    if (cView) cView.style.display = 'none';
    const sView = document.getElementById('subjectsListView');
    if (sView) sView.style.display = 'block';
    const openBtn = document.getElementById('openSubjectModalBtn');
    if (openBtn) openBtn.style.display = 'inline-block';
    const titleEl = document.getElementById('currentCourseTitle');
    const labels = { ACCA: 'ACCA Subjects', AIA: 'Advanced AI for Accountants' };
    if (titleEl) titleEl.textContent = labels[currentViewCourse] || (currentViewCourse + ' Subjects');
    renderSubjects();
};

window.backToCourses = function() {
    const cView = document.getElementById('courseSelectionView');
    if (cView) cView.style.display = 'block';
    const sView = document.getElementById('subjectsListView');
    if (sView) sView.style.display = 'none';
    const openBtn = document.getElementById('openSubjectModalBtn');
    if (openBtn) openBtn.style.display = 'inline-block';
    renderCourseSelectionStats();
};

function renderSubjects() {
    const grid = document.getElementById('courseSubjectsGrid');
    if (!grid) return;
    
    grid.innerHTML = '';
    
    // Use analyticsCache to avoid re-iterating all sessions
    if (!appCache.analytics) rebuildAnalyticsCache();
    const subjectTotals = appCache.analytics.data.subjTotals || {};

    renderCourseSelectionStats();
    const filteredSubjects = AppState.subjects.filter(s => s && !isHiddenSubject(s) && (s.course || 'ACCA') === currentViewCourse);

    filteredSubjects.forEach(subj => {
        const totalHours = ((subjectTotals[subj.id] || 0) / 3600);
        
        const card = document.createElement('div');
        card.className = 'subject-card';
        card.style.setProperty('--sub-color', subj.color);
        card.style.cursor = 'pointer';
        card.onclick = () => window.openSyllabusModal(subj.id);
        
        let html = `
            <div class="subject-meta">
                <span class="priority-tag priority-${subj.priority}">${subj.priority} Priority</span>
            </div>
            <div class="subject-title"></div>
            <div style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 15px;">
                ${subj.targetHours > 0 ? `<div style="margin-bottom:4px;">Target: ${subj.targetHours}h / week</div>` : ''}
                <div>Total Studied: ${totalHours.toFixed(1)}h</div>
            </div>
        `;
        
        let syllabusTopics = null;
        let syllabusType = null;
        const subjCourse = subj.course || 'ACCA';
        const cleanName = subj.name.replace(/\(cseb\)|\(acca\)/gi, '').trim().toLowerCase();
        
        if (subjCourse === 'CSEB' && AppState.csebSyllabus) {
            const key = Object.keys(AppState.csebSyllabus).find(k => {
                const cleanK = k.toLowerCase();
                return cleanName === cleanK || cleanName.includes(cleanK) || cleanK.includes(cleanName);
            });
            if (key) {
                syllabusTopics = AppState.csebSyllabus[key];
                syllabusType = 'csebSyllabus';
            }
        } else if (subjCourse === 'ACCA' && AppState.accaTopics) {
            // New logic: Flatten categories to count overall
            syllabusTopics = [].concat(...Object.values(AppState.accaTopics));
            syllabusType = 'accaTopics';
        } else if (subjCourse === 'AIA' && AppState.aiaTopics) {
            syllabusTopics = [].concat(...Object.values(AppState.aiaTopics));
            syllabusType = 'aiaTopics';
        }
        
        if (syllabusTopics && syllabusTopics.length > 0) {
            let completed = 0;
            syllabusTopics.forEach(t => { if(t.completed) completed++; });
            const pct = Math.round((completed / syllabusTopics.length) * 100);
            const accentColor = subjCourse === 'AIA' ? 'var(--neon-green)' : 'var(--neon-blue)';
            const fillClass = subjCourse === 'AIA' ? 'fill-green' : 'fill-blue';
            
            html += `
                <div style="margin-bottom: 15px; border-top: 1px solid rgba(255,255,255,0.05); padding-top: 15px;">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
                        <span style="font-size: 0.85rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;">Syllabus</span>
                        <span style="font-size: 0.85rem; color: ${accentColor}; font-weight: 600;">${pct}%</span>
                    </div>
                    <div class="progress-bar-bg" style="height: 6px; margin-bottom: 5px;">
                        <div class="progress-bar-fill ${fillClass}" style="width: ${pct}%"></div>
                    </div>
                    <div style="font-size: 0.75rem; color: var(--text-muted); text-align: right;">Click to view topics</div>
                </div>
            `;
        }
        
        html += `
            <div class="subject-actions" style="margin-top: auto; padding-top: 15px; display:flex; gap:5px; flex-wrap:wrap; justify-content:center;">
                <button class="btn btn-outline" onclick="event.stopPropagation(); navigateTo('view-analytics')" style="padding: 6px 12px; font-size:0.8rem; border-color:var(--neon-purple); color:var(--neon-purple); flex:1; min-width: 100%;">View Analytics</button>
                <button class="btn btn-outline" onclick="event.stopPropagation(); editSubject('${subj.id}')" style="padding: 6px 12px; font-size:0.8rem; flex:1;">Edit</button>
                <button class="btn btn-outline" onclick="event.stopPropagation(); deleteSubject('${subj.id}')" style="padding: 6px 12px; font-size:0.8rem; color:var(--neon-red); border-color:var(--neon-red); flex:1;">Delete</button>
            </div>
        `;
        
        card.innerHTML = html;
        card.querySelector('.subject-title').textContent = subj.name;
        grid.appendChild(card);
    });
}

window.openSyllabusModal = (subjId) => {
    const subj = getSubjectById(subjId);
    if (!subj) return;
    
    let syllabusTopics = null;
    let syllabusType = null;
    const currentViewCourse = subj.course || 'ACCA';
    const cleanName = subj.name.replace(/\(cseb\)|\(acca\)/gi, '').trim().toLowerCase();
    
    if (currentViewCourse === 'CSEB' && AppState.csebSyllabus) {
        const key = Object.keys(AppState.csebSyllabus).find(k => {
            const cleanK = k.toLowerCase();
            return cleanName === cleanK || cleanName.includes(cleanK) || cleanK.includes(cleanName);
        });
        if (key) {
            syllabusTopics = AppState.csebSyllabus[key];
            syllabusType = 'csebSyllabus';
        }
    } else if (currentViewCourse === 'ACCA' && AppState.accaTopics) {
        syllabusTopics = [].concat(...Object.values(AppState.accaTopics));
        syllabusType = 'accaTopics';
    } else if (currentViewCourse === 'AIA' && AppState.aiaTopics) {
        syllabusTopics = [].concat(...Object.values(AppState.aiaTopics));
        syllabusType = 'aiaTopics';
    }
    
    if (!syllabusTopics || syllabusTopics.length === 0) {
        alert("No predefined syllabus topics found for '" + subj.name + "'. Make sure the subject name matches the official syllabus name (e.g., 'Banking').");
        return;
    }
    
    document.getElementById('syllabusModalTitle').textContent = subj.name + ' Syllabus';
    
    const list = document.getElementById('syllabusModalList');
    list.innerHTML = '';
    
    let completed = 0;
    syllabusTopics.forEach(t => { if(t.completed) completed++; });
    const pct = Math.round((completed / syllabusTopics.length) * 100);
    
    document.getElementById('syllabusModalPctText').textContent = pct + '%';
    document.getElementById('syllabusModalProgress').style.width = pct + '%';
    
    const appendTopicRow = (topic, keyIdx) => {
        const safeId = subj.id.replace(/[^a-zA-Z0-9]/g, '_');
        const cbId = `modal_cb_${safeId}_${keyIdx}`;
        
        const label = document.createElement('label');
        label.style.display = 'flex';
        label.style.alignItems = 'flex-start';
        label.style.gap = '10px';
        label.style.cursor = 'pointer';
        label.style.padding = '10px 0';
        label.style.borderBottom = '1px solid var(--glass-border)';
        label.style.userSelect = 'none';
        
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.id = cbId;
        cb.checked = topic.completed;
        cb.className = 'custom-checkbox';
        cb.style.marginTop = '2px';
        
        const span = document.createElement('span');
        span.style.fontSize = '0.95rem';
        span.textContent = topic.name;
        if (topic.completed) {
            span.style.textDecoration = 'line-through';
            span.style.color = 'var(--text-muted)';
        } else {
            span.style.color = 'var(--text-main)';
        }
        
        cb.addEventListener('change', (e) => {
            topic.completed = e.target.checked;
            saveData(syllabusType);
            
            let c = 0;
            syllabusTopics.forEach(t => { if(t.completed) c++; });
            const p = Math.round((c / syllabusTopics.length) * 100);
            
            document.getElementById('syllabusModalPctText').textContent = p + '%';
            document.getElementById('syllabusModalProgress').style.width = p + '%';
            
            if (topic.completed) {
                span.style.textDecoration = 'line-through';
                span.style.color = 'var(--text-muted)';
            } else {
                span.style.textDecoration = 'none';
                span.style.color = 'var(--text-main)';
            }
            
            setTimeout(() => {
                renderSubjects();
                debouncedRenderAnalytics();
            }, 10);
        });
        
        label.appendChild(cb);
        label.appendChild(span);
        list.appendChild(label);
    };

    if ((syllabusType === 'accaTopics' && AppState.accaTopics) || (syllabusType === 'aiaTopics' && AppState.aiaTopics)) {
        const grouped = syllabusType === 'aiaTopics' ? AppState.aiaTopics : AppState.accaTopics;
        const accent = syllabusType === 'aiaTopics' ? 'var(--neon-green)' : 'var(--neon-blue)';
        const bg = syllabusType === 'aiaTopics' ? 'rgba(48,209,88,0.12)' : 'rgba(10,132,255,0.1)';
        let rowIdx = 0;
        Object.entries(grouped).forEach(([areaName, areaTopics]) => {
            if (!Array.isArray(areaTopics) || areaTopics.length === 0) return;
            const header = document.createElement('div');
            header.style.cssText = `font-size:0.78rem; font-weight:700; text-transform:uppercase; letter-spacing:0.6px; color:${accent}; margin-top:12px; padding:6px 10px; background:${bg}; border-radius:8px; border-left:3px solid ${accent};`;
            header.textContent = areaName;
            list.appendChild(header);
            areaTopics.forEach(topic => appendTopicRow(topic, rowIdx++));
        });
    } else {
        syllabusTopics.forEach((topic, idx) => appendTopicRow(topic, idx));
    }
    
    document.getElementById('syllabusModal').classList.add('active');
};

window.editSubject = (id) => {
    const subj = getSubjectById(id);
    if (!subj) return;
    document.getElementById('subjectModalTitle').textContent = 'Edit Subject';
    document.getElementById('subjectIdInput').value = subj.id;
    document.getElementById('subjectNameInput').value = subj.name;
    document.getElementById('subjectCourseInput').value = subj.course || 'ACCA';
    document.getElementById('subjectColorInput').value = subj.color;
    document.getElementById('subjectPriorityInput').value = subj.priority;
    document.getElementById('subjectTargetInput').value = subj.targetHours;
    document.getElementById('subjectModal').classList.add('active');
};

window.deleteSubject = (id) => {
    if (confirm("Are you sure you want to delete this subject?")) {
        AppState.subjects = AppState.subjects.filter(s => s.id !== id);
        saveData('subjects');
        renderSubjects();
    }
};

// ==========================================
// OVERVIEW & STREAKS
// ==========================================
function calculateStreaks() {
    if (!_analyticsDirty && _cachedStreaks) {
        return _cachedStreaks;
    }
    // Group sessions by day
    const activeDays = new Set();
    AppState.sessions.forEach(s => {
        if (isHiddenSession(s)) return;
        const raw = s.startTime || s.date;
        if (!raw) return;
        const d = new Date(raw);
        if (isNaN(d.getTime())) return;
        if (d >= CUTOFF_DATE) {
            activeDays.add(TimeUtils.getDateKey(d));
        }
    });

    const sortedDays = Array.from(activeDays).sort((a,b) => new Date(b) - new Date(a));
    
    let currentStreak = 0;
    let bestStreak = 0;
    let tempStreak = 0;
    let lastDate = null;
    
    // Safe local YYYY-MM-DD parsing to avoid UTC offset issues in UTC+ timezones
    const parseLocalDay = (s) => {
        if (!s) return null;
        const [y, m, d] = s.split('-').map(Number);
        return new Date(y, m - 1, d);
    };

    // Sort ascending for best streak calculation
    const ascDays = Array.from(activeDays).sort();
    
    for (let i = 0; i < ascDays.length; i++) {
        const curDate = parseLocalDay(ascDays[i]);
        if (!lastDate) {
            tempStreak = 1;
        } else {
            const diff = Math.round((curDate - lastDate) / (1000*60*60*24));
            if (diff === 1) tempStreak++;
            else if (diff > 1) tempStreak = 1;
        }
        if (tempStreak > bestStreak) bestStreak = tempStreak;
        lastDate = curDate;
    }

    // Current Streak
    const today = new Date();
    const todayStr = TimeUtils.getDateKey(today);
    const yesterday = new Date(today); yesterday.setDate(yesterday.getDate()-1);
    const yesterdayStr = TimeUtils.getDateKey(yesterday);

    if (sortedDays[0] === todayStr || sortedDays[0] === yesterdayStr) {
        currentStreak = 1;
        for (let i = 0; i < sortedDays.length - 1; i++) {
            const d1 = parseLocalDay(sortedDays[i]);
            const d2 = parseLocalDay(sortedDays[i+1]);
            if (Math.round((d1 - d2) / (1000*60*60*24)) === 1) currentStreak++;
            else break;
        }
    }

        _cachedStreaks = { current: currentStreak, best: bestStreak, totalActive: activeDays.size };
    return _cachedStreaks;
}

function renderOverview() {
    renderExams();
    
    const now = new Date();
    const hrs = now.getHours();
    let greeting = 'Good Evening';
    if (hrs >= 22 || hrs < 5) greeting = 'Good Night';
    else if (hrs >= 5 && hrs < 12) greeting = 'Good Morning';
    else if (hrs >= 12 && hrs < 18) greeting = 'Good Afternoon';
    
    const fbUser = window.firebaseAuth && window.firebaseAuth.currentUser;
    const name = fbUser && fbUser.displayName ? fbUser.displayName.split(' ')[0] : 'User';
    document.getElementById('greetingTitle').textContent = `${greeting}, ${name}`;
    
    const dateStr = now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
    document.getElementById('currentDateDisplay').textContent = `${dateStr} • ${timeStr}`;

    const streaks = calculateStreaks();
    document.getElementById('studyStreakVal').textContent = streaks.current;
    document.getElementById('bestStudyStreakVal').textContent = `Best: ${streaks.best} days`;

    if (!appCache.analytics || !appCache.analytics.data) rebuildAnalyticsCache();
    const cache = appCache.analytics.data;
    
    let todaySecs = cache.todaySecs || 0;
    let weekSecs = cache.weekSecs || 0;
    let monthSecs = cache.monthSecs || 0;

    document.getElementById('todayTimeVal').textContent = TimeUtils.formatHours(todaySecs);
    document.getElementById('totalHoursVal').textContent = TimeUtils.formatHours(monthSecs);

    // Goals Progress
    // Daily
    const dGoalSecs = AppState.goals.daily * 3600;
    const dPct = Math.min(100, (todaySecs / dGoalSecs) * 100) || 0;
    document.getElementById('dailyGoalFill').style.width = `${dPct}%`;
    document.getElementById('dailyGoalText').textContent = `${(todaySecs/3600).toFixed(1)} / ${AppState.goals.daily}h`;

    // Weekly
    const wGoalSecs = AppState.goals.weekly * 3600;
    const wPct = Math.min(100, (weekSecs / wGoalSecs) * 100) || 0;
    document.getElementById('weeklyGoalFill').style.width = `${wPct}%`;
    document.getElementById('weeklyGoalText').textContent = `${(weekSecs/3600).toFixed(1)} / ${AppState.goals.weekly}h`;

    // Monthly
    const mGoalSecs = AppState.goals.monthly * 3600;
    const mPct = Math.min(100, (monthSecs / mGoalSecs) * 100) || 0;
    document.getElementById('monthlyGoalFill').style.width = `${mPct}%`;
    document.getElementById('monthlyGoalText').textContent = `${(monthSecs/3600).toFixed(1)} / ${AppState.goals.monthly}h`;

    // Recent Logs
    const tbody = document.getElementById('recentLogsTableBody');
    if (tbody) {
        tbody.innerHTML = '';
        const recent = [...AppState.sessions].filter(s => !isHiddenSession(s)).sort((a,b) => new Date(b.startTime) - new Date(a.startTime)).slice(0, 5);
        
        const todayStr = TimeUtils.getDateKey(new Date());
        const now = new Date();
        const nowTimeStr = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
        
        if (recent.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px;">No recent sessions</td></tr>';
        } else {
            // Build all rows as a single string
            let rowsHtml = '';
            
            // 2. Regular Recent Sessions
            recent.forEach(log => {
                const subj = getSubjectById(log.subjectId);
                const subjName = escapeHtml(subj ? subj.name : 'Uncategorized');
                const color = subj ? subj.color : '#aaa';
                const startObj = parseLocalDate(log.startTime || log.date);
                const timeStr = startObj ? startObj.toLocaleString('en-US', {month:'short', day:'numeric', hour:'numeric', minute:'2-digit', hour12:true}) : '-';
                const rawDur = log.duration || (log.durationMinutes ? log.durationMinutes * 60 : ((new Date(log.endTime) - new Date(log.startTime)) / 1000));
                const durStr = TimeUtils.formatHours(isFinite(rawDur) && rawDur > 0 ? rawDur : 0);
                const noteOrTopic = escapeHtml([log.topic, log.notes].filter(Boolean).join(' - ') || '-');
                const focusBadge = log.isFocusMode ? `<span style="background:var(--neon-gold); color:#000; padding:2px 6px; border-radius:4px; font-size:0.7rem; font-weight:700; margin-left:6px;">✨ FOCUS</span>` : '';
                
                rowsHtml += `
                    <tr>
                        <td style="padding:15px 10px;">
                            <div style="display:flex; align-items:center; gap:8px;">
                                <div style="width:10px; height:10px; border-radius:50%; background:${color}"></div>
                                ${subjName} ${focusBadge}
                            </div>
                        </td>
                        <td style="padding:15px 10px;">${timeStr}</td>
                        <td style="padding:15px 10px; color:var(--text-muted); font-size:0.85rem;">${durStr}</td>
                        <td style="padding:15px 10px; color:var(--text-muted); font-size:0.85rem;">${noteOrTopic}</td>
                        <td style="padding:15px 10px; text-align:right; min-width: 100px;">
                            <a href="#" style="color:var(--neon-blue); margin-right:10px; font-size:0.85rem; text-decoration:none;" onclick="event.preventDefault(); editAttendance('${log.id}')">Edit</a>
                            <a href="#" style="color:var(--neon-red); font-size:0.85rem; text-decoration:none;" onclick="event.preventDefault(); deleteAttendance('${log.id}')">Delete</a>
                        </td>
                    </tr>
                `;
            });
            tbody.innerHTML = rowsHtml;
        }
    }
    
    // Render the dashboard widget for schedule
    renderOverviewScheduleWidget();

    // Update achievement banners
    updateAchievementsBanners();
}

// ==========================================
// ATTENDANCE
// ==========================================
let _attendanceViewYear = new Date().getFullYear();
let _attendanceViewMonth = new Date().getMonth();

window.changeAttendanceMonth = function(delta) {
    if (delta === 0) {
        // "Today" button
        const now = new Date();
        _attendanceViewYear = now.getFullYear();
        _attendanceViewMonth = now.getMonth();
    } else {
        _attendanceViewMonth += delta;
        if (_attendanceViewMonth > 11) { _attendanceViewMonth = 0; _attendanceViewYear++; }
        if (_attendanceViewMonth < 0) { _attendanceViewMonth = 11; _attendanceViewYear--; }
    }
    renderAttendance();
};

function renderAttendance() {
    const grid = document.getElementById('attendanceCalendarGrid');
    if (!grid) return;

    const now = new Date();
    const year = _attendanceViewYear;
    const month = _attendanceViewMonth;
    
    const viewDate = new Date(year, month, 1);
    document.getElementById('attendanceMonthTitle').textContent = viewDate.toLocaleString('default', { month: 'long', year: 'numeric' });
    
    grid.innerHTML = '';
    const frag = document.createDocumentFragment();
    
    const days = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
    days.forEach(d => {
        const dEl = document.createElement('div');
        dEl.className = 'day-name';
        dEl.textContent = d;
        frag.appendChild(dEl);
    });

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    for (let i = 0; i < firstDay; i++) {
        frag.appendChild(document.createElement('div'));
    }

    let presentDays = 0;
    let absentDays = 0;
    let totalMarked = 0;
    const todayKey = TimeUtils.getDateKey(now);
    const isCurrentMonth = (year === now.getFullYear() && month === now.getMonth());

    for (let day = 1; day <= daysInMonth; day++) {
        const dateKey = `${year}-${String(month+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
        const status = AppState.attendance[dateKey];
        
        if (status) totalMarked++;
        if (status === 'present') presentDays++;
        if (status === 'absent') absentDays++;

        const cell = document.createElement('div');
        cell.className = 'day-cell';
        if (status) cell.classList.add(`status-${status}`);
        if (isCurrentMonth && day === now.getDate()) {
            cell.style.border = '2px solid white';
            cell.classList.add('selected');
        } else if (!isCurrentMonth && day === 1) {
            cell.classList.add('selected');
        }
        
        cell.innerHTML = `<div class="day-num">${day}</div>`;
        cell.addEventListener('click', () => {
            document.querySelectorAll('.day-cell').forEach(c => c.classList.remove('selected'));
            cell.classList.add('selected');
            renderDayReport(dateKey);
        });

        frag.appendChild(cell);
    }
    
    grid.appendChild(frag);

    // Streak Calculation (DST-safe with Math.round)
    let attStreak = 0;
    const sortedDates = Object.keys(AppState.attendance)
        .filter(k => AppState.attendance[k] === 'present')
        .sort((a,b) => new Date(b) - new Date(a));
    
    if (sortedDates.length > 0) {
        const todayStr = TimeUtils.getDateKey(now);
        const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1);
        const yestStr = TimeUtils.getDateKey(yesterday);
        
        if (sortedDates[0] === todayStr || sortedDates[0] === yestStr) {
            attStreak = 1;
            for(let i=0; i<sortedDates.length-1; i++){
                const [y1, m1, d1] = sortedDates[i].split('-').map(Number);
                const [y2, m2, d2] = sortedDates[i+1].split('-').map(Number);
                const date1 = new Date(y1, m1 - 1, d1);
                const date2 = new Date(y2, m2 - 1, d2);
                if (Math.round((date1 - date2) / (1000*60*60*24)) === 1) attStreak++;
                else break;
            }
        }
    }

    document.getElementById('attendanceStreakVal').textContent = attStreak;
    const pct = totalMarked > 0 ? Math.round((presentDays / totalMarked) * 100) : 0;
    document.getElementById('attendancePercentVal').textContent = `${pct}%`;
    
    // Extra stat cards
    const presentEl = document.getElementById('attendancePresentVal');
    if (presentEl) presentEl.textContent = presentDays;
    const absentEl = document.getElementById('attendanceAbsentVal');
    if (absentEl) absentEl.textContent = absentDays;
    
    // Calculate study hours for the viewed month
    const monthKey = `${year}-${String(month+1).padStart(2,'0')}`;
    let monthStudySecs = 0;
    AppState.sessions.forEach(s => {
        if (isHiddenSession(s)) return;
        const rawDate = s.startTime || s.date;
        if (!rawDate) return;
        const dk = TimeUtils.getDateKey(new Date(rawDate));
        if (dk.startsWith(monthKey)) {
            const _dur = s.duration || (s.durationMinutes ? s.durationMinutes * 60 : (s.endTime && s.startTime ? (new Date(s.endTime) - new Date(s.startTime)) / 1000 : 0));
            monthStudySecs += (isFinite(_dur) && _dur > 0) ? _dur : 0;
        }
    });
    const studyHoursEl = document.getElementById('attendanceStudyHoursVal');
    if (studyHoursEl) {
        const h = Math.floor(monthStudySecs / 3600);
        const m = Math.floor((monthStudySecs % 3600) / 60);
        studyHoursEl.textContent = m > 0 ? `${h}h ${m}m` : `${h}h`;
    }
    
    // Default to showing today's report (or first of viewed month)
    try {
        if (isCurrentMonth) {
            renderDayReport(todayKey);
        } else {
            renderDayReport(`${year}-${String(month+1).padStart(2,'0')}-01`);
        }
    } catch(e) {
        console.warn('renderDayReport error in renderAttendance:', e);
    }
}

function renderExams() {
    const container = document.getElementById('examWidgetsContainer');
    if (!container) return;
    container.innerHTML = '';

    const today = new Date();
    today.setHours(0,0,0,0);

    // Render hardcoded milestone exams
    EXAMS.forEach(exam => {
        if (!exam.date) return;
        const card = document.createElement('div');
        card.className = 'exam-card';

        const examDate = new Date(exam.date);
        const diffTime = examDate.getTime() - today.getTime();
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        let daysText = diffDays > 0 ? `${diffDays} days left` : diffDays === 0 ? 'Today!' : 'Passed';
        let daysColor = diffDays > 14 ? '#30D158' : diffDays > 7 ? '#FFD60A' : diffDays >= 0 ? '#FF453A' : '#6E6E73';

        const formattedDate = examDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

        card.innerHTML = `
            <div class="exam-meta">${exam.category}</div>
            <div class="exam-date">${formattedDate}</div>
            <div class="exam-title">${exam.title}${exam.subtext ? `<br><span style="font-size:0.8rem; color:#6E6E73;">${exam.subtext}</span>` : ''}</div>
            <div class="exam-days" style="color: ${daysColor}">${daysText}</div>
        `;
        container.appendChild(card);
    });



    // Render upcoming scheduled mock exams from AppState
    const sortedUpcoming = [...(AppState.upcomingMocks || [])].filter(m => !isHiddenMock(m)).sort((a, b) => new Date(a.date) - new Date(b.date));
    sortedUpcoming.forEach(mock => {
        if (!mock.date) return;
        const examDate = parseLocalDate(mock.date);
        if (!examDate) return;
        examDate.setHours(0,0,0,0);
        const diffTime = examDate.getTime() - today.getTime();
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        // Hide cards older than 7 days
        if (diffDays < -7) return;

        const card = document.createElement('div');
        card.className = 'exam-card';
        card.style.borderColor = 'rgba(255, 159, 10, 0.35)';

        const formattedDate = examDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
        let daysText, daysColor;

        if (diffDays > 0) {
            daysText = `${diffDays} days left`;
            daysColor = diffDays > 14 ? '#30D158' : diffDays > 7 ? '#FFD60A' : '#FF453A';
        } else if (diffDays === 0) {
            daysText = 'Today! \uD83D\uDD25';
            daysColor = '#FF9F0A';
        } else {
            daysText = `${Math.abs(diffDays)} days ago`;
            daysColor = '#6E6E73';
        }

        const mockIdSafe = escapeHtml(mock.id);
        card.innerHTML = `
            <div class="exam-meta" style="color:#FF9F0A;">${escapeHtml(mock.course)} \xB7 MOCK EXAM</div>
            <div class="exam-date">${formattedDate}</div>
            <div class="exam-title" style="word-break: break-word;">${escapeHtml(mock.name)}${mock.syllabusArea ? `<br><span style="font-size:0.8rem; color:#6E6E73;">${escapeHtml(mock.syllabusArea)}</span>` : ''}</div>
            <div class="exam-days" style="color: ${daysColor}">${daysText}</div>
            ${diffDays <= 0 ? `<button onclick="logResultForUpcomingMock('${mockIdSafe}')" style="margin-top:10px; width:100%; padding:8px; background:var(--neon-blue); color:#fff; border:none; border-radius:10px; cursor:pointer; font-weight:700; font-size:0.85rem; touch-action:manipulation;">Log Result \u2192</button>` : ''}
        `;

        container.appendChild(card);
    });
}


function renderDayReport(dateKey) {
  try {
    // Fix: parse dateKey manually to avoid UTC midnight offset bug
    const [dy, dm, dd] = dateKey.split('-').map(Number);
    const d = new Date(dy, dm - 1, dd);
    const title = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    document.getElementById('dayReportTitle').textContent = title;
    
    const btn = document.getElementById('openLogModalFromReportBtn');
    btn.style.display = 'block';
    btn.onclick = () => openLogSessionModal(dateKey);

    const daySessions = AppState.sessions.filter(s => {
        if (isHiddenSession(s)) return false;
        const rawDate = s.startTime || s.date;
        if (!rawDate) return false;
        return TimeUtils.getDateKey(new Date(rawDate)) === dateKey;
    });
    const content = document.getElementById('dayReportContent');
    const totalDiv = document.getElementById('dayReportTotal');
    
    const currentStatus = AppState.attendance[dateKey] || 'none';
    let statusText = '';
    if (currentStatus === 'absent') statusText = '<span style="color:var(--neon-red); margin-left:10px; font-size:0.9rem;">(Marked Absent)</span>';
    if (currentStatus === 'leave') statusText = '<span style="color:var(--neon-yellow); margin-left:10px; font-size:0.9rem;">(Marked Leave)</span>';

    const statusControls = `
        <div style="margin-bottom:15px; display:flex; gap:10px;">
            <button class="btn btn-outline" style="padding:4px 8px; font-size:0.8rem; flex:1;" onclick="setAttendanceStatus('${dateKey}', 'absent')">Mark Absent</button>
            <button class="btn btn-outline" style="padding:4px 8px; font-size:0.8rem; flex:1;" onclick="setAttendanceStatus('${dateKey}', 'leave')">Mark Leave</button>
            <button class="btn btn-outline" style="padding:4px 8px; font-size:0.8rem; flex:1;" onclick="setAttendanceStatus('${dateKey}', 'none')">Clear Status</button>
        </div>
    `;
    
    // Add Pending Scheduled Items for this day
    const now = new Date();
    const todayKey = TimeUtils.getDateKey(now);
    const nowTimeStr = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    
    const pendingSchedule = (AppState.schedule || []).filter(s => s.date === dateKey && s.status === 'pending' && !isHiddenScheduleItem(s));
    let pendingHtml = '';
    
    const formatTimeStr = (t) => {
        if (!t) return '';
        let [h, m] = t.split(':').map(Number);
        let ampm = h >= 12 ? 'PM' : 'AM';
        h = h % 12 || 12;
        return `${h}:${m.toString().padStart(2,'0')} ${ampm}`;
    };
    
    pendingSchedule.forEach(item => {

        const isExamRegItem = item.type === 'exam_register';
        const subj = isExamRegItem ? null : (getSubjectById(item.subjectId) || null);
        const subjName = isExamRegItem ? escapeHtml(item.title || 'Exam Registration') : (subj ? escapeHtml(subj.name) : 'Unknown Subject');
        const typeLabel = isExamRegItem ? 'EXAM REG' : 'SCHEDULED';
        const typeLabelColor = isExamRegItem ? 'var(--neon-green)' : 'var(--neon-blue)';
        const borderColor = isExamRegItem ? 'var(--neon-green)' : 'var(--neon-blue)';
        const bgColor = isExamRegItem ? 'rgba(48,209,88,0.05)' : 'rgba(10,132,255,0.05)';
        const timeStr = isExamRegItem ? (item.course || '') : (item.isCatchup ? 'Catchup Day' : `${formatTimeStr(item.startTime)} - ${formatTimeStr(item.endTime)}`);
        const noteOrTopic = isExamRegItem
            ? [item.notifNo ? `Notif: ${escapeHtml(item.notifNo)}` : '', item.regNo ? `Reg: ${escapeHtml(item.regNo)}` : ''].filter(Boolean).join(' | ') || escapeHtml(item.notes || '')
            : escapeHtml(((item.title && item.topic && item.title.toLowerCase().includes(item.topic.toLowerCase())) ? item.title : [item.topic, item.title].filter(Boolean).join(' - ')) || '-');
        const isTodayItem = dateKey === todayKey;
        
        pendingHtml += `
            <div class="report-session-item" style="border-left: 4px solid ${borderColor}; background: ${bgColor}; margin-bottom: 15px;">
                <div class="report-session-header" style="margin-bottom: 5px;">
                    <div>
                        <span style="font-weight:600;">${subjName}</span>
                        <span style="background:var(--glass-bg); color:${typeLabelColor}; padding:2px 6px; border-radius:4px; font-size:0.7rem; font-weight:700; margin-left:6px; border:1px solid ${typeLabelColor};">${typeLabel}</span>
                    </div>
                    <div style="color: ${typeLabelColor}; font-size: 0.9rem;">${timeStr}</div>
                </div>
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <div style="font-size:0.85rem; color:var(--text-muted);">${noteOrTopic}</div>
                    <div style="display:flex; gap: 5px;">
                        ${!isExamRegItem ? `<button style="background:rgba(48,209,88,0.15); color:var(--neon-green); border:none; border-radius:6px; padding:6px 10px; cursor:pointer; font-size:0.8rem; font-weight:600;" onclick="completeScheduleItem('${item.id}')">&#10003; Log</button>` : ''}
                        ${isTodayItem ? `<button style="background:rgba(255,159,10,0.15); color:var(--neon-gold); border:none; border-radius:6px; padding:6px 8px; cursor:pointer; font-size:0.8rem; font-weight:600;" onclick="moveScheduleItemToTomorrow('${item.id}')">&#8594; Tomorrow</button>` : ''}
                        <button style="background:rgba(255,69,58,0.15); color:var(--neon-red); border:none; border-radius:6px; padding:6px 10px; cursor:pointer; font-size:0.8rem; font-weight:600;" onclick="deleteScheduleItem('${item.id}')">&times;</button>
                    </div>
                </div>
            </div>
        `;
    });

    if (daySessions.length === 0 && !pendingHtml) {
        totalDiv.innerHTML = `Total Studied: 0h 0m ${statusText}`;
        content.innerHTML = statusControls + '<div style="text-align: center; color: var(--text-muted); margin-top: 40px;">No sessions logged for this day.</div>';
        return;
    }

    let totalDuration = 0;
    const sessionDataForRender = [];

    daySessions.forEach(s => {
        let sessionMins = 0;
        if (s.durationMinutes !== undefined) {
            sessionMins = s.durationMinutes;
        } else if (s.duration) {
            sessionMins = Math.floor(s.duration / 60);
        } else if (s.startTime && s.endTime) {
            const diff = (new Date(s.endTime) - new Date(s.startTime)) / 60000;
            if (isFinite(diff) && diff > 0) sessionMins = diff;
        }
        totalDuration += sessionMins;
        const subj = getSubjectById(s.subjectId) || { name: 'Unknown', color: 'var(--text-main)' };
        
        let hrs = 0;
        if(s.durationMinutes !== undefined) {
             hrs = Math.floor(s.durationMinutes / 60);
        } else if(s.duration) {
             hrs = Math.floor(s.duration / 3600);
        }
        let mins = 0;
        if(s.durationMinutes !== undefined) {
             mins = s.durationMinutes % 60;
        } else if(s.duration) {
             mins = Math.floor((s.duration % 3600) / 60);
        }
        
        let timeStr = '';
        if (hrs > 0) timeStr += `${hrs}h `;
        timeStr += `${mins}m`;

        let timeRangeStr = '';
        if (s.startTime && s.endTime) {
            const formatTime = t => {
                const dt = new Date(t);
                if (isNaN(dt.getTime())) return '';
                let h = dt.getHours();
                let m = dt.getMinutes();
                let ampm = h >= 12 ? 'PM' : 'AM';
                h = h % 12 || 12;
                return `${h}:${m.toString().padStart(2, '0')} ${ampm}`;
            };
            const sTime = formatTime(s.startTime);
            const eTime = formatTime(s.endTime);
            if (sTime && eTime) {
                timeRangeStr = `${sTime} - ${eTime}`;
            }
        }

        sessionDataForRender.push({ id: s.id, color: subj.color, subjName: subj.name, timeStr, timeRangeStr, topic: (s.topics && s.topics.length > 0) ? s.topics.join(', ') : s.topic, notes: s.notes, workLink: s.workLink, qpSources: s.qpSources, classPlatform: s.classPlatform, classLink: s.classLink, isFocusMode: s.isFocusMode, type: s.type });
    });

    const typeLabels = {
        'study': '📚 Self Study',
        'revision': '🔄 Revision',
        'class': '🏫 Class',
        'pending_topic': '📑 Pending Topic',
        'mock_test': '🎯 Mock Test'
    };

    // Build HTML with placeholders, then fill in user-supplied text safely via textContent
    let html = sessionDataForRender.map((d, i) => {
        const typeHtml = d.type && typeLabels[d.type] ? `<span style="background:rgba(255,255,255,0.1); color:var(--text-main); padding:2px 6px; border-radius:4px; font-size:0.7rem; font-weight:700; border:1px solid var(--glass-border);">${typeLabels[d.type]}</span>` : '';
        const qpHtml = (d.qpSources && d.qpSources.length > 0) ? d.qpSources.map(qp => `<span style="background:rgba(10,132,255,0.15); color:var(--neon-blue); padding:2px 6px; border-radius:4px; font-size:0.7rem; font-weight:700; border:1px solid rgba(10,132,255,0.3);">${escapeHtml(qp)}</span>`).join('') : '';
        const platformHtml = d.classPlatform ? `<span style="background:rgba(255,149,0,0.15); color:var(--neon-gold); padding:2px 6px; border-radius:4px; font-size:0.7rem; font-weight:700; border:1px solid rgba(255,149,0,0.3);">${escapeHtml(d.classPlatform)}</span>` : '';
        const safeClassLink = safeUrl(d.classLink);
        const classLinkHtml = safeClassLink ? `<a href="${safeClassLink}" target="_blank" rel="noopener noreferrer" style="background:transparent; border:none; color:var(--neon-gold); cursor:pointer; font-size:1.1rem; padding:0; line-height:1; text-decoration:none;" title="Open Class Link">▶️</a>` : '';
        const safeWorkLink = safeUrl(d.workLink);
        return `
        <div class="report-session-item" style="border-left: 4px solid ${d.color}">
            <div class="report-session-header" style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px;">
                <div style="display: flex; flex-wrap: wrap; gap: 6px; align-items: center; flex: 1;">
                    <span class="rsi-subj-${i}"></span>
                    ${d.isFocusMode ? `<span style="background:var(--neon-gold); color:#000; padding:2px 6px; border-radius:4px; font-size:0.7rem; font-weight:700;">✨ FOCUS</span>` : ''}
                    ${typeHtml}
                    ${qpHtml}
                    ${platformHtml}
                </div>
                <div style="display: flex; gap: 10px; align-items: center; flex-shrink: 0; padding-top: 2px;">
                    <div style="display:flex; flex-direction:column; align-items:flex-end; gap:2px;">
                        <span style="color: var(--neon-blue); font-weight: 600;">${d.timeStr}</span>
                        ${d.timeRangeStr ? `<span style="font-size: 0.75rem; color: var(--text-muted);">${d.timeRangeStr}</span>` : ''}
                    </div>
                    ${safeWorkLink ? `<a href="${safeWorkLink}" target="_blank" rel="noopener noreferrer" style="background:transparent; border:none; color:var(--neon-gold); cursor:pointer; font-size:1.1rem; padding:0; line-height:1; text-decoration:none;" title="Open Work Link">🔗</a>` : ''}
                    ${classLinkHtml}
                    <button onclick="editAttendance('${d.id}')" style="background:transparent; border:none; color:var(--neon-blue); cursor:pointer; font-size:1.1rem; padding:0; line-height:1;" title="Edit Session">✎</button>
                    <button onclick="deleteSession('${d.id}')" style="background:transparent; border:none; color:var(--neon-red); cursor:pointer; font-size:1.1rem; padding:0; line-height:1;" title="Delete Session">×</button>
                </div>
            </div>
            <div class="rsi-topic-${i}" style="font-size:0.85rem; font-weight:600; color:var(--text-main); margin-bottom:2px;"></div>
            <div class="rsi-notes-${i} report-session-notes"></div>
        </div>
    `}).join('');

    let totalHrs = 0;
    let totalMins = 0;
    
    // Calculate precise total using new durationMinutes where possible
    let sumMins = daySessions.reduce((acc, s) => {
        if(s.durationMinutes !== undefined) return acc + s.durationMinutes;
        if(s.duration) return acc + Math.floor(s.duration / 60);
        return acc;
    }, 0);
    
    totalHrs = Math.floor(sumMins / 60);
    totalMins = sumMins % 60;
    
    totalDiv.innerHTML = `Total Studied: ${totalHrs}h ${totalMins}m ${statusText}`;
    
    content.innerHTML = statusControls + pendingHtml + html;

    // Now safely populate user-controlled text via textContent (XSS-safe)
    sessionDataForRender.forEach((d, i) => {
        const subjEl = content.querySelector(`.rsi-subj-${i}`);
        if (subjEl) subjEl.textContent = d.subjName;
        
        const topicEl = content.querySelector(`.rsi-topic-${i}`);
        if (topicEl) {
            if (d.topic) {
                topicEl.textContent = `Topic: ${d.topic}`;
                topicEl.style.display = 'block';
            } else {
                topicEl.style.display = 'none';
            }
        }
        
        const notesEl = content.querySelector(`.rsi-notes-${i}`);
        if (notesEl) {
            if (d.notes) {
                notesEl.textContent = d.notes;
                notesEl.style.display = 'block';
            } else {
                notesEl.style.display = 'none';
            }
        }
    });
  } catch(e) {
    console.warn('renderDayReport error:', e);
  }
}


window.setAttendanceStatus = function(dateKey, status) {
    if (status === 'none') {
        delete AppState.attendance[dateKey];
    } else {
        AppState.attendance[dateKey] = status;
    }
    saveData('attendance');
    debouncedRenderAttendance();
    renderDayReport(dateKey);
    debouncedRenderAnalytics();
};

window.deleteSession = function(sessionId) {
    if (!confirm("Are you sure you want to delete this recorded session?")) return;
    
    const session = AppState.sessions.find(s => s.id === sessionId);
    if (session) {
        AppState.sessions = AppState.sessions.filter(s => s.id !== sessionId);
        saveData('sessions');
        
        const rawDate = session.startTime || session.date;
        const dateKey = rawDate ? TimeUtils.getDateKey(new Date(rawDate)) : null;
        const remainingSessions = dateKey ? AppState.sessions.filter(s => {
            if (isHiddenSession(s)) return false;
            const rd = s.startTime || s.date;
            return rd && TimeUtils.getDateKey(new Date(rd)) === dateKey;
        }) : [];
        if (remainingSessions.length === 0) {
            delete AppState.attendance[dateKey];
            saveData('attendance');
        }
        
        debouncedRenderOverview();
        debouncedRenderAttendance();
        debouncedRenderAnalytics();
        
        // Re-render the currently open day report
        if (dateKey) renderDayReport(dateKey);
    }
}

// ==========================================
// ANALYTICS & INSIGHTS
// ==========================================
let dailyStudyLineChartInst = null;
let monthlyStudyBarChartInst = null;
let subjectPieChartInst = null;
let monthlyAttendanceBarChartInst = null;
let mockExamsLineChartInst = null;

let currentMockAnalyticsTab = 'ACCA';

window.setMockAnalyticsTab = function(course, el) {
    currentMockAnalyticsTab = course;
    if (el) {
        const tabs = el.parentElement.querySelectorAll('.tab');
        tabs.forEach(t => t.classList.remove('active'));
        el.classList.add('active');
    }
    
    const chartTitle = document.getElementById('mockChartTitle');
    if (chartTitle) {
        chartTitle.textContent = `Recent Mock Scores (%) - ${course}`;
        chartTitle.style.display = 'block';
    }
    
    renderMockTotals();
    renderMockExamsChart();
    renderMockAnalyticsTable();
};

window.openMockDetailedReview = function() {
    const title = document.getElementById('mockDetailedReviewModalTitle');
    if (title) title.textContent = `Detailed Review - ${currentMockAnalyticsTab}`;
    renderMockAnalyticsTable();
    document.getElementById('mockDetailedReviewModal').classList.add('active');
};

function renderMockAnalyticsTable() {
    const tbody = document.getElementById('analyticsMockTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';
    
    const filteredMocks = (AppState.mockTests || []).filter(m => !isHiddenMock(m) && m.course === currentMockAnalyticsTab);
    const sorted = [...filteredMocks].sort((a,b) => new Date(b.date) - new Date(a.date));
    
    if (sorted.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:20px;">No mock exams logged for ${currentMockAnalyticsTab}</td></tr>`;
        return;
    }
    
    const frag = document.createDocumentFragment();
    sorted.forEach(m => {
        const pct = Math.round((m.score / (m.maxScore || 1)) * 100);
        let color = 'var(--neon-green)';
        if (pct < 50) color = 'var(--neon-red)';
        else if (pct < 75) color = 'var(--neon-gold)';
        
        const d = parseLocalDate(m.date);
        const dateStr = d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : escapeHtml(m.date || '-');
        const timeStr = d ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
        
        const row = document.createElement('tr');
        row.innerHTML = `
            <td>
                <div style="font-weight:bold;">${dateStr}</div>
                <div style="font-size:0.8rem; color:var(--text-muted);">${timeStr}</div>
            </td>
            <td>
                <div style="font-weight:bold; color:var(--text-main);">${escapeHtml(m.syllabusArea || 'N/A')}</div>
                <div style="font-size:0.8rem; color:var(--text-muted);">${escapeHtml(m.topic || 'General Practice')}</div>
            </td>
            <td>
                <div style="font-weight:bold; color:${color}; font-size:1.1rem;">${pct}%</div>
                <div style="font-size:0.8rem; color:var(--text-muted);">${escapeHtml(String(m.score ?? 0))} / ${escapeHtml(String(m.maxScore ?? 100))}</div>
            </td>
            <td style="color:var(--text-muted); font-size: 0.9rem;">${escapeHtml(m.notes || '-')}</td>
        `;
        frag.appendChild(row);
    });
    tbody.appendChild(frag);
}

function getChartThemeColors() {
    const isLight = document.body.classList.contains('light-theme');
    return {
        text: cssVar('--text-muted', isLight ? '#6E6E73' : 'rgba(255, 255, 255, 0.65)'),
        legend: cssVar('--text-main', isLight ? '#1D1D1F' : '#FFFFFF'),
        grid: cssVar('--glass-border', isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.08)')
    };
}

function applyChartTheme() {
    if (typeof Chart === 'undefined') return;
    const t = getChartThemeColors();
    Chart.defaults.color = t.text;
    [dailyStudyLineChartInst, monthlyStudyBarChartInst, monthlyAttendanceBarChartInst, mockExamsLineChartInst, liveClassTrendChartInst].forEach(inst => {
        if (inst && inst.ctx) {
            if (inst.options?.scales?.y?.grid) inst.options.scales.y.grid.color = t.grid;
            if (inst.options?.scales?.y?.ticks) inst.options.scales.y.ticks.color = t.text;
            if (inst.options?.scales?.x?.ticks) inst.options.scales.x.ticks.color = t.text;
            inst.update('none');
        }
    });
    if (subjectPieChartInst && subjectPieChartInst.ctx) {
        if (subjectPieChartInst.options?.plugins?.legend?.labels) {
            subjectPieChartInst.options.plugins.legend.labels.color = t.legend;
        }
        subjectPieChartInst.update('none');
    }
}

function renderMockExamsChart() {
    const mockCtx = document.getElementById('mockExamsLineChart');
    if (!mockCtx || typeof Chart === 'undefined') return;
    const t = getChartThemeColors();
    Chart.defaults.color = t.text;
    const filteredMocks = (AppState.mockTests || []).filter(m => !isHiddenMock(m) && m.course === currentMockAnalyticsTab);
    const sortedMocks = [...filteredMocks].sort((a,b) => new Date(a.date) - new Date(b.date)).slice(-10);
    const rawLabels = sortedMocks.map(m => { const d = parseLocalDate(m.date); return d ? d.toLocaleDateString(undefined, {month:'short', day:'numeric'}) : '-'; });
    const rawData = sortedMocks.map(m => Math.max(0, Math.min(100, Math.round((m.score / (m.maxScore || 1)) * 100))));
    const labels = rawLabels.length > 0 ? rawLabels : ['No Data'];
    const data = rawData.length > 0 ? rawData : [0];
    if (mockExamsLineChartInst && mockExamsLineChartInst.ctx) {
        mockExamsLineChartInst.data.labels = labels;
        mockExamsLineChartInst.data.datasets[0].data = data;
        if (mockExamsLineChartInst.options?.scales?.y?.grid) mockExamsLineChartInst.options.scales.y.grid.color = t.grid;
        if (mockExamsLineChartInst.options?.scales?.y?.ticks) mockExamsLineChartInst.options.scales.y.ticks.color = t.text;
        if (mockExamsLineChartInst.options?.scales?.x?.ticks) mockExamsLineChartInst.options.scales.x.ticks.color = t.text;
        mockExamsLineChartInst.update('none');
        return;
    }
    if (mockExamsLineChartInst) mockExamsLineChartInst.destroy();
    mockExamsLineChartInst = new Chart(mockCtx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'Mock Score (%)',
                data: data,
                borderColor: '#FFD60A',
                backgroundColor: 'rgba(255, 214, 10, 0.1)',
                borderWidth: 3,
                tension: 0.3,
                fill: true,
                pointBackgroundColor: '#FFD60A',
                pointRadius: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: { beginAtZero: true, max: 100, grid: { color: t.grid }, ticks: { color: t.text, callback: v => v+'%' } },
                x: { grid: { display: false }, ticks: { color: t.text } }
            }
        }
    });
}

function renderAnalytics() {
    const now = new Date();

    // Lazy load analytics - only build when the user opens the tab
    rebuildAnalyticsCache();
    const cache = appCache.analytics.data;
    
    // Smart insights runs independently - don't let it crash the main render
    // UI elements for AICoach and SmartInsights have been removed,
    // so we no longer call generateAICoachAnalysis() or generateSmartInsights()
    
    // Core aggregates
    const { totalSecs, todaySecs, weekSecs, monthSecs, subjTotals, dailyData, monthlyData } = cache;
    
    // Pre-populate last 14 days for line chart
    const last14Days = [];
    for(let i=13; i>=0; i--) {
        const d = new Date(); d.setDate(d.getDate()-i);
        const k = TimeUtils.getDateKey(d);
        last14Days.push(k);
        if (dailyData[k] === undefined) dailyData[k] = 0;
    }
    
    // Pre-populate last 6 months for bar chart (anchor to day 1 to avoid 29-31 rollover skipping Feb)
    const last6Months = [];
    for (let i = 5; i >= 0; i--) {
        const d = new Date();
        d.setDate(1);
        d.setMonth(d.getMonth() - i);
        const k = TimeUtils.getMonthKey(d);
        last6Months.push(k);
        if (monthlyData[k] === undefined) monthlyData[k] = 0;
    }

    // Overview Cards
    let streaks = { current: 0, best: 0, totalActive: 0 };
    try { streaks = calculateStreaks(); } catch(e) { console.warn('calculateStreaks error:', e); }

    const e = (id) => document.getElementById(id);
    if(e('anaTotalHours')) e('anaTotalHours').textContent = (totalSecs/3600).toFixed(1) + 'h';
    if(e('anaTodayHours')) e('anaTodayHours').textContent = (todaySecs/3600).toFixed(1) + 'h';
    if(e('anaStreak')) e('anaStreak').textContent = streaks.current;
    
    // Time Distributions
    if(e('distToday')) e('distToday').textContent = TimeUtils.formatHours(todaySecs);
    if(e('distWeek')) e('distWeek').textContent = TimeUtils.formatHours(weekSecs);
    if(e('distMonth')) e('distMonth').textContent = TimeUtils.formatHours(monthSecs);
    if(e('distAll')) e('distAll').textContent = TimeUtils.formatHours(totalSecs);
    
    if (document.getElementById('analyticsMonthTotal')) {
        document.getElementById('analyticsMonthTotal').textContent = TimeUtils.formatHours(cache.monthSecs);
    }

    // Display Last Updated timestamp
    const updatedEl = document.getElementById('analyticsLastUpdated');
    if (updatedEl && appCache.analytics) {
        const diffMins = Math.floor((Date.now() - appCache.analytics.generatedAt) / 60000);
        updatedEl.innerHTML = `Analytics Updated: <b>${diffMins === 0 ? 'Just now' : diffMins + ' min ago'}</b>`;
    }

    // Subject Analytics
    let mostSubj = null, leastSubj = null;
    let maxDur = -1, minDur = Infinity;
    Object.entries(subjTotals).forEach(([sid, dur]) => {
        if(dur > maxDur) { maxDur = dur; mostSubj = sid; }
        if(dur < minDur) { minDur = dur; leastSubj = sid; }
    });
    
    const getSubjName = (id) => { const s = getSubjectById(id); return s ? s.name : '-'; };
    if(e('mostStudiedSubject')) {
        e('mostStudiedSubject').textContent = mostSubj ? `🏆 ${getSubjName(mostSubj)}` : '🏆 -';
        e('mostStudiedHours').textContent = mostSubj ? `${(maxDur/3600).toFixed(1)} Hours` : '0 Hours';
    }
    if(e('leastStudiedSubject')) {
        e('leastStudiedSubject').textContent = leastSubj ? `⚠️ ${getSubjName(leastSubj)}` : '⚠️ -';
        e('leastStudiedHours').textContent = leastSubj && isFinite(minDur) ? `${(minDur/3600).toFixed(1)} Hours` : '0 Hours';
    }
    
    // Subject Ranking Table
    const subjArr = Object.entries(subjTotals).map(([sid, dur]) => ({ id: sid, dur })).sort((a,b) => b.dur - a.dur);
    const tbody = document.getElementById('subjectRankingTableBody');
    if (tbody) {
        tbody.innerHTML = '';
        const frag = document.createDocumentFragment();
        subjArr.forEach((item, index) => {
            let rank = index + 1;
            if (rank === 1) rank = '🏆';
            if (rank === 2) rank = '🥈';
            if (rank === 3) rank = '🥉';
            const tr = document.createElement('tr');
            tr.style.borderBottom = '1px solid var(--glass-border)';
            const pct = totalSecs > 0 ? Math.round((item.dur/totalSecs)*100) : 0;
            tr.innerHTML = `<td style="padding: 12px 10px;">${rank} ${escapeHtml(getSubjName(item.id))}</td><td style="padding: 12px 10px;">${(item.dur/3600).toFixed(1)}h</td><td style="padding: 12px 10px;">${pct}%</td>`;
            frag.appendChild(tr);
        });
        tbody.appendChild(frag);
    }

    // Goal Analytics
    const dGoal = AppState.goals.daily * 3600, wGoal = AppState.goals.weekly * 3600, mGoal = AppState.goals.monthly * 3600;
    const dpct = Math.min(100, Math.round((todaySecs / dGoal) * 100)) || 0;
    const wpct = Math.min(100, Math.round((weekSecs / wGoal) * 100)) || 0;
    const mpct = Math.min(100, Math.round((monthSecs / mGoal) * 100)) || 0;
    
    if(e('anaDailyGoalTxt')) {
        e('anaDailyGoalTxt').textContent = `${(todaySecs/3600).toFixed(1)} / ${AppState.goals.daily}h (${dpct}%)`;
        e('anaDailyGoalFill').style.width = `${dpct}%`;
        e('anaWeeklyGoalTxt').textContent = `${(weekSecs/3600).toFixed(1)} / ${AppState.goals.weekly}h (${wpct}%)`;
        e('anaWeeklyGoalFill').style.width = `${wpct}%`;
        e('anaMonthlyGoalTxt').textContent = `${(monthSecs/3600).toFixed(1)} / ${AppState.goals.monthly}h (${mpct}%)`;
        e('anaMonthlyGoalFill').style.width = `${mpct}%`;
        
        e('anaGoalMetTxt').textContent = `${streaks.totalActive} Active Days`;
        e('anaGoalMetPct').textContent = AppState.sessions.some(s => !isHiddenSession(s)) ? 'Consistent' : 'Need Data';
        
        // 30-Day Study Forecast
        const currentMonthDaysPassed = now.getDate();
        const totalDaysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const avgSecsPerDay = monthSecs / currentMonthDaysPassed;
        const projectedSecs = avgSecsPerDay * totalDaysInMonth;
        if(e('ana30DayForecast')) e('ana30DayForecast').textContent = `${(projectedSecs/3600).toFixed(1)}h Projected`;
    }
    
    // Attendance Analytics
    let pres = 0, abs = 0, lev = 0;
    Object.values(AppState.attendance).forEach(val => { if(val==='present') pres++; if(val==='absent') abs++; if(val==='leave') lev++; });
    const totalAtt = pres + abs + lev;
    if(e('attPresentPct')) {
        e('attPresentPct').textContent = totalAtt ? Math.round((pres/totalAtt)*100)+'%' : '0%';
        e('attAbsentPct').textContent = totalAtt ? Math.round((abs/totalAtt)*100)+'%' : '0%';
        e('attLeavePct').textContent = totalAtt ? Math.round((lev/totalAtt)*100)+'%' : '0%';
        e('anaAttendance').textContent = totalAtt ? Math.round((pres/totalAtt)*100)+'%' : '0%';
    }

    // Focus Score
    const focusScore = Math.min(100, Math.round((todaySecs/dGoal)*60 + (streaks.current*2)));
    if(e('anaFocusScore')) e('anaFocusScore').textContent = `${focusScore}/100`;

    // --- Performance Matrix & Readiness (isolated) ---
    try {
        const performanceData = {};
        const initAreaObj = (area, course) => {
            if(!performanceData[area]) {
                performanceData[area] = {
                    course: course, area: area,
                    practiceAtt: 0, practiceCor: 0,
                    mockScores: [], mockMaxScores: [],
                    completedTopics: 0, totalTopics: 0
                };
            }
        };

        let accaTopicsCompleted = 0, totalAccaTopics = 0;
        Object.entries(AppState.accaTopics || {}).forEach(([area, topics]) => {
            if (!Array.isArray(topics)) return;
            initAreaObj(area, 'ACCA');
            topics.forEach(t => {
                performanceData[area].totalTopics++;
                totalAccaTopics++;
                if(t.completed) { performanceData[area].completedTopics++; accaTopicsCompleted++; }
            });
        });

        let aiaTopicsCompleted = 0, totalAiaTopics = 0;
        Object.entries(AppState.aiaTopics || {}).forEach(([area, topics]) => {
            if (!Array.isArray(topics)) return;
            initAreaObj(area, 'AIA');
            topics.forEach(t => {
                performanceData[area].totalTopics++;
                totalAiaTopics++;
                if(t.completed) { performanceData[area].completedTopics++; aiaTopicsCompleted++; }
            });
        });

        let csebTopicsCompleted = 0, totalCsebTopics = 0;
        Object.entries({} /* CSEB syllabus hidden */).forEach(([area, topics]) => {
            if (!Array.isArray(topics)) return;
            initAreaObj(area, 'CSEB');
            topics.forEach(t => {
                performanceData[area].totalTopics++;
                totalCsebTopics++;
                if(t.completed) { performanceData[area].completedTopics++; csebTopicsCompleted++; }
            });
        });

        if (Array.isArray(AppState.questionPractice)) {
            AppState.questionPractice.forEach(p => {
                if(!isHiddenPractice(p) && p.syllabusArea && p.syllabusArea !== 'General') {
                    initAreaObj(p.syllabusArea, p.course || 'ACCA');
                    performanceData[p.syllabusArea].practiceAtt += p.attempted || 0;
                    performanceData[p.syllabusArea].practiceCor += p.correct || 0;
                }
            });
        }

        (AppState.mockTests || []).forEach(m => {
            if(!isHiddenMock(m) && m.syllabusArea && m.syllabusArea !== 'General') {
                initAreaObj(m.syllabusArea, m.course || 'ACCA');
                performanceData[m.syllabusArea].mockScores.push(m.score);
                performanceData[m.syllabusArea].mockMaxScores.push(m.maxScore);
            }
        });

        const matrixRows = [];
        Object.values(performanceData).forEach(d => {
            d.accPct = d.practiceAtt > 0 ? Math.min(100, (d.practiceCor / d.practiceAtt) * 100) : 0;
            let sumS = 0, sumM = 0;
            d.mockScores.forEach((s, i) => { sumS += s; sumM += d.mockMaxScores[i]; });
            d.mockPct = sumM > 0 ? (sumS / sumM) * 100 : 0;
            d.sylPct = d.totalTopics > 0 ? (d.completedTopics / d.totalTopics) * 100 : 0;
            
            // Improved Accuracy & Knowledge Logic
            let compositeScore = 0;
            if (d.practiceAtt > 0 && d.mockScores.length > 0) {
                // Both available: blend them (Mocks 60%, Practice 40%)
                compositeScore = (d.accPct * 0.4) + (d.mockPct * 0.6);
            } else if (d.practiceAtt > 0) {
                // Only practice available
                compositeScore = d.accPct;
            } else if (d.mockScores.length > 0) {
                // Only mocks available
                compositeScore = d.mockPct;
            }
            
            d.compositeScore = compositeScore;
            
            let statusText = 'Need Data', color = 'var(--text-muted)';
            if (d.practiceAtt > 0 || d.mockScores.length > 0) {
                if (d.compositeScore >= 85) { statusText = 'Excellent'; color = 'var(--neon-green)'; }
                else if (d.compositeScore >= 65) { statusText = 'Good'; color = '#8ddb8d'; } // Lighter green
                else if (d.compositeScore >= 50) { statusText = 'Average'; color = 'var(--neon-gold)'; }
                else { statusText = 'Needs Work'; color = 'var(--neon-red)'; }
            }
            d.statusText = statusText; d.color = color;
            matrixRows.push(d);
        });

        const matrixBody = e('performanceMatrixBody');
        if (matrixBody) {
            if (matrixRows.length === 0) {
                matrixBody.innerHTML = '<tr><td colspan="6" style="padding: 15px; text-align: center; color: var(--text-muted);">No syllabus performance data yet.</td></tr>';
            } else {
                let matrixHtml = '';
                matrixRows.sort((a,b) => b.compositeScore - a.compositeScore).forEach(r => {
                    matrixHtml += `
                        <tr style="border-bottom: 1px solid var(--glass-border);">
                            <td style="padding: 10px 5px; font-size: 0.9rem;">${escapeHtml(r.area)}</td>
                            <td style="padding: 10px 5px; color: var(--text-muted); font-size: 0.85rem;">${escapeHtml(r.course)}</td>
                            <td style="padding: 10px 5px; font-size: 0.9rem;">${r.practiceAtt > 0 ? Math.round(r.accPct)+'%' : '-'}</td>
                            <td style="padding: 10px 5px; font-size: 0.9rem;">${r.mockScores.length > 0 ? Math.round(r.mockPct)+'%' : '-'}</td>
                            <td style="padding: 10px 5px; font-size: 0.9rem;">${r.practiceAtt}</td>
                            <td style="padding: 10px 5px; text-align:right; font-weight: 500; font-size: 0.9rem; color: ${r.color};">${escapeHtml(r.statusText)}</td>
                        </tr>
                    `;
                });
                matrixBody.innerHTML = matrixHtml;
            }
        }

        const weakestContainer = e('weakestAreasContainer');
        const topicRecs = e('topicRecommendationsList');
        let weakestAreas = matrixRows.filter(r => r.statusText === 'Needs Work' || r.statusText === 'Average').sort((a,b) => a.compositeScore - b.compositeScore).slice(0,3);
        
        if (weakestAreas.length === 0) {
            weakestAreas = matrixRows.filter(r => r.statusText === 'Need Data' && r.sylPct < 100).sort((a,b) => a.sylPct - b.sylPct).slice(0,3);
        }
        
        if (weakestContainer) {
            if (weakestAreas.length === 0) {
                weakestContainer.innerHTML = '<div style="color: var(--text-muted); font-size: 0.9rem;">No weaknesses detected. Great job!</div>';
            } else {
                let weakestHtml = '';
                weakestAreas.forEach(w => {
                    const subjObj = AppState.subjects.find(s => s.name === w.area) || (w.course === 'ACCA' ? getAaSubject() : (w.course === 'AIA' ? getAiaSubject() : null));
                    const subjId = subjObj ? subjObj.id : '';
                    const scoreText = w.statusText === 'Need Data' ? 'Untested (Needs Data)' : `Avg Score: ${Math.round(w.compositeScore)}%`;
                    weakestHtml += `
                        <div style="background: var(--glass-hover); padding: 15px; border-radius: 8px; flex: 1; min-width: 150px; border-left: 4px solid ${w.color};">
                            <div style="font-weight: bold; margin-bottom: 5px;">${escapeHtml(w.area)}</div>
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                                <div style="font-size: 0.85rem; color: var(--text-muted);">${scoreText}</div>
                                ${subjId ? `<button onclick="navigateTo('view-focus', {subjectId: ${escapeHtml(JSON.stringify(subjId))}})" style="background:var(--neon-gold); color:#000; border:none; padding:4px 8px; border-radius:4px; font-size:0.75rem; font-weight:bold; cursor:pointer;">Practice Now</button>` : ''}
                            </div>
                        </div>
                    `;
                });
                weakestContainer.innerHTML = weakestHtml;
            }
        }

        if (topicRecs) {
            if (weakestAreas.length === 0) {
                topicRecs.innerHTML = '<li style="color: var(--text-muted);">Focus on completing remaining syllabus topics.</li>';
            } else {
                let recsHtml = '';
                weakestAreas.forEach(w => {
                    const syllabusObj = getCourseSyllabusObj(w.course);
                    const topics = syllabusObj[w.area] || [];
                    const hardTopics = topics.filter(t => t.difficulty === 'Hard' && !t.completed).slice(0, 2);
                    const focusTopics = hardTopics.length > 0 ? hardTopics : topics.filter(t => !t.completed).slice(0, 2);
                    focusTopics.forEach(ft => {
                        recsHtml += `<li><strong style="color: var(--text-main);">${escapeHtml(w.area)}:</strong> ${escapeHtml(ft.name)}</li>`;
                    });
                });
                topicRecs.innerHTML = recsHtml === '' ? '<li style="color: var(--text-muted);">No specific incomplete topics found in weak areas.</li>' : recsHtml;
            }
        }

        // Readiness scores
        const getCourseConsistency = (courseName) => {
            const courseSubjects = AppState.subjects.filter(s => !isHiddenSubject(s) && s.course === courseName).map(s => s.id);
            const courseSessions = AppState.sessions.filter(s => !isHiddenSession(s) && courseSubjects.includes(s.subjectId));
            const coursePractice = (Array.isArray(AppState.questionPractice) ? AppState.questionPractice : []).filter(p => !isHiddenPractice(p) && p.course === courseName);
            const courseMocks = (AppState.mockTests || []).filter(m => !isHiddenMock(m) && m.course === courseName);
            const activeDates = new Set();
            courseSessions.forEach(s => { const d = new Date(s.startTime || s.date); if(!isNaN(d)) activeDates.add(d.toDateString()); });
            coursePractice.forEach(p => { const d = new Date(p.date); if(!isNaN(d)) activeDates.add(d.toDateString()); });
            courseMocks.forEach(m => { const d = new Date(m.date); if(!isNaN(d)) activeDates.add(d.toDateString()); });
            let activeDaysInLast30 = 0;
            activeDates.forEach(dateStr => {
                const d = new Date(dateStr);
                const diff = (now - d) / (1000 * 3600 * 24);
                if(diff <= 30 && diff >= -1) activeDaysInLast30++;
            });
            return Math.min(100, (activeDaysInLast30 / 24) * 100);
        };

        const accaConsistencyPct = getCourseConsistency('ACCA');
        const aiaConsistencyPct = getCourseConsistency('AIA');
        const csebConsistencyPct = getCourseConsistency('CSEB');
        const accaSylPct = totalAccaTopics > 0 ? (accaTopicsCompleted / totalAccaTopics) * 100 : 0;
        const aiaSylPct = totalAiaTopics > 0 ? (aiaTopicsCompleted / totalAiaTopics) * 100 : 0;
        const csebSylPct = totalCsebTopics > 0 ? (csebTopicsCompleted / totalCsebTopics) * 100 : 0;
        const accaAreas = matrixRows.filter(r => r.course === 'ACCA');
        const accaPracAtt = accaAreas.reduce((sum, r) => sum + r.practiceAtt, 0);
        const accaPracCor = accaAreas.reduce((sum, r) => sum + r.practiceCor, 0);
        const accaPracPct = accaPracAtt > 0 ? (accaPracCor / accaPracAtt) * 100 : 0;
        let sumAMockS = 0, sumAMockM = 0;
        accaAreas.forEach(r => r.mockScores.forEach((s, i) => { sumAMockS += s; sumAMockM += r.mockMaxScores[i]; }));
        const accaMockPct = sumAMockM > 0 ? (sumAMockS / sumAMockM) * 100 : 0;
        const accaReadiness = (accaSylPct * 0.35) + (accaMockPct * 0.25) + (accaPracPct * 0.25) + (accaConsistencyPct * 0.15);
        const csebAreas = matrixRows.filter(r => r.course === 'CSEB');
        const csebPracAtt = csebAreas.reduce((sum, r) => sum + r.practiceAtt, 0);
        const csebPracCor = csebAreas.reduce((sum, r) => sum + r.practiceCor, 0);
        const csebPracPct = csebPracAtt > 0 ? (csebPracCor / csebPracAtt) * 100 : 0;
        let sumCMockS = 0, sumCMockM = 0;
        csebAreas.forEach(r => r.mockScores.forEach((s, i) => { sumCMockS += s; sumCMockM += r.mockMaxScores[i]; }));
        const csebMockPct = sumCMockM > 0 ? (sumCMockS / sumCMockM) * 100 : 0;
        const csebReadiness = (csebSylPct * 0.35) + (csebMockPct * 0.25) + (csebPracPct * 0.25) + (csebConsistencyPct * 0.15);

        const aiaAreas = matrixRows.filter(r => r.course === 'AIA');
        const aiaPracAtt = aiaAreas.reduce((sum, r) => sum + r.practiceAtt, 0);
        const aiaPracCor = aiaAreas.reduce((sum, r) => sum + r.practiceCor, 0);
        const aiaPracPct = aiaPracAtt > 0 ? (aiaPracCor / aiaPracAtt) * 100 : 0;
        let sumAiaMockS = 0, sumAiaMockM = 0;
        aiaAreas.forEach(r => r.mockScores.forEach((s, i) => { sumAiaMockS += s; sumAiaMockM += r.mockMaxScores[i]; }));
        const aiaMockPct = sumAiaMockM > 0 ? (sumAiaMockS / sumAiaMockM) * 100 : 0;
        const aiaReadiness = (aiaSylPct * 0.35) + (aiaMockPct * 0.25) + (aiaPracPct * 0.25) + (aiaConsistencyPct * 0.15);

        if(e('readinessAcca')) e('readinessAcca').textContent = Math.min(100, Math.round(accaReadiness)) + '%';
        if(e('readinessAia')) e('readinessAia').textContent = Math.min(100, Math.round(aiaReadiness)) + '%';
        if(e('readinessCseb')) e('readinessCseb').textContent = Math.min(100, Math.round(csebReadiness)) + '%';
        if(e('readinessAccaBar')) e('readinessAccaBar').style.width = Math.min(100, Math.round(accaReadiness)) + '%';
        if(e('readinessAiaBar')) e('readinessAiaBar').style.width = Math.min(100, Math.round(aiaReadiness)) + '%';
        if(e('readinessCsebBar')) e('readinessCsebBar').style.width = Math.min(100, Math.round(csebReadiness)) + '%';
    } catch(perfErr) {
        console.warn('Performance matrix error (non-fatal):', perfErr);
    }

    // Charts & heatmap — each isolated
    try { renderAnalyticsAiRecommendation(); } catch(e) { console.warn('renderAnalyticsAiRecommendation error:', e); }
    try { renderLiveClassAnalytics(); } catch(e) { console.warn('renderLiveClassAnalytics error:', e); }
    try {
        if (window.Chart) {
            renderAnalyticsCharts(last14Days, dailyData, last6Months, monthlyData, subjArr);
        }
    } catch(e) { console.warn('renderAnalyticsCharts error:', e); }
    try { renderConsistencyHeatmap(); } catch(e) { console.warn('renderConsistencyHeatmap error:', e); }

}

let liveClassTrendChartInst = null;

function renderLiveClassAnalytics() {
    if (!appCache.analytics) rebuildAnalyticsCache();
    const lc = appCache.analytics.data.liveClass;
    if (!lc) return;

    const e = id => document.getElementById(id);

    // ── Stats Cards ────────────────────────────────────────────────
    if (e('lcTotalCount')) e('lcTotalCount').textContent = lc.totalCount;
    if (e('lcTotalHours')) e('lcTotalHours').textContent = TimeUtils.formatHours(lc.totalSecs);
    if (e('lcMonthCount')) e('lcMonthCount').textContent = lc.monthCount;
    if (e('lcAvgDur')) {
        const avg = lc.totalCount > 0 ? lc.totalSecs / lc.totalCount : 0;
        e('lcAvgDur').textContent = TimeUtils.formatHours(avg);
    }

    // ── Per-Subject Breakdown ──────────────────────────────────────
    const breakdownEl = e('liveClassSubjectBreakdown');
    if (breakdownEl) {
        const entries = Object.entries(lc.bySubject);
        if (entries.length === 0) {
            breakdownEl.innerHTML = '<div style="color:var(--text-muted); font-size:0.9rem;">No live class sessions recorded yet. Add <b>(live class)</b> in a session\'s notes to start tracking.</div>';
        } else {
            // Sort by count descending
            entries.sort((a, b) => b[1].count - a[1].count);
            const maxCount = entries[0][1].count;
            let html = '';
            entries.forEach(([subjId, data]) => {
                const subj = getSubjectById(subjId);
                const name = subj ? escapeHtml(subj.name) : 'Unknown';
                const color = subj ? subj.color : '#0A84FF';
                const pct = Math.min(100, Math.round((data.count / maxCount) * 100));
                const hrs = TimeUtils.formatHours(data.totalSecs);
                html += `
                    <div style="margin-bottom:14px;">
                        <div style="display:flex; justify-content:space-between; margin-bottom:5px; font-size:0.9rem;">
                            <span style="display:flex; align-items:center; gap:8px;">
                                <span style="width:10px; height:10px; border-radius:50%; background:${color}; display:inline-block; flex-shrink:0;"></span>
                                ${name}
                            </span>
                            <span style="color:var(--text-muted);">${data.count} class${data.count > 1 ? 'es' : ''} · ${hrs}</span>
                        </div>
                        <div style="height:8px; background:rgba(255,255,255,0.06); border-radius:6px; overflow:hidden;">
                            <div style="height:100%; width:${pct}%; background:${color}; border-radius:6px; transition:width 0.8s cubic-bezier(0.16,1,0.3,1);"></div>
                        </div>
                    </div>`;
            });
            breakdownEl.innerHTML = html;
        }
    }

    // ── Weekly Trend Chart (Chart.js) ──────────────────────────────
    if (!window.Chart) return;
    const trendCtx = e('liveClassTrendChart');
    if (!trendCtx) return;

    // Build last 8 weeks
    const now = new Date();
    const weekLabels = [];
    const weekCounts = [];
    for (let i = 7; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i * 7);
        const wk = TimeUtils.getWeekKey(d);
        // Shift label date to the Sunday of that week for clarity
        const labelDate = new Date(d);
        labelDate.setDate(d.getDate() - d.getDay());
        const label = labelDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        weekLabels.push(label);
        weekCounts.push(lc.byWeek[wk] || 0);
    }

    const themeCols = getChartThemeColors();
    Chart.defaults.color = themeCols.text;
    if (liveClassTrendChartInst && liveClassTrendChartInst.ctx) {
        liveClassTrendChartInst.data.labels = weekLabels;
        liveClassTrendChartInst.data.datasets[0].data = weekCounts;
        if (liveClassTrendChartInst.options?.scales?.y?.grid) liveClassTrendChartInst.options.scales.y.grid.color = themeCols.grid;
        if (liveClassTrendChartInst.options?.scales?.y?.ticks) liveClassTrendChartInst.options.scales.y.ticks.color = themeCols.text;
        if (liveClassTrendChartInst.options?.scales?.x?.ticks) liveClassTrendChartInst.options.scales.x.ticks.color = themeCols.text;
        liveClassTrendChartInst.update('none');
    } else {
        if (liveClassTrendChartInst) liveClassTrendChartInst.destroy();
        liveClassTrendChartInst = new Chart(trendCtx, {
            type: 'bar',
            data: {
                labels: weekLabels,
                datasets: [{
                    label: 'Live Classes',
                    data: weekCounts,
                    backgroundColor: 'rgba(10, 132, 255, 0.25)',
                    borderColor: '#0A84FF',
                    borderWidth: 2,
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    y: {
                        beginAtZero: true,
                        ticks: { stepSize: 1, color: themeCols.text },
                        grid: { color: themeCols.grid }
                    },
                    x: { grid: { display: false }, ticks: { color: themeCols.text } }
                }
            }
        });
    }
}

function renderAnalyticsCharts(last14Days, dailyData, last6Months, monthlyData, subjArr) {
    if (typeof Chart === 'undefined') return;
    const t = getChartThemeColors();
    Chart.defaults.color = t.text;

    const lineCtx = document.getElementById('dailyStudyLineChart');
    if (lineCtx) {
        const lineLabels = last14Days.map(d => d.substr(5).replace('-','/'));
        const lineData = last14Days.map(d => (dailyData[d]/3600).toFixed(1));
        if (dailyStudyLineChartInst && dailyStudyLineChartInst.ctx) {
            dailyStudyLineChartInst.data.labels = lineLabels;
            dailyStudyLineChartInst.data.datasets[0].data = lineData;
            if (dailyStudyLineChartInst.options?.scales?.y?.grid) dailyStudyLineChartInst.options.scales.y.grid.color = t.grid;
            if (dailyStudyLineChartInst.options?.scales?.y?.ticks) dailyStudyLineChartInst.options.scales.y.ticks.color = t.text;
            if (dailyStudyLineChartInst.options?.scales?.x?.ticks) dailyStudyLineChartInst.options.scales.x.ticks.color = t.text;
            dailyStudyLineChartInst.update('none');
        } else {
            if (dailyStudyLineChartInst) dailyStudyLineChartInst.destroy();
            dailyStudyLineChartInst = new Chart(lineCtx, {
                type: 'line',
                data: {
                    labels: lineLabels,
                    datasets: [{ label: 'Hours', data: lineData, borderColor: '#0A84FF', backgroundColor: 'rgba(10, 132, 255, 0.1)', borderWidth: 3, tension: 0.4, fill: true }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, grid: { color: t.grid }, ticks: { color: t.text } }, x: { grid: { display: false }, ticks: { color: t.text } } } }
            });
        }
    }
    
    const barCtx = document.getElementById('monthlyStudyBarChart');
    if (barCtx) {
        const barData = last6Months.map(m => (monthlyData[m]/3600).toFixed(1));
        if (monthlyStudyBarChartInst && monthlyStudyBarChartInst.ctx) {
            monthlyStudyBarChartInst.data.labels = last6Months;
            monthlyStudyBarChartInst.data.datasets[0].data = barData;
            if (monthlyStudyBarChartInst.options?.scales?.y?.grid) monthlyStudyBarChartInst.options.scales.y.grid.color = t.grid;
            if (monthlyStudyBarChartInst.options?.scales?.y?.ticks) monthlyStudyBarChartInst.options.scales.y.ticks.color = t.text;
            if (monthlyStudyBarChartInst.options?.scales?.x?.ticks) monthlyStudyBarChartInst.options.scales.x.ticks.color = t.text;
            monthlyStudyBarChartInst.update('none');
        } else {
            if (monthlyStudyBarChartInst) monthlyStudyBarChartInst.destroy();
            monthlyStudyBarChartInst = new Chart(barCtx, {
                type: 'bar',
                data: {
                    labels: last6Months,
                    datasets: [{ label: 'Hours', data: barData, backgroundColor: '#BF5AF2', borderRadius: 6 }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, grid: { color: t.grid }, ticks: { color: t.text } }, x: { grid: { display: false }, ticks: { color: t.text } } } }
            });
        }
    }

    const attBarCtx = document.getElementById('monthlyAttendanceBarChart');
    if (attBarCtx) {
        const monthlyAttData = {};
        last6Months.forEach(m => monthlyAttData[m] = 0);
        Object.keys(AppState.attendance).forEach(dateKey => {
            if (AppState.attendance[dateKey] === 'present') {
                const mKey = dateKey.substring(0, 7);
                if (monthlyAttData[mKey] !== undefined) monthlyAttData[mKey]++;
            }
        });

        const attData = last6Months.map(m => monthlyAttData[m]);
        if (monthlyAttendanceBarChartInst && monthlyAttendanceBarChartInst.ctx) {
            monthlyAttendanceBarChartInst.data.labels = last6Months;
            monthlyAttendanceBarChartInst.data.datasets[0].data = attData;
            if (monthlyAttendanceBarChartInst.options?.scales?.y?.grid) monthlyAttendanceBarChartInst.options.scales.y.grid.color = t.grid;
            if (monthlyAttendanceBarChartInst.options?.scales?.y?.ticks) monthlyAttendanceBarChartInst.options.scales.y.ticks.color = t.text;
            if (monthlyAttendanceBarChartInst.options?.scales?.x?.ticks) monthlyAttendanceBarChartInst.options.scales.x.ticks.color = t.text;
            monthlyAttendanceBarChartInst.update('none');
        } else {
            if (monthlyAttendanceBarChartInst) monthlyAttendanceBarChartInst.destroy();
            monthlyAttendanceBarChartInst = new Chart(attBarCtx, {
                type: 'bar',
                data: {
                    labels: last6Months,
                    datasets: [{ label: 'Days Present', data: attData, backgroundColor: '#30D158', borderRadius: 6 }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, max: 31, grid: { color: t.grid }, ticks: { color: t.text } }, x: { grid: { display: false }, ticks: { color: t.text } } } }
            });
        }
    }

    const pieCtx = document.getElementById('subjectPieChart');
    if (pieCtx) {
        if (!appCache.analytics || !appCache.analytics.data) rebuildAnalyticsCache();
        const labels = subjArr.map(s => { const b=getSubjectById(s.id); return b?b.name:'-'; });
        const data = subjArr.map(s => s.dur/3600);
        const colors = subjArr.map(s => { const b=getSubjectById(s.id); return b?b.color:'#555'; });

        if (subjectPieChartInst && subjectPieChartInst.ctx) {
            subjectPieChartInst.data.labels = labels;
            subjectPieChartInst.data.datasets[0].data = data;
            subjectPieChartInst.data.datasets[0].backgroundColor = colors;
            if (subjectPieChartInst.options?.plugins?.legend?.labels) subjectPieChartInst.options.plugins.legend.labels.color = t.legend;
            subjectPieChartInst.update('none');
        } else {
            if (subjectPieChartInst) subjectPieChartInst.destroy();
            subjectPieChartInst = new Chart(pieCtx, {
                type: 'doughnut',
                data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 0 }] },
                options: { responsive: true, cutout: '70%', plugins: { legend: { position: 'right', labels: { color: t.legend } } } }
            });
        }
    }

    renderMockExamsChart();
    renderMockTotals();
    renderMockAnalyticsTable();
}

function renderConsistencyHeatmap() {
    const grid = document.getElementById('studyHeatmap');
    if (!grid) return;

    // Ensure cache is built before reading it
    if (!appCache.analytics) rebuildAnalyticsCache();
    
    const now = new Date();
    const startDate = new Date();
    startDate.setDate(now.getDate() - 120);
    
    const studyMap = appCache.analytics.data.dailyData || {};

    
    let bestDur = 0, bestDay = null;
    let currDate = new Date(startDate);
    let cellsHtml = '';
    
    while (currDate <= now) {
        const k = TimeUtils.getDateKey(currDate);
        const dur = studyMap[k] || 0;
        if(dur > bestDur) { bestDur = dur; bestDay = k; }
        
        let bg;
        if (dur === 0) bg = 'var(--glass-border)';
        else if (dur < 7200) bg = 'rgba(48, 209, 88, 0.3)';
        else if (dur < 18000) bg = 'rgba(48, 209, 88, 0.6)';
        else bg = 'rgba(48, 209, 88, 1)';
        
        cellsHtml += `<div class="heatmap-cell" title="${k}: ${(dur/3600).toFixed(1)}h" style="background:${bg}"></div>`;
        currDate.setDate(currDate.getDate() + 1);
    }
    
    grid.innerHTML = cellsHtml;
    
    if(document.getElementById('bestStudyDayStr')) {
        document.getElementById('bestStudyDayStr').textContent = bestDay || '-';
        document.getElementById('bestStudyDayAvg').textContent = bestDay ? `Logged ${(bestDur/3600).toFixed(1)} Hours` : 'Average: 0 Hours';
    }
}

// ==========================================
// RETROSPECTIVE LOGGING
// ==========================================
function initRetrospectiveLogging() {
    document.getElementById('closeLogModalBtn').addEventListener('click', () => {
        document.getElementById('logSessionModal').classList.remove('active');
        if (typeof window.resetFocusTimerOnLog === 'function') { window.resetFocusTimerOnLog(); }
        window._isLoggingFocusSession = false;
    });

    // Live preview: when both start & end times are set, show calculated duration
    const updateLogPreview = () => {
        const startVal = document.getElementById('logStartTimeInput').value;
        const endVal = document.getElementById('logEndTimeInput').value;
        const preview = document.getElementById('logTimeDurationPreview');
        if (startVal && endVal) {
            const [sh, sm] = startVal.split(':').map(Number);
            const [eh, em] = endVal.split(':').map(Number);
            let totalMins = (eh * 60 + em) - (sh * 60 + sm);
            if (totalMins <= 0) totalMins += 24 * 60; // overnight
            const calcH = Math.floor(totalMins / 60);
            const calcM = totalMins % 60;
            preview.style.display = 'block';
            preview.textContent = `⏱ Live Duration: ${calcH}h ${calcM}m (overrides manual entry)`;
            document.getElementById('logHoursInput').value = calcH;
            document.getElementById('logMinutesInput').value = calcM;
        } else {
            preview.style.display = 'none';
        }
    };
    // Use 'input' event (fires on every keystroke/scroll) instead of 'change' (fires only on blur)
    document.getElementById('logStartTimeInput').addEventListener('input', updateLogPreview);
    document.getElementById('logEndTimeInput').addEventListener('input', updateLogPreview);
    // Also keep change as fallback for browsers that only fire change on time pickers
    document.getElementById('logStartTimeInput').addEventListener('change', updateLogPreview);
    document.getElementById('logEndTimeInput').addEventListener('change', updateLogPreview);

    document.getElementById('saveLogBtn').addEventListener('click', () => {
        const dateKey = document.getElementById('logDateInput').value;
        const subjectId = document.getElementById('logSubjectInput').value;
        const topic = document.getElementById('logTopicDropdown').value;
        const notes = document.getElementById('logNotesInput').value;
        const workLink = document.getElementById('logLinkInput')?.value || '';
        const qpSources = Array.from(document.querySelectorAll('.log-qp-checkbox:checked')).map(cb => cb.value);
        const type = document.getElementById('logTypeInput').value;
        const classPlatform = document.getElementById('logPlatformInput')?.value || '';
        const classLink = document.getElementById('logClassLinkInput')?.value || '';
        const rawHours = parseInt(document.getElementById('logHoursInput').value, 10);
        const rawMinutes = parseInt(document.getElementById('logMinutesInput').value, 10);
        const hours = Math.max(0, isNaN(rawHours) ? 0 : rawHours);
        const minutes = Math.max(0, isNaN(rawMinutes) ? 0 : rawMinutes);
        
        if (!dateKey || !subjectId) return alert('Date and Subject are required.');
        
        const durationSecs = (hours * 3600) + (minutes * 60);
        if (durationSecs <= 0) return alert('Duration must be greater than 0.');

        // Use start/end time if provided, otherwise use current time
        const startTimeVal = document.getElementById('logStartTimeInput').value;
        const endTimeVal = document.getElementById('logEndTimeInput').value;
        let sessionStart, sessionEnd;

        const [yy, mm, dd] = dateKey.split('-').map(Number);

        if (startTimeVal) {
            const [sh, sm] = startTimeVal.split(':').map(Number);
            sessionStart = new Date(yy, mm - 1, dd, sh, sm, 0, 0);
        } else {
            const now = new Date();
            sessionStart = new Date(yy, mm - 1, dd, now.getHours(), now.getMinutes(), now.getSeconds());
        }

        if (endTimeVal) {
            const [eh, em] = endTimeVal.split(':').map(Number);
            sessionEnd = new Date(yy, mm - 1, dd, eh, em, 0, 0);
            if (sessionEnd <= sessionStart) sessionEnd.setDate(sessionEnd.getDate() + 1); // overnight
        } else {
            sessionEnd = new Date(sessionStart.getTime() + (durationSecs * 1000));
        }

        if (topic && !window._selectedLogTopics.includes(topic)) {
            window._selectedLogTopics.push(topic);
        }
        let topicsArray = [...window._selectedLogTopics];

        AppState.sessions.push({
            id: generateId(),
            subjectId: subjectId,
            topic: topicsArray.length > 0 ? topicsArray[0] : '',
            topics: topicsArray,
            notes: notes,
            workLink: workLink,
            qpSources: qpSources,
            type: type,
            classPlatform: classPlatform,
            classLink: classLink,
            startTime: sessionStart.toISOString(),
            endTime: sessionEnd.toISOString(),
            duration: durationSecs,
            isFocusMode: window._isLoggingFocusSession || false
        });
        
        window._isLoggingFocusSession = false; // Reset the flag
        
        if (window._completingScheduleId) {
            const schedItem = AppState.schedule.find(s => s.id === window._completingScheduleId);
            if (schedItem) {
                schedItem.status = 'completed';
                saveData('schedule');
                
                // Automatically tick off the topics from the syllabus
                if (topicsArray.length > 0 && subjectId) {
                    const subj = getSubjectById(subjectId);
                    if (subj) {
                        const cleanName = subj.name.replace(/\(cseb\)|\(acca\)/gi, '').trim().toLowerCase();
                        const courseCode = document.getElementById('logCourseInput').value;
                        
                        if (courseCode === 'CSEB' && AppState.csebSyllabus) {
                            const key = Object.keys(AppState.csebSyllabus).find(k => {
                                const cleanK = k.toLowerCase();
                                return cleanName === cleanK || cleanName.includes(cleanK) || cleanK.includes(cleanName);
                            });
                            if (key) {
                                topicsArray.forEach(tName => {
                                    const targetTopic = AppState.csebSyllabus[key].find(t => (t.name || t.topic || t) === tName);
                                    if (targetTopic && !targetTopic.completed) targetTopic.completed = true;
                                });
                                saveData('csebSyllabus');
                            }
                        } else if ((courseCode === 'ACCA' && AppState.accaTopics) || (courseCode === 'AIA' && AppState.aiaTopics)) {
                            const sylObj = getCourseSyllabusObj(courseCode);
                            const sylKey = getCourseSyllabusKey(courseCode);
                            let sylChanged = false;
                            topicsArray.forEach(tName => {
                                Object.keys(sylObj).forEach(area => {
                                    const t = (sylObj[area] || []).find(x => (x.name || x.topic || x) === tName);
                                    if (t && !t.completed) {
                                        t.completed = true;
                                        sylChanged = true;
                                    }
                                });
                            });
                            if (sylChanged) saveData(sylKey);
                        }
                    }
                }
            }
            window._completingScheduleId = null;
        }

        // Mark present
        AppState.attendance[dateKey] = 'present';
        
        saveData('sessions');
        saveData('attendance');
        
        const subjObj = getSubjectById(subjectId);
        const subjName = subjObj ? subjObj.name : 'Unknown';
        addNotification('Session Logged', `Logged ${(durationSecs / 3600).toFixed(1)} hours for ${subjName}.`, 'success');
        
        document.getElementById('logSessionModal').classList.remove('active');
        if (typeof window.resetFocusTimerOnLog === 'function') { window.resetFocusTimerOnLog(); }
        debouncedRenderOverview();
        debouncedRenderAttendance();
        renderDayReport(dateKey);
        debouncedRenderAnalytics();
    });

    document.getElementById('logCourseInput').addEventListener('change', (e) => {
        populateLogSubjects(e.target.value);
        populatePlatformSelect('logPlatformInput', e.target.value);
    });

    document.getElementById('logSubjectInput').addEventListener('change', (e) => {
        populateLogTopics(e.target.value);
    });
}

function populateLogSubjects(course) {
    const select = document.getElementById('logSubjectInput');
    if (!select) return;
    select.innerHTML = '';
    const filtered = AppState.subjects.filter(s => {
        if (!s || isHiddenSubject(s)) return false;
        if (course && course !== 'ALL' && s.course && s.course !== course) return false;
        return true;
    });
    filtered.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        select.appendChild(opt);
    });
    if(filtered.length > 0) {
        populateLogTopics(filtered[0].id);
    } else {
        const topicDrop = document.getElementById('logTopicDropdown');
        if (topicDrop) topicDrop.innerHTML = '<option value="">-- No Topics --</option>';
    }
}

function populateLogTopics(subjId) {
    const topicDropdown = document.getElementById('logTopicDropdown');
    topicDropdown.innerHTML = '<option value="">-- Select a Topic (Optional) --</option>';
    
    const subj = getSubjectById(subjId);
    if (!subj) return;
    
    let syllabusTopics = null;
    const currentViewCourse = subj.course || 'ACCA';
    const cleanName = subj.name.replace(/\(cseb\)|\(acca\)/gi, '').trim().toLowerCase();
    
    if (currentViewCourse === 'CSEB' && AppState.csebSyllabus) {
        const key = Object.keys(AppState.csebSyllabus).find(k => {
            const cleanK = k.toLowerCase();
            return cleanName === cleanK || cleanName.includes(cleanK) || cleanK.includes(cleanName);
        });
        if (key) syllabusTopics = AppState.csebSyllabus[key];
    } else if (currentViewCourse === 'ACCA' && AppState.accaTopics) {
        syllabusTopics = [].concat(...Object.values(AppState.accaTopics));
    } else if (currentViewCourse === 'AIA' && AppState.aiaTopics) {
        syllabusTopics = [].concat(...Object.values(AppState.aiaTopics));
    }
    
    if (syllabusTopics && syllabusTopics.length > 0) {
        syllabusTopics.forEach(t => {
            const name = t.name || t.topic || t;
            const opt = document.createElement('option');
            opt.value = name;
            opt.textContent = name;
            topicDropdown.appendChild(opt);
        });
    } else {
        topicDropdown.innerHTML = '<option value="">-- No predefined syllabus --</option>';
    }
}

window._selectedLogTopics = [];

window.onLogTopicSelected = function() {
    const sel = document.getElementById('logTopicDropdown');
    const val = sel.value;
    if (val && !window._selectedLogTopics.includes(val)) {
        window._selectedLogTopics.push(val);
        renderLogTopicChips();
    }
    sel.value = ''; // reset dropdown
};

function renderLogTopicChips() {
    const container = document.getElementById('logTopicsContainer');
    if (!container) return;
    if (window._selectedLogTopics.length === 0) {
        container.innerHTML = '';
        return;
    }
    container.innerHTML = window._selectedLogTopics.map(t =>
        `<span style="background:rgba(255,214,10,0.12); color:var(--neon-gold); border:1px solid rgba(255,214,10,0.3); border-radius:12px; padding:4px 10px; font-size:0.8rem; font-weight:600; display:inline-flex; align-items:center; margin-bottom:4px;">
            ${escapeHtml(t)}
            <span style="margin-left:6px; cursor:pointer; opacity:0.7;" onclick="window.removeLogTopic(event, ${escapeHtml(JSON.stringify(t))})">&times;</span>
        </span>`
    ).join('');
}

window.removeLogTopic = function(e, topic) {
    if (e) e.stopPropagation();
    window._selectedLogTopics = window._selectedLogTopics.filter(t => t !== topic);
    renderLogTopicChips();
};

function openLogSessionModal(dateKey) {
    document.getElementById('logDateInput').value = dateKey;
    document.getElementById('logTypeInput').value = 'study';
    document.getElementById('logNotesInput').value = '';
    if(document.getElementById('logLinkInput')) document.getElementById('logLinkInput').value = '';
    document.querySelectorAll('.log-qp-checkbox').forEach(cb => cb.checked = false);
    populatePlatformSelect('logPlatformInput', 'ACCA', '');
    if(document.getElementById('logClassLinkInput')) document.getElementById('logClassLinkInput').value = '';
    const classPlatformSection = document.getElementById('classPlatformSection');
    if(classPlatformSection) classPlatformSection.style.display = 'none';
    document.getElementById('logHoursInput').value = '1';
    document.getElementById('logMinutesInput').value = '0';
    document.getElementById('logStartTimeInput').value = '';
    document.getElementById('logEndTimeInput').value = '';
    document.getElementById('logTimeDurationPreview').style.display = 'none';
    
    window._selectedLogTopics = [];
    if (typeof renderLogTopicChips === 'function') renderLogTopicChips();
    
    const courseInput = document.getElementById('logCourseInput');
    courseInput.value = 'ACCA'; // Default
    populateLogSubjects('ACCA');
    
    document.getElementById('logSessionModal').classList.add('active');
}

// ==========================================
// EDIT GOALS
// ==========================================
function initEditGoals() {
    document.getElementById('openEditGoalsBtn').addEventListener('click', () => {
        document.getElementById('goalDailyInput').value = AppState.goals.daily;
        document.getElementById('goalWeeklyInput').value = AppState.goals.weekly;
        document.getElementById('goalMonthlyInput').value = AppState.goals.monthly;
        document.getElementById('editGoalsModal').classList.add('active');
    });

    document.getElementById('closeEditGoalsBtn').addEventListener('click', () => {
        document.getElementById('editGoalsModal').classList.remove('active');
    });

    document.getElementById('saveGoalsBtn').addEventListener('click', () => {
        const clampGoal = (id, def) => {
            const v = parseInt(document.getElementById(id).value, 10);
            return (isNaN(v) || v < 1) ? def : v;
        };
        AppState.goals.daily = clampGoal('goalDailyInput', 8);
        AppState.goals.weekly = clampGoal('goalWeeklyInput', 40);
        AppState.goals.monthly = clampGoal('goalMonthlyInput', 160);
        
        saveData('goals');
        debouncedRenderOverview();
        document.getElementById('editGoalsModal').classList.remove('active');
        addNotification('Goals Updated', 'Your study goals have been updated.', 'info');
    });
}

// ==========================================
// THEME MANAGEMENT
// ==========================================
function initTheme() {
    const savedTheme = localStorage.getItem('theme') || 'dark';
    if (savedTheme === 'light') document.body.classList.add('light-theme');
    
    const btn = document.getElementById('themeToggleBtn');
    if(btn) {
        btn.addEventListener('click', () => {
            const isLight = document.body.classList.toggle('light-theme');
            localStorage.setItem('theme', isLight ? 'light' : 'dark');
            btn.textContent = isLight ? 'Dark Mode' : 'Light Mode';
            applyChartTheme();
        });
        btn.textContent = savedTheme === 'light' ? 'Dark Mode' : 'Light Mode';
    }
}

// ==========================================
// INITIALIZATION
// ==========================================
// ==========================================
// ACCA STANDARDS & TOPICS INTELLIGENCE ENGINE
// ==========================================
let _analyticsDirty = true;
let _cachedStreaks = null;
function markAnalyticsDirty() {
    _analyticsDirty = true;
    _cachedStreaks = null;
}

const ACCA_STANDARDS_METADATA = {
    // High Weight (Core AA Exam Drivers: Section B Constructed Response)
    "Audit Risk": { weight: "High", examFocus: "ISA 315: Link scenario events to financial statement assertions/risks of material misstatement, then pair with specific, actionable auditor responses (typically 16–20 marks)." },
    "Substantive Procedure": { weight: "High", examFocus: "Use AEIOU action verbs (Agree, Enquire, Inspect, Observe, Recalculate), name the exact document/assertion tested, and cover receivables, inventory, payables, PPE, bank & payroll." },
    "Internal Control": { weight: "High", examFocus: "Structure answers as Deficiency → Impact (consequence to the company) → Specific Control Recommendation, plus Tests of Control using observable evidence." },
    "Reporting": { weight: "High", examFocus: "ISA 700/705/706: Distinguish material vs pervasive misstatements, Qualified / Adverse / Disclaimer opinions, Emphasis of Matter, Other Matter, and MURGC paragraphs." },
    "Ethics": { weight: "High", examFocus: "ACCA Code of Ethics: Identify Self-interest, Self-review, Advocacy, Familiarity & Intimidation threats, explain the impact on objectivity, and propose concrete safeguards." },
    "Sales & Receivables Cycle": { weight: "High", examFocus: "Order approval, dispatch/GDN matching to sales invoices, segregation of duties, aged receivables review, and credit limit enforcement." },
    "Purchases & Payables Cycle": { weight: "High", examFocus: "Authorised POs, GRN three-way match, sequential numbering, supplier statement reconciliations, and payment batch dual-authorisation." },
    "ISA 500 & 501 (Evidence, Inventory & Litigation)": { weight: "High", examFocus: "Sufficient & appropriate evidence, physical inventory count attendance (existence/completeness/cut-off), and legal confirmations for provisions/contingencies." },
    "ISA 560 (Subsequent Events)": { weight: "High", examFocus: "Distinguish adjusting vs non-adjusting events and auditor duties before audit report date vs between report date and FS issue." },
    "ISA 570 (Going Concern)": { weight: "High", examFocus: "Going concern indicators, management cash flow forecast review, disclosure adequacy, and Material Uncertainty Related to Going Concern reporting impact." },

    // Medium Weight
    "Corporate Governance": { weight: "Medium", examFocus: "UK Corporate Governance Code principles: independent NEDs, separation of Chair/CEO, Audit Committee composition, and internal control oversight." },
    "Quality Management": { weight: "Medium", examFocus: "ISQM 1 & ISA 220: Engagement Partner responsibilities, direction/supervision/review, Engagement Quality Review (EQR), and acceptance/continuance." },
    "Payroll Cycle": { weight: "Medium", examFocus: "Segregation of HR/payroll/cashier duties, clocking-in controls, starter/leaver authorisation, and payroll exception reports." },
    "Inventory & Cash Cycle": { weight: "Medium", examFocus: "Perpetual count controls, sequential count sheets, petty cash imprest system, and independent bank reconciliations." },
    "ISA 265 (Control Deficiencies)": { weight: "Medium", examFocus: "Communicating significant internal control deficiencies in writing to Those Charged With Governance (Management Letter) with timing & purpose." },
    "ISA 320 (Materiality)": { weight: "Medium", examFocus: "Benchmarks (5% PBT, 0.5–1% revenue, 1–2% total assets), performance materiality, and revising materiality if circumstances change." },
    "ISA 240 (Fraud & Error)": { weight: "Medium", examFocus: "Management vs auditor responsibilities, professional scepticism, fraud triangle, journal entry testing, and revenue recognition presumption." },
    "ISA 520 (Analytical Procedures)": { weight: "Medium", examFocus: "Use across planning (risk identification), substantive testing (plausibility & variance limits), and final overall review." },
    "ISA 505 (External Confirmations)": { weight: "Medium", examFocus: "Positive vs negative receivables circularisations, alternative procedures for non-responses, and bank confirmation letters." },
    "ISA 530 (Audit Sampling)": { weight: "Medium", examFocus: "Sampling vs non-sampling risk, random/systematic/haphazard selection, stratification, and projecting errors across the population." },
    "ISA 540 (Accounting Estimates)": { weight: "Medium", examFocus: "Challenging management assumptions, retrospective review of prior-year estimates, and independent point estimates." },
    "ISA 450 (Misstatements Evaluation)": { weight: "Medium", examFocus: "Accumulating uncorrected misstatements (trivial vs material), requesting adjustment, and impact on unmodified vs modified opinion." },
    "ISA 701 (Key Audit Matters)": { weight: "Medium", examFocus: "Mandatory for listed entities: matters requiring significant auditor attention; KAM is never a substitute for a modified opinion." },
    "Automated Tools & CAATs": { weight: "Medium", examFocus: "Audit software (data analytics, completeness/duplicate checks) vs Test Data (testing live vs dead IT controls in the client system)." },
    "ISA 250 (Laws & Regulations)": { weight: "Medium", examFocus: "Direct vs indirect effect laws, auditor duty to identify non-compliance, and reporting responsibilities to TCWG or regulators." },
    "ISA 610 (Internal Audit)": { weight: "Medium", examFocus: "Evaluating objectivity, competence, and systematic approach before relying on internal audit work; external auditor retains sole responsibility." },

    // Foundation & Standard Areas
    "ISA 200 (Assurance & Objectives)": { weight: "Standard", examFocus: "Reasonable vs limited assurance, 5 elements of assurance engagements, audit expectation gap, and inherent limitations of audit." },
    "ISA 210 (Engagement Letters & Acceptance)": { weight: "Standard", examFocus: "Preconditions for an audit, mandatory contents of engagement letters, and procedures prior to accepting a new client." },
    "ISA 300 (Audit Planning)": { weight: "Standard", examFocus: "Overall audit strategy vs detailed audit plan, interim vs final audit timing, and benefits of effective planning." },
    "ISA 230 (Audit Documentation)": { weight: "Standard", examFocus: "Standardised working paper headers, permanent vs current audit files, confidentiality, and retention requirements." },
    "ISA 620 (Using an Expert)": { weight: "Standard", examFocus: "Assessing competence, capabilities, and objectivity of auditor's expert; never refer to the expert in an unmodified audit report." },
    "Not-for-Profit Organisations": { weight: "Standard", examFocus: "Inherent control risks (cash donations, volunteers), completeness of income testing, and value-for-money (Economy, Efficiency, Effectiveness)." },
    "ISA 580 (Written Representations)": { weight: "Standard", examFocus: "Management confirmation of FS responsibility & completeness; supplementary only and never a substitute for other audit evidence." }
};

function getStandardWiseAnalytics() {
    const accaTopics = (AppState.accaTopics && Object.keys(AppState.accaTopics).length > 0)
        ? AppState.accaTopics 
        : buildDefaultAccaTopics();

    const now = new Date();
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const standardList = [];
    const topicLookup = {};
    const norm = (str) => (str || '').trim().toLowerCase();

    Object.entries(accaTopics).forEach(([cat, topics]) => {
        if (!Array.isArray(topics)) return;
        topics.forEach(t => {
            const meta = ACCA_STANDARDS_METADATA[t.name] || { weight: 'Standard', examFocus: 'Review core standard principles, recognition criteria, and exam questions.' };
            const item = {
                name: t.name,
                category: cat,
                difficulty: t.difficulty || 'Medium',
                completed: !!t.completed,
                weight: meta.weight,
                examFocus: meta.examFocus,
                totalSecs: 0,
                recentWeekSecs: 0,
                lastStudied: null,
                daysSinceLastStudied: null,
                practiceAtt: 0,
                practiceCor: 0,
                accuracy: null,
                mockScores: [],
                mockAvg: null,
                priorityScore: 0
            };
            topicLookup[norm(t.name)] = item;
            standardList.push(item);
        });
    });

    const matchesTopicText = (itemName, text) => {
        const inorm = norm(itemName);
        const tnorm = norm(text);
        if (!inorm || !tnorm) return false;
        if (inorm === tnorm) return true;
        // Match ISA codes accurately (e.g. "isa 570", "isa 315")
        const isaCodes = inorm.match(/isa\s*\d+/g);
        if (isaCodes && isaCodes.some(code => tnorm.includes(code))) return true;
        // Match base phrase before parentheses if at least 5 chars (avoids "audit" matching all audit topics)
        const base = inorm.split('(')[0].trim();
        if (base.length >= 5 && (tnorm.includes(base) || (tnorm.length >= 5 && base.includes(tnorm)))) return true;
        return false;
    };

    // Scan sessions
    if (Array.isArray(AppState.sessions)) {
        AppState.sessions.forEach(s => {
            if (isHiddenSession(s)) return;
            const _subj = getSubjectById(s.subjectId);
            if (s.course === 'AIA' || _subj?.course === 'AIA') return;
            const rawDate = s.startTime || s.date;
            if (!rawDate) return;
            const d = new Date(rawDate);
            if (isNaN(d.getTime())) return;
            const dur = parseFloat(s.duration) || (s.durationMinutes ? s.durationMinutes * 60 : 0);
            if (dur <= 0) return;

            const matchedItems = new Set();
            const candTopics = [s.topic, ...(s.topics || [])].filter(Boolean);
            candTopics.forEach(ct => {
                const n = norm(ct);
                if (topicLookup[n]) matchedItems.add(topicLookup[n]);
                else {
                    standardList.forEach(item => {
                        if (matchesTopicText(item.name, ct)) matchedItems.add(item);
                    });
                }
            });

            if (matchedItems.size === 0 && s.notes) {
                const notesLower = s.notes.toLowerCase();
                standardList.forEach(item => {
                    if (matchesTopicText(item.name, notesLower)) matchedItems.add(item);
                });
            }

            matchedItems.forEach(item => {
                item.totalSecs += dur;
                if (d >= sevenDaysAgo) item.recentWeekSecs += dur;
                if (!item.lastStudied || d > item.lastStudied) item.lastStudied = d;
            });
        });
    }

    // Scan question practice
    if (Array.isArray(AppState.questionPractice)) {
        AppState.questionPractice.forEach(p => {
            if (isHiddenPractice(p) || p.course === 'AIA') return;
            const key = p.topic || p.syllabusArea;
            if (!key) return;
            const n = norm(key);
            const item = topicLookup[n] || standardList.find(s => matchesTopicText(s.name, key));
            if (item) {
                item.practiceAtt += (p.attempted || 0);
                item.practiceCor += (p.correct || 0);
            }
        });
    }

    // Scan workout bank
    if (Array.isArray(AppState.workoutQuestions)) {
        AppState.workoutQuestions.forEach(q => {
            if (isHiddenWorkoutQuestion(q) || q.course === 'AIA') return;
            const key = q.subtopic || q.subject;
            if (!key) return;
            const n = norm(key);
            const item = topicLookup[n] || standardList.find(s => matchesTopicText(s.name, key));
            if (item) {
                const att = (q.timesAttempted !== undefined ? q.timesAttempted : q.practiceStats?.attempted) || 0;
                const cor = (q.timesCorrect !== undefined ? q.timesCorrect : q.practiceStats?.correct) || 0;
                item.practiceAtt += att;
                item.practiceCor += cor;
            }
        });
    }

    // Scan mocks
    if (Array.isArray(AppState.mockTests)) {
        AppState.mockTests.forEach(m => {
            if (isHiddenMock(m) || m.course === 'AIA') return;
            const key = m.topic || m.syllabusArea;
            if (!key) return;
            const n = norm(key);
            const item = topicLookup[n] || standardList.find(s => matchesTopicText(s.name, key));
            if (item && m.score !== undefined && m.maxScore) {
                item.mockScores.push(Math.round((m.score / m.maxScore) * 100));
            }
        });
    }

    // Calculate urgency score
    standardList.forEach(item => {
        let score = 50;
        if (item.weight === 'High') score += 30;
        else if (item.weight === 'Medium') score += 15;
        else score += 5;

        if (item.difficulty === 'Hard') score += 15;
        else if (item.difficulty === 'Medium') score += 10;
        else score += 5;

        if (!item.completed) score += 20;

        if (item.practiceAtt > 0) {
            item.accuracy = Math.round((item.practiceCor / item.practiceAtt) * 100);
            if (item.accuracy < 50) score += 35;
            else if (item.accuracy < 70) score += 20;
            else if (item.accuracy >= 85) score -= 25;
        } else {
            item.accuracy = null;
            score += 15; // needs diagnostic practice
        }

        if (item.mockScores.length > 0) {
            const avgMock = Math.round(item.mockScores.reduce((a, b) => a + b, 0) / item.mockScores.length);
            item.mockAvg = avgMock;
            if (avgMock < 50) score += 25;
            else if (avgMock >= 75) score -= 15;
        }

        if (!item.lastStudied) {
            score += 25;
            item.daysSinceLastStudied = null;
        } else {
            const diffDays = Math.floor((now - item.lastStudied) / (1000 * 3600 * 24));
            item.daysSinceLastStudied = diffDays;
            if (diffDays <= 3) score -= 15;
            else if (diffDays <= 7) score += 5;
            else if (diffDays <= 14) score += 15;
            else score += 25;
        }

        item.priorityScore = Math.max(0, Math.min(100, Math.round(score)));
    });

    standardList.sort((a, b) => b.priorityScore - a.priorityScore);
    return standardList;
}

window.startFocusOnStandard = function(standardName) {
    if (!standardName) return;
    const aaSubject = getAaSubject();
    
    sessionStorage.setItem('navigationContext', JSON.stringify({
        subjectId: aaSubject ? aaSubject.id : '',
        topicName: standardName
    }));
    
    const navItem = document.querySelector('.nav-item[data-target="view-focus"]');
    if (navItem) navItem.click();
    
    setTimeout(() => {
        let display = document.getElementById('focusContextDisplay');
        if (!display) {
            display = document.createElement('div');
            display.id = 'focusContextDisplay';
            display.style.cssText = 'color: var(--neon-purple); font-weight: bold; margin-bottom: 15px; font-size: 0.95rem; text-transform: uppercase; letter-spacing: 1px; background: rgba(191,90,242,0.1); padding: 8px 14px; border-radius: 8px; border: 1px solid rgba(191,90,242,0.3); display: inline-block;';
            const container = document.querySelector('.session-setup');
            if (container) container.insertBefore(display, container.firstChild);
        }
        display.innerHTML = `🎯 Target AA Topic: <b>${escapeHtml(standardName)}</b>`;
        window._pendingFocusStandard = standardName;
    }, 50);
};

window.practiceStandardInWorkout = function(standardName) {
    if (!standardName) return;
    const navItem = document.querySelector('.nav-item[data-target="view-workout"]');
    if (navItem) navItem.click();
    setTimeout(() => {
        const courseFilter = document.getElementById('wbCourseFilter');
        if (courseFilter) {
            courseFilter.value = 'ACCA';
            populateWbSubjectFilter();
        }
        const subjFilter = document.getElementById('wbSubjectFilter');
        if (subjFilter) {
            const opt = Array.from(subjFilter.options).find(o => o.value.toLowerCase().includes(standardName.toLowerCase()) || standardName.toLowerCase().includes(o.value.toLowerCase()));
            if (opt) subjFilter.value = opt.value;
            renderWorkoutBank();
        }
    }, 50);
};

function renderAnalyticsAiRecommendation() {
    const aiSubjectEl = document.getElementById('aiSuggestedSubject');
    const aiInsightEl = document.getElementById('aiSuggestedInsight');
    if (!aiSubjectEl || !aiInsightEl) return;

    const ranked = getStandardWiseAnalytics();
    if (!ranked || ranked.length === 0) {
        aiSubjectEl.textContent = 'No Standards Data';
        aiInsightEl.textContent = 'Add study sessions or practice questions to generate standard-level recommendations.';
        return;
    }

    const top = ranked[0];
    const weightColor = top.weight === 'High' ? 'var(--neon-purple)' : (top.weight === 'Medium' ? 'var(--neon-gold)' : 'var(--neon-blue)');

    aiSubjectEl.innerHTML = `
        <div style="font-size: 0.8rem; color: ${weightColor}; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px; font-weight: 700;">
            🎯 Recommended AA Topic • ${top.weight} Exam Weight
        </div>
        <div style="display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap;">
            <span>${escapeHtml(top.name)}</span>
            <span style="font-size: 0.75rem; font-weight: 500; color: var(--text-muted); background: rgba(255,255,255,0.06); padding: 2px 6px; border-radius: 4px;">
                ${top.difficulty} Difficulty
            </span>
        </div>
    `;

    let reasonText = '';
    if (top.accuracy !== null && top.accuracy < 60) {
        reasonText = `Practice accuracy is currently <b>${top.accuracy}%</b> (${top.practiceCor}/${top.practiceAtt} correct). Core standard needing immediate reinforcement.`;
    } else if (!top.lastStudied) {
        reasonText = `Untested and unstudied in your logs. High-frequency ACCA Audit & Assurance topic with major Section A & B exam marks.`;
    } else if (top.daysSinceLastStudied > 7) {
        reasonText = `Last studied <b>${top.daysSinceLastStudied} days ago</b> (${(top.totalSecs/3600).toFixed(1)}h total). Retention decay risk is elevated.`;
    } else {
        reasonText = `Key ACCA AA syllabus area tested heavily in Section A OT cases & Section B constructed response questions. Keep your momentum going.`;
    }

    const statusPill = top.accuracy !== null 
        ? `<span style="display:inline-block; font-size: 0.75rem; background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; margin-right: 6px; margin-top: 4px;">🎯 Accuracy: <b>${top.accuracy}%</b> (${top.practiceCor}/${top.practiceAtt})</span>`
        : `<span style="display:inline-block; font-size: 0.75rem; background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; margin-right: 6px; margin-top: 4px;">🔍 Practice: <b>Untested</b></span>`;

    const recencyPill = top.lastStudied 
        ? `<span style="display:inline-block; font-size: 0.75rem; background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; margin-right: 6px; margin-top: 4px;">🕒 Last Studied: <b>${top.daysSinceLastStudied === 0 ? 'Today' : top.daysSinceLastStudied + 'd ago'}</b></span>`
        : `<span style="display:inline-block; font-size: 0.75rem; background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; margin-right: 6px; margin-top: 4px;">🕒 Status: <b>Not Started</b></span>`;

    const areaPill = `<span style="display:inline-block; font-size: 0.75rem; background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; margin-top: 4px;">📚 Area: <b>${escapeHtml(top.category)}</b></span>`;

    aiInsightEl.innerHTML = `
        <div style="margin-bottom: 6px; line-height: 1.5;">${reasonText}</div>
        <div style="margin-bottom: 10px; display: flex; flex-wrap: wrap; gap: 4px;">${statusPill}${recencyPill}${areaPill}</div>
        <div class="theme-surface-muted" style="color: var(--text-main); font-size: 0.88rem; padding: 8px 12px; border-radius: 8px; border-left: 3px solid ${weightColor};">
            <b>Exam Tip:</b> ${escapeHtml(top.examFocus)}
        </div>
    `;

    const btnStudy = document.getElementById('aiStudyNowBtn');
    if (btnStudy) {
        btnStudy.onclick = () => window.startFocusOnStandard(top.name);
    }
    const btnPractice = document.getElementById('aiPracticeQuestionsBtn');
    if (btnPractice) {
        btnPractice.onclick = () => window.practiceStandardInWorkout(top.name);
    }
}

function rebuildAnalyticsCache(force = false) {
    if (!force && !_analyticsDirty && appCache.analytics && appCache.analytics.data) {
        return; // Instant O(1) cache hit!
    }
    _analyticsDirty = false;
    // Robust hash: includes length, last ID, and a checksum of durations/timestamps
    let hashSum = 0;
    for (let i = 0; i < AppState.sessions.length; i++) {
        const s = AppState.sessions[i];
        hashSum += (s.duration || 0) + (s.startTime ? new Date(s.startTime).getTime() % 100000 : 0);
    }
    const currentHash = AppState.sessions.length + "-" + hashSum + "-" + (AppState.sessions.length > 0 ? AppState.sessions[AppState.sessions.length - 1].id : "empty");
    
    // Memory Cache hit check
    if (!force && appCache.analytics && appCache.analytics.version === appCache.analyticsVersion && appCache.sessionsHash === currentHash) {
        return; // Bypass expensive O(n) loop!
    }

    const cacheData = {
        totalSecs: 0,
        todaySecs: 0,
        weekSecs: 0,
        monthSecs: 0,
        subjTotals: {},
        dailyData: {},
        monthlyData: {},
        liveClass: {
            totalCount: 0,
            totalSecs: 0,
            monthCount: 0,
            bySubject: {},
            byWeek: {}
        }
    };
    
    const now = new Date();
    const todayKey = TimeUtils.getDateKey(now);
    const thisWeekKey = TimeUtils.getWeekKey(now);
    const thisMonthKey = TimeUtils.getMonthKey(now);
    
    AppState.sessions.forEach(s => {
        if (isHiddenSession(s)) return;
        const rawStart = s.startTime || s.date;
        if (!rawStart) return; 

        const startDate = new Date(rawStart);
        if (isNaN(startDate.getTime())) return; 

        const dKey = TimeUtils.getDateKey(startDate);
        const wKey = TimeUtils.getWeekKey(startDate);
        const mKey = TimeUtils.getMonthKey(startDate);

        // PHASE 2 FILTER: Ignore sessions before cutoff
        if (startDate < CUTOFF_DATE) return;

        // Fortified duration parsing to strictly prevent NaN/Infinity
        let dur = parseFloat(s.duration);
        if (isNaN(dur) || dur <= 0) {
            const endDate = new Date(s.endTime);
            if (!isNaN(endDate.getTime())) {
                dur = (endDate - startDate) / 1000;
            }
        }
        if (isNaN(dur) || dur <= 0 || !isFinite(dur)) return; 
        
        cacheData.totalSecs += dur;
        if (dKey === todayKey) cacheData.todaySecs += dur;
        if (wKey === thisWeekKey) cacheData.weekSecs += dur;
        if (mKey === thisMonthKey) cacheData.monthSecs += dur;
        
        if (s.subjectId) {
            const subj = getSubjectById(s.subjectId);
            if (!isHiddenSubject(subj)) {
                cacheData.subjTotals[s.subjectId] = (cacheData.subjTotals[s.subjectId] || 0) + dur;
            }
        }
        cacheData.dailyData[dKey] = (cacheData.dailyData[dKey] || 0) + dur;
        cacheData.monthlyData[mKey] = (cacheData.monthlyData[mKey] || 0) + dur;

        if (/\(live class\)/i.test(s.notes || '') || s.type === 'class') {
            const lc = cacheData.liveClass;
            lc.totalCount++;
            lc.totalSecs += dur;
            if (mKey === thisMonthKey) lc.monthCount++;
            lc.byWeek[wKey] = (lc.byWeek[wKey] || 0) + 1;
            if (s.subjectId) {
                if (!lc.bySubject[s.subjectId]) lc.bySubject[s.subjectId] = { count: 0, totalSecs: 0 };
                lc.bySubject[s.subjectId].count++;
                lc.bySubject[s.subjectId].totalSecs += dur;
            }
        }
    });

    appCache.sessionsHash = currentHash;
    appCache.analytics = {
        version: appCache.analyticsVersion,
        generatedAt: Date.now(),
        data: cacheData
    };
}

function migrateData() {
    // Legacy FR v2/v3 migrations superseded by ACCA AA (v4)
    if (AppState.dataVersion < 4) {
        AppState.dataVersion = 4;
        saveData('system');
    }
}

window.initApp = function() {
    try {
        loadData();
        migrateData();
        rebuildAnalyticsCache(); // Must rebuild on startup for Dashboard metrics
        initTheme();
        initNavigation();
        initSubjects();
        initRetrospectiveLogging();
        initEditGoals();
        initMocksAndPractice();
        initFocusMode();
        initSchedule();
        initWorkout();
        debouncedRenderOverview();

        if (typeof window.checkForUpdates === 'function') {
            window.checkForUpdates(null);
        }
        
        // Start live clock — only update the date/time display, not full render
        if (window._overviewInterval) clearInterval(window._overviewInterval);
        window._overviewInterval = setInterval(() => {
            if (document.getElementById('view-overview').classList.contains('active')) {
                // Only update clock display elements to avoid full re-render flicker
                const now = new Date();
                const dateStr = now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
                const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
                const el = document.getElementById('currentDateDisplay');
                if (el) el.textContent = `${dateStr} • ${timeStr}`;
            }
        }, 30000); // Update every 30 seconds



        setTimeout(() => {
            document.getElementById('loadingOverlay').classList.remove('active');
        }, 500);
        
        if (AppState.currentVersion !== 'v1.0.87' && AppState.currentVersion.startsWith('v1.0')) {
        // Future migration hook if needed
    }
        
        const openAchBtn = document.getElementById('btnOpenAchievements');
        if (openAchBtn) {
            openAchBtn.addEventListener('click', () => {
                const modal = document.getElementById('achievementsModal');
                if (modal) modal.classList.add('active');
            });
        }

        const closeAchBtn = document.getElementById('closeAchievementsModalBtn');
        if (closeAchBtn) {
            closeAchBtn.addEventListener('click', () => {
                const modal = document.getElementById('achievementsModal');
                if (modal) modal.classList.remove('active');
            });
        }

        // Check for past-due upcoming mocks and alert user
        setTimeout(checkAndAlertPastDueUpcomingMocks, 1500);

    } catch (error) {
        console.error("Init Error:", error);
        document.getElementById('loadingOverlay').classList.remove('active');
    }
};

// ==========================================
// WORKOUT — Question Bank & Drill
// ==========================================

// ── Helpers ────────────────────────────────
function getWorkoutSubjectsForCourse(course) {
    if (course === 'ACCA') {
        return Object.values(AppState.accaTopics || {}).flat().map(t => t.name);
    }
    if (course === 'AIA') {
        return Object.values(AppState.aiaTopics || {}).flat().map(t => t.name);
    }
    if (course === 'ALL') {
        const all = [
            ...Object.values(AppState.accaTopics || {}).flat().map(t => t.name),
            ...Object.values(AppState.aiaTopics || {}).flat().map(t => t.name)
        ];
        return [...new Set(all)];
    }
    return [];
}

function populateWqSubjects() {
    const course = document.getElementById('wqCourse')?.value || 'ACCA';
    const sel = document.getElementById('wqSubject');
    if (!sel) return;
    const items = getWorkoutSubjectsForCourse(course);
    sel.innerHTML = items.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    
    const sourceBank = document.getElementById('wqSourceBank');
    if (sourceBank) {
        if (course === 'CSEB') {
            sourceBank.value = 'Custom';
            sourceBank.disabled = true;
            sourceBank.style.opacity = '0.5';
        } else {
            sourceBank.disabled = false;
            sourceBank.style.opacity = '1';
        }
    }
    
    populateWqSubtopicList();
}

function populateDrillSubjects() {
    const course = document.getElementById('drillCourseSelect')?.value || 'ALL';
    const sel = document.getElementById('drillSubjectSelect');
    if (!sel) return;
    if (course === 'ALL') {
        sel.innerHTML = '<option value="ALL">All Subjects</option>';
        return;
    }
    const items = getWorkoutSubjectsForCourse(course);
    sel.innerHTML = '<option value="ALL">All Subjects</option>' +
        items.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}

function populateWbSubjectFilter() {
    const course = document.getElementById('wbCourseFilter')?.value || 'ALL';
    const sel = document.getElementById('wbSubjectFilter');
    if (!sel) return;
    if (course === 'ALL') {
        sel.innerHTML = '<option value="ALL">All Subjects</option>';
        populateWbSubtopicFilter();
        return;
    }
    const items = getWorkoutSubjectsForCourse(course);
    sel.innerHTML = '<option value="ALL">All Subjects</option>' +
        items.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    
    const sourceFilter = document.getElementById('wbSourceFilter');
    if (sourceFilter) {
        if (course === 'CSEB') {
            sourceFilter.value = 'ALL';
            sourceFilter.disabled = true;
            sourceFilter.style.opacity = '0.5';
        } else {
            sourceFilter.disabled = false;
            sourceFilter.style.opacity = '1';
        }
    }
    
    populateWbSubtopicFilter();
}

function getPredefinedSubtopics(course, subject) {
    let subtopics = [];
    if (subject && subject !== 'ALL') {
        if (course === 'CSEB' && AppState.csebSyllabus && AppState.csebSyllabus[subject]) {
            subtopics = AppState.csebSyllabus[subject].map(t => t.name);
        } else if (course === 'AIA' && AppState.aiaTopics && AppState.aiaTopics[subject]) {
            subtopics = AppState.aiaTopics[subject].map(t => t.name);
        } else if (course === 'ACCA' && AppState.accaTopics && AppState.accaTopics[subject]) {
            subtopics = AppState.accaTopics[subject].map(t => t.name);
        } else if (course === 'ALL') {
            const accaArr = AppState.accaTopics?.[subject] || [];
            const aiaArr = AppState.aiaTopics?.[subject] || [];
            subtopics = [...accaArr, ...aiaArr].map(t => t.name);
        }
    }
    return subtopics;
}

function populateWbSubtopicFilter() {
    const course = document.getElementById('wbCourseFilter')?.value || 'ALL';
    const subject = document.getElementById('wbSubjectFilter')?.value || 'ALL';
    
    const filterSel = document.getElementById('wbSubtopicFilter');
    if (!filterSel) return;
    
    let pool = AppState.workoutQuestions.filter(q => !isHiddenWorkoutQuestion(q));
    if (course !== 'ALL') pool = pool.filter(q => q.course === course);
    if (subject !== 'ALL') pool = pool.filter(q => q.subject === subject);
    
    let subtopics = pool.map(q => q.subtopic).filter(Boolean);
    subtopics = subtopics.concat(getPredefinedSubtopics(course, subject));
    
    const uniqueSubtopics = [...new Set(subtopics)].sort();
    
    filterSel.innerHTML = '<option value="ALL">All Subtopics</option>' + 
        uniqueSubtopics.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}

function populateWqSubtopicList() {
    const course = document.getElementById('wqCourse')?.value || 'ACCA';
    const subject = document.getElementById('wqSubject')?.value || '';
    const subtopicSelect = document.getElementById('wqSubtopic');
    if (!subtopicSelect) return;
    
    let pool = AppState.workoutQuestions.filter(q => !isHiddenWorkoutQuestion(q));
    pool = pool.filter(q => q.course === course);
    if (subject) pool = pool.filter(q => q.subject === subject);
    
    let subtopics = pool.map(q => q.subtopic).filter(Boolean);
    subtopics = subtopics.concat(getPredefinedSubtopics(course, subject));
    
    const uniqueSubtopics = [...new Set(subtopics)].sort();
    subtopicSelect.innerHTML = '<option value="">Select Subtopic... (Optional)</option>' + 
        uniqueSubtopics.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}

// Auto-refresh subject filter when course changes
document.getElementById('wbCourseFilter')?.addEventListener('change', () => {
    populateWbSubjectFilter();
    renderWorkoutBank();
});
document.getElementById('wbSubjectFilter')?.addEventListener('change', () => {
    populateWbSubtopicFilter();
    renderWorkoutBank();
});

// ── Tab switching ───────────────────────────
window.switchWorkoutTab = function(tab, btn) {
    // Only 'bank' tab now exists — drill was removed
    const bankTab = document.getElementById('workoutBankTab');
    if (bankTab) bankTab.style.display = '';
    document.querySelectorAll('#view-workout .workout-tab-btn').forEach(b => {
        b.classList.remove('active');
        b.style.background = 'transparent';
        b.style.border = '1px solid transparent';
        b.style.color = 'var(--text-muted)';
    });
    if (btn) {
        btn.classList.add('active');
        btn.style.background = 'var(--glass-bg)';
        btn.style.border = '1px solid var(--glass-border)';
        btn.style.color = 'var(--text-main)';
    }
    renderWorkoutBank();
};

// ── Question Bank Render ─────────────────────
window.renderWorkoutBank = function() {
    const courseFilter = document.getElementById('wbCourseFilter')?.value || 'ALL';
    const subjFilter = document.getElementById('wbSubjectFilter')?.value || 'ALL';
    const subtopicFilter = document.getElementById('wbSubtopicFilter')?.value || 'ALL';
    const sourceFilter = document.getElementById('wbSourceFilter')?.value || 'ALL';
    const list = document.getElementById('workoutBankList');
    
    const wbSourceFilter = document.getElementById('wbSourceFilter');
    if (wbSourceFilter) {
        if (courseFilter === 'CSEB') {
            Array.from(wbSourceFilter.options).forEach(opt => {
                if (['Kaplan', 'BPP', 'Study Hub'].includes(opt.value)) {
                    opt.disabled = true;
                }
            });
            if (['Kaplan', 'BPP', 'Study Hub'].includes(sourceFilter)) {
                wbSourceFilter.value = 'ALL';
            }
        } else {
            Array.from(wbSourceFilter.options).forEach(opt => opt.disabled = false);
        }
    }

    if (!list) return;

    const qs = AppState.workoutQuestions;



    let filtered = qs.filter(q => !isHiddenWorkoutQuestion(q));
    if (courseFilter !== 'ALL') filtered = filtered.filter(q => q.course === courseFilter);
    if (subjFilter !== 'ALL') filtered = filtered.filter(q => q.subject === subjFilter);
    if (subtopicFilter !== 'ALL') filtered = filtered.filter(q => q.subtopic === subtopicFilter);
    if (sourceFilter !== 'ALL') filtered = filtered.filter(q => {
        if (q.sourceBank === sourceFilter) return true;
        if (q.refsBySource && Object.keys(q.refsBySource).some(k => k === sourceFilter || k.startsWith(sourceFilter + ' ('))) return true;
        return false;
    });
    const sectionFilter = document.getElementById('wbSectionFilter')?.value;
    if (sectionFilter !== undefined && sectionFilter !== 'ALL') filtered = filtered.filter(q => (q.section || '') === sectionFilter);

    const sortFilter = document.getElementById('wbSortFilter')?.value || 'TOPIC';
    filtered.sort((a, b) => {
        if (sortFilter === 'DATE_DESC') {
            const dA = new Date(a.createdAt || 0).getTime();
            const dB = new Date(b.createdAt || 0).getTime();
            return dB - dA;
        } else if (sortFilter === 'DATE_ASC') {
            const dA = new Date(a.createdAt || 0).getTime();
            const dB = new Date(b.createdAt || 0).getTime();
            return dA - dB;
        } else if (sortFilter === 'TOPIC') {
            const topicA = [a.course || '', a.subject || '', a.subtopic || ''].join('|');
            const topicB = [b.course || '', b.subject || '', b.subtopic || ''].join('|');
            if (topicA === topicB) {
                return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
            }
            return topicA.localeCompare(topicB);
        }
        return 0;
    });

    if (filtered.length === 0) {
        list.innerHTML = `<div style="text-align:center; color:var(--text-muted); padding:40px;">No questions yet. <button class="btn" onclick="openWorkoutQuestionModal()" style="margin-left:8px; padding:6px 14px;">+ Add one</button></div>`;
        return;
    }

    const diffColor = { Easy: 'var(--neon-green)', Medium: 'var(--neon-gold)', Hard: 'var(--neon-red)' };
    const globalIdxMap = new Map(AppState.workoutQuestions.filter(q => !isHiddenWorkoutQuestion(q)).map((q, i) => [q.id, i + 1]));
    list.innerHTML = filtered.map((q) => {
        const globalIdx = globalIdxMap.get(q.id) || 0;
        const tags = (q.tags || []).map(t => `<span style="background:rgba(41,151,255,0.12); color:var(--neon-blue); padding:2px 8px; border-radius:12px; font-size:0.72rem; margin-right:4px;">${escapeHtml(t)}</span>`).join('');
        
        let sourceBadges = '';
        if (q.refsBySource) {
            sourceBadges = Object.keys(q.refsBySource).map(k => `<span style="background:var(--glass-hover); color:var(--neon-gold); padding:2px 8px; border-radius:10px; font-size:0.72rem; font-weight:700; margin-left:4px;">${escapeHtml(k)}</span>`).join('');
        } else if (q.sourceBank && q.sourceBank !== 'Custom' && q.sourceBank !== 'Mixed') {
            const sLabel = q.section ? `${q.sourceBank} (Sec ${q.section})` : q.sourceBank;
            sourceBadges = `<span style="background:var(--glass-hover); color:var(--neon-gold); padding:2px 8px; border-radius:10px; font-size:0.72rem; font-weight:700; margin-left:4px;">${escapeHtml(sLabel)}</span>`;
        }

        // Build fallback body text from ref data if no custom question text
        let bodyQ = q.question || '';
        let bodyA = q.answer || '';
        if (!bodyQ) {
            if (q.refsBySource) {
                bodyQ = Object.entries(q.refsBySource).map(([k,v]) => `[${k}] ${v}`).join('\n');
            } else if (q.ref && q.sourceBank && q.sourceBank !== 'Custom') {
                bodyQ = `[${q.sourceBank}${q.section ? ` (Sec ${q.section})` : ''}] ${q.ref}`;
            }
        }

        return `
        <div class="chart-card" style="margin-bottom:12px; padding:16px 20px;" id="wq-card-${q.id}">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap;">
                <div style="flex:1; min-width:200px;">
                    <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
                        <span style="font-size:0.75rem; color:var(--text-muted); font-weight:700;">Q${globalIdx}</span>
                        <span style="background:rgba(41,151,255,0.15); color:var(--neon-blue); padding:2px 8px; border-radius:10px; font-size:0.72rem; font-weight:700;">${escapeHtml(q.course)}</span>
                        <span style="background:rgba(100,100,100,0.15); color:var(--text-muted); padding:2px 8px; border-radius:10px; font-size:0.72rem;">${escapeHtml(q.subject)}</span>
                        ${q.section ? `<span style="background:rgba(180,100,255,0.15); color:#c77dff; border:1px solid rgba(180,100,255,0.35); padding:2px 9px; border-radius:10px; font-size:0.72rem; font-weight:700;">Sec. ${escapeHtml(q.section)}</span>` : ''}
                        ${q.createdAt ? `<span style="font-size:0.7rem; color:var(--text-muted); margin-left:4px;">${q.createdAt.split('T')[0]}</span>` : ''}
                        ${q.subtopic ? `<span style="background:rgba(200,200,200,0.15); color:var(--text-muted); padding:2px 8px; border-radius:10px; font-size:0.72rem;">&#127991; ${escapeHtml(q.subtopic)}</span>` : ''}
                        <span style="color:${diffColor[q.difficulty] || 'var(--text-muted)'}; font-size:0.72rem; font-weight:700;">${q.difficulty}</span>
                        ${sourceBadges}
                        ${tags}
                    </div>
                    ${bodyQ ? `<div style="font-weight:600; font-size:0.95rem; line-height:1.4; margin-bottom:8px; white-space:pre-wrap;">${escapeHtml(bodyQ)}</div>` : ''}
                    ${bodyA ? `<details style="cursor:pointer;">
                        <summary style="font-size:0.82rem; color:var(--neon-green); font-weight:600; user-select:none;">&#9654; Show Answer</summary>
                        <div style="margin-top:8px; padding:10px; background:rgba(48,209,88,0.06); border-radius:8px; font-size:0.88rem; line-height:1.5; color:var(--text-main); white-space:pre-wrap;">${escapeHtml(bodyA)}</div>
                    </details>` : ''}
                </div>
                <div style="display:flex; flex-direction:column; gap:6px; flex-shrink:0;">
                    <button onclick="openWorkoutQuestionModal('${q.id}')" style="background:transparent; color:var(--neon-blue); border:1px solid var(--glass-border); border-radius:8px; padding:5px 10px; cursor:pointer; font-size:0.8rem;">&#9998; Edit</button>
                    <button onclick="deleteWorkoutQuestion('${q.id}')" style="background:transparent; color:var(--neon-red); border:1px solid var(--glass-border); border-radius:8px; padding:5px 10px; cursor:pointer; font-size:0.8rem;">&#128465; Del</button>
                </div>
            </div>
        </div>`;
    }).join('');
};

// ── Open / Save Question Modal ───────────────
window.openWorkoutQuestionModal = function(id) {
    const modal = document.getElementById('workoutQuestionModal');
    document.getElementById('workoutModalTitle').textContent = id ? 'Edit Question' : 'Add Question';
    document.getElementById('wqEditId').value = id || '';
    populateWqSubjects();

    if (id) {
        const q = AppState.workoutQuestions.find(x => x.id === id);
        if (!q) return;
        document.getElementById('wqCourse').value = q.course;
        populateWqSubjects();
        document.getElementById('wqSubject').value = q.subject;
        populateWqSubtopicList();
        document.getElementById('wqSubtopic').value = q.subtopic || '';
        document.getElementById('wqQuestion').value = q.question || '';
        document.getElementById('wqAnswer').value = q.answer || '';
        if (q.refsBySource && Object.keys(q.refsBySource).length > 0) {
            document.getElementById('wqSourceBank').value = 'Mixed';
            document.getElementById('wqRef').value = Object.entries(q.refsBySource).map(([k, v]) => `${k}: ${v}`).join(' | ');
        } else {
            document.getElementById('wqSourceBank').value = q.sourceBank || 'Custom';
            document.getElementById('wqRef').value = q.ref || '';
        }

        document.getElementById('wqDifficulty').value = q.difficulty || 'Medium';
        document.getElementById('wqTags').value = (q.tags || []).join(', ');
        document.getElementById('wqDate').value = q.createdAt ? q.createdAt.split('T')[0] : TimeUtils.getDateKey();
        document.getElementById('wqSection').value = q.section || '';
    } else {
        document.getElementById('wqCourse').value = 'ACCA';
        populateWqSubjects();
        document.getElementById('wqSubtopic').value = '';
        document.getElementById('wqSourceBank').value = 'Custom';
        document.getElementById('wqRef').value = '';
        document.getElementById('wqQuestion').value = '';
        document.getElementById('wqAnswer').value = '';
        document.getElementById('wqDifficulty').value = 'Medium';
        document.getElementById('wqTags').value = '';
        document.getElementById('wqDate').value = TimeUtils.getDateKey();
        document.getElementById('wqSection').value = '';
    }
    modal.classList.add('active');
};

window.mergeAndSortRefs = function(ref1, ref2) {
    if (!ref1) return ref2 || '';
    if (!ref2) return ref1 || '';
    const parts = [...ref1.split(','), ...ref2.split(',')].map(p => p.trim()).filter(Boolean);
    const uniqueParts = [...new Set(parts)];
    
    uniqueParts.sort((a, b) => {
        const numA = parseInt((a.match(/\d+/) || ['0'])[0], 10);
        const numB = parseInt((b.match(/\d+/) || ['0'])[0], 10);
        return numA - numB;
    });
    
    return uniqueParts.join(', ');
};

window.saveWorkoutQuestion = function() {
    const id = document.getElementById('wqEditId').value;
    const course = document.getElementById('wqCourse').value;
    const subject = document.getElementById('wqSubject').value;
    const subtopic = document.getElementById('wqSubtopic').value.trim();
    const sourceBank = document.getElementById('wqSourceBank').value;
    const ref = document.getElementById('wqRef').value.trim();
    let question = document.getElementById('wqQuestion').value.trim();
    let answer = document.getElementById('wqAnswer').value.trim();
    
    if (!question && !ref) {
        alert('Please enter a question or provide a Q Reference.');
        return;
    }
    
    const difficulty = document.getElementById('wqDifficulty').value;
    const tags = document.getElementById('wqTags').value.split(',').map(t => t.trim()).filter(Boolean);
    const dateInput = document.getElementById('wqDate').value;
    const createdAt = dateInput ? new Date(dateInput).toISOString() : new Date().toISOString();
    const section = document.getElementById('wqSection')?.value || '';

    if (id) {
        const q = AppState.workoutQuestions.find(x => x.id === id);
        if (q) { 
            let newRefsBySource = q.refsBySource;
            if (sourceBank === 'Mixed' && ref.includes(':')) {
                newRefsBySource = {};
                ref.split('|').forEach(part => {
                    const [k, v] = part.split(':').map(s => s.trim());
                    if (k && v) newRefsBySource[k] = v;
                });
            } else if (sourceBank !== 'Mixed') {
                newRefsBySource = null;
            }
            Object.assign(q, { course, subject, subtopic, section, sourceBank, ref, refsBySource: newRefsBySource, question, answer, difficulty, tags, createdAt, updatedAt: new Date().toISOString() }); 
        }
    } else {
        const existing = AppState.workoutQuestions.find(q => 
            q.course === course && 
            q.subject === subject && 
            q.subtopic === subtopic
        );

        if (existing && ref) {
            if (!existing.refsBySource) {
                existing.refsBySource = {};
                if (existing.sourceBank && existing.sourceBank !== 'Mixed' && existing.ref) {
                    const oldKey = existing.section ? `${existing.sourceBank} (Sec ${existing.section})` : existing.sourceBank;
                    existing.refsBySource[oldKey] = existing.ref;
                }
            }

            const oldRefsBySource = { ...existing.refsBySource };
            const sourceKey = section ? `${sourceBank} (Sec ${section})` : sourceBank;
            const oldRef = existing.refsBySource[sourceKey] || '';
            const mergedRef = mergeAndSortRefs(oldRef, ref);
            existing.refsBySource[sourceKey] = mergedRef;
            
            const oldAutoLinesQ = [];
            const oldAutoLinesA = [];
            Object.entries(oldRefsBySource).forEach(([k, v]) => {
                oldAutoLinesQ.push(`[${k}] ${v}`);
                oldAutoLinesA.push(`(Refer to ${k} Question Bank for ${v})`);
            });
            const oldAutoQ = oldAutoLinesQ.join('\n\n');
            const oldAutoA = oldAutoLinesA.join('\n\n');

            const newAutoLinesQ = [];
            const newAutoLinesA = [];
            Object.entries(existing.refsBySource).forEach(([k, v]) => {
                newAutoLinesQ.push(`[${k}] ${v}`);
                newAutoLinesA.push(`(Refer to ${k} Question Bank for ${v})`);
            });
            const newAutoQ = newAutoLinesQ.join('\n\n');
            const newAutoA = newAutoLinesA.join('\n\n');

            if (existing.question === oldAutoQ || !existing.question) {
                existing.question = newAutoQ;
            } else if (question !== `[${sourceBank}] ${ref}` && question) {
                existing.question += '\n\n' + question;
            }
            
            if (existing.answer === oldAutoA || !existing.answer) {
                existing.answer = newAutoA;
            } else if (answer !== `(Refer to ${sourceBank} Question Bank for ${ref})` && answer) {
                existing.answer += '\n\n' + answer;
            }

            existing.sourceBank = 'Mixed';
            if (existing.section && existing.section !== section) {
                existing.section = ''; // Clear master section badge if they differ
            }
            existing.ref = Object.entries(existing.refsBySource).map(([k, v]) => `${k}: ${v}`).join(' | ');
            existing.updatedAt = new Date().toISOString();
        } else {
            const refsBySource = {};
            const sourceKey = section ? `${sourceBank} (Sec ${section})` : sourceBank;
            if (ref) refsBySource[sourceKey] = ref;

            AppState.workoutQuestions.push({
                id: generateId(), course, subject, subtopic, section, sourceBank, ref, question, answer, difficulty, tags,
                refsBySource, createdAt, timesAttempted: 0, timesCorrect: 0
            });
        }
    }

    // Permanently group by Topic so Q-numbers are sequential for the same topic
    AppState.workoutQuestions.sort((a, b) => {
        const topicA = [a.course || '', a.subject || '', a.subtopic || ''].join('|');
        const topicB = [b.course || '', b.subject || '', b.subtopic || ''].join('|');
        if (topicA === topicB) {
            return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
        }
        return topicA.localeCompare(topicB);
    });

    saveData('workout');
    document.getElementById('workoutQuestionModal').classList.remove('active');
    renderWorkoutBank();
    addNotification('Question Saved', `${course} · ${subject}`, 'success');
};

window.deleteWorkoutQuestion = function(id) {
    if (!confirm('Delete this question?')) return;
    AppState.workoutQuestions = AppState.workoutQuestions.filter(q => q.id !== id);
    saveData('workout');
    renderWorkoutBank();
};

// ── Init ─────────────────────────────────────
function initWorkout() {
    populateWbSubjectFilter();
    renderWorkoutBank();
}

// ==========================================
// MOCKS & PRACTICE
// ==========================================
function renderPracticeTotals() {
    const attemptedTxt = document.getElementById('practiceAttemptedTxt');
    const correctTxt = document.getElementById('practiceCorrectTxt');
    
    // Check if we should filter based on dropdown selections
    const courseFilter = document.getElementById('practiceCourseInput')?.value;
    const areaFilter = document.getElementById('practiceAreaInput')?.value;
    const topicFilter = document.getElementById('practiceTopicInput')?.value;

    let totalAtt = 0, totalCor = 0;
    if (Array.isArray(AppState.questionPractice)) {
        let filteredPractice = AppState.questionPractice.filter(p => !isHiddenPractice(p));
        if (courseFilter && courseFilter !== '') filteredPractice = filteredPractice.filter(p => p.course === courseFilter);
        if (areaFilter && areaFilter !== '') filteredPractice = filteredPractice.filter(p => p.syllabusArea === areaFilter);
        if (topicFilter && topicFilter !== '') filteredPractice = filteredPractice.filter(p => p.topic === topicFilter);

        filteredPractice.forEach(p => { totalAtt += (p.attempted || 0); totalCor += (p.correct || 0); });
    } else {
        totalAtt = AppState.questionPractice.attempted || 0;
        totalCor = AppState.questionPractice.correct || 0;
    }
    
    if (attemptedTxt) attemptedTxt.textContent = totalAtt;
    if (correctTxt) correctTxt.innerHTML = `${totalCor} <span style="font-size:1rem; color: var(--text-muted);">(${totalAtt > 0 ? Math.round((totalCor/totalAtt)*100) : 0}%)</span>`;
}

function initMocksAndPractice() {

    const courseSelect = document.getElementById('practiceCourseInput');
    const areaSelect = document.getElementById('practiceAreaInput');
    const topicSelect = document.getElementById('practiceTopicInput');
    
    const populatePracticeAreas = (course) => {
        if(!areaSelect) return;
        areaSelect.innerHTML = '<option value="">Select Area</option>';
        const syllabusObj = getCourseSyllabusObj(course);
        const areas = Object.keys(syllabusObj);
        areas.forEach(area => {
            const opt = document.createElement('option');
            opt.value = area;
            opt.textContent = area;
            areaSelect.appendChild(opt);
        });
        const fallbackOpt = document.createElement('option');
        fallbackOpt.value = 'General';
        fallbackOpt.textContent = 'General';
        areaSelect.appendChild(fallbackOpt);
        
        if(topicSelect) {
            topicSelect.innerHTML = '<option value="">Select Topic</option>';
        }

        // Auto-select the first valid area to prevent an empty topics dropdown bug
        if (areas.length > 0) {
            areaSelect.selectedIndex = 1; // 1 because 0 is "Select Area"
            populatePracticeTopics(course, areas[0]);
        }
    };

    const populatePracticeTopics = (course, area) => {
        if(!topicSelect) return;
        topicSelect.innerHTML = '<option value="">Select Topic</option>';
        if(!area) return;
        const syllabusObj = getCourseSyllabusObj(course);
        const topics = syllabusObj[area] || [];
        if (!Array.isArray(topics)) return;
        
        topics.forEach(t => {
            const opt = document.createElement('option');
            opt.value = t.name;
            opt.textContent = t.name;
            topicSelect.appendChild(opt);
        });
    };
    
    if(courseSelect) {
        courseSelect.onchange = (e) => {
            populatePracticeAreas(e.target.value);
            renderPracticeTotals();
            renderPracticeHistory();
        };
        if (areaSelect) {
            areaSelect.onchange = (e) => {
                populatePracticeTopics(courseSelect.value, e.target.value);
                renderPracticeTotals();
                renderPracticeHistory();
            };
        }
        if (topicSelect) {
            topicSelect.onchange = () => {
                renderPracticeTotals();
                renderPracticeHistory();
            };
        }
        populatePracticeAreas(courseSelect.value);
    }
    
    renderPracticeTotals();
    renderPracticeHistory();

    const addBtn = document.getElementById('practiceAddBtn');
    if (addBtn) {
        addBtn.onclick = () => {
        const addAtt = parseInt(document.getElementById('practiceAddAttempted').value, 10) || 0;
        const addCor = parseInt(document.getElementById('practiceAddCorrect').value, 10) || 0;
        if (addAtt < 1) return alert('Questions attempted must be at least 1.');
        if (addCor < 0 || addCor > addAtt) return alert('Correct answers must be between 0 and Attempted.');
        
        const c = document.getElementById('practiceCourseInput')?.value;
        const areaVal = document.getElementById('practiceAreaInput')?.value;
        
        if (!c || !areaVal) return alert('Please select a Course and Syllabus Area.');
        
        const topicVal = document.getElementById('practiceTopicInput')?.value || '';
        const confVal = document.getElementById('practiceConfidenceInput')?.value || 'Medium';
        const notesVal = document.getElementById('practiceNotesInput')?.value || '';
        
        if (!Array.isArray(AppState.questionPractice)) {
            // Migrate legacy object to array
            const legacyAtt = AppState.questionPractice.attempted || 0;
            const legacyCor = AppState.questionPractice.correct || 0;
            AppState.questionPractice = [];
            if(legacyAtt > 0) {
                AppState.questionPractice.push({ id: generateId(), date: new Date().toISOString(), course: 'Legacy', syllabusArea: 'General', topic: '', confidence: 'Medium', attempted: legacyAtt, correct: legacyCor });
            }
        }
        
        AppState.questionPractice.push({
            id: generateId(),
            date: new Date().toISOString(),
            course: c,
            syllabusArea: areaVal,
            topic: topicVal,
            confidence: confVal,
            attempted: addAtt,
            correct: addCor,
            notes: notesVal
        });
        
        saveData('practice');
        
        document.getElementById('practiceAddAttempted').value = '';
        document.getElementById('practiceAddCorrect').value = '';
        if(document.getElementById('practiceNotesInput')) document.getElementById('practiceNotesInput').value = '';
        renderPracticeTotals();
        renderPracticeHistory();
        debouncedRenderAnalytics();
    };
    }

    const saveMockBtn = document.getElementById('saveMockBtn');
    const mockCourseSelect = document.getElementById('mockCourseInput');
    const mockAreaSelect = document.getElementById('mockAreaInput');

    const mockTopicSelect = document.getElementById('mockTopicInput');

    const populateMockAreas = (course) => {
        if(!mockAreaSelect) return;
        mockAreaSelect.innerHTML = '<option value="">General</option>';
        const syllabusObj = getCourseSyllabusObj(course);
        Object.keys(syllabusObj).forEach(area => {
            const opt = document.createElement('option');
            opt.value = area;
            opt.textContent = area;
            mockAreaSelect.appendChild(opt);
        });
    };
    
    const populateMockTopics = (course, area) => {
        if(!mockTopicSelect) return;
        mockTopicSelect.innerHTML = '<option value="">All Topics</option>';
        const addSelect = document.getElementById('mockTopicAddSelect');
        if(addSelect) addSelect.innerHTML = '';
        if(!area || area === 'General') return;
        
        const syllabusObj = getCourseSyllabusObj(course);
        const topics = syllabusObj[area];
        if (topics && Array.isArray(topics)) {
            topics.forEach(t => {
                const name = t.name || t.topic || t;
                const opt = document.createElement('option');
                opt.value = name;
                opt.textContent = name;
                mockTopicSelect.appendChild(opt);
                if(addSelect) {
                    const opt2 = document.createElement('option');
                    opt2.value = name;
                    opt2.textContent = name;
                    addSelect.appendChild(opt2);
                }
            });
        }
    };

    if(mockCourseSelect) {
        mockCourseSelect.onchange = (e) => {
            populateMockAreas(e.target.value);
            populateMockTopics(e.target.value, '');
        };
        populateMockAreas(mockCourseSelect.value);
        populateMockTopics(mockCourseSelect.value, mockAreaSelect?.value || 'General');
    }
    
    if(mockAreaSelect) {
        mockAreaSelect.onchange = (e) => {
            const course = document.getElementById('mockCourseInput').value;
            populateMockTopics(course, e.target.value);
        };
    }

    if (saveMockBtn) {
        saveMockBtn.onclick = () => {
        const course = document.getElementById('mockCourseInput').value;
        const area = document.getElementById('mockAreaInput').value || 'General';
        const topic = document.getElementById('mockTopicInput')?.value || '';
        const name = (document.getElementById('mockNameInput').value || '').trim();
        const rawScore = parseFloat(document.getElementById('mockScoreInput').value);
        const rawMax = parseFloat(document.getElementById('mockMaxScoreInput').value);
        const score = isNaN(rawScore) ? 0 : rawScore;
        const max = isNaN(rawMax) ? 100 : rawMax;
        const notes = document.getElementById('mockNotesInput')?.value || '';
        let topicsCovered = [];
        try { topicsCovered = JSON.parse(document.getElementById('mockTopicsJson')?.value || '[]'); } catch(e) {}
        
        if (!name) return alert('Mock Name is required!');
        if (max <= 0) return alert('Max Score must be greater than 0.');
        if (score < 0 || score > max) return alert('Score must be between 0 and Max Score.');
        
        AppState.mockTests.push({
            id: generateId(),
            date: new Date().toISOString(),
            course: course,
            syllabusArea: area,
            topic: topic,
            topicsCovered: topicsCovered,
            name: name,
            score: score,
            maxScore: max,
            notes: notes
        });
        
        saveData('mocks');

        // Auto-remove matching upcoming mock (by ID if shortcut used, or by loose name+course match)
        const nameLower = name.toLowerCase().trim().replace(/[^a-z0-9]/g, '');
        const before = (AppState.upcomingMocks || []).length;
        AppState.upcomingMocks = (AppState.upcomingMocks || []).filter(m => {
            if (window._linkedUpcomingMockId && m.id === window._linkedUpcomingMockId) return false;
            return !((m.name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '') === nameLower && m.course === course);
        });
        window._linkedUpcomingMockId = null;
        if (AppState.upcomingMocks.length < before) {
            saveData('upcomingMocks');
            renderExams(); // refresh dashboard countdown cards
            renderUpcomingMocksInMocks(); // refresh the mocks section list
            addNotification('✅ Mock Result Logged', `"${name}" removed from upcoming exams. Well done!`, 'success');
        }

        document.getElementById('mockNameInput').value = '';
        document.getElementById('mockScoreInput').value = '';
        if(document.getElementById('mockNotesInput')) document.getElementById('mockNotesInput').value = '';
        // reset topic tags
        const tagsContainer = document.getElementById('mockTopicTagsContainer');
        if(tagsContainer) tagsContainer.innerHTML = '';
        const topicsJson = document.getElementById('mockTopicsJson');
        if(topicsJson) topicsJson.value = '[]';
        renderMocksHistory();
        debouncedRenderAnalytics();
    };
    }


    renderMocksHistory();
}

function renderMockTotals() {
    const container = document.getElementById('analyticsMockSummary');
    if (!container) return;
    
    const mocks = AppState.mockTests || [];
    const courseMocks = mocks.filter(m => !isHiddenMock(m) && m.course === currentMockAnalyticsTab);
    
    if (courseMocks.length === 0) {
        container.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; background: var(--glass-bg); padding: 15px; border-radius: 12px; border: 1px solid var(--glass-border);">
                <div style="text-align: left;">
                    <div class="stat-label">Total Mocks Taken (${currentMockAnalyticsTab})</div>
                    <div class="stat-value">0</div>
                </div>
                <div style="text-align: right;">
                    <div class="stat-label">Average Score</div>
                    <div class="stat-value text-blue">0%</div>
                </div>
            </div>
        `;
        return;
    }
    
    let totalScorePct = 0;
    
    courseMocks.forEach(m => {
        const pct = (m.score / (m.maxScore || 1));
        totalScorePct += pct;
    });
    
    const avg = Math.round((totalScorePct / courseMocks.length) * 100);
    
    container.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; background: var(--glass-bg); padding: 15px; border-radius: 12px; border: 1px solid var(--glass-border);">
            <div style="text-align: left;">
                <div class="stat-label">Total Mocks Taken (${currentMockAnalyticsTab})</div>
                <div class="stat-value">${courseMocks.length}</div>
            </div>
            <div style="text-align: right;">
                <div class="stat-label">Average Score</div>
                <div class="stat-value text-blue">${avg}%</div>
            </div>
        </div>
    `;
}

function renderMocksHistory() {
    const tbody = document.getElementById('mocksTableBody');
    if(!tbody) return;
    tbody.innerHTML = '';
    
    const sorted = [...AppState.mockTests].filter(m => !isHiddenMock(m)).sort((a,b) => new Date(b.date) - new Date(a.date));
    if(sorted.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:20px;">No mock exams logged</td></tr>';
        return;
    }
    
    const frag = document.createDocumentFragment();
    sorted.forEach(m => {
        const pct = Math.round((m.score / (m.maxScore || 1)) * 100);
        let color = 'var(--neon-green)';
        if(pct < 50) color = 'var(--neon-red)';
        else if(pct < 75) color = 'var(--neon-gold)';

        const topicChips = (m.topicsCovered && m.topicsCovered.length > 0)
            ? m.topicsCovered.map(t => `<span style="background:rgba(41,151,255,0.12); color:var(--neon-blue); border:1px solid rgba(41,151,255,0.3); padding:2px 8px; border-radius:12px; font-size:0.7rem; font-weight:600; margin-right:4px;">${escapeHtml(t)}</span>`).join('')
            : '';
        const md = parseLocalDate(m.date);
        const mDateStr = md ? md.toLocaleDateString() : escapeHtml(m.date || '-');
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid var(--glass-border)';
        tr.innerHTML = `
            <td style="padding:15px 10px;">${mDateStr}</td>
            <td style="padding:15px 10px;">
                <div class="mock-name-title" style="font-weight: 600; color: var(--text-main); word-break: break-word; line-height: 1.3;"></div>
                <div style="font-size: 0.8em; color: var(--text-muted); margin-top: 4px;">
                    ${escapeHtml(m.course)} - ${escapeHtml(m.syllabusArea)}
                    ${m.topic && m.topic !== 'All Topics' && m.topic !== '' ? ' &bull; ' + escapeHtml(m.topic) : ''}
                </div>
                ${topicChips ? `<div style="margin-top:6px; display:flex; flex-wrap:wrap; gap:4px;">${topicChips}</div>` : ''}
            </td>
            <td style="padding:15px 10px;">${escapeHtml(String(m.score ?? 0))} / ${escapeHtml(String(m.maxScore ?? 100))} (<span style="color:${color}; font-weight:700;">${pct}%</span>)</td>
            <td style="padding:15px 10px; text-align:right; min-width: 150px;">
                <a href="#" style="color:var(--neon-blue); margin-right:8px; font-size:0.85rem; text-decoration:none;" onclick="event.preventDefault(); editMock('${escapeHtml(m.id)}')">Edit</a>
                <a href="#" style="color:var(--neon-red); font-size:0.85rem; text-decoration:none;" onclick="event.preventDefault(); deleteMock('${escapeHtml(m.id)}')">Delete</a>
            </td>
        `;
        tr.querySelector('.mock-name-title').textContent = m.name || '';
        frag.appendChild(tr);
    });
    tbody.appendChild(frag);
}

// ==========================================
// UPCOMING MOCK EXAMS FEATURE
// ==========================================

/**
 * Called on startup: fires a notification for each upcoming mock exam
 * that has already passed (so user is reminded to log the result).
 */
function checkAndAlertPastDueUpcomingMocks() {


    const today = new Date();
    today.setHours(0,0,0,0);
    const mocks = (AppState.upcomingMocks || []).filter(m => !isHiddenMock(m));
    mocks.forEach(mock => {
        if (!mock.date) return;
        const examDate = parseLocalDate(mock.date);
        if (!examDate) return;
        examDate.setHours(0,0,0,0);
        const diffDays = Math.ceil((examDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        // Alert for today and overdue (within 14 days)
        if (diffDays <= 0 && diffDays >= -14) {
            const label = diffDays === 0 ? 'is today' : `was ${Math.abs(diffDays)} day${Math.abs(diffDays) > 1 ? 's' : ''} ago`;
            addNotification(
                `📋 Mock Exam: ${mock.name}`,
                `Your ${mock.course} mock "${mock.name}" ${label}. Don't forget to log your result in Mock Exams!`,
                'warning'
            );
        }
    });
}

function renderUpcomingMocksInMocks() {
    const wrapper = document.getElementById('upcomingMocksBetaContainer');
    if (wrapper) wrapper.style.display = 'block';

    const container = document.getElementById('upcomingMocksListInMocks');
    if (!container) return;

    const today = new Date();
    today.setHours(0,0,0,0);

    const upcoming = (AppState.upcomingMocks || []).filter(m => !isHiddenMock(m)).sort((a, b) => new Date(a.date) - new Date(b.date));

    if (upcoming.length === 0) {
        container.innerHTML = `<div style="text-align:center; color:var(--text-muted); padding:20px 0; font-style:italic;">No upcoming mock exams scheduled.<br><button onclick="openAddUpcomingMockModal()" style="margin-top:12px; background:var(--neon-blue); color:#fff; border:none; border-radius:10px; padding:10px 22px; cursor:pointer; font-weight:700; touch-action:manipulation;">+ Schedule First Mock</button></div>`;
        return;
    }

    container.innerHTML = '';
    upcoming.forEach(mock => {
        const examDate = parseLocalDate(mock.date);
        if (!examDate) return;
        examDate.setHours(0,0,0,0);
        const diffDays = Math.ceil((examDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

        let badgeText, badgeBg;
        if (diffDays > 0) {
            badgeText = `${diffDays}d left`;
            badgeBg = diffDays > 14 ? 'var(--neon-green)' : diffDays > 7 ? '#FFD60A' : 'var(--neon-red)';
        } else if (diffDays === 0) {
            badgeText = 'Today!';
            badgeBg = '#FF9F0A';
        } else {
            badgeText = `${Math.abs(diffDays)}d ago`;
            badgeBg = '#6E6E73';
        }

        const row = document.createElement('div');
        row.style.cssText = 'display:flex; align-items:center; gap:12px; padding:14px 16px; background:var(--glass-bg); border:1px solid var(--glass-border); border-radius:14px; margin-bottom:10px; flex-wrap:wrap;';
        row.innerHTML = `
            <div style="flex:1; min-width:150px;">
                <div style="font-weight:700; color:var(--text-main); font-size:1rem; word-break: break-word; line-height: 1.3;">${escapeHtml(mock.name)}</div>
                <div style="font-size:0.82rem; color:var(--text-muted); margin-top:4px;">
                    ${escapeHtml(mock.course)}${mock.syllabusArea ? ' &middot; ' + escapeHtml(mock.syllabusArea) : ''}
                    &middot; ${examDate.toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric'})}
                </div>
                ${mock.notes ? `<div style="font-size:0.8rem; color:var(--text-muted); margin-top:4px; font-style:italic; word-break: break-word;">${escapeHtml(mock.notes)}</div>` : ''}
            </div>
            <span style="background:${badgeBg}; color:#000; font-weight:800; font-size:0.8rem; padding:4px 12px; border-radius:20px; white-space:nowrap; flex-shrink:0;">${badgeText}</span>
            <div style="display:flex; gap:8px; flex-shrink:0; flex-wrap:wrap;">
                ${diffDays <= 0 ? `<button onclick="logResultForUpcomingMock('${escapeHtml(mock.id)}')" style="background:var(--neon-blue); color:#fff; border:none; border-radius:10px; padding:8px 14px; cursor:pointer; font-weight:700; font-size:0.82rem; touch-action:manipulation;">&#x1F4DD; Log Result</button>` : ''}
                <button onclick="openEditUpcomingMockModal('${escapeHtml(mock.id)}')" style="background:var(--glass-hover); color:var(--text-main); border:1px solid var(--glass-border); border-radius:10px; padding:8px 14px; cursor:pointer; font-size:0.82rem; touch-action:manipulation;">Edit</button>
                <button onclick="deleteUpcomingMock('${escapeHtml(mock.id)}')" style="background:rgba(255,69,58,0.1); color:var(--neon-red); border:1px solid rgba(255,69,58,0.3); border-radius:10px; padding:8px 14px; cursor:pointer; font-size:0.82rem; touch-action:manipulation;">Delete</button>
            </div>
        `;
        container.appendChild(row);
    });
}

function renderUpcomingMocksInPlanner() {
    const container = document.getElementById('scheduleListContainer');
    if (!container) return;
    container.innerHTML = '';

    const today = new Date();
    today.setHours(0,0,0,0);

    const upcoming = (AppState.upcomingMocks || []).filter(m => !isHiddenMock(m)).sort((a, b) => new Date(a.date) - new Date(b.date));

    if (upcoming.length === 0) {
        container.innerHTML = `
            <div style="text-align:center; padding:40px; color:var(--text-muted);">
                <div style="font-size:2.5rem; margin-bottom:12px;">📋</div>
                <div style="font-size:1rem; font-weight:600; margin-bottom:8px;">No Upcoming Mocks Scheduled</div>
                <div style="font-size:0.9rem; margin-bottom:20px;">Plan your next mock exam to stay on track.</div>
                <button onclick="openAddUpcomingMockModal()" style="background:var(--neon-blue); color:#fff; border:none; border-radius:12px; padding:12px 28px; cursor:pointer; font-weight:700; font-size:1rem; touch-action:manipulation;">+ Schedule Mock Exam</button>
            </div>`;
        return;
    }

    upcoming.forEach(mock => {
        const examDate = parseLocalDate(mock.date);
        if (!examDate) return;
        examDate.setHours(0,0,0,0);
        const diffDays = Math.ceil((examDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

        let badgeText, badgeBg, statusIcon;
        if (diffDays > 0) {
            badgeText = `${diffDays} days left`;
            badgeBg = diffDays > 14 ? 'rgba(48,209,88,0.15)' : diffDays > 7 ? 'rgba(255,214,10,0.15)' : 'rgba(255,69,58,0.15)';
            statusIcon = diffDays > 14 ? '🟢' : diffDays > 7 ? '🟡' : '🔴';
        } else if (diffDays === 0) {
            badgeText = 'Today!';
            badgeBg = 'rgba(255,159,10,0.15)';
            statusIcon = '🔥';
        } else {
            badgeText = 'Awaiting result';
            badgeBg = 'rgba(110,110,115,0.15)';
            statusIcon = '⏳';
        }

        const card = document.createElement('div');
        card.style.cssText = `background:var(--glass-bg); border:1px solid var(--glass-border); border-radius:16px; padding:18px 20px; display:flex; gap:16px; align-items:flex-start; flex-wrap:wrap;`;
        card.innerHTML = `
            <div style="flex-shrink:0; width:48px; height:48px; border-radius:14px; background:rgba(255,159,10,0.12); border:1px solid rgba(255,159,10,0.25); display:flex; align-items:center; justify-content:center; font-size:1.5rem;">${statusIcon}</div>
            <div style="flex:1; min-width:180px;">
                <div style="font-weight:700; font-size:1.05rem; color:var(--text-main); word-break: break-word; line-height: 1.3;">${escapeHtml(mock.name)}</div>
                <div style="font-size:0.85rem; color:var(--text-muted); margin-top:6px;">
                    ${escapeHtml(mock.course)}${mock.syllabusArea ? ' &middot; ' + escapeHtml(mock.syllabusArea) : ''}
                </div>
                <div style="font-size:0.85rem; color:var(--text-muted); margin-top:4px;">📅 ${examDate.toLocaleDateString('en-GB', {day:'numeric', month:'long', year:'numeric'})}</div>
                ${mock.notes ? `<div style="font-size:0.82rem; color:var(--text-muted); margin-top:8px; font-style:italic; padding:8px 12px; background:var(--glass-hover); border-radius:8px; word-break: break-word;">${escapeHtml(mock.notes)}</div>` : ''}
                <div style="margin-top:10px; display:inline-block; background:${badgeBg}; padding:4px 14px; border-radius:20px; font-size:0.82rem; font-weight:700; color:var(--text-main);">${badgeText}</div>
            </div>
            <div style="display:flex; flex-direction:column; gap:8px; flex-shrink:0;">
                ${diffDays <= 0 ? `<button onclick="logResultForUpcomingMock('${escapeHtml(mock.id)}')" style="background:var(--neon-blue); color:#fff; border:none; border-radius:10px; padding:9px 16px; cursor:pointer; font-weight:700; font-size:0.85rem; touch-action:manipulation; white-space:nowrap;">&#x1F4DD; Log Result</button>` : ''}
                <button onclick="openEditUpcomingMockModal('${escapeHtml(mock.id)}')" style="background:var(--glass-hover); color:var(--text-main); border:1px solid var(--glass-border); border-radius:10px; padding:9px 16px; cursor:pointer; font-size:0.85rem; touch-action:manipulation;">✏️ Edit</button>
                <button onclick="deleteUpcomingMock('${escapeHtml(mock.id)}')" style="background:rgba(255,69,58,0.1); color:var(--neon-red); border:1px solid rgba(255,69,58,0.3); border-radius:10px; padding:9px 16px; cursor:pointer; font-size:0.85rem; touch-action:manipulation;">🗑️ Delete</button>
            </div>
        `;
        container.appendChild(card);
    });
}

let _editingUpcomingMockId = null;

function openAddUpcomingMockModal() {
    _editingUpcomingMockId = null;
    const modal = document.getElementById('upcomingMockModal');
    if (!modal) return;
    document.getElementById('umModalTitle').textContent = 'Schedule Upcoming Mock';
    document.getElementById('umNameInput').value = '';
    document.getElementById('umCourseInput').value = 'ACCA';
    document.getElementById('umDateInput').value = '';
    document.getElementById('umNotesInput').value = '';
    _populateUMAreaDropdown('ACCA');
    modal.classList.add('active');
}

function openEditUpcomingMockModal(id) {
    const mock = (AppState.upcomingMocks || []).find(m => m.id === id);
    if (!mock) return;
    _editingUpcomingMockId = id;
    const modal = document.getElementById('upcomingMockModal');
    if (!modal) return;
    document.getElementById('umModalTitle').textContent = 'Edit Upcoming Mock';
    document.getElementById('umNameInput').value = mock.name || '';
    document.getElementById('umCourseInput').value = mock.course || 'ACCA';
    const d = parseLocalDate(mock.date);
    document.getElementById('umDateInput').value = d ? TimeUtils.getDateKey(d) : '';
    document.getElementById('umNotesInput').value = mock.notes || '';
    _populateUMAreaDropdown(mock.course || 'ACCA', mock.syllabusArea || '');
    modal.classList.add('active');
}

function _populateUMAreaDropdown(course, selectedArea) {
    const sel = document.getElementById('umAreaInput');
    if (!sel) return;
    sel.innerHTML = '<option value="">No specific area</option>';
    const syllabusObj = getCourseSyllabusObj(course);
    Object.keys(syllabusObj || {}).forEach(area => {
        const opt = document.createElement('option');
        opt.value = area;
        opt.textContent = area;
        if (selectedArea && area === selectedArea) opt.selected = true;
        sel.appendChild(opt);
    });
}

function saveUpcomingMock() {
    const name = (document.getElementById('umNameInput')?.value || '').trim();
    const course = document.getElementById('umCourseInput')?.value || 'ACCA';
    const dateStr = document.getElementById('umDateInput')?.value || '';
    const area = document.getElementById('umAreaInput')?.value || '';
    const notes = (document.getElementById('umNotesInput')?.value || '').trim();

    if (!name) { alert('Please enter a mock exam name.'); return; }
    if (!dateStr) { alert('Please select an exam date.'); return; }

    const record = { id: _editingUpcomingMockId || generateId(), name, course, syllabusArea: area, date: new Date(dateStr + (dateStr.includes('T') ? '' : 'T12:00:00')).toISOString(), notes };

    if (_editingUpcomingMockId) {
        const idx = (AppState.upcomingMocks || []).findIndex(m => m.id === _editingUpcomingMockId);
        if (idx !== -1) AppState.upcomingMocks[idx] = record;
    } else {
        if (!AppState.upcomingMocks) AppState.upcomingMocks = [];
        AppState.upcomingMocks.push(record);
    }

    saveData('upcomingMocks');
    document.getElementById('upcomingMockModal')?.classList.remove('active');

    // Refresh all panels
    renderExams();
    renderUpcomingMocksInMocks();
    if (document.getElementById('view-schedule')?.classList.contains('active') && currentScheduleTab === 'upcomingmocks') {
        renderUpcomingMocksInPlanner();
    }
}

function deleteUpcomingMock(id) {
    if (!confirm('Delete this upcoming mock exam?')) return;
    AppState.upcomingMocks = (AppState.upcomingMocks || []).filter(m => m.id !== id);
    saveData('upcomingMocks');
    renderExams();
    renderUpcomingMocksInMocks();
    if (document.getElementById('view-schedule')?.classList.contains('active') && currentScheduleTab === 'upcomingmocks') {
        renderUpcomingMocksInPlanner();
    }
}

function logResultForUpcomingMock(id) {
    window._linkedUpcomingMockId = id;
    const mock = (AppState.upcomingMocks || []).find(m => m.id === id);
    if (!mock) return;

    // Navigate to mocks tab
    const mocksNav = document.querySelector('.nav-item[data-target="view-mocks"]');
    if (mocksNav) mocksNav.click();

    setTimeout(() => {
        const courseInput = document.getElementById('mockCourseInput');
        const nameInput = document.getElementById('mockNameInput');
        if (courseInput) courseInput.value = mock.course;
        if (courseInput) courseInput.dispatchEvent(new Event('change'));

        setTimeout(() => {
            if (nameInput) nameInput.value = mock.name;
            // Try to match syllabus area
            if (mock.syllabusArea) {
                const areaInput = document.getElementById('mockAreaInput');
                if (areaInput) {
                    const opt = [...areaInput.options].find(o => o.value === mock.syllabusArea);
                    if (opt) { areaInput.value = mock.syllabusArea; areaInput.dispatchEvent(new Event('change')); }
                }
            }
            // Scroll the form into view
            const form = document.querySelector('#view-mocks .chart-card');
            if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 150);
    }, 200);
}

window.addEventListener('storage', (event) => {
    if (Object.values(STORAGE_KEYS).includes(event.key)) {
        loadData();
        rebuildAnalyticsCache(); // Ensure cache is fresh after external data change
        debouncedRenderOverview();
        if (document.getElementById('view-analytics') && document.getElementById('view-analytics').classList.contains('active')) {
            debouncedRenderAnalytics();
        }
    }
});
// ==========================================
// NOTIFICATIONS SYSTEM
// ==========================================
function addNotification(title, message, type = 'info') {
    const notif = {
        id: generateId(),
        title,
        message,
        type,
        timestamp: new Date().toISOString(),
        read: false
    };
    AppState.notifications.unshift(notif);
    if (AppState.notifications.length > 50) AppState.notifications.pop();
    saveData('notifications');
    renderNotifications();
}

function renderNotifications() {
    const container = document.getElementById('notificationsContainer');
    if (!container) return;
    
    // Clear All binding
    const clearBtn = document.getElementById('clearNotifsBtn');
    if (clearBtn) {
        clearBtn.onclick = () => {
            AppState.notifications = [];
            saveData('notifications');
            renderNotifications();
        };
    }
    
    container.innerHTML = '';
    
    if (AppState.notifications.length === 0) {
        container.innerHTML = '<div style="color: var(--text-muted); text-align: center; padding: 40px;">No notifications yet. Activity will appear here.</div>';
        return;
    }
    
    AppState.notifications.forEach(n => {
        let color = 'var(--neon-blue)';
        let icon = '🔔';
        if (n.type === 'success') { color = 'var(--neon-green)'; icon = '✅'; }
        if (n.type === 'warning' || n.type === 'error') { color = 'var(--neon-red)'; icon = '⚠️'; }
        if (n.type === 'goal') { color = 'var(--neon-gold)'; icon = '🎯'; }
        
        const div = document.createElement('div');
        div.style.background = 'var(--glass-bg)';
        div.style.border = '1px solid var(--glass-border)';
        div.style.borderLeft = `4px solid ${color}`;
        div.style.padding = '18px 20px';
        div.style.borderRadius = '12px';
        div.className = 'notif-card hover-lift'; 
        
        div.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <strong style="color: var(--text-main); font-size: 1.05rem; display: flex; align-items: center; gap: 8px;">
                    ${icon} <span class="noti-title"></span>
                </strong>
                <small style="color: var(--text-muted); font-size: 0.8rem;">${new Date(n.timestamp).toLocaleString()}</small>
            </div>
            <p class="noti-desc" style="margin: 8px 0 0 0; color: var(--text-muted); font-size: 0.95rem; line-height: 1.4;"></p>
        `;
        div.querySelector('.noti-title').textContent = n.title;
        div.querySelector('.noti-desc').textContent = n.message;
        container.appendChild(div);
    });
}

// ==========================================
// SEARCH SYSTEM
// ==========================================
let currentSearchFilter = 'all';

function setupSearch() {
    const searchInput = document.getElementById('searchInput');
    if (!searchInput) return;
    
    let debounceTimer;
    searchInput.addEventListener('input', (e) => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            renderSearchResults(e.target.value);
        }, 300);
    });
    
    const filterBtns = document.querySelectorAll('.search-filter-btn');
    filterBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            filterBtns.forEach(b => { b.classList.remove('active-filter'); b.classList.add('btn-outline'); });
            e.target.classList.remove('btn-outline');
            e.target.classList.add('active-filter');
            currentSearchFilter = e.target.getAttribute('data-filter');
            renderSearchResults(searchInput.value);
        });
    });
    
    // Initial render
    renderSearchResults('');
}

function createResultCard(type, title, subtitle, meta, details, color) {
    const card = document.createElement('div');
    card.style.background = 'var(--glass-bg)';
    card.style.border = '1px solid var(--glass-border)';
    card.style.borderTop = `4px solid ${color}`;
    card.style.padding = '20px';
    card.style.borderRadius = '12px';
    card.style.transition = 'transform 0.2s ease, box-shadow 0.2s ease';
    card.style.cursor = 'pointer';
    
    let typeBadge = '';
    if (type === 'session') typeBadge = '<span style="font-size: 0.75rem; background: rgba(10, 132, 255, 0.1); color: var(--neon-blue); padding: 3px 8px; border-radius: 12px;">Session</span>';
    if (type === 'mock') typeBadge = '<span style="font-size: 0.75rem; background: rgba(255, 69, 58, 0.1); color: var(--neon-red); padding: 3px 8px; border-radius: 12px;">Mock Test</span>';
    if (type === 'subject') typeBadge = '<span style="font-size: 0.75rem; background: rgba(48, 209, 88, 0.1); color: var(--neon-green); padding: 3px 8px; border-radius: 12px;">Subject</span>';

    card.innerHTML = `
        <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
            <div style="color: var(--text-muted); font-size: 0.85rem;">${meta}</div>
            ${typeBadge}
        </div>
        <div class="search-title" style="color: var(--text-main); font-weight: 600; font-size: 1.1rem; margin-bottom: 6px;"></div>
        <div style="color: ${color}; font-weight: 500; font-size: 0.9rem;">${escapeHtml(subtitle)}</div>
        <div class="search-desc" style="color: var(--text-muted); font-size: 0.9rem; margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.05);"></div>
    `;

    card.querySelector('.search-title').textContent = title;

    const descEl = card.querySelector('.search-desc');
    if (details) {
        const isLong = details.length > 100;
        const shortText = isLong ? details.substring(0, 100) + '...' : details;
        
        const em = document.createElement('em');
        em.className = 'search-notes-text';
        em.textContent = shortText;
        descEl.appendChild(em);

        if (isLong) {
            const btn = document.createElement('div');
            btn.className = 'search-expand-btn';
            btn.style.cssText = 'color: var(--neon-blue); font-size: 0.8rem; margin-top: 5px; font-weight: 500; cursor: pointer;';
            btn.textContent = 'Show More ▾';
            descEl.appendChild(btn);

            let expanded = false;
            card.addEventListener('click', () => {
                expanded = !expanded;
                if (expanded) {
                    em.textContent = details;
                    btn.textContent = 'Show Less ▴';
                } else {
                    em.textContent = shortText;
                    btn.textContent = 'Show More ▾';
                }
            });
        }
    } else {
        descEl.style.display = 'none';
    }

    return card;
}

function renderSearchResults(query) {
    const container = document.getElementById('searchResultsContainer');
    if (!container) return;
    
    container.innerHTML = '';
    // Reset grid when using section-based layout
    container.style.display = 'block';
    const q = query.trim().toLowerCase();
    
    if (q.length === 0 && currentSearchFilter === 'all') {
        container.innerHTML = '<div style="color: var(--text-muted); padding: 20px; text-align: center; border: 1px dashed var(--glass-border); border-radius: 12px;">Type above to search, or select a category filter to browse...</div>';
        return;
    }

    // Check for Day ID search (e.g. DAY-20260816 or ID: DAY-20260816)
        const dayIdMatch = q.match(/(?:id:\s*)?day\s*-\s*(\d{4})(\d{2})(\d{2})/);
        if (dayIdMatch) {
        const y = dayIdMatch[1];
        const m = dayIdMatch[2];
        const d = dayIdMatch[3];
        const targetDateKey = `${y}-${m}-${d}`;
        
        const daySessions = AppState.sessions.filter(s => {
            if (isHiddenSession(s)) return false;
            const raw = s.startTime || s.date;
            if (!raw) return false;
            const dObj = new Date(raw);
            if (isNaN(dObj.getTime())) return false;
            const dk = typeof TimeUtils !== 'undefined' && TimeUtils.getDateKey ? TimeUtils.getDateKey(dObj) : (dObj.getFullYear() + '-' + String(dObj.getMonth() + 1).padStart(2, '0') + '-' + String(dObj.getDate()).padStart(2, '0'));
            return dk === targetDateKey;
        });
        
        let totalDur = 0;
        daySessions.forEach(s => {
            if (s.durationMinutes !== undefined && !isNaN(s.durationMinutes)) totalDur += s.durationMinutes * 60;
            else if (s.duration && !isNaN(s.duration)) totalDur += parseFloat(s.duration);
            else if (s.endTime && s.startTime) {
                const diff = (new Date(s.endTime) - new Date(s.startTime)) / 1000;
                if (isFinite(diff) && diff > 0) totalDur += diff;
            }
        });
        const durH = Math.floor(totalDur / 3600);
        const durM = Math.floor((totalDur % 3600) / 60);

        const overviewHeader = document.createElement('div');
        overviewHeader.style.cssText = 'background: var(--glass-bg); border-radius: 12px; padding: 20px; border: 1px solid var(--neon-blue); margin-bottom: 20px; box-shadow: 0 4px 20px rgba(10, 132, 255, 0.1);';
        
        // Handle invalid dates nicely in local timezone
        let displayDate = targetDateKey;
        const parsedTarget = parseLocalDate(targetDateKey);
        if (parsedTarget) displayDate = parsedTarget.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

        overviewHeader.innerHTML = `
            <h2 style="margin-top: 0; color: var(--text-main); display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--glass-border); padding-bottom: 15px; margin-bottom: 15px;">
                <span>📅 Day Overview: ${displayDate}</span>
                <span style="font-size: 0.85rem; color: var(--neon-blue); background: rgba(10, 132, 255, 0.1); padding: 6px 12px; border-radius: 20px; font-weight: bold;">DAY-${y}${m}${d}</span>
            </h2>
            <div style="display: flex; gap: 20px; flex-wrap: wrap;">
                <div style="background: rgba(255, 255, 255, 0.05); padding: 15px 20px; border-radius: 12px; flex: 1; min-width: 150px;">
                    <div style="font-size: 0.85rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 1px; margin-bottom: 5px;">Total Time</div>
                    <div style="font-size: 1.5rem; font-weight: bold; color: var(--text-main);">${durH}h ${durM}m</div>
                </div>
                <div style="background: rgba(255, 255, 255, 0.05); padding: 15px 20px; border-radius: 12px; flex: 1; min-width: 150px;">
                    <div style="font-size: 0.85rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 1px; margin-bottom: 5px;">Total Sessions</div>
                    <div style="font-size: 1.5rem; font-weight: bold; color: var(--text-main);">${daySessions.length}</div>
                </div>
            </div>
        `;
        container.appendChild(overviewHeader);

        if (daySessions.length === 0) {
            const emptyMsg = document.createElement('div');
            emptyMsg.style.cssText = 'color: var(--text-muted); padding: 20px; text-align: center; border: 1px dashed var(--glass-border); border-radius: 12px;';
            emptyMsg.innerHTML = 'No study sessions logged for this day.';
            container.appendChild(emptyMsg);
            return;
        }

        const sessionsGrid = document.createElement('div');
        sessionsGrid.style.cssText = 'display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 20px;';
        
        daySessions.sort((a,b) => new Date(a.startTime || a.date) - new Date(b.startTime || b.date)).forEach(s => {
            const subj = getSubjectById(s.subjectId);
            let sDur = 0;
            if (s.durationMinutes !== undefined && !isNaN(s.durationMinutes)) sDur = s.durationMinutes * 60;
            else if (s.duration) sDur = parseFloat(s.duration);
            else if (s.endTime && s.startTime) sDur = Math.max(0, (new Date(s.endTime) - new Date(s.startTime)) / 1000);
            const durationHrs = (sDur / 3600).toFixed(2);
            const subtitle = `\u23F1\uFE0F ${durationHrs} Hours ${s.topic ? `\u2022 ${s.topic}` : ""}`;
            const cleanNotes = (s.notes || '').replace(/\(live class\)/gi, '').trim();
            const sTimeObj = s.startTime ? new Date(s.startTime) : null;
            const dateStr = sTimeObj && !isNaN(sTimeObj.getTime()) ? sTimeObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : (s.date || '-');
            
            const card = createResultCard('session', subj ? subj.name : 'Unknown Subject', subtitle, dateStr, cleanNotes, subj ? subj.color : '#0A84FF');
            sessionsGrid.appendChild(card);
        });

        container.appendChild(sessionsGrid);
        return;
        }

    // Netflix-style normalization: convert & to and, remove special chars, tokenize
    const normalizeForSearch = (str) => {
        if (!str) return '';
        return str.toLowerCase()
                  .replace(/&/g, 'and')
                  .replace(/[^a-z0-9 ]/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim();
    };
    
    const normQ = normalizeForSearch(q);
    const searchTerms = normQ.split(' ').filter(t => t.length > 0);
    
    // Helper to check if any string matches all search terms
    const matchesSearch = (...fields) => {
        if (searchTerms.length === 0) return true;
        const combinedTarget = fields.map(f => normalizeForSearch(f)).join(' ');
        return searchTerms.every(term => combinedTarget.includes(term));
    };

    // Detect live class sessions (case-insensitive)
    const isLiveClass = (notes) => /\(live class\)/i.test(notes || '');
    
    // ---- Live Class filter mode: group by subject → chapter ----
    if (currentSearchFilter === 'live-class') {
        const liveSessions = AppState.sessions.filter(s => !isHiddenSession(s) && isLiveClass(s.notes));

        if (liveSessions.length === 0) {
            container.innerHTML = '<div style="color: var(--text-muted); padding: 20px; text-align: center;">No live class sessions found. Add <b>(live class)</b> in the notes of a session to track it here.</div>';
            return;
        }

        // Filter by search query too
        const filtered = liveSessions.filter(s => {
            const subj = getSubjectById(s.subjectId);
            return searchTerms.length === 0 || matchesSearch(subj ? subj.name : '', s.notes, s.topic);
        });

        if (filtered.length === 0) {
            container.innerHTML = '<div style="color: var(--text-muted); padding: 20px; text-align: center;">No live class sessions match your search.</div>';
            return;
        }

        // ── Chapter root normalizer ─────────────────────────────────
        // Strips trailing part/episode/section numbers so "Chapter 1 Part 1"
        // and "Chapter 1 Part 2" both resolve to root "Chapter 1".
        const getChapterRoot = (topic, notes) => {
            const raw = (topic || notes || '').replace(/\(live class\)/gi, '').trim();
            return raw
                // Remove trailing "Part 1", "Pt 2", "Episode 3", "Ep.4", "(1)", "- 2", "1/2" etc.
                .replace(/[\s\-–—]*(\bpart\b|\bpt\.?\b|\bepisode\b|\bep\.?\b|\bsection\b|\bseg\b|\blecture\b|\blec\b|\bclass\b)\s*[\d]+\s*$/i, '')
                .replace(/[\s\-–—]*\([\d]+\)\s*$/i, '')  // trailing (1), (2)
                .replace(/[\s\-–—]*[\d]+\s*\/\s*[\d]+\s*$/i, '')  // trailing 1/2, 2/3
                .replace(/[\s\-–—]+[\d]+\s*$/i, '')  // trailing bare number "Chapter 3 2"
                .trim() || raw;  // fallback to raw if stripping removed everything
        };

        // Extract part label from topic
        const getPartLabel = (topic, notes) => {
            const raw = (topic || notes || '').replace(/\(live class\)/gi, '').trim();
            const m = raw.match(/(\bpart\b|\bpt\.?\b|\bepisode\b|\bep\.?\b|\bsection\b|\blecture\b)\s*([\d]+)/i)
                      || raw.match(/\(([\d]+)\)/)
                      || raw.match(/([\d]+)\s*\/\s*([\d]+)/);
            if (m) return m[0];
            // Bare trailing number
            const n = raw.match(/[\s\-–—]+([\d]+)\s*$/);
            if (n) return n[1];
            return null;
        };

        // Group: subject → chapter root → sessions[]
        const bySubject = {};
        filtered.forEach(s => {
            const subj = getSubjectById(s.subjectId);
            const subjKey = subj ? subj.id : '__unknown__';
            if (!bySubject[subjKey]) bySubject[subjKey] = { subj, chapters: {} };
            const root = getChapterRoot(s.topic, s.notes);
            if (!bySubject[subjKey].chapters[root]) bySubject[subjKey].chapters[root] = [];
            bySubject[subjKey].chapters[root].push(s);
        });

        // ── Render helper: one individual session card ──────────────
        const makeSessionCard = (s, subjColor) => {
            const rawDate = s.startTime || s.date;
            const dObj = rawDate ? new Date(rawDate) : null;
            const dateStr = dObj && !isNaN(dObj.getTime()) ? dObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : (s.date || '-');
            const timeStr = s.startTime && !isNaN(new Date(s.startTime).getTime()) ? new Date(s.startTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '';
            const durStr = s.duration ? TimeUtils.formatHours(s.duration) : '-';
            const cleanNotes = (s.notes || '').replace(/\(live class\)/gi, '').trim();
            const partLabel = getPartLabel(s.topic, s.notes);

            const card = document.createElement('div');
            card.style.cssText = `background:var(--glass-bg); border:1px solid ${subjColor}30; border-left:3px solid ${subjColor}; border-radius:12px; padding:14px; transition:transform 0.2s ease;`;
            card.onmouseenter = () => card.style.transform = 'translateY(-2px)';
            card.onmouseleave = () => card.style.transform = '';

            card.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                    <span style="font-size:0.75rem; background:rgba(10,132,255,0.15); color:var(--neon-blue); padding:3px 8px; border-radius:8px; font-weight:600;">
                        🎥 ${partLabel ? escapeHtml(partLabel) : 'Live Class'}
                    </span>
                    <span style="font-size:0.85rem; color:var(--text-muted); font-weight:600;">${durStr}</span>
                </div>
                <div style="font-size:0.82rem; color:var(--text-muted); margin-bottom:5px;">${dateStr} at ${timeStr}</div>
                ${s.topic ? `<div style="font-size:0.88rem; color:var(--text-main); font-weight:500; margin-bottom:3px;">${escapeHtml(s.topic)}</div>` : ''}
                ${cleanNotes && cleanNotes !== s.topic ? `<div style="font-size:0.82rem; color:var(--text-muted);">${escapeHtml(cleanNotes)}</div>` : ''}
            `;
            return card;
        };

        // ── Render each subject ──────────────────────────────────────
        Object.values(bySubject).forEach(({ subj, chapters }) => {
            const subjName = subj ? subj.name : 'Unknown Subject';
            const subjColor = subj ? subj.color : '#0A84FF';
            const allSessions = Object.values(chapters).flat();
            const totalSecs = allSessions.reduce((sum, s) => sum + (s.duration || 0), 0);

            const group = document.createElement('div');
            group.style.marginBottom = '36px';

            // Subject header
            const groupHeader = document.createElement('div');
            groupHeader.style.cssText = `display:flex; align-items:center; gap:12px; margin-bottom:18px; padding-bottom:10px; border-bottom: 2px solid ${subjColor}40;`;
            groupHeader.innerHTML = `
                <div style="width:14px; height:14px; border-radius:50%; background:${subjColor}; flex-shrink:0;"></div>
                <h3 style="margin:0; color:var(--text-main);">${escapeHtml(subjName)}</h3>
                <span style="margin-left:auto; font-size:0.85rem; color:var(--text-muted); background:rgba(255,255,255,0.05); padding:4px 10px; border-radius:20px;">
                    🎥 ${allSessions.length} class${allSessions.length > 1 ? 'es' : ''} · ${TimeUtils.formatHours(totalSecs)}
                </span>`;
            group.appendChild(groupHeader);

            // Chapter cards grid
            const chapGrid = document.createElement('div');
            chapGrid.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:16px;';

            Object.entries(chapters).forEach(([root, parts]) => {
                parts.sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
                const chapSecs = parts.reduce((sum, s) => sum + (s.duration || 0), 0);
                const isMultiPart = parts.length > 1;

                // Chapter card (merged or single)
                const chapCard = document.createElement('div');
                chapCard.style.cssText = `background:var(--glass-bg); border:1px solid ${subjColor}30; border-radius:16px; overflow:hidden; transition:box-shadow 0.2s ease;`;

                // Chapter header
                const chapHeader = document.createElement('div');
                chapHeader.style.cssText = `padding:16px; border-left:4px solid ${subjColor}; cursor:${isMultiPart ? 'pointer' : 'default'};`;

                const topRow = document.createElement('div');
                topRow.style.cssText = 'display:flex; justify-content:space-between; align-items:flex-start; gap:8px;';

                const titleEl = document.createElement('div');
                titleEl.style.cssText = 'font-weight:700; font-size:0.97rem; color:var(--text-main); flex:1;';
                titleEl.textContent = root || 'Live Class';

                const metaEl = document.createElement('div');
                metaEl.style.cssText = 'text-align:right; flex-shrink:0;';
                metaEl.innerHTML = `
                    <div style="font-size:0.85rem; color:var(--neon-blue); font-weight:700;">${TimeUtils.formatHours(chapSecs)}</div>
                    ${isMultiPart ? `<div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">${parts.length} parts</div>` : ''}
                `;

                topRow.appendChild(titleEl);
                topRow.appendChild(metaEl);
                chapHeader.appendChild(topRow);

                if (isMultiPart) {
                    // Show parts summary row (latest date + part count)
                    const latest = new Date(parts[parts.length - 1].startTime);
                    const summaryEl = document.createElement('div');
                    summaryEl.style.cssText = 'font-size:0.82rem; color:var(--text-muted); margin-top:8px; display:flex; justify-content:space-between; align-items:center;';
                    summaryEl.innerHTML = `
                        <span>Last: ${latest.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                        <span style="color:var(--neon-blue); font-size:0.8rem; font-weight:600;" class="lc-toggle-btn">Show all parts ▾</span>
                    `;
                    chapHeader.appendChild(summaryEl);

                    // Collapsible parts container
                    const partsContainer = document.createElement('div');
                    partsContainer.style.cssText = 'display:none; padding:0 12px 12px 12px; display:none; gap:10px; flex-direction:column;';

                    parts.forEach(s => {
                        partsContainer.appendChild(makeSessionCard(s, subjColor));
                    });

                    chapCard.appendChild(chapHeader);
                    chapCard.appendChild(partsContainer);

                    // Toggle expand/collapse
                    let expanded = false;
                    const toggleBtn = summaryEl.querySelector('.lc-toggle-btn');
                    chapHeader.addEventListener('click', () => {
                        expanded = !expanded;
                        partsContainer.style.display = expanded ? 'flex' : 'none';
                        toggleBtn.textContent = expanded ? 'Hide parts ▴' : 'Show all parts ▾';
                        chapCard.style.boxShadow = expanded ? `0 0 0 1px ${subjColor}50, 0 8px 24px rgba(0,0,0,0.3)` : '';
                    });
                } else {
                    // Single part — show full detail inline
                    const s = parts[0];
                    const rawDate = s.startTime || s.date;
                    const dObj = rawDate ? new Date(rawDate) : null;
                    const dateStr = dObj && !isNaN(dObj.getTime()) ? dObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : (s.date || '-');
                    const timeStr = s.startTime && !isNaN(new Date(s.startTime).getTime()) ? new Date(s.startTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }) : '';
                    const cleanNotes = (s.notes || '').replace(/\(live class\)/gi, '').trim();

                    const detailEl = document.createElement('div');
                    detailEl.style.cssText = 'font-size:0.82rem; color:var(--text-muted); margin-top:6px;';
                    detailEl.textContent = `${dateStr} at ${timeStr}`;
                    chapHeader.appendChild(detailEl);

                    if (cleanNotes && cleanNotes !== root) {
                        const noteEl = document.createElement('div');
                        noteEl.style.cssText = 'font-size:0.82rem; color:var(--text-muted); margin-top:3px;';
                        noteEl.textContent = cleanNotes;
                        chapHeader.appendChild(noteEl);
                    }

                    chapCard.appendChild(chapHeader);
                }

                chapGrid.appendChild(chapCard);
            });

            group.appendChild(chapGrid);
            container.appendChild(group);
        });
        return;
    }

    
    let allResults = [];

    // 1. Search Sessions
    if (currentSearchFilter === 'all' || currentSearchFilter === 'sessions') {
        AppState.sessions.forEach(s => {
            if (isHiddenSession(s)) return;
            // Skip live-class sessions in regular search (they have their own filter)
            if (isLiveClass(s.notes) && currentSearchFilter !== 'sessions') return;
            const subj = getSubjectById(s.subjectId);
            const subjName = subj ? subj.name : '';
            const notes = s.notes || '';
            const topic = s.topic || '';
            
            if (matchesSearch(subjName, notes, topic)) {
                allResults.push({
                    type: 'session',
                    date: new Date(s.startTime || s.date),
                    data: s,
                    subj: subj,
                    isLiveClass: isLiveClass(s.notes)
                });
            }
        });
    }

    // 2. Search Mocks
    if (currentSearchFilter === 'all' || currentSearchFilter === 'mocks') {
        AppState.mockTests.forEach(m => {
            if (isHiddenMock(m)) return;
            if (matchesSearch(m.name, m.notes)) {
                allResults.push({
                    type: 'mock',
                    date: new Date(m.date),
                    data: m,
                });
            }
        });
    }

    // 3. Search Practice
    if (currentSearchFilter === 'all' || currentSearchFilter === 'practice') {
        if(Array.isArray(AppState.questionPractice)) {
            AppState.questionPractice.forEach(p => {
                if (isHiddenPractice(p)) return;
                if(matchesSearch(p.course, p.syllabusArea, p.topic, p.notes)) {
                    allResults.push({
                        type: 'practice',
                        date: new Date(p.date),
                        data: p,
                    });
                }
            });
        }
    }
    
    if (allResults.length === 0) {
        container.innerHTML = '<div style="color: var(--text-muted); padding: 20px; text-align: center;">No results found matching your search.</div>';
        return;
    }
    
    allResults.sort((a, b) => b.date - a.date);
    
    const renderCardRow = (title, items, iconHtml = '') => {
        if(items.length === 0) return;
        const rowWrap = document.createElement('div');
        rowWrap.style.marginBottom = '30px';
        
        const rowTitle = document.createElement('h3');
        rowTitle.style.marginBottom = '15px';
        rowTitle.style.color = 'var(--text-main)';
        rowTitle.style.borderBottom = '1px solid var(--glass-border)';
        rowTitle.style.paddingBottom = '8px';
        rowTitle.textContent = (iconHtml ? iconHtml + ' ' : '') + title;
        rowWrap.appendChild(rowTitle);
        
        const cardsWrap = document.createElement('div');
        cardsWrap.style.display = 'grid';
        cardsWrap.style.gridTemplateColumns = 'repeat(auto-fill, minmax(300px, 1fr))';
        cardsWrap.style.gap = '20px';
        
        items.forEach(res => {
            let card;
            if (res.type === 'session') {
                const s = res.data;
                let sDur = 0;
                if (s.durationMinutes !== undefined && !isNaN(s.durationMinutes)) sDur = s.durationMinutes * 60;
                else if (s.duration) sDur = parseFloat(s.duration);
                else if (s.endTime && s.startTime) sDur = Math.max(0, (new Date(s.endTime) - new Date(s.startTime)) / 1000);
                const durationHrs = (sDur / 3600).toFixed(2);
                const liveTag = res.isLiveClass ? ' \uD83C\uDFA5' : '';
                const subtitle = `\u23F1\uFE0F ${durationHrs} Hours ${s.topic ? `\u2022 ${s.topic}` : ""}${liveTag}`;
                const cleanNotes = (s.notes || '').replace(/\(live class\)/gi, '').trim();
                const dDisplay = res.date && !isNaN(res.date.getTime()) ? res.date.toLocaleDateString() : '-';
                card = createResultCard('session', res.subj ? res.subj.name : 'Unknown Subject', subtitle, dDisplay, cleanNotes, res.subj ? res.subj.color : '#0A84FF');
            } else if (res.type === 'mock') {
                const m = res.data;
                const mScore = m.score || 0; const mMax = (m.maxScore && m.maxScore > 0) ? m.maxScore : 100; const subtitle = `Score: ${mScore} / ${mMax} (${((mScore/mMax)*100).toFixed(1)}%)`;
                const mDate = res.date && !isNaN(res.date.getTime()) ? res.date.toLocaleDateString() : '-'; card = createResultCard('mock', m.name || 'Mock Exam', subtitle, mDate, m.notes || `Mock Test Log`, '#FF453A');
            } else if (res.type === 'practice') {
                const p = res.data;
                const pct = p.attempted > 0 ? Math.round((p.correct / p.attempted) * 100) : 0;
                const subtitle = `Score: ${p.correct} / ${p.attempted} (${pct}%) • ${p.confidence} Conf`;
                const pDate = res.date && !isNaN(res.date.getTime()) ? res.date.toLocaleDateString() : '-'; card = createResultCard('practice', p.topic || p.syllabusArea || 'Practice', subtitle, pDate, p.notes || `Course: ${p.course || ''}`, '#FF9F0A');
            }
            if(card) cardsWrap.appendChild(card);
        });
        
        rowWrap.appendChild(cardsWrap);
        container.appendChild(rowWrap);
    };

    // Separate live class sessions from regular sessions
    const liveClassSessions = allResults.filter(r => r.type === 'session' && r.isLiveClass);
    const regularSessions = allResults.filter(r => r.type === 'session' && !r.isLiveClass);
    const practiceSessions = allResults.filter(r => r.type === 'practice');
    const mockSessions = allResults.filter(r => r.type === 'mock');

    renderCardRow('Study Sessions', regularSessions);
    renderCardRow('Live Class Sessions', liveClassSessions, '🎥');
    renderCardRow('Practice Tests', practiceSessions);
    renderCardRow('Mock Exams', mockSessions);
}


// Call initializations
document.addEventListener('DOMContentLoaded', () => {
    // Other initializations happen in the main DOMContentLoaded, so we'll just wait a bit or call these when views switch
    renderNotifications();
    setupSearch();
    
    // Attach to tab switching so they refresh
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
        item.addEventListener('click', () => {
            const target = item.getAttribute('data-target');
            if (target === 'view-notifications') renderNotifications();
            if (target === 'view-search') renderSearchResults(document.getElementById('searchInput')?.value || '');
        });
    });
});

// ==========================================
// SOFTWARE UPDATE SYSTEM
// ==========================================
function renderUpdateBadge() {
    const idleState = document.getElementById('updateIdleState');
    const availableState = document.getElementById('updateAvailableState');

    if (AppState.availableUpdate) {
        if (idleState) idleState.style.display = 'none';
        if (availableState) availableState.style.display = 'block';

        const vText = document.getElementById('updateVersionText');
        const bText = document.getElementById('updateBuildText');
        const dText = document.getElementById('updateDateText');

        if (vText) vText.textContent = AppState.availableUpdate.version;
        if (bText) bText.textContent = AppState.availableUpdate.build;
        if (dText) dText.textContent = AppState.availableUpdate.date;

        const list = document.getElementById('updateFeaturesList');
        if (list) {
            list.innerHTML = AppState.availableUpdate.features.map(f => `<li style="margin-bottom: 10px;">${f}</li>`).join('');
        }
    } else {
        if (idleState) idleState.style.display = 'block';
        if (availableState) availableState.style.display = 'none';
    }

    const profileV = document.getElementById('appVersionTextProfile');
    if (profileV) profileV.textContent = AppState.currentVersion;
    const currentVLabel = document.getElementById('currentVersionLabel');
    if (currentVLabel) currentVLabel.textContent = AppState.currentVersion;
    
    // Toggle dashboard banner
    const dashBanner = document.getElementById('dashboardUpdateBanner');
    if (dashBanner) dashBanner.style.display = AppState.availableUpdate ? 'flex' : 'none';
}

function processNewUpdate(updateInfo) {


    // Prevent downgrades by comparing semantic versions
    const compareVersions = (v1, v2) => {
        v1 = String(v1 || '0.0.0');
        v2 = String(v2 || '0.0.0');
        const c1 = v1.replace(/^v/i, '').split('-')[0].split('.').map(Number);
        const c2 = v2.replace(/^v/i, '').split('-')[0].split('.').map(Number);
        for(let i=0; i<Math.max(c1.length, c2.length); i++) {
            if ((c1[i] || 0) > (c2[i] || 0)) return 1;
            if ((c1[i] || 0) < (c2[i] || 0)) return -1;
        }
        const b1 = v1.includes('beta');
        const b2 = v2.includes('beta');
        if (b1 && !b2) return -1;
        if (!b1 && b2) return 1;
        return 0;
    };

    if (compareVersions(updateInfo.version, AppState.currentVersion) > 0 &&
        (!AppState.availableUpdate || compareVersions(updateInfo.version, AppState.availableUpdate.version) > 0)) {
        AppState.availableUpdate = updateInfo;
        saveData('system');
        addNotification('System Update Available', `Version ${updateInfo.version} is ready to install.`, 'info');
        renderUpdateBadge();
    }
}

function installUpdate() {
    if (!AppState.availableUpdate) return;
    
    const newVersion = AppState.availableUpdate.version;
    AppState.currentVersion = newVersion;
    AppState.availableUpdate = null;
    saveData('system');

    localStorage.setItem(STORAGE_KEYS.LAST_SEEN_VERSION, newVersion);
    
    addNotification('Update Installed', `Successfully updated to ${newVersion}.`, 'success');
    renderUpdateBadge();
    
    const overviewTab = document.querySelector('.nav-item[data-target="view-overview"]');
    if (overviewTab) overviewTab.click();
    
    if (typeof window.triggerCloudSync === 'function') window.triggerCloudSync();

    const doReload = () => {
        if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
            setTimeout(() => {
                window.location.reload();
            }, 500);
        } else {
            window.location.reload();
        }
    };

    if (window.firebaseAuth && window.firebaseAuth.currentUser && typeof syncDataToCloud === 'function') {
        syncDataToCloud(window.firebaseAuth.currentUser.uid).then(doReload).catch(doReload);
    } else {
        doReload();
    }
}

// Manual update check — called only by "Check for Updates" button
window.checkForUpdates = function(btnEl) {
    if (window.location.protocol === 'file:') {
        if (btnEl) {
            addNotification('Local File Mode', 'Update checks require running on a localhost server (http://), not file://.', 'info');
        }
        return;
    }

    if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = '🔄 Checking...';
        btnEl.style.background = 'var(--neon-blue)';
        btnEl.style.color = '#000';
        btnEl.style.borderColor = 'var(--neon-blue)';
    }

    const targetFile = './version.json';

    fetch(targetFile + '?t=' + Date.now())
        .then(r => r.json())
        .then(updateInfo => {
            updateInfo.date = new Date().toLocaleDateString();
            processNewUpdate(updateInfo);
            renderUpdateBadge();
            const hasUpdate = !!AppState.availableUpdate;
            if (btnEl) {
                btnEl.disabled = false;
                if (hasUpdate) {
                    btnEl.textContent = '✅ Update Available!';
                    btnEl.style.background = 'var(--neon-green)';
                    btnEl.style.color = '#000';
                    btnEl.style.borderColor = 'var(--neon-green)';
                } else {
                    btnEl.textContent = '🔍 Check for Updates';
                    btnEl.style.background = 'transparent';
                    btnEl.style.color = 'var(--neon-blue)';
                    btnEl.style.borderColor = 'var(--neon-blue)';
                    addNotification('Up to Date', 'You are on the latest version.', 'success');
                }
            }
            
            // Sync profile button to show alert icon if needed
            const profileBtn = document.getElementById('profileUpdateBtnDynamic');
            if (profileBtn) {
                profileBtn.textContent = AppState.availableUpdate ? '✅ Software Update Ready' : '🔍 Software Update';
                profileBtn.style.color = AppState.availableUpdate ? 'var(--neon-green)' : 'var(--neon-blue)';
                profileBtn.style.borderColor = AppState.availableUpdate ? 'var(--neon-green)' : 'var(--neon-blue)';
            }
        })
        .catch(() => {
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.textContent = '🔍 Check for Updates';
                btnEl.style.background = 'transparent';
                btnEl.style.color = 'var(--neon-blue)';
                btnEl.style.borderColor = 'var(--neon-blue)';
                addNotification('Update Check Failed', 'Could not reach the update server. Check your connection.', 'error');
            }
        });
};

document.addEventListener('DOMContentLoaded', () => {
    const backupBtn = document.getElementById('btnBackupData');
    if (backupBtn) {
        backupBtn.addEventListener('click', () => {
            const dataStr = JSON.stringify(AppState, null, 2);
            const blob = new Blob([dataStr], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `academicpulse_backup_${new Date().toISOString().split('T')[0]}.json`;
            a.click();
            URL.revokeObjectURL(url);
            addNotification('Backup Complete', 'Your data has been successfully exported.', 'success');
        });
    }

    const installBtn = document.getElementById('installUpdateBtn');
    if (installBtn) {
        installBtn.addEventListener('click', () => {
            installUpdate();
        });
    }
    
    const cancelBtn = document.getElementById('cancelUpdateBtn');
    if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
            // Just go back to the dashboard, keep the badge active
            const overviewTab = document.querySelector('.nav-item[data-target="view-overview"]');
            if (overviewTab) overviewTab.click();
        });
    }

    if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
        navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW failed:', err));
        navigator.serviceWorker.addEventListener('message', (event) => {
            if (event.data && event.data.type === 'UPDATE_AVAILABLE') {
                const payload = event.data.payload;
                processNewUpdate(payload);
            }
        });
        // NO automatic check on load — updates only happen via "Check for Updates" button
    }

    renderUpdateBadge();
});

window.deleteMock = function(mockId) {
    if (!confirm("Are you sure you want to delete this mock test record?")) return;
    AppState.mockTests = AppState.mockTests.filter(m => m.id !== mockId);
    saveData('mocks');
    renderMocksHistory();
    renderMockTotals();
    debouncedRenderAnalytics();
};

window.deletePractice = function(id) {
    if (!confirm("Are you sure you want to delete this practice session?")) return;
    AppState.questionPractice = AppState.questionPractice.filter(m => m.id !== id);
    saveData('practice');
    renderPracticeTotals();
    renderPracticeHistory();
    debouncedRenderAnalytics();
};

function renderPracticeHistory() {
    const tbody = document.getElementById('practiceTableBody');
    if(!tbody) return;
    tbody.innerHTML = '';
    
    if (!Array.isArray(AppState.questionPractice)) {
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:20px;">No practice sessions logged</td></tr>';
        return;
    }
    
    const courseFilter = document.getElementById('practiceCourseInput')?.value;
    const areaFilter = document.getElementById('practiceAreaInput')?.value;
    const topicFilter = document.getElementById('practiceTopicInput')?.value;

    let filteredPractice = AppState.questionPractice.filter(p => !isHiddenPractice(p));
    if (courseFilter && courseFilter !== '') filteredPractice = filteredPractice.filter(p => p.course === courseFilter);
    if (areaFilter && areaFilter !== '') filteredPractice = filteredPractice.filter(p => p.syllabusArea === areaFilter);
    if (topicFilter && topicFilter !== '') filteredPractice = filteredPractice.filter(p => p.topic === topicFilter);

    const sorted = [...filteredPractice].sort((a,b) => new Date(b.date) - new Date(a.date));
    if(sorted.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:20px;">No practice sessions logged for selected topic</td></tr>';
        return;
    }
    
    const frag = document.createDocumentFragment();
    sorted.forEach(m => {
        const pct = Math.round((m.correct / (m.attempted || 1)) * 100) || 0;
        let color = 'var(--neon-green)';
        if(pct < 50) color = 'var(--neon-red)';
        else if(pct < 75) color = 'var(--neon-gold)';
        const pd = parseLocalDate(m.date);
        const pDateStr = pd ? pd.toLocaleDateString() : escapeHtml(m.date || '-');
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid var(--glass-border)';
        tr.innerHTML = `
            <td style="padding:15px 10px;">${pDateStr}</td>
            <td class="mock-name" style="padding:15px 10px;">
                <div style="font-weight:600">${escapeHtml(m.syllabusArea || 'General')}</div>
                <div style="font-size:0.8rem; color:var(--text-muted);">${escapeHtml(m.course)} ${m.topic ? '• ' + escapeHtml(m.topic) : ''}</div>
            </td>
            <td style="padding:15px 10px;">
                <div style="font-weight:bold; color:${color}">${pct}%</div>
                <div style="font-size:0.8rem; color:var(--text-muted);">${escapeHtml(String(m.correct ?? 0))}/${escapeHtml(String(m.attempted ?? 0))}</div>
            </td>
            <td style="padding:15px 10px; text-align:right; min-width: 100px;">
                <a href="#" style="color:var(--neon-blue); margin-right:10px; font-size:0.85rem; text-decoration:none;" onclick="event.preventDefault(); editPractice('${escapeHtml(m.id)}')">Edit</a>
                <a href="#" style="color:var(--neon-red); font-size:0.85rem; text-decoration:none;" onclick="event.preventDefault(); deletePractice('${escapeHtml(m.id)}')">Delete</a>
            </td>
        `;
        frag.appendChild(tr);
    });
    tbody.appendChild(frag);
}

// ==========================================

// ==========================================
// MOCK TOPIC TAGS
// ==========================================

window.addMockTopicTag = function() {
    const sel = document.getElementById('mockTopicAddSelect');
    const container = document.getElementById('mockTopicTagsContainer');
    const hiddenJson = document.getElementById('mockTopicsJson');
    if (!sel || !container || !hiddenJson) return;

    const val = sel.value;
    if (!val) return;

    // Parse existing
    let topics = [];
    try { topics = JSON.parse(hiddenJson.value); } catch(e) {}
    if (topics.includes(val)) return; // no duplicates

    topics.push(val);
    hiddenJson.value = JSON.stringify(topics);

    // Render chip
    const chip = document.createElement('span');
    chip.style.cssText = 'display:inline-flex; align-items:center; gap:5px; background:rgba(41,151,255,0.15); color:var(--neon-blue); border:1px solid rgba(41,151,255,0.35); padding:4px 10px; border-radius:20px; font-size:0.78rem; font-weight:600;';
    chip.dataset.topic = val;
    chip.innerHTML = `${escapeHtml(val)} <button type="button" onclick="removeMockTopicTag(${escapeHtml(JSON.stringify(val))})" style="background:none;border:none;color:var(--neon-red);cursor:pointer;font-size:1rem;line-height:1;padding:0;">×</button>`;
    container.appendChild(chip);
};

window.removeMockTopicTag = function(val) {
    const container = document.getElementById('mockTopicTagsContainer');
    const hiddenJson = document.getElementById('mockTopicsJson');
    if (!container || !hiddenJson) return;

    // Remove chip
    const chip = container.querySelector(`[data-topic="${CSS.escape(val)}"]`);
    if (chip) chip.remove();

    // Update JSON
    let topics = [];
    try { topics = JSON.parse(hiddenJson.value); } catch(e) {}
    topics = topics.filter(t => t !== val);
    hiddenJson.value = JSON.stringify(topics);
};


window.deleteAttendance = function(id) {
    window.deleteSession(id);
};

window.editAttendance = function(id) {
    const session = AppState.sessions.find(s => s.id === id);
    if (!session) return;
    
    document.getElementById('editAttendanceId').value = id;
    let dateStr = '';
    const rawDate = session.startTime || session.date;
    if (rawDate) dateStr = TimeUtils.getDateKey(new Date(rawDate));
    document.getElementById('editAttendanceDate').value = dateStr;
    
    const subjectSelect = document.getElementById('editAttendanceSubject');
    subjectSelect.innerHTML = '';
    const allowedSubjects = AppState.subjects.filter(s => s && !isHiddenSubject(s));
    allowedSubjects.forEach(subj => {
        const opt = document.createElement('option');
        opt.value = subj.id;
        opt.textContent = subj.name;
        subjectSelect.appendChild(opt);
    });
    document.getElementById('editAttendanceSubject').value = session.subjectId;
    subjectSelect.onchange = () => {
        const sc = getSubjectById(subjectSelect.value)?.course || 'ACCA';
        populatePlatformSelect('editPlatformInput', sc, document.getElementById('editPlatformInput')?.value || '');
    };
    
    if (document.getElementById('editAttendanceTopic')) {
        document.getElementById('editAttendanceTopic').value = (session.topics && session.topics.length > 0) ? session.topics.join(', ') : (session.topic || '');
    }
    document.getElementById('editAttendanceNotes').value = session.notes || '';
    if (document.getElementById('editAttendanceLink')) document.getElementById('editAttendanceLink').value = session.workLink || '';

    document.querySelectorAll('.edit-qp-checkbox').forEach(cb => {
        cb.checked = session.qpSources && session.qpSources.includes(cb.value);
    });
    const _editSessCourse = session.course || getSubjectById(session.subjectId)?.course || 'ACCA';
    populatePlatformSelect('editPlatformInput', _editSessCourse, session.classPlatform || '');
    if (document.getElementById('editClassLinkInput')) document.getElementById('editClassLinkInput').value = session.classLink || '';

    if (session.type) {
        document.getElementById('editAttendanceType').value = session.type;
        const editClassPlatformSection = document.getElementById('editClassPlatformSection');
        if (editClassPlatformSection) editClassPlatformSection.style.display = (session.type === 'class' || session.type === 'pending_topic') ? 'block' : 'none';
    } else {
        document.getElementById('editAttendanceType').value = 'study'; // default
    }
    
    const durSecs = session.duration || 0;
    const h = Math.floor(durSecs / 3600);
    const m = Math.floor((durSecs % 3600) / 60);
    
    document.getElementById('editAttendanceHours').value = h;
    document.getElementById('editAttendanceMinutes').value = m;

    // Pre-fill start/end time from existing session data
    const startDate = new Date(session.startTime);
    const endDate   = new Date(session.endTime);
    const pad = n => String(n).padStart(2, '0');

    // Cache elements once for this modal open
    const editStartEl   = document.getElementById('editStartTimeInput');
    const editEndEl     = document.getElementById('editEndTimeInput');
    const editPreviewEl = document.getElementById('editTimeDurationPreview');
    const editHoursEl   = document.getElementById('editAttendanceHours');
    const editMinsEl    = document.getElementById('editAttendanceMinutes');

    editStartEl.value = (startDate && !isNaN(startDate)) ? `${pad(startDate.getHours())}:${pad(startDate.getMinutes())}` : '';
    editEndEl.value   = (endDate && !isNaN(endDate)) ? `${pad(endDate.getHours())}:${pad(endDate.getMinutes())}` : '';

    // Instant preview calculation (no setTimeout, no debounce needed — it's trivial math)
    const updateEditPreview = () => {
        const startVal = editStartEl.value;
        const endVal   = editEndEl.value;
        if (startVal && endVal) {
            const [sh, sm] = startVal.split(':').map(Number);
            const [eh, em] = endVal.split(':').map(Number);
            let totalMins = (eh * 60 + em) - (sh * 60 + sm);
            if (totalMins <= 0) totalMins += 24 * 60; // overnight
            const calcH = Math.floor(totalMins / 60);
            const calcM = totalMins % 60;
            editPreviewEl.style.display = 'block';
            editPreviewEl.textContent = `⏱ ${calcH}h ${calcM}m calculated`;
            editHoursEl.value = calcH;
            editMinsEl.value  = calcM;
        } else {
            editPreviewEl.style.display = 'none';
        }
    };

    // Clear any previous handlers (prevents stacking on repeated modal opens)
    editStartEl.oninput  = updateEditPreview;
    editStartEl.onchange = updateEditPreview;
    editEndEl.oninput    = updateEditPreview;
    editEndEl.onchange   = updateEditPreview;

    // Show preview immediately since times are already pre-filled
    updateEditPreview();

    document.getElementById('editAttendanceModal').classList.add('active');

};

window.saveEditAttendance = function() {
    const id = document.getElementById('editAttendanceId').value;
    const date = document.getElementById('editAttendanceDate').value;
    const subj = document.getElementById('editAttendanceSubject').value;
    const topicStr = document.getElementById('editAttendanceTopic')?.value.trim() || '';
    const notes = document.getElementById('editAttendanceNotes').value;
    const workLink = document.getElementById('editAttendanceLink')?.value || '';
    const qpSources = Array.from(document.querySelectorAll('.edit-qp-checkbox:checked')).map(cb => cb.value);
    const type = document.getElementById('editAttendanceType').value;
    const classPlatform = document.getElementById('editPlatformInput')?.value || '';
    const classLink = document.getElementById('editClassLinkInput')?.value || '';
    const h = parseInt(document.getElementById('editAttendanceHours').value, 10) || 0;
    const m = parseInt(document.getElementById('editAttendanceMinutes').value, 10) || 0;
    
    const session = AppState.sessions.find(s => s.id === id);
    if (!session) return;
    if (!date || !subj) return alert("Date and subject are required.");
    const oldRawDate = session.startTime || session.date;
    const oldDateKey = oldRawDate ? TimeUtils.getDateKey(new Date(oldRawDate)) : null;
    
    const durSecs = (h * 3600) + (m * 60);
    if (durSecs <= 0) return alert("Duration must be > 0");
    
    const topicsArr = topicStr ? topicStr.split(',').map(t => t.trim()).filter(Boolean) : [];
    session.topic = topicsArr.length > 0 ? topicsArr[0] : '';
    session.topics = topicsArr;

    session.notes = notes;
    session.workLink = workLink;
    session.qpSources = qpSources;
    session.type = type;
    session.classPlatform = classPlatform;
    session.classLink = classLink;
    
    // Use start/end time inputs if provided
    const startTimeVal = document.getElementById('editStartTimeInput').value;
    const endTimeVal = document.getElementById('editEndTimeInput').value;
    let sessionStart, sessionEnd;

    if (startTimeVal) {
        const [sh, sm] = startTimeVal.split(':').map(Number);
        sessionStart = new Date(date + 'T00:00:00');
        sessionStart.setHours(sh, sm, 0, 0);
    } else {
        const now = new Date();
        sessionStart = new Date(date + 'T00:00:00');
        sessionStart.setHours(now.getHours(), now.getMinutes(), now.getSeconds());
    }

    if (endTimeVal) {
        const [eh, em] = endTimeVal.split(':').map(Number);
        sessionEnd = new Date(date + 'T00:00:00');
        sessionEnd.setHours(eh, em, 0, 0);
        if (sessionEnd <= sessionStart) sessionEnd.setDate(sessionEnd.getDate() + 1);
        
        // If manual duration disagrees with the time gap, recalculate end time
        const gapSecs = Math.round((sessionEnd - sessionStart) / 1000);
        if (Math.abs(gapSecs - durSecs) > 60) {
            sessionEnd = new Date(sessionStart.getTime() + durSecs * 1000);
        }
    } else {
        sessionEnd = new Date(sessionStart.getTime() + durSecs * 1000);
    }

    session.startTime = sessionStart.toISOString();
    session.endTime = sessionEnd.toISOString();
    session.subjectId = subj;
    session.duration = durSecs;
    
    AppState.attendance[date] = 'present';
    if (oldDateKey && oldDateKey !== date) {
        const hasOtherOnOld = AppState.sessions.some(s => {
            if (isHiddenSession(s)) return false;
            const rd = s.startTime || s.date;
            return rd && TimeUtils.getDateKey(new Date(rd)) === oldDateKey;
        });
        if (!hasOtherOnOld) delete AppState.attendance[oldDateKey];
    }
    saveData('sessions');
    saveData('attendance');
    document.getElementById('editAttendanceModal').classList.remove('active');
    debouncedRenderOverview();
    debouncedRenderAttendance();
    debouncedRenderAnalytics();
    renderDayReport(date);
};

window.editPractice = function(id) {
    const session = AppState.questionPractice.find(s => s.id === id);
    if (!session) return;
    
    document.getElementById('editPracticeId').value = id;
    document.getElementById('editPracticeDate').value = (session.date || '').split('T')[0];
    document.getElementById('editPracticeAttempted').value = session.attempted;
    document.getElementById('editPracticeCorrect').value = session.correct;
    document.getElementById('editPracticeNotes').value = session.notes || '';
    
    document.getElementById('editPracticeModal').classList.add('active');
};

window.saveEditPractice = function() {
    const id = document.getElementById('editPracticeId').value;
    const date = document.getElementById('editPracticeDate').value;
    const attempted = parseInt(document.getElementById('editPracticeAttempted').value, 10) || 0;
    const correct = parseInt(document.getElementById('editPracticeCorrect').value, 10) || 0;
    const notes = document.getElementById('editPracticeNotes').value || '';
    
    if (!date || attempted < 1) return alert("Valid date and attempted questions > 0 are required.");
    if (correct > attempted) return alert("Correct answers cannot exceed attempted.");
    
    const session = AppState.questionPractice.find(s => s.id === id);
    if (!session) return;
    
    session.date = date;
    session.attempted = attempted;
    session.correct = correct;
    session.notes = notes;
    
    saveData('practice');
    document.getElementById('editPracticeModal').classList.remove('active');
    renderPracticeTotals();
    renderPracticeHistory();
    debouncedRenderAnalytics();
};

window.editMock = function(id) {
    const session = AppState.mockTests.find(s => s.id === id);
    if (!session) return;
    
    document.getElementById('editMockId').value = id;
    document.getElementById('editMockDate').value = (session.date || '').split('T')[0];
    document.getElementById('editMockScore').value = session.score;
    document.getElementById('editMockMaxScore').value = session.maxScore;
    document.getElementById('editMockNotes').value = session.notes || '';
    
    document.getElementById('editMockModal').classList.add('active');
};

window.saveEditMock = function() {
    const id = document.getElementById('editMockId').value;
    const date = document.getElementById('editMockDate').value;
    const score = parseFloat(document.getElementById('editMockScore').value) || 0;
    const maxScore = parseFloat(document.getElementById('editMockMaxScore').value) || 0;
    const notes = document.getElementById('editMockNotes').value || '';
    
    if (!date || maxScore < 1) return alert("Valid date and max score > 0 are required.");
    if (score > maxScore) return alert("Score cannot exceed max score.");
    
    const session = AppState.mockTests.find(s => s.id === id);
    if (!session) return;
    
    session.date = date;
    session.score = score;
    session.maxScore = maxScore;
    session.notes = notes;
    
    saveData('mocks');
    document.getElementById('editMockModal').classList.remove('active');
    renderMocksHistory();
    renderMockTotals();
    debouncedRenderAnalytics();
};

// ==========================================
// FOCUS MODE LOGIC
// ==========================================
let focusTimerInterval = null;
let focusMode = 'pomodoro'; // pomodoro, shortBreak, longBreak, stopwatch
let focusState = 'stopped'; // stopped, running, paused
let focusSecondsRemaining = 25 * 60;
let focusStopwatchSeconds = 0;
let focusLastTick = 0;
let focusStartedDuration = 25 * 60;

function initFocusMode() {
    const startBtn = document.getElementById('focusStartBtn');
    const pauseBtn = document.getElementById('focusPauseBtn');
    const resetBtn = document.getElementById('focusResetBtn');
    const finishLogBtn = document.getElementById('focusFinishLogBtn');
    const display = document.getElementById('focusTimerDisplay');
    const subtext = document.getElementById('focusTimerSubtext');
    const durationInput = document.getElementById('focusDurationInput');
    const logBtn = document.getElementById('focusLogSessionBtn');
    const logContainer = document.getElementById('focusLogContainer');
    const logMsg = document.getElementById('focusLogMsg');
    const noLimitInfoBanner = document.getElementById('noLimitInfoBanner');
    const switchToNoLimitBtn = document.getElementById('switchToNoLimitBtn');

    const modePomodoroBtn = document.getElementById('modePomodoroBtn');
    const modeShortBreakBtn = document.getElementById('modeShortBreakBtn');
    const modeLongBreakBtn = document.getElementById('modeLongBreakBtn');
    const modeStopwatchBtn = document.getElementById('modeStopwatchBtn');
    
    let savedState = null;
    try {
        const raw = localStorage.getItem('focus_timer_state');
        if (raw) savedState = JSON.parse(raw);
        if (savedState) {
            focusMode = savedState.focusMode || 'pomodoro';
            focusState = savedState.focusState || 'stopped';
            focusSecondsRemaining = savedState.focusSecondsRemaining ?? (25 * 60);
            focusStopwatchSeconds = savedState.focusStopwatchSeconds || 0;
            focusLastTick = savedState.focusLastTick || 0;
            focusStartedDuration = savedState.focusStartedDuration ?? (25 * 60);
        }
    } catch (e) {
        console.error('Error loading focus timer state:', e);
    }

    function formatTime(secs) {
        const h = Math.floor(secs / 3600);
        const m = Math.floor((secs % 3600) / 60).toString().padStart(2, '0');
        const s = (secs % 60).toString().padStart(2, '0');
        if (h > 0) return `${String(h).padStart(2, '0')}:${m}:${s}`;
        return `${m}:${s}`;
    }

    function updateDisplay() {
        if (focusMode === 'stopwatch') {
            display.textContent = formatTime(focusStopwatchSeconds);
            if (subtext) {
                const totalSecs = focusStopwatchSeconds;
                const hrs = (totalSecs / 3600).toFixed(1);
                const m = Math.floor(totalSecs / 60);
                if (totalSecs >= 3600) {
                    const hPart = Math.floor(totalSecs / 3600);
                    const mPart = Math.floor((totalSecs % 3600) / 60);
                    subtext.textContent = `♾️ Studied ${hPart}h ${mPart}m (${hrs} hrs total)`;
                } else if (totalSecs > 0) {
                    subtext.textContent = `♾️ Studied ${m} mins (Counting up)`;
                } else {
                    subtext.textContent = '♾️ Open Study Mode (No Time Limit)';
                }
            }
        } else {
            display.textContent = formatTime(focusSecondsRemaining);
            if (subtext) {
                if (focusMode === 'pomodoro') {
                    subtext.textContent = '🎯 Pomodoro Focus Session';
                } else if (focusMode === 'shortBreak') {
                    subtext.textContent = '☕ Short Break';
                } else if (focusMode === 'longBreak') {
                    subtext.textContent = '🌿 Long Break';
                }
            }
        }
    }

    function getClampedPomodoroMins() {
        const parsed = parseInt(durationInput?.value, 10);
        if (isNaN(parsed) || parsed < 1) return 25;
        return Math.min(720, parsed);
    }

    function persistFocusState() {
        localStorage.setItem('focus_timer_state', JSON.stringify({ focusMode, focusState, focusSecondsRemaining, focusStopwatchSeconds, focusLastTick, focusStartedDuration }));
    }

    function applyModeUi(mode) {
        [modePomodoroBtn, modeShortBreakBtn, modeLongBreakBtn, modeStopwatchBtn].forEach(b => {
            if (b) b.classList.remove('active');
        });
        const pomConfig = document.getElementById('pomodoroConfigContainer');
        if (mode === 'pomodoro') {
            if (modePomodoroBtn) modePomodoroBtn.classList.add('active');
            if (pomConfig) pomConfig.style.display = 'inline-block';
            if (noLimitInfoBanner) noLimitInfoBanner.style.display = 'none';
        } else if (mode === 'stopwatch') {
            if (modeStopwatchBtn) modeStopwatchBtn.classList.add('active');
            if (pomConfig) pomConfig.style.display = 'none';
            if (noLimitInfoBanner) noLimitInfoBanner.style.display = 'block';
        } else {
            if (pomConfig) pomConfig.style.display = 'none';
            if (noLimitInfoBanner) noLimitInfoBanner.style.display = 'none';
            if (mode === 'shortBreak' && modeShortBreakBtn) modeShortBreakBtn.classList.add('active');
            if (mode === 'longBreak' && modeLongBreakBtn) modeLongBreakBtn.classList.add('active');
        }
    }

    function setMode(mode) {
        if (focusState !== 'stopped') resetTimer();
        focusMode = mode;
        applyModeUi(mode);
        if (mode === 'pomodoro') {
            focusSecondsRemaining = getClampedPomodoroMins() * 60;
            focusStartedDuration = focusSecondsRemaining;
        } else if (mode === 'stopwatch') {
            focusStopwatchSeconds = 0;
        } else if (mode === 'shortBreak') {
            focusSecondsRemaining = 5 * 60;
            focusStartedDuration = focusSecondsRemaining;
        } else if (mode === 'longBreak') {
            focusSecondsRemaining = 15 * 60;
            focusStartedDuration = focusSecondsRemaining;
        }
        if (finishLogBtn) finishLogBtn.style.display = 'none';
        if (logContainer) logContainer.style.display = 'none';
        updateDisplay();
        persistFocusState();
    }

    if (durationInput) {
        durationInput.addEventListener('change', () => {
            if (focusMode === 'pomodoro' && focusState === 'stopped') {
                const mins = getClampedPomodoroMins();
                if (durationInput) durationInput.value = mins;
                focusSecondsRemaining = mins * 60;
                focusStartedDuration = focusSecondsRemaining;
                updateDisplay();
                persistFocusState();
            }
        });
    }

    if (switchToNoLimitBtn) {
        switchToNoLimitBtn.addEventListener('click', () => setMode('stopwatch'));
    }

    if (modePomodoroBtn) modePomodoroBtn.addEventListener('click', () => setMode('pomodoro'));
    if (modeShortBreakBtn) modeShortBreakBtn.addEventListener('click', () => setMode('shortBreak'));
    if (modeLongBreakBtn) modeLongBreakBtn.addEventListener('click', () => setMode('longBreak'));
    if (modeStopwatchBtn) modeStopwatchBtn.addEventListener('click', () => setMode('stopwatch'));

    function startFocusInterval() {
        clearInterval(focusTimerInterval);
        focusTimerInterval = setInterval(() => {
            const now = Date.now();
            const diff = Math.floor((now - focusLastTick) / 1000);
            
            if (diff > 0) {
                focusLastTick += diff * 1000;
                
                if (focusMode === 'stopwatch') {
                    focusStopwatchSeconds += diff;
                    updateDisplay();
                } else {
                    focusSecondsRemaining -= diff;
                    if (focusSecondsRemaining < 0) focusSecondsRemaining = 0;
                    updateDisplay();
                    
                    if (focusSecondsRemaining <= 0) {
                        clearInterval(focusTimerInterval);
                        focusState = 'stopped';
                        startBtn.style.display = 'inline-block';
                        pauseBtn.style.display = 'none';
                        if (finishLogBtn) finishLogBtn.style.display = 'none';
                        showLogOptions();
                        persistFocusState();
                        return;
                    }
                }
                const curSec = focusMode === 'stopwatch' ? focusStopwatchSeconds : focusSecondsRemaining;
                if (curSec % 5 === 0) {
                    persistFocusState();
                }
            }
        }, 500);
    }

    function startTimer() {
        if (focusState === 'running') return;
        if (focusMode !== 'stopwatch' && focusSecondsRemaining <= 0) return;
        if (focusState === 'stopped' && focusMode !== 'stopwatch') {
            focusStartedDuration = focusSecondsRemaining;
        }
        focusState = 'running';
        startBtn.style.display = 'none';
        pauseBtn.style.display = 'inline-block';
        if (finishLogBtn) finishLogBtn.style.display = 'inline-block';
        if (logContainer) logContainer.style.display = 'none';
        focusLastTick = Date.now();
        persistFocusState();
        startFocusInterval();
    }

    function pauseTimer() {
        if (focusState !== 'running') return;
        clearInterval(focusTimerInterval);
        focusState = 'paused';
        startBtn.style.display = 'inline-block';
        pauseBtn.style.display = 'none';
        if (finishLogBtn) finishLogBtn.style.display = 'inline-block';
        persistFocusState();
    }

    function resetTimer() {
        clearInterval(focusTimerInterval);
        focusState = 'stopped';
        startBtn.style.display = 'inline-block';
        pauseBtn.style.display = 'none';
        if (finishLogBtn) finishLogBtn.style.display = 'none';
        
        if (focusMode === 'pomodoro') {
            let mins = parseInt(durationInput?.value, 10) || 25;
            focusSecondsRemaining = mins * 60;
        } else if (focusMode === 'shortBreak') {
            focusSecondsRemaining = 5 * 60;
        } else if (focusMode === 'longBreak') {
            focusSecondsRemaining = 15 * 60;
        } else if (focusMode === 'stopwatch') {
            const prev = focusStopwatchSeconds;
            focusStopwatchSeconds = 0;
            if (prev >= 10) {
                showLogOptions(prev);
                updateDisplay();
                persistFocusState();
                return;
            }
        }
        updateDisplay();
        if (logContainer) logContainer.style.display = 'none';
        persistFocusState();
    }

    if (finishLogBtn) {
        finishLogBtn.addEventListener('click', () => {
            if (focusState === 'running') {
                pauseTimer();
            }
            let elapsed = 0;
            if (focusMode === 'stopwatch') {
                elapsed = focusStopwatchSeconds;
            } else {
                const totalDur = focusStartedDuration > 0 ? focusStartedDuration : (getClampedPomodoroMins() * 60);
                elapsed = Math.max(0, totalDur - focusSecondsRemaining);
            }
            if (elapsed < 10) {
                alert('Session is too short to record (less than 10 seconds).');
                return;
            }
            showLogOptions(elapsed);
            if (logBtn) logBtn.click();
        });
    }

    function showLogOptions(elapsedSecsOverride) {
        if (focusMode === 'shortBreak' || focusMode === 'longBreak') return; 
        
        let totalSecs = elapsedSecsOverride !== undefined 
            ? elapsedSecsOverride 
            : (focusMode === 'stopwatch' ? focusStopwatchSeconds : (focusStartedDuration > 0 ? focusStartedDuration : getClampedPomodoroMins() * 60));
        
        let mins = Math.max(1, Math.round(totalSecs / 60));
        let hrs = Math.floor(mins / 60);
        let remMins = mins % 60;
        
        if (logContainer) logContainer.style.display = 'block';
        if (logMsg) {
            if (hrs > 0) {
                logMsg.textContent = `🎯 Focus Session Complete! (${hrs}h ${remMins}m recorded)`;
            } else {
                logMsg.textContent = `🎯 Focus Session Complete! (${mins} mins recorded)`;
            }
        }
        
        if (logBtn) {
            logBtn.onclick = () => {
                populateLogSubjects();
                document.getElementById('logDateInput').value = TimeUtils.getDateKey(new Date());
                document.getElementById('logHoursInput').value = hrs;
                document.getElementById('logMinutesInput').value = remMins;
                window._completingScheduleId = null;
                window._selectedLogTopics = [];
                if (typeof renderLogTopicChips === 'function') renderLogTopicChips();
                const _resetVal = (id) => { const el = document.getElementById(id); if (el) el.value = ''; };
                _resetVal('logLinkInput');
                _resetVal('logClassLinkInput');
                populatePlatformSelect('logPlatformInput', document.getElementById('logCourseInput')?.value || 'ACCA', '');
                _resetVal('logTopicDropdown');
                document.querySelectorAll('.log-qp-checkbox').forEach(cb => { cb.checked = false; });
                document.getElementById('logNotesInput').value = focusMode === 'stopwatch' ? 'Open Study Session (No Limit)' : 'Pomodoro Session';
                
                // Auto calculate end time = now, start time = now - duration
                const now = new Date();
                const start = new Date(now.getTime() - (mins * 60000));
                const pad = n => String(n).padStart(2, '0');
                
                document.getElementById('logStartTimeInput').value = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
                document.getElementById('logEndTimeInput').value = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
                
                if (window._pendingFocusStandard) {
                    const noteInput = document.getElementById('logNotesInput');
                    noteInput.value = window._pendingFocusStandard + ' - Focus Session';
                    window._pendingFocusStandard = null;
                }
                if (window._focusContextSubjectId) {
                    document.getElementById('logSubjectInput').value = window._focusContextSubjectId;
                    window._focusContextSubjectId = null;
                    const display = document.getElementById('focusContextDisplay');
                    if (display) display.style.display = 'none';
                }
                
                window._isLoggingFocusSession = true;
                document.getElementById('logSessionModal').classList.add('active');
                
                document.getElementById('logStartTimeInput').dispatchEvent(new Event('input'));
            };
        }
    }

    window.resetFocusTimerOnLog = function() {
        if (focusMode === 'stopwatch') {
            focusStopwatchSeconds = 0;
        } else if (focusMode === 'pomodoro') {
            let mins = parseInt(durationInput?.value, 10) || 25;
            focusSecondsRemaining = mins * 60;
        }
        focusState = 'stopped';
        clearInterval(focusTimerInterval);
        startBtn.style.display = 'inline-block';
        pauseBtn.style.display = 'none';
        if (finishLogBtn) finishLogBtn.style.display = 'none';
        if (logContainer) logContainer.style.display = 'none';
        updateDisplay();
        persistFocusState();
    };

    startBtn.addEventListener('click', startTimer);
    pauseBtn.addEventListener('click', pauseTimer);
    resetBtn.addEventListener('click', resetTimer);

    window._showFocusLogOptions = showLogOptions;

    if (savedState && savedState.focusMode) {
        focusMode = savedState.focusMode;
        applyModeUi(focusMode);
        if (focusState === 'running') {
            const elapsed = focusLastTick > 0 ? Math.max(0, Math.floor((Date.now() - focusLastTick) / 1000)) : 0;
            if (focusMode === 'stopwatch') {
                focusStopwatchSeconds += elapsed;
                focusLastTick = Date.now();
                startBtn.style.display = 'none';
                pauseBtn.style.display = 'inline-block';
                if (finishLogBtn) finishLogBtn.style.display = 'inline-block';
                updateDisplay();
                persistFocusState();
                startFocusInterval();
            } else {
                focusSecondsRemaining = Math.max(0, focusSecondsRemaining - elapsed);
                if (focusSecondsRemaining <= 0) {
                    focusState = 'stopped';
                    startBtn.style.display = 'inline-block';
                    pauseBtn.style.display = 'none';
                    if (finishLogBtn) finishLogBtn.style.display = 'none';
                    updateDisplay();
                    showLogOptions(focusStartedDuration);
                    persistFocusState();
                } else {
                    focusLastTick = Date.now();
                    startBtn.style.display = 'none';
                    pauseBtn.style.display = 'inline-block';
                    if (finishLogBtn) finishLogBtn.style.display = 'inline-block';
                    updateDisplay();
                    persistFocusState();
                    startFocusInterval();
                }
            }
        } else if (focusState === 'paused') {
            startBtn.style.display = 'inline-block';
            pauseBtn.style.display = 'none';
            const showFin = focusMode === 'stopwatch' ? focusStopwatchSeconds > 0 : focusSecondsRemaining < focusStartedDuration;
            if (finishLogBtn) finishLogBtn.style.display = showFin ? 'inline-block' : 'none';
            updateDisplay();
        } else {
            startBtn.style.display = 'inline-block';
            pauseBtn.style.display = 'none';
            if (finishLogBtn) finishLogBtn.style.display = 'none';
            updateDisplay();
        }
    } else {
        setMode('pomodoro');
    }
}

// ==========================================
// SCHEDULE LOGIC
// ==========================================
let currentScheduleTab = 'today';

function initSchedule() {
    document.getElementById('tabScheduleToday').addEventListener('click', () => setScheduleTab('today'));
    document.getElementById('tabScheduleUpcoming').addEventListener('click', () => setScheduleTab('upcoming'));
    document.getElementById('tabSchedulePast').addEventListener('click', () => setScheduleTab('past'));
    document.getElementById('tabScheduleRevision').addEventListener('click', () => setScheduleTab('revision'));
    const ttTab = document.getElementById('tabScheduleTimetable');
    if (ttTab) ttTab.addEventListener('click', () => setScheduleTab('timetable'));
    
    const umTab = document.getElementById('tabScheduleUpcomingMocks');
    if (umTab) {
        umTab.style.display = 'inline-block';
        umTab.addEventListener('click', () => setScheduleTab('upcomingmocks'));
    }
    
    document.getElementById('addScheduleBtn').addEventListener('click', () => openScheduleModal());
    document.getElementById('saveScheduleBtn').addEventListener('click', saveSchedulePlan);
    
    document.getElementById('closeScheduleModalBtn').addEventListener('click', () => {
        document.getElementById('scheduleModal').classList.remove('active');
    });

    document.getElementById('scheduleTypeInput').addEventListener('change', updateScheduleModalFields);
    
    document.getElementById('scheduleCourseInput').addEventListener('change', (e) => {
        populateScheduleSubjects(e.target.value);
        populatePlatformSelect('schedulePlatformInput', e.target.value);
        updateScheduleExamAlert();
    });

    document.getElementById('scheduleSubjectInput').addEventListener('change', (e) => {
        populateScheduleTopics(e.target.value);
    });
}

function updateScheduleModalFields() {
    const type = document.getElementById('scheduleTypeInput').value;
    const isExamReg = type === 'exam_register';
    const isRevision = type === 'revision';
    
    const standardFields = document.getElementById('scheduleStandardFields');
    const examRegFields = document.getElementById('scheduleExamRegFields');
    const timeFields = document.getElementById('scheduleTimeFields');
    const revisionFields = document.getElementById('scheduleRevisionFields');
    const dateLabel = document.querySelector('#scheduleDateInput')?.previousElementSibling;

    if (standardFields) standardFields.style.display = isExamReg ? 'none' : 'block';
    if (examRegFields) examRegFields.style.display = isExamReg ? 'block' : 'none';
    if (timeFields) timeFields.style.display = isExamReg ? 'none' : 'flex';
    if (revisionFields) revisionFields.style.display = isRevision ? 'block' : 'none';
    
    const isClass = type === 'class' || type === 'pending_topic';
    const classPlatformFields = document.getElementById('scheduleClassPlatformSection');
    if (classPlatformFields) classPlatformFields.style.display = isClass ? 'block' : 'none';
    
    // For exam_register, the Date field label changes
    if (dateLabel && dateLabel.tagName === 'LABEL') {
        dateLabel.textContent = isExamReg ? 'Registration Planning Date' : 'Date';
    }
    
    if (!isExamReg) {
        updateScheduleExamAlert();
    }
}

function updateScheduleExamAlert() {
    const type = document.getElementById('scheduleTypeInput').value;
    const alertEl = document.getElementById('scheduleExamAlert');
    if (!alertEl) return;
    
    if (type !== 'pending_topic') {
        alertEl.style.display = 'none';
        return;
    }
    
    const course = document.getElementById('scheduleCourseInput').value;
    const today = new Date();
    today.setHours(0,0,0,0);
    
    let nextExam = null;
    let minDiff = Infinity;
    
    EXAMS.forEach(exam => {
        if (course === 'CSEB' && !exam.category.includes('CAT')) return;
        if (course === 'ACCA' && !exam.category.includes('ACCA')) return;
        if (course === 'AIA' && !exam.category.includes('AIA')) return;
        if (exam.postponed || !exam.date) return; // Skip postponed exams
        
        const examDate = new Date(exam.date);
        const diffTime = examDate.getTime() - today.getTime();
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        
        if (diffDays >= 0 && diffDays < minDiff) {
            minDiff = diffDays;
            nextExam = exam;
        }
    });
    
    if (nextExam) {
        alertEl.style.display = 'block';
        alertEl.innerHTML = `&#128680; <strong>Next Exam:</strong> ${nextExam.category.split('·')[0].trim()} is in <strong>${minDiff} day${minDiff !== 1 ? 's' : ''}!</strong>`;
    } else {
        alertEl.style.display = 'none';
    }
}

function addCustomTopicToSyllabus(subjId, topicName) {
    const subj = getSubjectById(subjId);
    if (!subj) return;
    
    const currentViewCourse = subj.course || 'ACCA';
    const cleanName = subj.name.replace(/\(cseb\)|\(acca\)/gi, '').trim().toLowerCase();
    
    if (currentViewCourse === 'CSEB' && AppState.csebSyllabus) {
        const key = Object.keys(AppState.csebSyllabus).find(k => {
            const cleanK = k.toLowerCase();
            return cleanName === cleanK || cleanName.includes(cleanK) || cleanK.includes(cleanName);
        });
        if (key) {
            AppState.csebSyllabus[key].push({ name: topicName, completed: false, difficulty: 'Medium' });
        } else {
            AppState.csebSyllabus[subj.name] = [{ name: topicName, completed: false, difficulty: 'Medium' }];
        }
        saveData('csebSyllabus');
    } else if ((currentViewCourse === 'ACCA' && AppState.accaTopics) || (currentViewCourse === 'AIA' && AppState.aiaTopics)) {
        const sylObj = getCourseSyllabusObj(currentViewCourse);
        const sylKey = getCourseSyllabusKey(currentViewCourse);
        const key = Object.keys(sylObj).find(k => {
            const cleanK = k.toLowerCase();
            return cleanName === cleanK || cleanName.includes(cleanK) || cleanK.includes(cleanName);
        });
        if (key) {
            sylObj[key].push({ name: topicName, completed: false, difficulty: 'Medium' });
        } else {
            sylObj[subj.name] = [{ name: topicName, completed: false, difficulty: 'Medium' }];
        }
        saveData(sylKey);
    }
}

function populateScheduleSubjects(course) {
    const select = document.getElementById('scheduleSubjectInput');
    select.innerHTML = '';
    const filtered = AppState.subjects.filter(s => s && !isHiddenSubject(s) && (!course || (s.course || 'ACCA') === course));
    filtered.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        select.appendChild(opt);
    });
    if(filtered.length > 0) {
        populateScheduleTopics(filtered[0].id);
    } else {
        const td = document.getElementById('scheduleTopicDropdown');
        if (td) td.innerHTML = '<option value="">-- No topic --</option>';
    }
}

// ── Topic dropdown (standard single select -> multiple chips) ─────────────────
window._selectedScheduleTopics = [];

window.onTopicSelected = function() {
    const td = document.getElementById('scheduleTopicDropdown');
    const val = td.value;
    if (val && !window._selectedScheduleTopics.includes(val)) {
        window._selectedScheduleTopics.push(val);
        renderScheduleTopicChips();
    }
    td.value = ''; // Reset dropdown after selection
};

function renderScheduleTopicChips() {
    const chipsDiv = document.getElementById('scheduleTopicChips');
    if (!chipsDiv) return;
    
    if (window._selectedScheduleTopics.length === 0) {
        chipsDiv.innerHTML = '';
        return;
    }
    
    chipsDiv.innerHTML = window._selectedScheduleTopics.map(t =>
        `<span style="display:inline-flex; align-items:center; gap:5px; background:rgba(255,214,10,0.15); color:var(--neon-gold); border:1px solid rgba(255,214,10,0.35); padding:3px 10px; border-radius:20px; font-size:0.78rem; font-weight:600;">
            ${escapeHtml(t)}
            <button onclick="window.removeScheduleTopic(event, ${escapeHtml(JSON.stringify(t))})" type="button" style="background:none; border:none; cursor:pointer; color:inherit; font-size:0.85rem; padding:0; line-height:1;">&times;</button>
        </span>`
    ).join('');
}

window.removeScheduleTopic = function(e, topic) {
    if (e) {
        e.stopPropagation();
        e.preventDefault();
    }
    window._selectedScheduleTopics = window._selectedScheduleTopics.filter(t => t !== topic);
    renderScheduleTopicChips();
};

function populateScheduleTopics(subjId) {
    const dropdown = document.getElementById('scheduleTopicDropdown');
    if (!dropdown) return;
    dropdown.innerHTML = '<option value="">-- Add a Topic (Optional) --</option>';

    const subj = getSubjectById(subjId);
    if (!subj) return;

    let syllabusTopics = null;
    const currentViewCourse = subj.course || 'ACCA';
    const cleanName = subj.name.replace(/\(cseb\)|\(acca\)/gi, '').trim().toLowerCase();

    if (currentViewCourse === 'CSEB' && AppState.csebSyllabus) {
        const key = Object.keys(AppState.csebSyllabus).find(k => {
            const cleanK = k.toLowerCase();
            return cleanName === cleanK || cleanName.includes(cleanK) || cleanK.includes(cleanName);
        });
        if (key) syllabusTopics = AppState.csebSyllabus[key];
    } else if (currentViewCourse === 'ACCA' && AppState.accaTopics) {
        syllabusTopics = [].concat(...Object.values(AppState.accaTopics));
    } else if (currentViewCourse === 'AIA' && AppState.aiaTopics) {
        syllabusTopics = [].concat(...Object.values(AppState.aiaTopics));
    }

    if (syllabusTopics && syllabusTopics.length > 0) {
        syllabusTopics.forEach(t => {
            const name = t.name || t.topic || t;
            const opt = document.createElement('option');
            opt.value = name;
            opt.textContent = name;
            dropdown.appendChild(opt);
        });
    }
}

function setScheduleTab(tab) {
    currentScheduleTab = tab;
    const allTabIds = ['tabScheduleToday', 'tabScheduleUpcoming', 'tabSchedulePast', 'tabScheduleRevision', 'tabScheduleTimetable', 'tabScheduleUpcomingMocks'];
    allTabIds.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        // Map id => key: strip 'tabSchedule' prefix and lowercase
        let tabKey = id.replace('tabSchedule', '').toLowerCase();
        if (tabKey === tab) {
            el.style.background = 'var(--glass-bg)';
            el.style.border = '1px solid var(--glass-border)';
            el.style.color = 'var(--text-main)';
            el.style.boxShadow = 'none';
        } else {
            el.style.background = 'transparent';
            el.style.border = '1px solid transparent';
            el.style.color = 'var(--text-muted)';
            el.style.boxShadow = 'none';
        }
    });
    if (tab === 'upcomingmocks') {
        renderUpcomingMocksInPlanner();
    } else if (tab === 'timetable') {
        renderAaClassTimetable();
    } else {
        renderScheduleList();
    }
}

window.openScheduleModal = function(id = null) {
    const modal = document.getElementById('scheduleModal');
    if (id) {
        const item = AppState.schedule.find(s => s.id === id);
        if (!item) return;
        document.getElementById('scheduleModalTitle').textContent = 'Edit Schedule Plan';
        document.getElementById('scheduleIdInput').value = item.id;
        document.getElementById('scheduleTypeInput').value = item.type;
        document.getElementById('scheduleCourseInput').value = item.course || 'ACCA';
        populateScheduleSubjects(item.course || 'ACCA');
        populatePlatformSelect('schedulePlatformInput', item.course || 'ACCA', item.classPlatform || '');
        if (item.subjectId) {
            document.getElementById('scheduleSubjectInput').value = item.subjectId;
            populateScheduleTopics(item.subjectId);
            const savedTopics = item.topics && item.topics.length > 0 ? item.topics : (item.topic ? [item.topic] : []);
            window._selectedScheduleTopics = [...savedTopics];
            setTimeout(() => {
                renderScheduleTopicChips();
                const td = document.getElementById('scheduleTopicDropdown');
                if (td) td.value = '';
            }, 50);
        }
        // Restore revision fields
        if (item.type === 'revision') {
            const revMethod = document.getElementById('scheduleRevisionMethod');
            const revIntensity = document.getElementById('scheduleRevisionIntensity');
            if (revMethod && item.revisionMethod) revMethod.value = item.revisionMethod;
            if (revIntensity && item.revisionIntensity) revIntensity.value = item.revisionIntensity;
        }
        
        if (item.type === 'class' || item.type === 'pending_topic') {
            const lnk = document.getElementById('scheduleClassLinkInput');
            populatePlatformSelect('schedulePlatformInput', item.course || 'ACCA', item.classPlatform || '');
            if (lnk) lnk.value = item.classLink || '';
        }

        document.getElementById('scheduleTitleInput').value = item.title || '';
        document.getElementById('scheduleDateInput').value = item.date;
        document.getElementById('scheduleStartTimeInput').value = item.startTime || '10:00';
        document.getElementById('scheduleEndTimeInput').value = item.endTime || '11:00';
        // Populate exam_register fields
        const erCourse = document.getElementById('scheduleExamRegCourse');
        const erTitle = document.getElementById('scheduleExamRegTitle');
        const erNotif = document.getElementById('scheduleExamNotifNo');
        const erReg = document.getElementById('scheduleExamRegNo');
        const erDate = document.getElementById('scheduleExamDate');
        const erNotes = document.getElementById('scheduleExamNotes');
        if (erCourse) erCourse.value = item.course || 'ACCA';
        if (erTitle) erTitle.value = item.title || '';
        if (erNotif) erNotif.value = item.notifNo || '';
        if (erReg) erReg.value = item.regNo || '';
        if (erDate) erDate.value = item.examDate || '';
        if (erNotes) erNotes.value = item.notes || '';
    } else {
        document.getElementById('scheduleModalTitle').textContent = 'Add Schedule Plan';
        document.getElementById('scheduleIdInput').value = '';
        document.getElementById('scheduleTypeInput').value = 'study';
        document.getElementById('scheduleCourseInput').value = 'ACCA';
        populateScheduleSubjects('ACCA');
        populatePlatformSelect('schedulePlatformInput', 'ACCA', '');
        document.getElementById('scheduleTitleInput').value = '';
        const today = TimeUtils.getDateKey(new Date());
        document.getElementById('scheduleDateInput').value = today;
        document.getElementById('scheduleStartTimeInput').value = '10:00';
        document.getElementById('scheduleEndTimeInput').value = '11:00';
        
        // Reset topic selection
        window._selectedScheduleTopics = [];
        renderScheduleTopicChips();
        const tdReset = document.getElementById('scheduleTopicDropdown');
        if (tdReset) tdReset.value = '';
        // Reset exam reg fields
        ['scheduleExamRegTitle','scheduleExamNotifNo','scheduleExamRegNo','scheduleExamNotes'].forEach(id => {
            const el = document.getElementById(id); if (el) el.value = '';
        });
        const examDateEl = document.getElementById('scheduleExamDate');
        if (examDateEl) examDateEl.value = '';
        // Reset revision fields
        const revMethod = document.getElementById('scheduleRevisionMethod');
        const revIntensity = document.getElementById('scheduleRevisionIntensity');
        if (revMethod) revMethod.value = 'past_questions';
        if (revIntensity) revIntensity.value = 'light';
        const lnk = document.getElementById('scheduleClassLinkInput');
        populatePlatformSelect('schedulePlatformInput', 'ACCA', '');
        if (lnk) lnk.value = '';
    }
    updateScheduleModalFields();
    modal.classList.add('active');
};

function saveSchedulePlan() {
    const id = document.getElementById('scheduleIdInput').value;
    const type = document.getElementById('scheduleTypeInput').value;
    const date = document.getElementById('scheduleDateInput').value;
    
    if (!date) return alert('Please select a date.');
    
    if (type === 'exam_register') {
        const course = document.getElementById('scheduleExamRegCourse').value;
        const title = document.getElementById('scheduleExamRegTitle').value.trim();
        const notifNo = document.getElementById('scheduleExamNotifNo').value.trim();
        const regNo = document.getElementById('scheduleExamRegNo').value.trim();
        const examDate = document.getElementById('scheduleExamDate').value;
        const notes = document.getElementById('scheduleExamNotes').value.trim();
        
        if (!title) return alert('Please enter an Exam Name / Title.');
        
        const payload = {
            id: id || generateId(),
            type,
            course,
            subjectId: null,
            topic: null,
            title,
            notifNo,
            regNo,
            examDate,
            notes,
            date,
            startTime: '00:00',
            endTime: '00:00',
            status: 'pending'
        };
        
        if (id) {
            const idx = AppState.schedule.findIndex(s => s.id === id);
            if (idx !== -1) AppState.schedule[idx] = { ...AppState.schedule[idx], ...payload };
        } else {
            AppState.schedule.push(payload);
        }
        saveData('schedule');
        renderScheduleList();
        document.getElementById('scheduleModal').classList.remove('active');
        addNotification('Exam Registration Saved', `${title} (${course}) has been added to your planner.`, 'success');
        return;
    }
    
    // Standard types
    const course = document.getElementById('scheduleCourseInput').value;
    const subjectId = document.getElementById('scheduleSubjectInput').value;
    const topics = window._selectedScheduleTopics.length > 0 ? [...window._selectedScheduleTopics] : [];
    const topic = topics[0] || ''; // legacy compat single-topic field
    const title = document.getElementById('scheduleTitleInput').value.trim();
    const startTime = document.getElementById('scheduleStartTimeInput').value;
    const endTime = document.getElementById('scheduleEndTimeInput').value;
    const revisionMethod = document.getElementById('scheduleRevisionMethod')?.value || '';
    const revisionIntensity = document.getElementById('scheduleRevisionIntensity')?.value || '';
    const classPlatform = document.getElementById('schedulePlatformInput')?.value || '';
    const classLink = document.getElementById('scheduleClassLinkInput')?.value || '';
    
    if (!subjectId || !date || !startTime || !endTime) {
        return alert('Please fill in all required fields (Subject, Date, Times)');
    }
    
    if (id) {
        const item = AppState.schedule.find(s => s.id === id);
        if (item) {
            item.type = type;
            item.course = course;
            item.subjectId = subjectId;
            item.topics = topics;
            item.topic = topic;
            item.title = title;
            item.date = date;
            item.startTime = startTime;
            item.endTime = endTime;
            if (type === 'revision') {
                item.revisionMethod = revisionMethod;
                item.revisionIntensity = revisionIntensity;
            }
            if (type === 'class' || type === 'pending_topic') {
                item.classPlatform = classPlatform;
                item.classLink = classLink;
            }
            // Reset status so rescheduled/edited missed items become pending again
            if (item.status === 'missed') item.status = 'pending';
        }
    } else {
        AppState.schedule.push({
            id: generateId(),
            type,
            course,
            subjectId,
            topics,
            topic,
            title,
            date,
            startTime,
            endTime,
            revisionMethod: type === 'revision' ? revisionMethod : undefined,
            revisionIntensity: type === 'revision' ? revisionIntensity : undefined,
            classPlatform: (type === 'class' || type === 'pending_topic') ? classPlatform : undefined,
            classLink: (type === 'class' || type === 'pending_topic') ? classLink : undefined,
            status: 'pending'
        });
    }
    
    saveData('schedule');
    document.getElementById('scheduleModal').classList.remove('active');
    renderScheduleList();
    debouncedRenderOverview();
}

window.deleteScheduleItem = function(id) {
    if (!confirm('Are you sure you want to delete this scheduled plan?')) return;
    const item = AppState.schedule.find(s => s.id === id);
    AppState.schedule = AppState.schedule.filter(s => s.id !== id);
    saveData('schedule');
    renderScheduleList();
    debouncedRenderOverview();
    if (item) renderDayReport(item.date);
};

window.missScheduleItem = function(id) {
    const item = AppState.schedule.find(s => s.id === id);
    if (!item) return;
    item.status = 'missed';
    saveData('schedule');
    renderScheduleList();
    debouncedRenderOverview();
    renderDayReport(item.date);
};

window.moveScheduleItemToTomorrow = function(id) {
    const item = AppState.schedule.find(s => s.id === id);
    if (!item) return;
    const d = new Date(item.date + 'T12:00:00');
    d.setDate(d.getDate() + 1);
    item.date = TimeUtils.getDateKey(d);
    item.status = 'pending';
    saveData('schedule');
    renderScheduleList();
    debouncedRenderOverview();
    addNotification('Moved to Tomorrow', `"${item.title || 'Schedule item'}" has been rescheduled to tomorrow.`, 'info');
};

window.completeScheduleItem = function(id) {
    const item = AppState.schedule.find(s => s.id === id);
    if (!item) return;

    // exam_register items can't be logged as sessions — just mark done
    if (item.type === 'exam_register') {
        item.status = 'completed';
        saveData('schedule');
        renderScheduleList();
        debouncedRenderOverview();
        addNotification('Marked Complete', `"${item.title || 'Exam Registration'}" marked as done.`, 'success');
        return;
    }

    // Auto-fill logSessionModal instead of silently logging
    document.getElementById('logDateInput').value = item.date;
    
    const logTypeEl = document.getElementById('logTypeInput');
    const classPlatSec = document.getElementById('classPlatformSection');
    if (item.isCatchup) {
        document.getElementById('logHoursInput').value = 2;
        document.getElementById('logMinutesInput').value = 0;
        document.getElementById('logStartTimeInput').value = '';
        document.getElementById('logEndTimeInput').value = '';
        if (logTypeEl) logTypeEl.value = 'revision';
        if (classPlatSec) classPlatSec.style.display = 'none';
    } else {
        const start = new Date(`${item.date}T${item.startTime || '00:00'}:00`);
        let end = new Date(`${item.date}T${item.endTime || '01:00'}:00`);
        if (end <= start) end.setDate(end.getDate() + 1); // overnight
        const diffMins = Math.round((end - start) / 60000);
        document.getElementById('logHoursInput').value = Math.floor(diffMins / 60);
        document.getElementById('logMinutesInput').value = diffMins % 60;
        document.getElementById('logStartTimeInput').value = item.startTime || '00:00';
        document.getElementById('logEndTimeInput').value = item.endTime || '01:00';
        if (logTypeEl) logTypeEl.value = item.type || 'study';
        if (classPlatSec) classPlatSec.style.display = (item.type === 'class' || item.type === 'pending_topic') ? 'block' : 'none';
    }
    
    const courseInput = document.getElementById('logCourseInput');
    courseInput.value = item.course || 'ACCA';
    populateLogSubjects(item.course || 'ACCA');
    populatePlatformSelect('logPlatformInput', item.course || 'ACCA', item.classPlatform || '');
    const fallbackAa = getAaSubject();
    const resolvedSubjId = (item.subjectId && !isHiddenSubject(getSubjectById(item.subjectId))) ? item.subjectId : (fallbackAa ? fallbackAa.id : '');
    if (resolvedSubjId) {
        document.getElementById('logSubjectInput').value = resolvedSubjId;
        populateLogTopics(resolvedSubjId);
    }
    
    if (item.topics && item.topics.length > 0) {
        window._selectedLogTopics = [...item.topics];
    } else if (item.topic) {
        window._selectedLogTopics = [item.topic];
    } else {
        window._selectedLogTopics = [];
    }
    if (typeof renderLogTopicChips === 'function') renderLogTopicChips();
    
    document.getElementById('logNotesInput').value = item.title || '';
    
    window._completingScheduleId = id;
    document.getElementById('logSessionModal').classList.add('active');
    
    // Dispatch input event to trigger preview
    document.getElementById('logStartTimeInput').dispatchEvent(new Event('input'));
};

function renderScheduleList() {
    const container = document.getElementById('scheduleListContainer');
    if (!container) return;
    
    container.innerHTML = '';
    
    const todayStr = TimeUtils.getDateKey(new Date());
    
    let filtered = AppState.schedule.filter(s => {
        if (isHiddenScheduleItem(s)) return false;
        if (currentScheduleTab === 'today') return s.date === todayStr;
        if (currentScheduleTab === 'upcoming') return s.date > todayStr;
        if (currentScheduleTab === 'past') return s.date < todayStr;
        if (currentScheduleTab === 'revision') return s.type === 'revision';
        return false;
    });
    
    // Sort by date, then by time (guard for null startTime on exam_register)
    filtered.sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return (a.startTime || '00:00').localeCompare(b.startTime || '00:00');
    });
    
    if (filtered.length === 0) {
        container.innerHTML = `<div style="text-align:center; padding: 40px 20px; color: var(--text-muted);">No plans scheduled for ${currentScheduleTab}.</div>`;
        return;
    }
    
    filtered.forEach(item => {
        const isClass = item.type === 'class';
        const isPending = item.type === 'pending_topic';
        const isMock = item.type === 'mock_test';
        const isRevision = item.type === 'revision';
        let color = 'var(--neon-blue)';
        let icon = '&#128218;';
        if (item.isCatchup) { color = '#FF453A'; icon = '&#128293;'; }
        else if (isClass) { color = 'var(--neon-purple)'; icon = '&#127979;'; }
        else if (isPending) { color = 'var(--neon-gold)'; icon = '&#128203;'; }
        else if (isMock) { color = 'var(--neon-red)'; icon = '&#127919;'; }
        else if (item.type === 'exam_register') { color = 'var(--neon-green)'; icon = '&#128196;'; }
        else if (isRevision) { color = '#00d4aa'; icon = '&#128260;'; }
        
        const card = document.createElement('div');
        card.style.background = 'var(--glass-bg)';
        card.style.border = '1px solid var(--glass-border)';
        card.style.borderLeft = `3px solid ${item.status === 'completed' ? 'var(--glass-border)' : color}`;
        card.style.borderRadius = '12px';
        card.style.padding = '15px';
        card.style.display = 'flex';
        card.style.flexDirection = 'column';
        card.style.gap = '10px';
        if (item.status === 'completed') card.style.opacity = '0.6';
        
        const formatTimeStr = (t) => {
            let [h, m] = (t || '00:00').split(':').map(Number);
            let ampm = h >= 12 ? 'PM' : 'AM';
            h = h % 12 || 12;
            return `${h}:${m.toString().padStart(2,'0')} ${ampm}`;
        };
        const dateDisp = currentScheduleTab !== 'today' ? `<div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:5px;">${new Date(item.date + 'T12:00:00').toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'})}</div>` : '';
        
        const isExamReg = item.type === 'exam_register';
        
        // Build card content
        let cardBody = '';

        
        if (isExamReg) {
            const examDateStr = item.examDate ? new Date(item.examDate.includes('T') ? item.examDate : item.examDate + 'T12:00:00').toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric', year:'numeric'}) : 'TBD';
            const metaBits = [
                item.notifNo ? `<span style="background:rgba(48,209,88,0.1); color:var(--neon-green); border-radius:4px; padding:2px 6px; font-size:0.72rem;">Notif: ${escapeHtml(item.notifNo)}</span>` : '',
                item.regNo ? `<span style="background:rgba(41,151,255,0.1); color:var(--neon-blue); border-radius:4px; padding:2px 6px; font-size:0.72rem;">Reg: ${escapeHtml(item.regNo)}</span>` : ''
            ].filter(Boolean).join(' ');
            cardBody = `
                ${dateDisp}
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
                    <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
                        <div style="width:30px; height:30px; flex-shrink:0; border-radius:50%; background:var(--glass-bg); display:flex; align-items:center; justify-content:center; font-size:1.1rem;">${icon}</div>
                        <div style="flex:1; min-width:0;">
                            <div style="font-size:0.65rem; color:${color}; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:2px;">${escapeHtml(item.course)} &bull; Exam Registration</div>
                            <div style="font-weight:600; font-size:1.05rem;">${escapeHtml(item.title)}</div>
                            <div style="font-size:0.8rem; color:var(--text-muted); margin-top:4px;">&#128197; Deadline: <b style="color:var(--text-main);">${examDateStr}</b></div>
                            ${metaBits ? `<div style="margin-top:6px; display:flex; flex-wrap:wrap; gap:5px;">${metaBits}</div>` : ''}
                            ${item.notes ? `<div style="font-size:0.78rem; color:var(--text-muted); margin-top:4px;">${escapeHtml(item.notes)}</div>` : ''}
                        </div>
                    </div>
                    <div style="display:flex; gap:5px; flex-shrink:0;">
                        <button onclick="openScheduleModal('${item.id}')" style="background:transparent; color:var(--neon-blue); border:none; border-radius:6px; padding:6px; cursor:pointer;" title="Edit">&#9998;</button>
                        <button onclick="deleteScheduleItem('${item.id}')" style="background:transparent; color:var(--neon-red); border:none; border-radius:6px; padding:6px; cursor:pointer;" title="Delete">&times;</button>
                    </div>
                </div>
            `;
        } else {
            const subj = getSubjectById(item.subjectId);
            const subjName = subj ? subj.name : 'Unknown Subject';
            // Support both new multi-topics array and legacy single topic
            const topicsArr = (item.topics && item.topics.length > 0) ? item.topics : (item.topic ? [item.topic] : []);
            const topicDisplay = topicsArr.length > 0
                ? topicsArr.map(t => `<span style="display:inline-block; background:rgba(255,214,10,0.12); color:var(--neon-gold); border:1px solid rgba(255,214,10,0.3); border-radius:12px; padding:2px 9px; font-size:0.72rem; font-weight:600; margin-right:4px;">${escapeHtml(t)}</span>`).join('')
                : '';
            const displayTitle = [subjName, item.title].filter(Boolean).join(' — ');
            
            // Revision badges
            const methodLabels = { past_questions: '📋 Past Questions', flash_cards: '⚡ Flash Cards', reread_notes: '📖 Re-read Notes', mind_map: '💡 Mind Map', practice_problems: '✏️ Practice Problems' };
            const intensityLabels = { light: '🟢 Easy Review', active: '🟡 Active Recall', full: '🔴 Full Revision' };
            const isRevision = item.type === 'revision';
            const revisionBadges = isRevision ? `
                <div style="display:flex; flex-wrap:wrap; gap:5px; margin-top:5px;">
                    ${item.revisionMethod ? `<span style="background:rgba(0,212,170,0.12); color:#00d4aa; border:1px solid rgba(0,212,170,0.3); border-radius:10px; padding:2px 9px; font-size:0.72rem; font-weight:600;">${escapeHtml(methodLabels[item.revisionMethod] || item.revisionMethod)}</span>` : ''}
                    ${item.revisionIntensity ? `<span style="background:rgba(255,255,255,0.06); color:var(--text-muted); border:1px solid var(--glass-border); border-radius:10px; padding:2px 9px; font-size:0.72rem;">${escapeHtml(intensityLabels[item.revisionIntensity] || item.revisionIntensity)}</span>` : ''}
                </div>` : '';
            cardBody = `
                ${dateDisp}
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap: 10px;">
                    <div style="display:flex; align-items:flex-start; gap:10px; flex: 1; min-width: 0;">
                        <div style="width:30px; height:30px; flex-shrink: 0; border-radius:50%; background:var(--glass-bg); color:var(--text-main); display:flex; align-items:center; justify-content:center; font-size:1.1rem; box-shadow:0 2px 5px rgba(0,0,0,0.2); margin-top:2px;">${icon}</div>
                        <div style="flex: 1; min-width: 0;">
                            <div style="font-weight:600; font-size:1.05rem; ${item.status==='completed' ? 'text-decoration:line-through; color:var(--text-muted);' : ''}" title="${escapeHtml(displayTitle)}">${escapeHtml(displayTitle)}${item.hasWeeklyExam ? ' <span style="display:inline-block; background:rgba(255,69,58,0.18); color:var(--neon-red); border:1px solid rgba(255,69,58,0.4); border-radius:8px; padding:1px 7px; font-size:0.68rem; font-weight:700; vertical-align:middle; margin-left:4px;">📝 Weekly Exam</span>' : ''}${item.isCatchup ? ' <span style="display:inline-block; background:rgba(255,159,10,0.18); color:var(--neon-gold); border:1px solid rgba(255,159,10,0.4); border-radius:8px; padding:1px 7px; font-size:0.68rem; font-weight:700; vertical-align:middle; margin-left:4px;">Catchup</span>' : ''}</div>
                            <div style="font-size:0.85rem; color:var(--text-muted);">${item.isCatchup ? 'Flexible · Catchup Day' : `${formatTimeStr(item.startTime)} - ${formatTimeStr(item.endTime)}`}</div>
                            ${topicsArr.length > 0 ? `<div style="margin-top:5px; display:flex; flex-wrap:wrap; gap:3px;">${topicDisplay}</div>` : ''}
                            ${item.classPlatform ? `<span style="background:rgba(255,149,0,0.15); color:var(--neon-gold); padding:2px 6px; border-radius:4px; font-size:0.7rem; font-weight:700; margin-top:5px; display:inline-block; border:1px solid rgba(255,149,0,0.3);">${escapeHtml(item.classPlatform)}</span>` : ''}
                            ${safeUrl(item.classLink) ? `<a href="${safeUrl(item.classLink)}" target="_blank" rel="noopener noreferrer" style="background:transparent; border:none; color:var(--neon-gold); cursor:pointer; font-size:1.1rem; padding:0; line-height:1; text-decoration:none; margin-top:5px; margin-left:6px; display:inline-block;" title="Open Class Link">▶️</a>` : ''}
                            ${revisionBadges}
                        </div>
                    </div>
                    <div style="display:flex; gap:5px; flex-shrink: 0;">
                        ${item.status !== 'completed' ? `
                            <button onclick="completeScheduleItem('${item.id}')" style="background:rgba(48,209,88,0.15); color:var(--neon-green); border:none; border-radius:6px; padding:6px 10px; cursor:pointer;" title="Complete & Log">&#10003;</button>
                            ${currentScheduleTab === 'today' ? `<button onclick="moveScheduleItemToTomorrow('${item.id}')" style="background:rgba(255,159,10,0.15); color:var(--neon-gold); border:none; border-radius:6px; padding:6px 8px; cursor:pointer; font-size:0.75rem;" title="Move to Tomorrow">&#8594;Tmrw</button>` : ''}
                        ` : `<span style="color:var(--neon-green); font-size:0.8rem; border:1px solid var(--neon-green); border-radius:4px; padding:2px 6px;">Done</span>`}
                        <button onclick="openScheduleModal('${item.id}')" style="background:transparent; color:var(--neon-blue); border:none; border-radius:6px; padding:6px; cursor:pointer;" title="Edit">&#9998;</button>
                        <button onclick="deleteScheduleItem('${item.id}')" style="background:transparent; color:var(--neon-red); border:none; border-radius:6px; padding:6px; cursor:pointer;" title="Delete">&times;</button>
                    </div>
                </div>
            `;
        }
        
        card.innerHTML = cardBody;
        container.appendChild(card);
    });
}

window.restoreAaClassSchedule = function() {
    const added = seedAaClassSchedule(true);
    renderAaClassTimetable();
    debouncedRenderOverview();
    if (added > 0) {
        addNotification('AA Schedule Restored', `Restored ${added} Audit & Assurance schedule item(s) to your Planner.`, 'success');
    } else {
        addNotification('Schedule Complete', 'All AA class schedule items are already in your Planner.', 'info');
    }
};

function renderAaClassTimetable() {
    const container = document.getElementById('scheduleListContainer');
    if (!container) return;

    const todayStr = TimeUtils.getDateKey(new Date());
    const fmtTime = (t) => {
        const [h, m] = (t || '00:00').split(':').map(Number);
        const ampm = h >= 12 ? 'PM' : 'AM';
        const h12 = h % 12 || 12;
        return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
    };
    const dayName = (dateStr) => {
        const [y, m, d] = dateStr.split('-').map(Number);
        return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short' });
    };

    const byId = new Map((AppState.schedule || []).map(s => [s.id, s]));
    let totalClasses = 0;
    let completedClasses = 0;
    let totalExams = 0;

    AA_CLASS_SCHEDULE_PHASES.forEach(p => {
        p.rows.forEach(r => {
            if (r.kind === 'class') {
                totalClasses++;
                if (r.hasWeeklyExam) totalExams++;
                const saved = byId.get('aa_sched_' + r.date + '_class');
                if (saved && saved.status === 'completed') completedClasses++;
            }
        });
    });
    const pct = totalClasses > 0 ? Math.round((completedClasses / totalClasses) * 100) : 0;

    let html = `
        <div class="aa-tt-hero">
            <div class="aa-tt-hero-top">
                <div>
                    <div class="aa-tt-badge">ACCA · AUDIT &amp; ASSURANCE (AA)</div>
                    <h2 class="aa-tt-title">Class Schedule</h2>
                    <div class="aa-tt-subtitle">21 Dec 2026 – 10 Feb 2027 &bull; ${totalClasses} Classes (94.5 hrs) &bull; ${totalExams} Weekly Exams &bull; Final Exam: 1 Mar 2027</div>
                </div>
                <button type="button" class="btn btn-outline aa-tt-restore-btn" onclick="window.restoreAaClassSchedule()">↺ Sync to Planner</button>
            </div>
            <div class="aa-tt-shifts">
                <span class="aa-tt-shift-pill aa-tt-shift-pm">🌇 Afternoon: 2:00 PM – 5:30 PM (21 Dec – 23 Jan)</span>
                <span class="aa-tt-shift-pill aa-tt-shift-am">🌅 Morning: 9:30 AM – 1:00 PM (from 29 Jan)</span>
            </div>
            <div class="aa-tt-progress-wrap">
                <div style="display:flex; justify-content:space-between; font-size:0.82rem; color:var(--text-muted); margin-bottom:6px;">
                    <span>Class Attendance Progress</span>
                    <span style="color:var(--neon-blue); font-weight:700;">${completedClasses} / ${totalClasses} (${pct}%)</span>
                </div>
                <div class="progress-bar-bg" style="height:8px;"><div class="progress-bar-fill fill-blue" style="width:${pct}%"></div></div>
            </div>
        </div>
    `;

    AA_CLASS_SCHEDULE_PHASES.forEach(phase => {
        html += `
            <div class="aa-tt-phase">
                <div class="aa-tt-phase-head">
                    <span class="aa-tt-phase-title">${escapeHtml(phase.title)}</span>
                    <span class="aa-tt-phase-shift">${escapeHtml(phase.shiftLabel)}</span>
                </div>
                <div class="aa-tt-table-head">
                    <span>DATE</span>
                    <span>TOPIC</span>
                    <span style="text-align:right;">TIME</span>
                </div>
                <div class="aa-tt-rows">
        `;
        phase.rows.forEach(row => {
            if (row.kind === 'catchup') {
                const isTodayCatchup = todayStr >= row.startDate && todayStr <= row.endDate;
                html += `
                    <div class="aa-tt-catchup${isTodayCatchup ? ' is-today' : ''}">
                        <span class="aa-tt-catchup-dates">${escapeHtml(row.label)}${isTodayCatchup ? ' · TODAY' : ''}</span>
                        <span class="aa-tt-catchup-pill">${escapeHtml(row.title)}</span>
                    </div>
                `;
            } else {
                const id = 'aa_sched_' + row.date + '_class';
                const saved = byId.get(id);
                const isDone = saved && saved.status === 'completed';
                const isToday = row.date === todayStr;
                const isPast = row.date < todayStr;
                const isMorning = row.startTime === '09:30';
                const canLog = !!saved && !isDone;
                html += `
                    <div class="aa-tt-row${isToday ? ' is-today' : ''}${isDone ? ' is-done' : ''}${isPast && !isDone ? ' is-past' : ''}" ${canLog ? `onclick="completeScheduleItem('${id}')" title="Click to log this class"` : ''}>
                        <div class="aa-tt-date">
                            <span>${escapeHtml(row.label)}</span>
                            <small>${dayName(row.date)}${isToday ? ' · TODAY' : ''}</small>
                        </div>
                        <div class="aa-tt-topic">
                            <span class="aa-tt-topic-text">${escapeHtml(row.title)}</span>
                            ${row.hasWeeklyExam ? '<span class="aa-tt-exam-pill">📝 Weekly Exam</span>' : ''}
                            ${row.shiftChange ? '<span class="aa-tt-shift-change-pill">⏰ New Time</span>' : ''}
                            ${isDone ? '<span class="aa-tt-done-pill">✓ Done</span>' : ''}
                        </div>
                        <div class="aa-tt-time${isMorning ? ' is-morning' : ''}">${fmtTime(row.startTime)} - ${fmtTime(row.endTime)}</div>
                    </div>
                `;
            }
        });
        html += `</div></div>`;
    });

    container.innerHTML = html;
}

function renderOverviewScheduleWidget() {
    const container = document.getElementById('overviewScheduleContainer');
    if (!container) return;
    
    const todayStr = TimeUtils.getDateKey(new Date());
    let todayItems = AppState.schedule.filter(s => s.date === todayStr && s.status !== 'missed' && !isHiddenScheduleItem(s));
    
    if (todayItems.length === 0) {
        container.innerHTML = `<div style="text-align:center; padding:15px; color:var(--text-muted); font-size:0.9rem;">No plans scheduled for today.</div>`;
        return;
    }
    
    // Sort by time (guard for null startTime on exam_register items)
    todayItems.sort((a, b) => (a.startTime || '00:00').localeCompare(b.startTime || '00:00'));
    
    // Take up to 3 items
    const displayItems = todayItems.slice(0, 3);
    
    const formatTimeStr = (t) => {
        let [h, m] = (t || '00:00').split(':').map(Number);
        let ampm = h >= 12 ? 'PM' : 'AM';
        h = h % 12 || 12;
        return `${h}:${m.toString().padStart(2,'0')} ${ampm}`;
    };
    
    let html = '<div style="display: flex; flex-direction: column; gap: 8px;">';
    displayItems.forEach(item => {
        const isClass = item.type === 'class';
        const isPending = item.type === 'pending_topic';
        const isMock = item.type === 'mock_test';
        const isExamReg = item.type === 'exam_register';
        let color = 'var(--neon-blue)';
        let icon = '&#128218;';
        if (item.isCatchup) { color = '#FF453A'; icon = '&#128293;'; }
        else if (isClass) { color = 'var(--neon-purple)'; icon = '&#127979;'; }
        else if (isPending) { color = 'var(--neon-gold)'; icon = '&#128203;'; }
        else if (isMock) { color = 'var(--neon-red)'; icon = '&#127919;'; }
        else if (isExamReg) { color = 'var(--neon-green)'; icon = '&#128196;'; }
        else if (item.type === 'revision') { color = '#00d4aa'; icon = '&#128260;'; }
        
        if (isExamReg) {
            html += `
                <div style="display:flex; justify-content:space-between; align-items:center; gap: 10px; background:var(--glass-bg); padding:10px 12px; border-radius:10px; border-left: 3px solid ${item.status === 'completed' ? 'var(--glass-border)' : color}; ${item.status === 'completed' ? 'opacity:0.6;' : ''}">
                    <div style="display:flex; align-items:center; gap:10px; flex: 1; min-width: 0;">
                        <div style="width:24px; height:24px; flex-shrink: 0; border-radius:50%; background:var(--glass-bg); color:var(--text-main); display:flex; align-items:center; justify-content:center; font-size:0.8rem; box-shadow:0 2px 5px rgba(0,0,0,0.2);">${icon}</div>
                        <div style="flex: 1; min-width: 0;">
                            <div style="font-size:0.65rem; color:${color}; font-weight:700; text-transform:uppercase; margin-bottom:2px; letter-spacing:0.5px;">${escapeHtml(item.course)} &bull; EXAM REG</div>
                            <div style="font-size:0.9rem; font-weight:600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; ${item.status==='completed' ? 'text-decoration:line-through; color:var(--text-muted);' : ''}" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
                        </div>
                    </div>
                </div>
            `;
        } else {
            const subj = getSubjectById(item.subjectId);
            const subjName = subj ? subj.name : 'Unknown Subject';
            const courseStr = subj ? (subj.course || 'ACCA') : '';
            const detailTitle = (item.title && item.topic && item.title.toLowerCase().includes(item.topic.toLowerCase())) ? item.title : [item.topic, item.title].filter(Boolean).join(' - ');
            const displayTitle = [subjName, detailTitle].filter(Boolean).join(' - ');
            
            html += `
                <div style="display:flex; justify-content:space-between; align-items:center; gap: 10px; background:var(--glass-bg); padding:10px 12px; border-radius:10px; border-left: 3px solid ${item.status === 'completed' ? 'var(--glass-border)' : color}; ${item.status === 'completed' ? 'opacity:0.6;' : ''}">
                    <div style="display:flex; align-items:center; gap:10px; flex: 1; min-width: 0;">
                        <div style="width:24px; height:24px; flex-shrink: 0; border-radius:50%; background:var(--glass-bg); color:var(--text-main); display:flex; align-items:center; justify-content:center; font-size:0.8rem; box-shadow:0 2px 5px rgba(0,0,0,0.2);">${icon}</div>
                        <div style="flex: 1; min-width: 0;">
                            ${courseStr ? `<div style="font-size:0.65rem; color:${color}; font-weight:700; text-transform:uppercase; margin-bottom:2px; letter-spacing:0.5px;">${courseStr}</div>` : ''}
                            <div style="font-size:0.9rem; font-weight:600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; ${item.status==='completed' ? 'text-decoration:line-through; color:var(--text-muted);' : ''}" title="${escapeHtml(displayTitle)}">${escapeHtml(displayTitle)}</div>
                        </div>
                    </div>
                    <div style="display:flex; align-items:center; gap:10px; flex-shrink: 0;">
                        <div style="font-size:0.8rem; color:var(--text-muted); white-space:nowrap;">
                            ${item.isCatchup ? 'Catchup Day' : `${formatTimeStr(item.startTime)}${item.hasWeeklyExam ? ' · Exam' : ''}`}
                        </div>
                        ${(!isClass && !isMock && item.status !== 'completed') ? `<button onclick="navigateTo('view-focus', {subjectId: '${item.subjectId}'})" style="background:var(--neon-blue); color:#000; border:none; padding:4px 8px; border-radius:4px; font-size:0.7rem; font-weight:bold; cursor:pointer;">FOCUS</button>` : ''}
                    </div>
                </div>
            `;
        }
    });
    
    if (todayItems.length > 3) {
        html += `<div style="text-align:center; padding-top:5px; font-size:0.8rem; color:var(--neon-blue); cursor:pointer;" onclick="document.querySelector('.nav-item[data-target=\\'view-schedule\\']').click()">+ ${todayItems.length - 3} more</div>`;
    }
    
    html += '</div>';
    container.innerHTML = html;
}

// ==========================================
// DRAG-TO-SCROLL UTILITY FOR TOUCHPADS
// ==========================================
function makeDraggableScrollable(el) {
    if (!el) return;
    let isDown = false;
    let startX, startY, scrollLeft, scrollTop;

    el.style.cursor = 'grab';

    el.addEventListener('mousedown', (e) => {
        isDown = true;
        el.style.cursor = 'grabbing';
        startX = e.pageX - el.offsetLeft;
        startY = e.pageY - el.offsetTop;
        scrollLeft = el.scrollLeft;
        scrollTop = el.scrollTop;
    });

    el.addEventListener('mouseleave', () => { isDown = false; el.style.cursor = 'grab'; });
    el.addEventListener('mouseup', () => { isDown = false; el.style.cursor = 'grab'; });

    let ticking = false;

    el.addEventListener('mousemove', (e) => {
        if (!isDown) return;
        e.preventDefault();
        
        const pageX = e.pageX;
        const pageY = e.pageY;
        if (!ticking) {
            window.requestAnimationFrame(() => {
                const x = pageX - el.offsetLeft;
                const y = pageY - el.offsetTop;
                const walkX = (x - startX) * 1.5;
                const walkY = (y - startY) * 1.5;
                el.scrollLeft = scrollLeft - walkX;
                el.scrollTop = scrollTop - walkY;
                ticking = false;
            });
            ticking = true;
        }
    });

    // Translate vertical wheel to horizontal if it's a primarily horizontal container
    if (el.id === 'searchFilters' || el.style.overflowX === 'auto') {
        el.addEventListener('wheel', (e) => {
            if (e.deltaY !== 0 && e.deltaX === 0) {
                e.preventDefault();
                el.scrollLeft += e.deltaY;
            }
        }, { passive: false });
    }
}

document.addEventListener('DOMContentLoaded', () => {
    // Apply draggable scrolling to modals and hidden-scrollbar areas
    makeDraggableScrollable(document.getElementById('notificationsContainer'));
    makeDraggableScrollable(document.getElementById('achievementsBannerProfile'));
    makeDraggableScrollable(document.getElementById('searchFilters'));
    makeDraggableScrollable(document.querySelector('.heatmap-grid-container'));
});

// ==========================================
// NOTIFICATIONS MODAL
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    const openBtn = document.getElementById('openNotificationsModalBtn');
    const closeBtn = document.getElementById('closeNotificationsModalBtn');
    const modal = document.getElementById('notificationsModal');

    if (openBtn) {
        openBtn.addEventListener('click', () => {
            renderNotifications();
            if (modal) modal.classList.add('active');
        });
    }

    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            if (modal) modal.classList.remove('active');
        });
    }
    
    // Give focus to scroll area on initial load for keyboard navigation
    const mainContent = document.getElementById('mainContentArea');
    if (mainContent) mainContent.focus();
});

// Tab Visibility handler to instantly refresh UI when user returns
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        // Force the interval to tick immediately if focus is running
        if (typeof focusState !== 'undefined' && focusState === 'running' && typeof focusTimerInterval !== 'undefined') {
            const now = Date.now();
            const diff = Math.floor((now - focusLastTick) / 1000);
            if (diff > 0) {
                focusLastTick += diff * 1000;
                if (typeof focusMode !== 'undefined' && focusMode === 'stopwatch') {
                    focusStopwatchSeconds += diff;
                    const display = document.getElementById('focusTimerDisplay');
                    if (display) {
                        const h = Math.floor(focusStopwatchSeconds / 3600);
                        const m = Math.floor((focusStopwatchSeconds % 3600) / 60).toString().padStart(2, '0');
                        const s = (focusStopwatchSeconds % 60).toString().padStart(2, '0');
                        display.textContent = h > 0 ? (String(h).padStart(2, '0') + ':' + m + ':' + s) : (m + ':' + s);
                    }
                    const subtext = document.getElementById('focusTimerSubtext');
                    if (subtext) {
                        const totalSecs = focusStopwatchSeconds;
                        const hrs = (totalSecs / 3600).toFixed(1);
                        const mPart = Math.floor(totalSecs / 60);
                        if (totalSecs >= 3600) {
                            const hPart = Math.floor(totalSecs / 3600);
                            const minRem = Math.floor((totalSecs % 3600) / 60);
                            subtext.textContent = '\u267E\uFE0F Studied ' + hPart + 'h ' + minRem + 'm (' + hrs + ' hrs total)';
                        } else if (totalSecs > 0) {
                            subtext.textContent = '\u267E\uFE0F Studied ' + mPart + ' mins (Counting up)';
                        } else {
                            subtext.textContent = '\u267E\uFE0F Open Study Mode (No Time Limit)';
                        }
                    }
                } else if (typeof focusSecondsRemaining !== 'undefined') {
                    focusSecondsRemaining -= diff;
                    if (focusSecondsRemaining < 0) focusSecondsRemaining = 0;
                    
                    const display = document.getElementById('focusTimerDisplay');
                    if (display) {
                        const h = Math.floor(focusSecondsRemaining / 3600);
                        const m = Math.floor((focusSecondsRemaining % 3600) / 60).toString().padStart(2, '0');
                        const s = (focusSecondsRemaining % 60).toString().padStart(2, '0');
                        display.textContent = h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
                    }
                    
                    if (focusSecondsRemaining <= 0 && typeof focusState !== 'undefined') {
                        clearInterval(focusTimerInterval);
                        focusState = 'stopped';
                        const fStart = document.getElementById('focusStartBtn');
                        const fPause = document.getElementById('focusPauseBtn');
                        const fFinish = document.getElementById('focusFinishLogBtn');
                        if (fStart) fStart.style.display = 'inline-block';
                        if (fPause) fPause.style.display = 'none';
                        if (fFinish) fFinish.style.display = 'none';
                        localStorage.setItem('focus_timer_state', JSON.stringify({ focusMode, focusState, focusSecondsRemaining, focusStopwatchSeconds, focusLastTick, focusStartedDuration }));
                        if (typeof window._showFocusLogOptions === 'function') {
                            window._showFocusLogOptions(focusStartedDuration);
                        }
                    }
                }
            }
        }
        
        // Ensure the dashboard overview updates instantly
        const overview = document.getElementById('view-overview');
        if (overview && overview.classList.contains('active')) {
            if (typeof renderOverview === 'function') {
                debouncedRenderOverview();
            }
        }
    }
});
