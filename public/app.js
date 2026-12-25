import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, addDoc, deleteDoc, doc, updateDoc, onSnapshot, query, where, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
  DEFAULT_TARGET_PERCENT,
  calculateAttendanceStats,
  validateSubjectInput,
  validateAttendanceInput
} from "./academics.js";
import {
  DAYS_OF_WEEK,
  STATUS_OPTIONS,
  formatLocalDateKey,
  getDayNameFromDate,
  formatDuration,
  formatCountdown,
  validateAssignmentInput,
  isAssignmentOverdue,
  filterAssignments,
  sortAssignments,
  formatDueSummary,
  validateTimetableSlot,
  sortTimetableSlots,
  findOverlappingSlotIds,
  getClassStatuses
} from "./planning.js";

// Preserved Daymark Firebase web configuration
const firebaseConfig = {
  apiKey: "AIzaSyApI3Lolbdvv-5afEiYy7KjtoG-_YXIsPQ",
  authDomain: "daymark-personal-c4660.firebaseapp.com",
  projectId: "daymark-personal-c4660",
  storageBucket: "daymark-personal-c4660.firebasestorage.app",
  messagingSenderId: "633911793371",
  appId: "1:633911793371:web:c3a3e7afbe326a225b5efe",
  measurementId: "G-S10KS4R4SK"
};

const $ = (id) => document.getElementById(id);
const authView = $("authView");
const appPanel = $("appPanel");

let auth;
let db;
let unsubscribeTasks = null;
let unsubscribeSubjects = null;
let unsubscribeAssignments = null;
let unsubscribeTimetable = null;
let currentUser = null;

let tasks = [];
let subjects = [];
let assignments = [];
let timetable = [];

let filter = "all";
let studyOnlyFilter = false;
let activeView = "dashboard";
let subjectSemesterFilter = "all";
let attendanceSemesterFilter = "all";
let assignmentFilter = "all";
let assignmentSubjectFilter = "all";
let timetableViewMode = "week";
let selectedTimetableDay = getDayNameFromDate(new Date());

let editingSubjectId = null;
let editingAttendanceId = null;
let editingAssignmentId = null;
let editingTimetableId = null;
let pendingDeleteAction = null; // { kind: 'subject'|'assignment'|'timetable', id, label }

let authBusy = false;
let lastAuthAttempt = 0;
let toastTimer = null;
let activeDayKey = null;
let midnightTimer = null;
let classStatusTimer = null;
let lastFocusedElement = null;

// Timestamp-based Pomodoro focus timer (drift-free)
const FOCUS_SECONDS_DEFAULT = 25 * 60;
let focusSecondsLeft = FOCUS_SECONDS_DEFAULT;
let focusEndAt = null;
let focusLastWholeMinutes = 0;
let focusInterval = null;

const ALLOWED_CATEGORIES = new Set(["Personal", "Study", "Coding", "Health", "Work"]);
const STUDY_CATEGORIES = new Set(["Study", "Coding"]);
const MIN_AUTH_INTERVAL_MS = 1500;
const SLOT_ACCENTS = ["", "accent-cyan", "accent-amber", "accent-emerald"];
const BAR_ACCENTS = ["", "cyan", "amber", "emerald"];

const MODULE_PREVIEWS = {
  study: {
    eyebrow: "BETA PREVIEW • CLOUD SYNC IN PHASE 3",
    title: "Focus & Productivity",
    desc: "Run distraction-free Pomodoro sessions directly from your Overview card or top bar. Cloud session history arrives in Phase 3.",
    highlights: [
      { title: "25m Focus timer", text: "Drift-free countdown with per-account daily minutes." },
      { title: "Subject tagging", text: "Link focus blocks to subjects in Phase 3." },
      { title: "Weekly analytics", text: "Compare daily focus goals and streaks." }
    ]
  },
  notes: {
    eyebrow: "PLANNED MODULE • PHASE 3",
    title: "Quick Study Notes",
    desc: "Capture lecture summaries, formulas, and revision checklists organized by subject.",
    highlights: [
      { title: "Fast capture", text: "Jot down key takeaways right after class." },
      { title: "Subject folders", text: "Keep notes linked to your Academics list." },
      { title: "Cross-device sync", text: "Review your revision notes anywhere." }
    ]
  },
  exams: {
    eyebrow: "PLANNED MODULE • PHASE 3",
    title: "Exam Manager",
    desc: "Track midterms, finals, prep progress, and countdowns alongside your Assignments and Timetable.",
    highlights: [
      { title: "Countdown pills", text: "See days remaining before every exam." },
      { title: "Prep progress", text: "Track revision checklists per subject." },
      { title: "Unified calendar", text: "Spot heavy exam weeks early." }
    ]
  }
};

const todayKey = () => formatLocalDateKey(new Date());
const focusStorageKey = () => (currentUser ? `edulife-focus-${currentUser.uid}-${todayKey()}` : null);
const getLoggedFocusMinutes = () => {
  const key = focusStorageKey();
  return key ? Number(localStorage.getItem(key) || "0") : 0;
};
const addLoggedFocusMinutes = (count = 1) => {
  const key = focusStorageKey();
  if (!key || count <= 0) return;
  localStorage.setItem(key, String(getLoggedFocusMinutes() + count));
  renderStudySummary();
};

const tasksRef = () => collection(db, "users", currentUser.uid, "tasks");
const subjectsRef = () => collection(db, "users", currentUser.uid, "subjects");
const assignmentsRef = () => collection(db, "users", currentUser.uid, "assignments");
const timetableRef = () => collection(db, "users", currentUser.uid, "timetable");

const showToast = (msg) => {
  const toast = $("toast");
  toast.textContent = msg;
  toast.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove("show");
    toastTimer = null;
  }, 2600);
};

function setSyncText(text) {
  $("syncStatus").textContent = text;
  $("mobileSyncStatus").textContent = text.replace("☁ ", "");
}

function friendlyFirestoreError(action, err) {
  const code = err && err.code ? err.code : "";
  const map = {
    "permission-denied": `Permission denied to ${action}. Deploy the updated firestore.rules when ready.`,
    "unauthenticated": "Your session expired. Please sign in again.",
    "unavailable": "Network unavailable. Check your connection and try again.",
    "deadline-exceeded": "The request timed out. Please try again.",
    "resource-exhausted": "Service quota reached temporarily. Please try again later.",
    "not-found": "That item no longer exists.",
    "failed-precondition": `Unable to ${action} right now. Please refresh and try again.`,
    "invalid-argument": "Invalid details provided. Please check your input and try again."
  };
  return map[code] || `Could not ${action}. Please try again.`;
}

function setBanner(id, visible) {
  const el = $(id);
  if (el) el.hidden = !visible;
}

function showFirestoreError(action, err) {
  if (err && err.code === "permission-denied") {
    if (action.includes("subject") || action.includes("attendance")) {
      setBanner("subjectsPermissionBanner", true);
      setBanner("attendancePermissionBanner", true);
    } else if (action.includes("assignment")) {
      setBanner("assignmentsPermissionBanner", true);
    } else if (action.includes("class") || action.includes("timetable")) {
      setBanner("timetablePermissionBanner", true);
    }
  }
  showToast(friendlyFirestoreError(action, err));
}

function formatTimer(seconds) {
  const mins = String(Math.floor(seconds / 60)).padStart(2, "0");
  const secs = String(seconds % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function renderStudySummary() {
  const studyTasks = tasks.filter(t => STUDY_CATEGORIES.has(t.category));
  const studyDone = studyTasks.filter(t => t.completed).length;
  $("studyTasksDone").textContent = `${studyDone}/${studyTasks.length}`;
  $("studyMinutesToday").textContent = `${getLoggedFocusMinutes()}m`;
  $("focusTimerDisplay").textContent = formatTimer(focusSecondsLeft);
  $("focusToggleBtn").textContent = focusInterval ? "Pause" : "Start";
  $("focusStatusBadge").textContent = focusInterval ? "Focusing" : "Ready";
  $("qaStartFocus").textContent = focusInterval ? "❚❚ Pause focus" : "▶ Start focus";
}

function syncFocusTick() {
  if (!focusEndAt) return;
  const remainingMs = focusEndAt - Date.now();
  const nextSecondsLeft = Math.max(0, Math.ceil(remainingMs / 1000));
  const elapsedWholeMinutes = Math.floor((FOCUS_SECONDS_DEFAULT - nextSecondsLeft) / 60);

  if (elapsedWholeMinutes > focusLastWholeMinutes) {
    const delta = elapsedWholeMinutes - focusLastWholeMinutes;
    focusLastWholeMinutes = elapsedWholeMinutes;
    addLoggedFocusMinutes(delta);
  }

  focusSecondsLeft = nextSecondsLeft;
  $("focusTimerDisplay").textContent = formatTimer(focusSecondsLeft);

  if (remainingMs <= 0) {
    stopFocusInterval();
    focusSecondsLeft = FOCUS_SECONDS_DEFAULT;
    focusLastWholeMinutes = 0;
    renderStudySummary();
    showToast("25m focus session complete!");
  }
}

function stopFocusInterval() {
  if (focusInterval) {
    clearInterval(focusInterval);
    focusInterval = null;
  }
  focusEndAt = null;
}

function toggleFocusTimer() {
  if (focusInterval) {
    syncFocusTick();
    stopFocusInterval();
    renderStudySummary();
    showToast("Focus timer paused");
    return;
  }
  focusEndAt = Date.now() + focusSecondsLeft * 1000;
  focusInterval = setInterval(syncFocusTick, 500);
  renderStudySummary();
  showToast("25m focus session started");
}

function resetFocusTimer() {
  stopFocusInterval();
  focusSecondsLeft = FOCUS_SECONDS_DEFAULT;
  focusLastWholeMinutes = 0;
  renderStudySummary();
}

function renderCategoryBreakdown() {
  const container = $("categoryBreakdown");
  container.innerHTML = "";
  const counts = {};
  tasks.forEach(t => {
    const key = t.category || "Personal";
    counts[key] = (counts[key] || 0) + 1;
  });
  const entries = Object.entries(counts);
  if (!entries.length) {
    const chip = document.createElement("span");
    chip.className = "cat-chip";
    chip.textContent = "No tasks yet";
    container.append(chip);
    return;
  }
  entries.forEach(([cat, count]) => {
    const chip = document.createElement("span");
    chip.className = "cat-chip mono";
    chip.textContent = `${cat}: ${count}`;
    container.append(chip);
  });
}

function renderTasks() {
  const done = tasks.filter(t => t.completed).length;
  const remaining = tasks.length - done;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;

  $("progressPercent").textContent = `${pct}%`;
  $("progressRingLabel").textContent = `${pct}%`;
  $("progressRing").style.setProperty("--ring-pct", `${pct}%`);
  $("progressText").textContent = `${done} of ${tasks.length} completed`;
  $("progressBar").style.width = `${pct}%`;
  $("remainingBadge").textContent = `${remaining} left`;
  $("taskCountPill").textContent = `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`;
  $("sidebarTaskBadge").textContent = String(remaining);

  renderCategoryBreakdown();
  renderStudySummary();

  $("taskList").innerHTML = "";
  const visible = tasks.filter(t => {
    const statusMatch = filter === "all" || (filter === "done" ? t.completed : !t.completed);
    const studyMatch = !studyOnlyFilter || STUDY_CATEGORIES.has(t.category);
    return statusMatch && studyMatch;
  });

  $("emptyState").hidden = visible.length !== 0;

  visible.forEach(task => {
    const li = document.createElement("li");
    li.className = `task-item ${task.completed ? "done" : ""}`;

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "check";
    check.checked = !!task.completed;
    check.setAttribute("aria-label", `Mark ${task.title} complete`);
    check.addEventListener("change", async () => {
      const desired = check.checked;
      try {
        await updateDoc(doc(db, "users", currentUser.uid, "tasks", task.id), { completed: desired });
      } catch (err) {
        check.checked = !desired;
        showFirestoreError("update task", err);
      }
    });

    const main = document.createElement("div");
    main.className = "task-main";

    const title = document.createElement("div");
    title.className = "task-title";
    title.textContent = task.title;

    const cat = document.createElement("span");
    cat.className = "category";
    cat.textContent = task.category || "Personal";

    main.append(title, cat);

    const del = document.createElement("button");
    del.className = "delete-btn";
    del.type = "button";
    del.textContent = "×";
    del.title = "Delete task";
    del.addEventListener("click", async () => {
      try {
        await deleteDoc(doc(db, "users", currentUser.uid, "tasks", task.id));
        showToast("Task deleted");
      } catch (err) {
        showFirestoreError("delete task", err);
      }
    });

    li.append(check, main, del);
    $("taskList").append(li);
  });
}

// ---------- Subject Helpers & Dropdown Sync ----------

function subjectLabelFor(subject) {
  return subject ? `${subject.code} • ${subject.name}` : "";
}

function populateSubjectDropdowns() {
  const assignSub = $("assignSubjectInput");
  const prevAssignSub = assignSub.value;
  assignSub.innerHTML = "";
  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent = "No subject (General)";
  assignSub.append(noneOpt);
  subjects.forEach(s => {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = subjectLabelFor(s);
    assignSub.append(opt);
  });
  assignSub.value = subjects.some(s => s.id === prevAssignSub) ? prevAssignSub : "";

  const assignFilterSel = $("assignmentSubjectFilter");
  const prevFilterSub = assignFilterSel.value;
  assignFilterSel.innerHTML = "";
  const allOpt = document.createElement("option");
  allOpt.value = "all";
  allOpt.textContent = "All subjects";
  assignFilterSel.append(allOpt);
  subjects.forEach(s => {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = subjectLabelFor(s);
    assignFilterSel.append(opt);
  });
  assignFilterSel.value = subjects.some(s => s.id === prevFilterSub) ? prevFilterSub : "all";
  assignmentSubjectFilter = assignFilterSel.value;

  const ttSub = $("ttSubjectInput");
  const prevTtSub = ttSub.value;
  ttSub.innerHTML = "";
  const customOpt = document.createElement("option");
  customOpt.value = "";
  customOpt.textContent = "Custom class / lab";
  ttSub.append(customOpt);
  subjects.forEach(s => {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = subjectLabelFor(s);
    ttSub.append(opt);
  });
  ttSub.value = subjects.some(s => s.id === prevTtSub) ? prevTtSub : "";
}

function statusBadgeClass(status) {
  if (status === "green") return "green-badge";
  if (status === "amber") return "amber-badge";
  if (status === "red") return "red-badge";
  return "neutral-badge";
}

function populateSemesterDropdown(selectEl, currentValue) {
  const semesters = [...new Set(subjects.map(s => s.semester).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  selectEl.innerHTML = "";
  const allOpt = document.createElement("option");
  allOpt.value = "all";
  allOpt.textContent = "All semesters";
  selectEl.append(allOpt);
  semesters.forEach(sem => {
    const opt = document.createElement("option");
    opt.value = sem;
    opt.textContent = sem;
    selectEl.append(opt);
  });
  selectEl.value = semesters.includes(currentValue) ? currentValue : "all";
  return selectEl.value;
}

function renderAcademicSummaries() {
  const count = subjects.length;
  $("sidebarSubjectBadge").textContent = String(count);
  $("dashSubjectsCount").textContent = String(count);
  const word = count === 1 ? "Subject" : "Subjects";
  $("dashAttendanceSub").innerHTML = `<strong id="dashSubjectsCount">${count}</strong> ${word} tracked`;

  let totalAttended = 0;
  let totalHeld = 0;
  let startedCount = 0;
  let onTargetCount = 0;

  subjects.forEach(s => {
    const a = Number(s.attended) || 0;
    const t = Number(s.total) || 0;
    totalAttended += a;
    totalHeld += t;
    if (t > 0) {
      startedCount += 1;
      const stats = calculateAttendanceStats(a, t, s.targetPercent);
      if (stats.status === "green") onTargetCount += 1;
    }
  });

  if (totalHeld > 0) {
    const overallPct = ((totalAttended / totalHeld) * 100).toFixed(1).replace(/\.0$/, "");
    $("sidebarAttendanceBadge").textContent = `${overallPct}%`;
    $("dashAttendanceAvg").textContent = `${overallPct}%`;
    $("overallAttendancePercent").textContent = `${overallPct}%`;
    $("dashAttendanceBadge").textContent = `${totalAttended}/${totalHeld}`;
  } else {
    $("sidebarAttendanceBadge").textContent = "—";
    $("dashAttendanceAvg").textContent = "—";
    $("overallAttendancePercent").textContent = "0%";
    $("dashAttendanceBadge").textContent = "Overview";
  }

  $("overallAttendanceCounts").textContent = `${totalAttended} of ${totalHeld} lectures attended`;
  $("overallSubjectsOnTarget").textContent = `${onTargetCount} / ${startedCount}`;
  $("overallAttendanceSummary").textContent = startedCount
    ? "Started subjects meeting their target"
    : "Log lectures on any subject to begin";
}

function renderSubjectsView() {
  subjectSemesterFilter = populateSemesterDropdown($("subjectSemesterFilter"), subjectSemesterFilter);
  const filtered = subjects.filter(s => subjectSemesterFilter === "all" || s.semester === subjectSemesterFilter);

  const grid = $("subjectsGrid");
  grid.innerHTML = "";
  $("subjectsEmptyState").hidden = filtered.length !== 0;

  filtered.forEach(subject => {
    const stats = calculateAttendanceStats(subject.attended, subject.total, subject.targetPercent);

    const card = document.createElement("article");
    card.className = "card glass-panel subject-card";

    const metaRow = document.createElement("div");
    metaRow.className = "subject-meta-row";

    const codeBadge = document.createElement("span");
    codeBadge.className = "badge accent-badge mono";
    codeBadge.textContent = subject.code;

    const semBadge = document.createElement("span");
    semBadge.className = "badge neutral-badge";
    semBadge.textContent = subject.semester;

    metaRow.append(codeBadge, semBadge);

    const title = document.createElement("h3");
    title.className = "subject-title";
    title.textContent = subject.name;

    const faculty = document.createElement("div");
    faculty.className = "subject-faculty";
    faculty.textContent = `Faculty: ${subject.faculty}`;

    const attendChip = document.createElement("span");
    attendChip.className = `badge ${statusBadgeClass(stats.status)} mono`;
    attendChip.textContent = stats.total > 0
      ? `Attendance: ${stats.percentLabel} (${stats.attended}/${stats.total})`
      : `Target: ${stats.targetPercent}% • No classes yet`;

    const footer = document.createElement("div");
    footer.className = "subject-card-footer";

    const attendBtn = document.createElement("button");
    attendBtn.type = "button";
    attendBtn.className = "secondary small";
    attendBtn.textContent = "Attendance";
    attendBtn.addEventListener("click", () => setActiveView("attendance"));

    const actions = document.createElement("div");
    actions.className = "card-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "ghost-btn small";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => openSubjectForm(subject));

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "ghost-btn small danger-ghost";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", () => openDeleteConfirm("subject", subject));

    actions.append(editBtn, deleteBtn);
    footer.append(attendBtn, actions);
    card.append(metaRow, title, faculty, attendChip, footer);
    grid.append(card);
  });
}

function renderAttendanceView() {
  attendanceSemesterFilter = populateSemesterDropdown($("attendanceSemesterFilter"), attendanceSemesterFilter);
  const filtered = subjects.filter(s => attendanceSemesterFilter === "all" || s.semester === attendanceSemesterFilter);

  const grid = $("attendanceGrid");
  grid.innerHTML = "";
  $("attendanceEmptyState").hidden = filtered.length !== 0;

  filtered.forEach(subject => {
    const stats = calculateAttendanceStats(subject.attended, subject.total, subject.targetPercent);

    const card = document.createElement("article");
    card.className = "card glass-panel attendance-card";

    const head = document.createElement("div");
    head.className = "card-head";

    const titleWrap = document.createElement("div");
    const eyebrow = document.createElement("span");
    eyebrow.className = "eyebrow mono";
    eyebrow.textContent = `${subject.code} • ${subject.semester}`;
    const title = document.createElement("h3");
    title.className = "subject-title";
    title.textContent = subject.name;
    titleWrap.append(eyebrow, title);

    const statusBadge = document.createElement("span");
    statusBadge.className = `badge ${statusBadgeClass(stats.status)}`;
    statusBadge.textContent = stats.statusLabel;
    head.append(titleWrap, statusBadge);

    const metrics = document.createElement("div");
    metrics.className = "attend-metrics";

    const pct = document.createElement("strong");
    pct.className = "attend-pct";
    pct.textContent = stats.percentLabel;

    const counts = document.createElement("span");
    counts.className = "attend-counts mono";
    counts.textContent = `${stats.attended}/${stats.total} • Target ${stats.targetPercent}%`;
    metrics.append(pct, counts);

    const track = document.createElement("div");
    track.className = "progress-track";
    const fill = document.createElement("div");
    fill.className = `progress-fill ${stats.status}`;
    fill.style.width = `${Math.min(100, stats.percent)}%`;
    const marker = document.createElement("div");
    marker.className = "target-marker";
    marker.style.left = `${Math.min(99, stats.targetPercent)}%`;
    marker.title = `Target: ${stats.targetPercent}%`;
    track.append(fill, marker);

    const insight = document.createElement("div");
    insight.className = `insight-box ${stats.status}`;
    insight.textContent = stats.insight;

    const quickRow = document.createElement("div");
    quickRow.className = "attend-actions";

    const presentBtn = document.createElement("button");
    presentBtn.type = "button";
    presentBtn.className = "primary small";
    presentBtn.textContent = "+ Present";
    presentBtn.addEventListener("click", () => incrementAttendance(subject, true));

    const absentBtn = document.createElement("button");
    absentBtn.type = "button";
    absentBtn.className = "ghost-btn small";
    absentBtn.textContent = "+ Absent";
    absentBtn.addEventListener("click", () => incrementAttendance(subject, false));

    const adjustBtn = document.createElement("button");
    adjustBtn.type = "button";
    adjustBtn.className = "secondary small";
    adjustBtn.textContent = editingAttendanceId === subject.id ? "Close" : "Adjust";
    adjustBtn.addEventListener("click", () => {
      editingAttendanceId = editingAttendanceId === subject.id ? null : subject.id;
      renderAttendanceView();
    });

    quickRow.append(presentBtn, absentBtn, adjustBtn);
    card.append(head, metrics, track, insight, quickRow);

    if (editingAttendanceId === subject.id) {
      const form = document.createElement("form");
      form.className = "attend-edit-form";

      const makeField = (labelText, value, min, max) => {
        const lbl = document.createElement("label");
        lbl.textContent = labelText;
        const inp = document.createElement("input");
        inp.type = "number";
        inp.min = String(min);
        inp.max = String(max);
        inp.value = String(value);
        inp.required = true;
        lbl.append(inp);
        return { lbl, inp };
      };

      const att = makeField("Attended", stats.attended, 0, 10000);
      const tot = makeField("Total", stats.total, 0, 10000);
      const tgt = makeField("Target %", stats.targetPercent, 1, 100);

      const btns = document.createElement("div");
      btns.className = "attend-edit-buttons";
      const cancelEdit = document.createElement("button");
      cancelEdit.type = "button";
      cancelEdit.className = "ghost-btn small";
      cancelEdit.textContent = "Cancel";
      cancelEdit.addEventListener("click", () => {
        editingAttendanceId = null;
        renderAttendanceView();
      });
      const saveEdit = document.createElement("button");
      saveEdit.type = "submit";
      saveEdit.className = "primary small";
      saveEdit.textContent = "Save";
      btns.append(cancelEdit, saveEdit);

      form.append(att.lbl, tot.lbl, tgt.lbl, btns);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const check = validateAttendanceInput({
          attended: att.inp.value,
          total: tot.inp.value,
          targetPercent: tgt.inp.value
        });
        if (!check.ok) {
          showToast(check.error);
          return;
        }
        try {
          await updateDoc(doc(db, "users", currentUser.uid, "subjects", subject.id), {
            attended: check.data.attended,
            total: check.data.total,
            targetPercent: check.data.targetPercent,
            updatedAt: serverTimestamp()
          });
          editingAttendanceId = null;
          showToast("Attendance updated");
        } catch (err) {
          showFirestoreError("update attendance", err);
        }
      });

      card.append(form);
    }

    grid.append(card);
  });
}

function renderAllAcademics() {
  populateSubjectDropdowns();
  renderAcademicSummaries();
  renderSubjectsView();
  renderAttendanceView();
}

// ---------- Phase 2B: Assignments Rendering ----------

function priorityBadgeClass(priority) {
  if (priority === "High") return "red-badge";
  if (priority === "Medium") return "amber-badge";
  return "cyan-badge";
}

function openAssignmentEditor(assignment = null) {
  editingAssignmentId = assignment ? assignment.id : null;
  $("assignFormEyebrow").textContent = assignment ? "EDIT ASSIGNMENT" : "NEW ASSIGNMENT";
  $("assignFormTitle").textContent = assignment ? "Update assignment" : "Create assignment";
  $("saveAssignBtn").textContent = assignment ? "Update Assignment" : "Save Assignment";
  $("deleteAssignFromEditorBtn").hidden = !assignment;

  $("assignTitleInput").value = assignment ? assignment.title : "";
  $("assignDescInput").value = assignment ? (assignment.description || "") : "";
  $("assignSubjectInput").value = assignment && subjects.some(s => s.id === assignment.subjectId) ? assignment.subjectId : "";
  $("assignDueDateInput").value = assignment ? assignment.dueDate : todayKey();
  $("assignDueTimeInput").value = assignment ? (assignment.dueTime || "") : "";
  $("assignPriorityInput").value = assignment ? assignment.priority : "Medium";
  $("assignStatusInput").value = assignment ? assignment.status : "Pending";

  renderAssignmentsView();
}

function renderDashboardAssignments() {
  const now = new Date();
  const pendingSorted = sortAssignments(assignments.filter(a => a.status !== "Completed"), now);
  const overdueCount = pendingSorted.filter(a => isAssignmentOverdue(a, now)).length;
  const dueTodayCount = pendingSorted.filter(a => a.dueDate === todayKey()).length;

  const badgeCount = overdueCount + dueTodayCount;
  $("sidebarAssignmentsBadge").textContent = String(pendingSorted.length);
  $("dashAssignmentsSub").textContent = overdueCount
    ? `${overdueCount} overdue · ${pendingSorted.length} pending`
    : `${pendingSorted.length} pending submission${pendingSorted.length === 1 ? "" : "s"}`;

  const list = $("dashAssignmentsList");
  list.innerHTML = "";
  const top = pendingSorted.slice(0, 4);
  $("dashAssignmentsEmpty").hidden = top.length !== 0;

  top.forEach(a => {
    const overdue = isAssignmentOverdue(a, now);
    const li = document.createElement("li");
    li.className = "dash-assign-item";
    li.addEventListener("click", () => {
      setActiveView("assignments");
      openAssignmentEditor(a);
    });

    const main = document.createElement("div");
    main.className = "dash-assign-main";
    const title = document.createElement("strong");
    title.textContent = a.title;
    const sub = document.createElement("span");
    sub.className = "tiny muted mono";
    const parts = [a.subjectLabel || "General", formatDueSummary(a, now)].filter(Boolean);
    sub.textContent = parts.join(" · ");
    main.append(title, sub);

    const badge = document.createElement("span");
    badge.className = `badge ${overdue ? "red-badge" : priorityBadgeClass(a.priority)}`;
    badge.textContent = overdue ? "Overdue" : a.priority;

    li.append(main, badge);
    list.append(li);
  });

  if (badgeCount > 0) {
    $("sidebarAssignmentsBadge").classList.add("warn-count");
  } else {
    $("sidebarAssignmentsBadge").classList.remove("warn-count");
  }
}

function createAssignmentCard(assignment, now) {
  const overdue = isAssignmentOverdue(assignment, now);
  const li = document.createElement("li");
  li.className = `assign-item ${editingAssignmentId === assignment.id ? "selected" : ""} ${overdue ? "overdue" : ""}`;

  const top = document.createElement("div");
  top.className = "assign-item-top";
  const title = document.createElement("strong");
  title.textContent = assignment.title;
  const dueBadge = document.createElement("span");
  dueBadge.className = `badge mono ${assignment.status === "Completed" ? "green-badge" : overdue ? "red-badge" : "accent-badge"}`;
  dueBadge.textContent = formatDueSummary(assignment, now);
  top.append(title, dueBadge);

  li.append(top);

  if (assignment.description) {
    const desc = document.createElement("p");
    desc.className = "assign-desc";
    desc.textContent = assignment.description;
    li.append(desc);
  }

  const meta = document.createElement("div");
  meta.className = "assign-item-meta";

  const badges = document.createElement("div");
  badges.className = "assign-badges";

  const subTag = document.createElement("span");
  subTag.className = "badge neutral-badge";
  subTag.textContent = assignment.subjectLabel || "General";
  badges.append(subTag);

  const prioTag = document.createElement("span");
  prioTag.className = `badge ${priorityBadgeClass(assignment.priority)}`;
  prioTag.textContent = assignment.priority;
  badges.append(prioTag);

  const actions = document.createElement("div");
  actions.className = "assign-inline-actions";

  const statusSel = document.createElement("select");
  statusSel.className = "status-select";
  statusSel.setAttribute("aria-label", `Status for ${assignment.title}`);
  STATUS_OPTIONS.forEach(optVal => {
    const opt = document.createElement("option");
    opt.value = optVal;
    opt.textContent = optVal;
    statusSel.append(opt);
  });
  statusSel.value = assignment.status;
  statusSel.addEventListener("change", async () => {
    const nextStatus = statusSel.value;
    try {
      await updateDoc(doc(db, "users", currentUser.uid, "assignments", assignment.id), {
        status: nextStatus,
        updatedAt: serverTimestamp()
      });
      showToast(`Marked as ${nextStatus}`);
    } catch (err) {
      statusSel.value = assignment.status;
      showFirestoreError("update assignment status", err);
    }
  });

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "ghost-btn small";
  editBtn.textContent = "Edit";
  editBtn.addEventListener("click", () => {
    openAssignmentEditor(assignment);
    $("assignmentDetailPanel").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "ghost-btn small danger-ghost";
  delBtn.textContent = "Delete";
  delBtn.addEventListener("click", () => openDeleteConfirm("assignment", assignment));

  actions.append(statusSel, editBtn, delBtn);
  meta.append(badges, actions);
  li.append(meta);
  return li;
}

function renderAssignmentsView() {
  const now = new Date();
  const bySubject = assignments.filter(a => assignmentSubjectFilter === "all" || a.subjectId === assignmentSubjectFilter);

  const countAll = bySubject.length;
  const countToday = filterAssignments(bySubject, "today", now).length;
  const countWeek = filterAssignments(bySubject, "week", now).length;
  const countOverdue = filterAssignments(bySubject, "overdue", now).length;
  const countCompleted = filterAssignments(bySubject, "completed", now).length;
  const countPending = countAll - countCompleted;

  $("assignMetaLine").textContent = `${countPending} pending · ${countCompleted} completed`;
  $("assignCountAll").textContent = String(countAll);
  $("assignCountToday").textContent = String(countToday);
  $("assignCountWeek").textContent = String(countWeek);
  $("assignCountOverdue").textContent = String(countOverdue);
  $("assignCountCompleted").textContent = String(countCompleted);

  document.querySelectorAll("[data-assign-filter]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.assignFilter === assignmentFilter);
  });

  const filtered = sortAssignments(filterAssignments(bySubject, assignmentFilter, now), now);
  const pending = filtered.filter(a => a.status !== "Completed");
  const completed = filtered.filter(a => a.status === "Completed");

  $("pendingGroupCount").textContent = `${pending.length} active`;
  $("completedGroupCount").textContent = `${completed.length} done`;

  const pList = $("assignmentsPendingList");
  const cList = $("assignmentsCompletedList");
  pList.innerHTML = "";
  cList.innerHTML = "";

  pending.forEach(a => pList.append(createAssignmentCard(a, now)));
  completed.forEach(a => cList.append(createAssignmentCard(a, now)));

  $("assignmentsEmptyState").hidden = filtered.length !== 0;
  renderDashboardAssignments();
}

// ---------- Phase 2B: Weekly Timetable Rendering ----------

function renderDashboardSchedule() {
  const now = new Date();
  const todayName = getDayNameFromDate(now);
  const todaySlots = sortTimetableSlots(timetable.filter(s => s.dayOfWeek === todayName));
  const { currentSlot, nextSlot, nextInMinutes, statusMap } = getClassStatuses(todaySlots, todayName, now);

  $("dashScheduleSubtitle").textContent = currentSlot
    ? `Now: ${currentSlot.subjectLabel}`
    : nextSlot
      ? `Next in ${formatCountdown(nextInMinutes).replace("In ", "")}`
      : `${todayName} schedule`;

  const list = $("dashScheduleList");
  list.innerHTML = "";
  $("dashScheduleEmpty").hidden = todaySlots.length !== 0;

  todaySlots.slice(0, 4).forEach((slot, idx) => {
    const info = statusMap.get(slot.id);
    const row = document.createElement("div");
    row.className = `schedule-row ${info && info.kind === "current" ? "is-current" : ""}`;

    const times = document.createElement("div");
    times.className = "sched-times mono";
    const startEl = document.createElement("strong");
    startEl.textContent = slot.startTime;
    const endEl = document.createElement("span");
    endEl.textContent = slot.endTime;
    times.append(startEl, endEl);

    const bar = document.createElement("div");
    bar.className = `sched-bar ${BAR_ACCENTS[idx % BAR_ACCENTS.length]}`;

    const infoDiv = document.createElement("div");
    infoDiv.className = "sched-info";
    const title = document.createElement("strong");
    title.textContent = slot.subjectLabel;
    const meta = document.createElement("span");
    meta.className = "tiny muted";
    meta.textContent = [slot.location, slot.faculty].filter(Boolean).join(" · ") || "Scheduled class";
    infoDiv.append(title, meta);

    const badge = document.createElement("span");
    if (info && info.kind === "current") {
      badge.className = "badge accent-badge mono";
      badge.textContent = "LIVE NOW";
    } else if (info && info.kind === "next") {
      badge.className = "badge cyan-badge mono";
      badge.textContent = info.label;
    } else if (info && info.kind === "done") {
      badge.className = "badge neutral-badge";
      badge.textContent = "Done";
    } else {
      badge.className = "badge neutral-badge mono";
      badge.textContent = formatDuration(slot.startTime, slot.endTime);
    }

    row.append(times, bar, infoDiv, badge);
    list.append(row);
  });

  // Also update Timetable view's Up Next banner
  if (currentSlot) {
    $("ttBannerTitle").textContent = `Live now: ${currentSlot.subjectLabel}`;
    $("ttBannerMeta").textContent = `${currentSlot.startTime} – ${currentSlot.endTime}${currentSlot.location ? ` · ${currentSlot.location}` : ""}${currentSlot.faculty ? ` · ${currentSlot.faculty}` : ""}`;
    $("ttBannerBadge").textContent = "LIVE NOW";
    $("ttBannerBadge").className = "badge green-badge mono";
  } else if (nextSlot) {
    $("ttBannerTitle").textContent = `Up next: ${nextSlot.subjectLabel}`;
    $("ttBannerMeta").textContent = `${nextSlot.startTime} – ${nextSlot.endTime}${nextSlot.location ? ` · ${nextSlot.location}` : ""}${nextSlot.faculty ? ` · ${nextSlot.faculty}` : ""}`;
    $("ttBannerBadge").textContent = `Starts ${formatCountdown(nextInMinutes).toLowerCase()}`;
    $("ttBannerBadge").className = "badge accent-badge mono";
  } else {
    $("ttBannerTitle").textContent = todaySlots.length ? "All classes finished for today" : "No classes scheduled today";
    $("ttBannerMeta").textContent = todaySlots.length ? "Great work — enjoy your free study time." : "Add classes using the ＋ Add Class button.";
    $("ttBannerBadge").textContent = "Free";
    $("ttBannerBadge").className = "badge neutral-badge mono";
  }
}

function renderTimetableDayTabs() {
  const container = $("timetableDayTabs");
  container.innerHTML = "";
  const todayName = getDayNameFromDate(new Date());

  DAYS_OF_WEEK.forEach(day => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `day-tab ${selectedTimetableDay === day ? "active" : ""}`;
    btn.textContent = day === todayName ? `${day.slice(0, 3)} (Today)` : day.slice(0, 3);
    btn.addEventListener("click", () => {
      selectedTimetableDay = day;
      renderTimetableView();
    });
    container.append(btn);
  });
}

function renderTimetableView() {
  const now = new Date();
  const todayName = getDayNameFromDate(now);
  renderTimetableDayTabs();
  renderDashboardSchedule();

  $("ttModeWeekBtn").classList.toggle("active", timetableViewMode === "week");
  $("ttModeDayBtn").classList.toggle("active", timetableViewMode === "day");

  const grid = $("timetableGrid");
  grid.innerHTML = "";
  grid.classList.toggle("single-day", timetableViewMode === "day");

  const daysToShow = timetableViewMode === "day" ? [selectedTimetableDay] : DAYS_OF_WEEK;
  $("timetableEmptyState").hidden = timetable.length !== 0;

  daysToShow.forEach(day => {
    const daySlots = sortTimetableSlots(timetable.filter(s => s.dayOfWeek === day));
    if (timetableViewMode === "week" && !daySlots.length && (day === "Saturday" || day === "Sunday")) {
      return; // Keep weekend columns compact in Full Week view unless populated
    }

    const overlaps = findOverlappingSlotIds(daySlots);
    const { statusMap } = getClassStatuses(daySlots, day, now);

    const col = document.createElement("div");
    col.className = `tt-day-col ${day === todayName ? "is-today" : ""}`;

    const head = document.createElement("div");
    head.className = "tt-day-head";
    const nameEl = document.createElement("strong");
    nameEl.textContent = day === todayName ? `${day} (Today)` : day;
    const countEl = document.createElement("span");
    countEl.className = "tiny muted mono";
    countEl.textContent = `${daySlots.length} ${daySlots.length === 1 ? "class" : "classes"}`;
    head.append(nameEl, countEl);
    col.append(head);

    if (!daySlots.length) {
      const hint = document.createElement("div");
      hint.className = "tt-free-hint";
      hint.textContent = "Free study day";
      col.append(hint);
    } else {
      daySlots.forEach((slot, idx) => {
        const info = statusMap.get(slot.id);
        const card = document.createElement("div");
        card.className = `tt-slot-card ${SLOT_ACCENTS[idx % SLOT_ACCENTS.length]} ${info && info.kind === "current" ? "is-current" : ""} ${overlaps.has(slot.id) ? "is-overlap" : ""}`;

        const top = document.createElement("div");
        top.className = "tt-slot-top";
        const timeEl = document.createElement("span");
        timeEl.className = "tt-time mono";
        timeEl.textContent = `${slot.startTime} – ${slot.endTime}`;
        top.append(timeEl);

        if (info && (info.kind === "current" || info.kind === "next")) {
          const pill = document.createElement("span");
          pill.className = `badge mono ${info.kind === "current" ? "green-badge" : "accent-badge"}`;
          pill.textContent = info.label;
          top.append(pill);
        }

        const titleEl = document.createElement("strong");
        titleEl.textContent = slot.subjectLabel;

        const metaEl = document.createElement("div");
        metaEl.className = "tt-slot-meta";
        const parts = [slot.location, slot.faculty, formatDuration(slot.startTime, slot.endTime)].filter(Boolean);
        metaEl.textContent = parts.join(" · ");

        card.append(top, titleEl, metaEl);

        if (overlaps.has(slot.id)) {
          const warn = document.createElement("span");
          warn.className = "badge red-badge";
          warn.textContent = "Time overlap";
          card.append(warn);
        }

        const actions = document.createElement("div");
        actions.className = "tt-slot-actions";
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "ghost-btn small";
        editBtn.textContent = "Edit";
        editBtn.addEventListener("click", () => openTimetableForm(slot));
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "ghost-btn small danger-ghost";
        delBtn.textContent = "Delete";
        delBtn.addEventListener("click", () => openDeleteConfirm("timetable", slot));
        actions.append(editBtn, delBtn);

        card.append(actions);
        col.append(card);
      });
    }

    grid.append(col);
  });
}

function openTimetableForm(slot = null) {
  editingTimetableId = slot ? slot.id : null;
  $("ttFormEyebrow").textContent = slot ? "EDIT CLASS" : "NEW CLASS";
  $("ttFormTitle").textContent = slot ? "Update class" : "Add a class";
  $("saveTtBtn").textContent = slot ? "Update Class" : "Save Class";

  $("ttDayInput").value = slot ? slot.dayOfWeek : selectedTimetableDay;
  $("ttSubjectInput").value = slot && subjects.some(s => s.id === slot.subjectId) ? slot.subjectId : "";
  $("ttLabelInput").value = slot ? slot.subjectLabel : "";
  $("ttStartInput").value = slot ? slot.startTime : "09:00";
  $("ttEndInput").value = slot ? slot.endTime : "10:00";
  $("ttLocationInput").value = slot ? (slot.location || "") : "";
  $("ttFacultyInput").value = slot ? (slot.faculty || "") : "";

  $("timetableFormCard").hidden = false;
  $("ttLabelInput").focus();
}

function closeTimetableForm() {
  editingTimetableId = null;
  $("timetableForm").reset();
  $("timetableFormCard").hidden = true;
}

// ---------- Subject Actions ----------

async function incrementAttendance(subject, isPresent) {
  if (!currentUser) return;
  const currentAttended = Math.max(0, Math.floor(Number(subject.attended) || 0));
  const currentTotal = Math.max(currentAttended, Math.floor(Number(subject.total) || 0));
  const nextTotal = currentTotal + 1;
  const nextAttended = isPresent ? currentAttended + 1 : currentAttended;

  if (nextTotal > 10000) {
    showToast("Maximum lecture limit reached (10000).");
    return;
  }

  try {
    await updateDoc(doc(db, "users", currentUser.uid, "subjects", subject.id), {
      attended: nextAttended,
      total: nextTotal,
      updatedAt: serverTimestamp()
    });
    showToast(isPresent ? `${subject.code}: marked present` : `${subject.code}: marked absent`);
  } catch (err) {
    showFirestoreError("update attendance", err);
  }
}

function openSubjectForm(subject = null) {
  editingSubjectId = subject ? subject.id : null;
  $("subjectFormEyebrow").textContent = subject ? "EDIT SUBJECT" : "NEW SUBJECT";
  $("subjectFormTitle").textContent = subject ? `Edit ${subject.code}` : "Add a subject";
  $("saveSubjectBtn").textContent = subject ? "Update Subject" : "Save Subject";

  $("subjectNameInput").value = subject ? subject.name : "";
  $("subjectCodeInput").value = subject ? subject.code : "";
  $("subjectFacultyInput").value = subject ? subject.faculty : "";
  $("subjectSemesterInput").value = subject ? subject.semester : "";
  $("subjectTargetInput").value = String(subject ? subject.targetPercent : DEFAULT_TARGET_PERCENT);

  $("subjectFormCard").hidden = false;
  $("subjectNameInput").focus();
}

function closeSubjectForm() {
  editingSubjectId = null;
  $("subjectForm").reset();
  $("subjectTargetInput").value = String(DEFAULT_TARGET_PERCENT);
  $("subjectFormCard").hidden = true;
}

// ---------- Reusable Delete Confirmation Modal ----------

function openDeleteConfirm(kind, item) {
  pendingDeleteAction = { kind, id: item.id, item };
  lastFocusedElement = document.activeElement;

  if (kind === "subject") {
    $("confirmTitle").textContent = `Delete "${item.name}"?`;
    $("confirmMessage").textContent =
      `Warning: Deleting ${item.code} (${item.name}) will also permanently delete its attendance records (${item.attended}/${item.total} lectures). This cannot be undone.`;
    $("confirmDeleteBtn").textContent = "Delete Subject & Attendance";
  } else if (kind === "assignment") {
    $("confirmTitle").textContent = `Delete "${item.title}"?`;
    $("confirmMessage").textContent = "This assignment will be permanently deleted. This action cannot be undone.";
    $("confirmDeleteBtn").textContent = "Delete Assignment";
  } else {
    $("confirmTitle").textContent = `Remove "${item.subjectLabel}"?`;
    $("confirmMessage").textContent = `Remove ${item.dayOfWeek} ${item.startTime}–${item.endTime} from your weekly timetable?`;
    $("confirmDeleteBtn").textContent = "Remove Class";
  }

  $("confirmModalBackdrop").hidden = false;
  $("confirmModal").hidden = false;
  $("confirmCancelBtn").focus();
}

function closeDeleteConfirm() {
  const wasOpen = !$("confirmModal").hidden;
  pendingDeleteAction = null;
  $("confirmModalBackdrop").hidden = true;
  $("confirmModal").hidden = true;
  if (wasOpen && lastFocusedElement && typeof lastFocusedElement.focus === "function") {
    lastFocusedElement.focus();
    lastFocusedElement = null;
  }
}

// ---------- Navigation & Lifecycle ----------

function setActiveView(view) {
  activeView = view;
  appPanel.dataset.view = view;

  document.querySelectorAll("[data-nav]").forEach(el => {
    el.classList.toggle("active", el.dataset.nav === view);
  });

  const isDashOrTasks = view === "dashboard" || view === "tasks";
  $("heroSection").hidden = !isDashOrTasks;
  $("dashboardWidgets").hidden = !isDashOrTasks;
  $("assignmentsView").hidden = view !== "assignments";
  $("timetableView").hidden = view !== "timetable";
  $("subjectsView").hidden = view !== "subjects";
  $("attendanceView").hidden = view !== "attendance";
  $("settingsView").hidden = view !== "settings";

  const titleMap = {
    dashboard: "EduLife",
    tasks: "Tasks",
    subjects: "Academics",
    attendance: "Attendance",
    assignments: "Assignments",
    timetable: "Timetable",
    study: "Focus",
    notes: "Notes",
    exams: "Exams",
    settings: "Settings"
  };
  $("mobilePageTitle").textContent = titleMap[view] || "EduLife";

  const preview = MODULE_PREVIEWS[view];
  $("moduleView").hidden = !preview;
  if (preview) {
    $("moduleEyebrow").textContent = preview.eyebrow;
    $("moduleTitle").textContent = preview.title;
    $("moduleDesc").textContent = preview.desc;
    const box = $("moduleHighlights");
    box.innerHTML = "";
    preview.highlights.forEach(item => {
      const card = document.createElement("div");
      card.className = "highlight-box";
      const heading = document.createElement("strong");
      heading.textContent = item.title;
      const body = document.createElement("span");
      body.className = "tiny muted";
      body.textContent = item.text;
      card.append(heading, body);
      box.append(card);
    });
  }

  closeMobileDrawer();
}

function openMobileDrawer() {
  lastFocusedElement = document.activeElement;
  $("mobileDrawerBackdrop").hidden = false;
  $("mobileDrawer").hidden = false;
  $("closeDrawerBtn").focus();
}

function closeMobileDrawer(restoreFocus = false) {
  const wasOpen = !$("mobileDrawer").hidden;
  $("mobileDrawerBackdrop").hidden = true;
  $("mobileDrawer").hidden = true;
  if (restoreFocus && wasOpen && lastFocusedElement && typeof lastFocusedElement.focus === "function") {
    lastFocusedElement.focus();
    lastFocusedElement = null;
  }
}

function updateDateDisplay(now = new Date()) {
  const label = now.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }).toUpperCase();
  $("todayLabel").textContent = label;
  $("mobileMetaLabel").textContent = label;
  $("datePill").textContent = now.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const hour = now.getHours();
  $("greeting").textContent = hour < 12 ? "Good morning." : hour < 17 ? "Good afternoon." : "Good evening.";
}

function clearMidnightTimer() {
  if (midnightTimer) {
    clearTimeout(midnightTimer);
    midnightTimer = null;
  }
}

function subscribeTasksForDay(dayKey) {
  if (unsubscribeTasks) {
    unsubscribeTasks();
    unsubscribeTasks = null;
  }
  activeDayKey = dayKey;
  const q = query(tasksRef(), where("day", "==", dayKey));
  unsubscribeTasks = onSnapshot(q, snap => {
    tasks = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderTasks();
    setSyncText("☁ Synced");
  }, err => {
    setSyncText("Sync issue");
    showToast(friendlyFirestoreError("load tasks", err));
  });
}

function checkDayRollover() {
  if (!currentUser) return;
  const currentDay = todayKey();
  if (activeDayKey && currentDay !== activeDayKey) {
    updateDateDisplay(new Date());
    selectedTimetableDay = getDayNameFromDate(new Date());
    subscribeTasksForDay(currentDay);
    renderStudySummary();
    renderAssignmentsView();
    renderTimetableView();
    showToast("New day detected — dashboard refreshed");
  }
  scheduleMidnightRollover();
}

function scheduleMidnightRollover() {
  clearMidnightTimer();
  const now = new Date();
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 250);
  midnightTimer = setTimeout(checkDayRollover, Math.max(1000, nextMidnight.getTime() - now.getTime()));
}

function startApp() {
  updateDateDisplay(new Date());
  selectedTimetableDay = getDayNameFromDate(new Date());
  timetableViewMode = window.innerWidth <= 860 ? "day" : "week";
  $("assignDueDateInput").value = todayKey();

  const email = currentUser.email || "";
  const initial = (email.charAt(0) || "S").toUpperCase();
  $("userLabel").textContent = email;
  $("settingsEmail").textContent = email || "Signed in";
  $("userAvatar").textContent = initial;
  $("mobileAvatar").textContent = initial;

  setSyncText("☁ Synced");
  ["subjectsPermissionBanner", "attendancePermissionBanner", "assignmentsPermissionBanner", "timetablePermissionBanner"].forEach(id => setBanner(id, false));
  setActiveView("dashboard");
  renderStudySummary();

  subscribeTasksForDay(todayKey());
  scheduleMidnightRollover();

  if (classStatusTimer) clearInterval(classStatusTimer);
  classStatusTimer = setInterval(() => {
    renderDashboardSchedule();
    if (activeView === "timetable") renderTimetableView();
    if (activeView === "assignments") renderAssignmentsView();
  }, 60000);

  unsubscribeSubjects = onSnapshot(subjectsRef(), snap => {
    setBanner("subjectsPermissionBanner", false);
    setBanner("attendancePermissionBanner", false);
    subjects = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.semester || "").localeCompare(b.semester || "") || (a.name || "").localeCompare(b.name || ""));
    renderAllAcademics();
  }, err => {
    if (err.code === "permission-denied") {
      setBanner("subjectsPermissionBanner", true);
      setBanner("attendancePermissionBanner", true);
      renderAllAcademics();
      return;
    }
    showToast(friendlyFirestoreError("load subjects", err));
  });

  unsubscribeAssignments = onSnapshot(assignmentsRef(), snap => {
    setBanner("assignmentsPermissionBanner", false);
    assignments = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderAssignmentsView();
  }, err => {
    if (err.code === "permission-denied") {
      setBanner("assignmentsPermissionBanner", true);
      renderAssignmentsView();
      return;
    }
    showToast(friendlyFirestoreError("load assignments", err));
  });

  unsubscribeTimetable = onSnapshot(timetableRef(), snap => {
    setBanner("timetablePermissionBanner", false);
    timetable = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderTimetableView();
  }, err => {
    if (err.code === "permission-denied") {
      setBanner("timetablePermissionBanner", true);
      renderTimetableView();
      return;
    }
    showToast(friendlyFirestoreError("load timetable", err));
  });
}

// ---------- Event Listeners ----------

// Auth (preserved)
$("authForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!canAttemptAuth()) return;
  $("authMessage").textContent = "";
  try {
    await signInWithEmailAndPassword(auth, $("email").value.trim().toLowerCase(), $("password").value);
  } catch (err) {
    $("authMessage").textContent = friendlyError(err);
  } finally {
    authBusy = false;
  }
});

$("signupBtn").addEventListener("click", async () => {
  const password = $("password").value;
  if (password.length < 10) {
    $("authMessage").textContent = "Use a password with at least 10 characters.";
    return;
  }
  if (!canAttemptAuth()) return;
  $("authMessage").textContent = "";
  try {
    await createUserWithEmailAndPassword(auth, $("email").value.trim().toLowerCase(), password);
  } catch (err) {
    $("authMessage").textContent = friendlyError(err);
  } finally {
    authBusy = false;
  }
});

$("logoutBtn").addEventListener("click", () => signOut(auth));
$("settingsLogoutBtn").addEventListener("click", () => signOut(auth));

// Tasks (preserved schema)
$("taskForm").addEventListener("submit", async e => {
  e.preventDefault();
  const title = $("taskInput").value.trim().replace(/[\u0000-\u001f\u007f]/g, "");
  const category = $("categoryInput").value;
  if (!title || title.length > 100 || !currentUser || !ALLOWED_CATEGORIES.has(category)) return;
  try {
    await addDoc(tasksRef(), {
      title,
      category,
      completed: false,
      day: todayKey(),
      createdAt: serverTimestamp()
    });
    $("taskInput").value = "";
    $("taskInput").focus();
  } catch (err) {
    showFirestoreError("save task", err);
  }
});

document.querySelectorAll(".filter").forEach(btn => btn.addEventListener("click", () => {
  filter = btn.dataset.filter;
  document.querySelectorAll(".filter").forEach(b => b.classList.toggle("active", b === btn));
  renderTasks();
}));

// Subjects
$("openAddSubjectBtn").addEventListener("click", () => openSubjectForm(null));
$("emptyAddSubjectBtn").addEventListener("click", () => openSubjectForm(null));
$("cancelSubjectFormBtn").addEventListener("click", closeSubjectForm);
$("subjectSemesterFilter").addEventListener("change", (e) => {
  subjectSemesterFilter = e.target.value;
  renderSubjectsView();
});
$("attendanceSemesterFilter").addEventListener("change", (e) => {
  attendanceSemesterFilter = e.target.value;
  renderAttendanceView();
});
$("goSubjectsFromAttendBtn").addEventListener("click", () => setActiveView("subjects"));
$("emptyGoSubjectsBtn").addEventListener("click", () => {
  setActiveView("subjects");
  openSubjectForm(null);
});

$("subjectForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const checked = validateSubjectInput({
    name: $("subjectNameInput").value,
    code: $("subjectCodeInput").value,
    faculty: $("subjectFacultyInput").value,
    semester: $("subjectSemesterInput").value,
    targetPercent: $("subjectTargetInput").value
  });
  if (!checked.ok) {
    showToast(checked.error);
    return;
  }
  try {
    if (editingSubjectId) {
      await updateDoc(doc(db, "users", currentUser.uid, "subjects", editingSubjectId), {
        ...checked.data,
        updatedAt: serverTimestamp()
      });
      showToast("Subject updated");
    } else {
      await addDoc(subjectsRef(), {
        ...checked.data,
        attended: 0,
        total: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      showToast("Subject added");
    }
    closeSubjectForm();
  } catch (err) {
    showFirestoreError(editingSubjectId ? "update subject" : "save subject", err);
  }
});

// Assignments (Phase 2B)
$("openAddAssignmentBtn").addEventListener("click", () => {
  openAssignmentEditor(null);
  $("assignTitleInput").focus();
});
$("dashAddAssignBtn").addEventListener("click", () => {
  setActiveView("assignments");
  openAssignmentEditor(null);
  $("assignTitleInput").focus();
});
$("cancelAssignFormBtn").addEventListener("click", () => openAssignmentEditor(null));
$("assignmentSubjectFilter").addEventListener("change", (e) => {
  assignmentSubjectFilter = e.target.value;
  renderAssignmentsView();
});
document.querySelectorAll("[data-assign-filter]").forEach(btn => btn.addEventListener("click", () => {
  assignmentFilter = btn.dataset.assignFilter;
  renderAssignmentsView();
}));

$("deleteAssignFromEditorBtn").addEventListener("click", () => {
  const existing = assignments.find(a => a.id === editingAssignmentId);
  if (existing) openDeleteConfirm("assignment", existing);
});

$("assignmentForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const subId = $("assignSubjectInput").value;
  const linked = subjects.find(s => s.id === subId);
  const checked = validateAssignmentInput({
    title: $("assignTitleInput").value,
    description: $("assignDescInput").value,
    subjectId: linked ? linked.id : "",
    subjectLabel: linked ? subjectLabelFor(linked) : "",
    dueDate: $("assignDueDateInput").value,
    dueTime: $("assignDueTimeInput").value,
    priority: $("assignPriorityInput").value,
    status: $("assignStatusInput").value
  });
  if (!checked.ok) {
    showToast(checked.error);
    return;
  }
  try {
    if (editingAssignmentId) {
      await updateDoc(doc(db, "users", currentUser.uid, "assignments", editingAssignmentId), {
        ...checked.data,
        updatedAt: serverTimestamp()
      });
      showToast("Assignment updated");
    } else {
      await addDoc(assignmentsRef(), {
        ...checked.data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      showToast("Assignment added");
    }
    openAssignmentEditor(null);
  } catch (err) {
    showFirestoreError(editingAssignmentId ? "update assignment" : "save assignment", err);
  }
});

// Timetable (Phase 2B)
$("openAddClassBtn").addEventListener("click", () => openTimetableForm(null));
$("cancelTtFormBtn").addEventListener("click", closeTimetableForm);
$("ttModeWeekBtn").addEventListener("click", () => {
  timetableViewMode = "week";
  renderTimetableView();
});
$("ttModeDayBtn").addEventListener("click", () => {
  timetableViewMode = "day";
  renderTimetableView();
});
$("ttSubjectInput").addEventListener("change", () => {
  const linked = subjects.find(s => s.id === $("ttSubjectInput").value);
  if (linked) {
    $("ttLabelInput").value = subjectLabelFor(linked);
    if (!$("ttFacultyInput").value.trim()) $("ttFacultyInput").value = linked.faculty || "";
  }
});

$("timetableForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const subId = $("ttSubjectInput").value;
  const linked = subjects.find(s => s.id === subId);
  const checked = validateTimetableSlot({
    dayOfWeek: $("ttDayInput").value,
    subjectId: linked ? linked.id : "",
    subjectLabel: $("ttLabelInput").value,
    startTime: $("ttStartInput").value,
    endTime: $("ttEndInput").value,
    location: $("ttLocationInput").value,
    faculty: $("ttFacultyInput").value
  });
  if (!checked.ok) {
    showToast(checked.error);
    return;
  }
  try {
    if (editingTimetableId) {
      await updateDoc(doc(db, "users", currentUser.uid, "timetable", editingTimetableId), {
        ...checked.data,
        updatedAt: serverTimestamp()
      });
      showToast("Class updated");
    } else {
      await addDoc(timetableRef(), {
        ...checked.data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      showToast("Class added to timetable");
    }
    selectedTimetableDay = checked.data.dayOfWeek;
    closeTimetableForm();
  } catch (err) {
    showFirestoreError(editingTimetableId ? "update class" : "save class", err);
  }
});

// Delete Confirmation Modal
$("confirmCancelBtn").addEventListener("click", closeDeleteConfirm);
$("confirmModalBackdrop").addEventListener("click", closeDeleteConfirm);
$("confirmDeleteBtn").addEventListener("click", async () => {
  if (!pendingDeleteAction || !currentUser) return;
  const { kind, id, item } = pendingDeleteAction;
  closeDeleteConfirm();
  try {
    if (kind === "subject") {
      await deleteDoc(doc(db, "users", currentUser.uid, "subjects", id));
      if (editingSubjectId === id) closeSubjectForm();
      if (editingAttendanceId === id) editingAttendanceId = null;
      showToast(`${item.code} and its attendance records deleted`);
    } else if (kind === "assignment") {
      await deleteDoc(doc(db, "users", currentUser.uid, "assignments", id));
      if (editingAssignmentId === id) openAssignmentEditor(null);
      showToast("Assignment deleted");
    } else {
      await deleteDoc(doc(db, "users", currentUser.uid, "timetable", id));
      if (editingTimetableId === id) closeTimetableForm();
      showToast("Class removed from timetable");
    }
  } catch (err) {
    showFirestoreError(kind === "subject" ? "delete subject" : kind === "assignment" ? "delete assignment" : "remove class", err);
  }
});

// Navigation & Sidebar Collapse
document.querySelectorAll("[data-nav]").forEach(btn => btn.addEventListener("click", e => {
  e.preventDefault();
  setActiveView(btn.dataset.nav);
}));
$("sidebarCollapseBtn").addEventListener("click", () => {
  const collapsed = appPanel.classList.toggle("sidebar-collapsed");
  localStorage.setItem("edulife-sidebar-collapsed", collapsed ? "1" : "0");
});
if (localStorage.getItem("edulife-sidebar-collapsed") === "1") {
  appPanel.classList.add("sidebar-collapsed");
}

$("backToDashboardBtn").addEventListener("click", () => setActiveView("dashboard"));
$("goToTasksBtn").addEventListener("click", () => setActiveView("tasks"));
$("mobileModulesBtn").addEventListener("click", openMobileDrawer);
$("closeDrawerBtn").addEventListener("click", () => closeMobileDrawer(true));
$("mobileDrawerBackdrop").addEventListener("click", () => closeMobileDrawer(true));

// Quick Actions & Focus Timer
$("qaAddTask").addEventListener("click", () => {
  if (activeView !== "dashboard" && activeView !== "tasks") setActiveView("dashboard");
  $("taskInput").focus();
  $("taskCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
});
$("qaAddAssignment").addEventListener("click", () => {
  setActiveView("assignments");
  openAssignmentEditor(null);
  $("assignTitleInput").focus();
});
$("qaTimetable").addEventListener("click", () => setActiveView("timetable"));
$("qaSubjects").addEventListener("click", () => setActiveView("subjects"));
$("qaStartFocus").addEventListener("click", toggleFocusTimer);
$("focusToggleBtn").addEventListener("click", toggleFocusTimer);
$("focusResetBtn").addEventListener("click", resetFocusTimer);
$("qaFilterStudy").addEventListener("click", () => {
  studyOnlyFilter = !studyOnlyFilter;
  $("qaFilterStudy").classList.toggle("secondary", studyOnlyFilter);
  $("qaFilterStudy").classList.toggle("ghost-btn", !studyOnlyFilter);
  $("qaFilterStudy").textContent = studyOnlyFilter ? "Show all" : "Study only";
  renderTasks();
});

// Keyboard accessibility & tab visibility
document.addEventListener("keydown", (e) => {
  const modalOpen = !$("confirmModal").hidden;
  const drawerOpen = !$("mobileDrawer").hidden;
  if (e.key === "Escape") {
    if (modalOpen) {
      e.preventDefault();
      closeDeleteConfirm();
    } else if (drawerOpen) {
      e.preventDefault();
      closeMobileDrawer(true);
    }
    return;
  }
  if (e.key === "Tab" && modalOpen) {
    const first = $("confirmCancelBtn");
    const last = $("confirmDeleteBtn");
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    syncFocusTick();
    checkDayRollover();
  }
});

// Theme toggle (Stitch DARK MODE is default for new visitors)
function toggleTheme() {
  document.body.classList.toggle("dark");
  const mode = document.body.classList.contains("dark") ? "dark" : "light";
  localStorage.setItem("edulife-theme", mode);
}
["themeBtn", "mobileThemeBtn", "authThemeBtn", "settingsThemeBtn"].forEach(id => {
  const el = $(id);
  if (el) el.addEventListener("click", toggleTheme);
});
const savedTheme = localStorage.getItem("edulife-theme") || localStorage.getItem("daymark-theme");
if (savedTheme === "light") document.body.classList.remove("dark");
else document.body.classList.add("dark");

function canAttemptAuth() {
  const now = Date.now();
  if (authBusy || now - lastAuthAttempt < MIN_AUTH_INTERVAL_MS) {
    $("authMessage").textContent = "Please wait a moment before trying again.";
    return false;
  }
  authBusy = true;
  lastAuthAttempt = now;
  return true;
}

function friendlyError(err) {
  return ({
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/email-already-in-use": "Unable to create an account with those details.",
    "auth/weak-password": "Choose a stronger password.",
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/too-many-requests": "Too many attempts. Wait a while and try again."
  })[err.code] || "Authentication failed. Please try again.";
}

try {
  if (firebaseConfig.apiKey === "YOUR_API_KEY") {
    $("authMessage").textContent = "Setup needed: add your Firebase configuration using the README instructions.";
    setSyncText("Setup required");
  } else {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    onAuthStateChanged(auth, user => {
      currentUser = user;
      authView.hidden = !!user;
      appPanel.hidden = !user;

      if (unsubscribeTasks) { unsubscribeTasks(); unsubscribeTasks = null; }
      if (unsubscribeSubjects) { unsubscribeSubjects(); unsubscribeSubjects = null; }
      if (unsubscribeAssignments) { unsubscribeAssignments(); unsubscribeAssignments = null; }
      if (unsubscribeTimetable) { unsubscribeTimetable(); unsubscribeTimetable = null; }
      if (classStatusTimer) { clearInterval(classStatusTimer); classStatusTimer = null; }

      tasks = [];
      subjects = [];
      assignments = [];
      timetable = [];
      activeDayKey = null;
      editingSubjectId = null;
      editingAttendanceId = null;
      editingAssignmentId = null;
      editingTimetableId = null;
      clearMidnightTimer();
      closeDeleteConfirm();
      resetFocusTimer();
      ["subjectsPermissionBanner", "attendancePermissionBanner", "assignmentsPermissionBanner", "timetablePermissionBanner"].forEach(id => setBanner(id, false));

      if (user) {
        startApp();
      } else {
        setSyncText("Not signed in");
        $("taskList").innerHTML = "";
        $("subjectsGrid").innerHTML = "";
        $("attendanceGrid").innerHTML = "";
        $("assignmentsPendingList").innerHTML = "";
        $("assignmentsCompletedList").innerHTML = "";
        $("timetableGrid").innerHTML = "";
      }
    });
  }
} catch {
  $("authMessage").textContent = "Unable to initialize the app. Please refresh and try again.";
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
