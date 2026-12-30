const firebaseConfig = {
    apiKey: "AIzaSyDePs88cfFibQGQ6J44hcBYjUzz_dUtNtY",
    authDomain: "academicpulse-3e1e2.firebaseapp.com",
    projectId: "academicpulse-3e1e2",
    storageBucket: "academicpulse-3e1e2.firebasestorage.app",
    messagingSenderId: "319669838898",
    appId: "1:319669838898:web:2725e03ef576736003482b",
    measurementId: "G-WXSKH63X5Q"
};

// Initialize Firebase using compat API
const app = firebase.initializeApp(firebaseConfig);

// Initialize Firebase App Check with reCAPTCHA Enterprise
try {
    if (typeof firebase !== 'undefined' && typeof firebase.appCheck === 'function') {
        const appCheck = firebase.appCheck();
        appCheck.activate(
            new firebase.appCheck.ReCaptchaEnterpriseProvider('6LdSBBMtAAAAAAyOgUbNa37n9vUyU7WX6fMKYHC7'),
            true // isTokenAutoRefreshEnabled
        );
    }
} catch (e) {
    // Silent fallback when running locally or if App Check is unavailable
}

const auth = firebase.auth();
const db = firebase.firestore();

// Make db and auth globally accessible for app.js to sync data
window.firebaseAuth = auth;
window.firebaseDb = db;

// DOM Elements
const authOverlay = document.getElementById('auth-overlay');
const splashScreen = document.getElementById('splash-screen');
const loginCard = document.getElementById('authLoginCard');
const registerCard = document.getElementById('authRegisterCard');
const resetCard = document.getElementById('authResetCard');

// Safe JSON reader helper
function safeReadLocalJson(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        if (raw === null || raw === '') return fallback;
        return JSON.parse(raw);
    } catch (e) {
        console.warn(`Invalid JSON in localStorage key "${key}", using fallback.`);
        return fallback;
    }
}

// Guard to prevent overwriting cloud data before an initial read succeeds
let _cloudSyncLoaded = false;

// Toggle UI Forms (guarded)
const linkToRegister = document.getElementById('linkToRegister');
const linkToLogin = document.getElementById('linkToLogin');
const linkToReset = document.getElementById('linkToReset');
const linkToLoginFromReset = document.getElementById('linkToLoginFromReset');

if (linkToRegister) linkToRegister.addEventListener('click', (e) => {
    e.preventDefault();
    if (loginCard) loginCard.style.display = 'none';
    if (registerCard) registerCard.style.display = 'block';
});

if (linkToLogin) linkToLogin.addEventListener('click', (e) => {
    e.preventDefault();
    if (registerCard) registerCard.style.display = 'none';
    if (loginCard) loginCard.style.display = 'block';
});

if (linkToReset) linkToReset.addEventListener('click', (e) => {
    e.preventDefault();
    if (loginCard) loginCard.style.display = 'none';
    if (resetCard) resetCard.style.display = 'block';
});

if (linkToLoginFromReset) linkToLoginFromReset.addEventListener('click', (e) => {
    e.preventDefault();
    if (resetCard) resetCard.style.display = 'none';
    if (loginCard) loginCard.style.display = 'block';
});

// Authentication State Observer
auth.onAuthStateChanged(async (user) => {
    if (user) {
        // Logged In
        if (authOverlay) authOverlay.classList.add('hidden');
        
        // Sync Data from Firestore
        await syncDataFromCloud(user.uid);
        
        // Populate Profile View
        const displayName = user.displayName || 'User';
        const profileDisplayName = document.getElementById('profileDisplayName');
        const mobileTopUsername = document.getElementById('mobileTopUsername');
        const profileEmail = document.getElementById('profileEmail');
        const profileAvatar = document.getElementById('profileAvatar');
        const profileNameInput = document.getElementById('profileNameInput');
        if (profileDisplayName) profileDisplayName.textContent = displayName;
        if (mobileTopUsername) mobileTopUsername.textContent = displayName;
        if (profileEmail) profileEmail.textContent = user.email || '';
        if (profileAvatar) profileAvatar.textContent = displayName.charAt(0).toUpperCase();
        if (profileNameInput) profileNameInput.value = user.displayName || '';
        
        // Ensure Main App starts
        if (typeof window.initApp === 'function') window.initApp();
        
    } else {
        // Logged Out
        _cloudSyncLoaded = false;
        if (authOverlay) authOverlay.classList.remove('hidden');
    }
    
    // Hide Splash Screen after initial load
    if (splashScreen) {
        setTimeout(() => {
            splashScreen.classList.add('hidden');
        }, 1500);
    }
});

// Sync Functions
async function syncDataFromCloud(uid) {
    _cloudSyncLoaded = false;
    try {
        const docRef = db.collection("userData").doc(uid);
        const docSnap = await docRef.get();
        
        if (docSnap.exists) {
            const data = docSnap.data() || {};
            if (data.subjects) localStorage.setItem('cseb_study_subjects', JSON.stringify(data.subjects));
            if (data.sessions) localStorage.setItem('cseb_session_history', JSON.stringify(data.sessions));
            if (data.attendance) localStorage.setItem('cseb_study_attendance', JSON.stringify(data.attendance));
            if (data.goals) localStorage.setItem('cseb_study_goals', JSON.stringify(data.goals));
            if (data.accaTopics) localStorage.setItem('cseb_acca_topics', JSON.stringify(data.accaTopics));
            if (data.aiaTopics) localStorage.setItem('cseb_aia_topics', JSON.stringify(data.aiaTopics));
            if (data.mocks) localStorage.setItem('cseb_mock_tests', JSON.stringify(data.mocks));
            if (data.upcomingMocks) localStorage.setItem('cseb_upcoming_mocks', JSON.stringify(data.upcomingMocks));
            if (data.practice) localStorage.setItem('cseb_question_practice', JSON.stringify(data.practice));
            if (data.csebSyllabus) localStorage.setItem('cseb_syllabus_tracker', JSON.stringify(data.csebSyllabus));
            if (data.notifications) localStorage.setItem('cseb_notifications', JSON.stringify(data.notifications));
            if (data.schedule) localStorage.setItem('cseb_study_schedule', JSON.stringify(data.schedule));
            if (data.achievements) localStorage.setItem('cseb_achievements', JSON.stringify(data.achievements));
            if (data.systemState) localStorage.setItem('cseb_system_state', JSON.stringify(data.systemState));
            if (data.workoutQuestions) localStorage.setItem('cseb_workout_questions', JSON.stringify(data.workoutQuestions));
            if (data.workoutStats) localStorage.setItem('cseb_workout_stats', JSON.stringify(data.workoutStats));
            if (data.todos) localStorage.setItem('cseb_todos', JSON.stringify(data.todos));
            _cloudSyncLoaded = true;
        } else {
            // Confirmed first login (document does not exist yet), push local data to cloud
            _cloudSyncLoaded = true;
            await syncDataToCloud(uid);
        }
    } catch (error) {
        _cloudSyncLoaded = false;
        console.error("Error syncing data from cloud:", error);
        if (window.addNotification) {
            window.addNotification('Cloud Sync Unavailable', 'Could not load cloud data. Cloud writes are paused to protect your saved data.', 'warning');
        }
    }
}

async function syncDataToCloud(uid) {
    if (!uid || !_cloudSyncLoaded) return;
    try {
        await db.collection("userData").doc(uid).set({
            subjects: safeReadLocalJson('cseb_study_subjects', []),
            sessions: safeReadLocalJson('cseb_session_history', []),
            attendance: safeReadLocalJson('cseb_study_attendance', {}),
            goals: safeReadLocalJson('cseb_study_goals', { daily: 8, weekly: 40, monthly: 160 }),
            accaTopics: safeReadLocalJson('cseb_acca_topics', {}),
            aiaTopics: safeReadLocalJson('cseb_aia_topics', {}),
            mocks: safeReadLocalJson('cseb_mock_tests', []),
            upcomingMocks: safeReadLocalJson('cseb_upcoming_mocks', []),
            practice: safeReadLocalJson('cseb_question_practice', []),
            csebSyllabus: safeReadLocalJson('cseb_syllabus_tracker', {}),
            notifications: safeReadLocalJson('cseb_notifications', []),
            schedule: safeReadLocalJson('cseb_study_schedule', []),
            achievements: safeReadLocalJson('cseb_achievements', []),
            systemState: safeReadLocalJson('cseb_system_state', { currentVersion: 'v1.2.05', aaFreshPurged: false, aaScheduleSeeded: false, aiaSeeded: false }),
            workoutQuestions: safeReadLocalJson('cseb_workout_questions', []),
            workoutStats: safeReadLocalJson('cseb_workout_stats', { totalDone: 0, totalCorrect: 0 }),
            todos: safeReadLocalJson('cseb_todos', [])
        }, { merge: true });
    } catch (error) {
        console.error("Error saving to cloud:", error);
        if (window.addNotification) {
            window.addNotification('Cloud Sync Failed', 'Could not save data to the cloud. Check your connection.', 'warning');
        }
    }
}

let syncTimer = null;
// Global function to trigger sync on saveData (debounced)
window.triggerCloudSync = () => {
    if (auth.currentUser && _cloudSyncLoaded) {
        if (syncTimer) clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
            syncDataToCloud(auth.currentUser.uid);
            syncTimer = null;
        }, 2000);
    }
};

// Ensure data is synced safely if the user leaves the page
window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && syncTimer && auth.currentUser && _cloudSyncLoaded) {
        clearTimeout(syncTimer);
        syncTimer = null;
        syncDataToCloud(auth.currentUser.uid);
    }
});

// Login
document.getElementById('loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value;
    const pass = document.getElementById('loginPassword').value;
    const btn = document.getElementById('btnLoginSubmit');
    btn.textContent = 'Logging in...';
    
    auth.signInWithEmailAndPassword(email, pass)
        .then(() => { btn.textContent = 'Log In'; })
        .catch(err => {
            btn.textContent = 'Log In';
            alert(err.message);
        });
});

// Register
document.getElementById('registerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('registerName').value;
    const email = document.getElementById('registerEmail').value;
    const pass = document.getElementById('registerPassword').value;
    const btn = document.getElementById('btnRegisterSubmit');
    btn.textContent = 'Signing up...';

    auth.createUserWithEmailAndPassword(email, pass)
        .then((userCredential) => {
            return userCredential.user.updateProfile({ displayName: name });
        })
        .then(() => {
            btn.textContent = 'Sign Up';
        })
        .catch(err => {
            btn.textContent = 'Sign Up';
            alert(err.message);
        });
});

// Reset Password
document.getElementById('resetPasswordForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('resetEmail').value;
    const btn = document.getElementById('btnResetSubmit');
    btn.textContent = 'Sending...';

    auth.sendPasswordResetEmail(email)
        .then(() => {
            btn.textContent = 'Send Reset Link';
            alert("Password reset email sent!");
            document.getElementById('linkToLoginFromReset').click();
        })
        .catch(err => {
            btn.textContent = 'Send Reset Link';
            alert(err.message);
        });
});

// Logout
const btnLogout = document.getElementById('btnLogout');
if (btnLogout) btnLogout.addEventListener('click', () => {
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
    _cloudSyncLoaded = false;
    auth.signOut().then(() => {
        // Clear all local storage to prevent data leakage to other accounts
        localStorage.clear();
        // Force reload to clear memory state
        window.location.reload();
    });
});

// Update Profile
const updateProfileForm = document.getElementById('updateProfileForm');
if (updateProfileForm) updateProfileForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const rawName = (document.getElementById('profileNameInput')?.value || '').trim();
    const name = rawName || 'User';
    const user = auth.currentUser;
    if (user) {
        user.updateProfile({ displayName: name }).then(() => {
            const pName = document.getElementById('profileDisplayName');
            const mName = document.getElementById('mobileTopUsername');
            const pAvatar = document.getElementById('profileAvatar');
            if (pName) pName.textContent = name;
            if (mName) mName.textContent = name;
            if (pAvatar) pAvatar.textContent = name.charAt(0).toUpperCase();
            alert("Profile name updated!");
        }).catch(err => alert(err.message));
    }
});

// Update Password
const updatePasswordForm = document.getElementById('updatePasswordForm');
if (updatePasswordForm) updatePasswordForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const passInput = document.getElementById('profilePasswordInput');
    const pass = passInput ? passInput.value : '';
    const user = auth.currentUser;
    if (user) {
        user.updatePassword(pass).then(() => {
            alert("Password updated successfully!");
            if (passInput) passInput.value = '';
        }).catch(err => alert(err.message));
    }
});

window.addEventListener('beforeunload', () => {
    if (syncTimer && _cloudSyncLoaded && window.firebaseAuth?.currentUser) {
        clearTimeout(syncTimer);
        syncDataToCloud(window.firebaseAuth.currentUser.uid);
    }
});
