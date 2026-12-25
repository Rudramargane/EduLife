// Pure validation, filtering, sorting, and schedule helpers for Phase 2B
// (Assignments Management & Weekly Timetable). Framework-free for Node testing.

export const PRIORITY_OPTIONS = ["Low", "Medium", "High"];
export const STATUS_OPTIONS = ["Pending", "In Progress", "Completed"];
export const DAYS_OF_WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export function cleanText(value) {
  return String(value ?? "").trim().replace(/[\u0000-\u001f\u007f]/g, "");
}

export function formatLocalDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function formatLocalTimeKey(date = new Date()) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function getDayNameFromDate(date = new Date()) {
  // JS getDay(): 0 = Sun, 1 = Mon ... 6 = Sat -> map cleanly to DAYS_OF_WEEK
  const idx = (date.getDay() + 6) % 7;
  return DAYS_OF_WEEK[idx];
}

export function timeToMinutes(hhmm) {
  if (!TIME_RE.test(String(hhmm || ""))) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function formatDuration(startTime, endTime) {
  const s = timeToMinutes(startTime);
  const e = timeToMinutes(endTime);
  if (s === null || e === null || e <= s) return "";
  const mins = e - s;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

export function formatCountdown(minutesAway) {
  if (minutesAway <= 0) return "Now";
  if (minutesAway < 60) return `In ${minutesAway}m`;
  const h = Math.floor(minutesAway / 60);
  const m = minutesAway % 60;
  return m ? `In ${h}h ${m}m` : `In ${h}h`;
}

export function validateAssignmentInput({ title, description = "", subjectId = "", subjectLabel = "", dueDate, dueTime = "", priority = "Medium", status = "Pending" }) {
  const cleanTitle = cleanText(title);
  const cleanDesc = cleanText(description);
  const cleanSubId = cleanText(subjectId);
  const cleanSubLabel = cleanText(subjectLabel);
  const cleanDueDate = cleanText(dueDate);
  const cleanDueTime = cleanText(dueTime);

  if (!cleanTitle || cleanTitle.length > 100) {
    return { ok: false, error: "Assignment title must be between 1 and 100 characters." };
  }
  if (cleanDesc.length > 500) {
    return { ok: false, error: "Description must be 500 characters or fewer." };
  }
  if (cleanSubId.length > 128) {
    return { ok: false, error: "Invalid subject reference." };
  }
  if (cleanSubLabel.length > 100) {
    return { ok: false, error: "Subject label must be 100 characters or fewer." };
  }
  if (!DATE_RE.test(cleanDueDate)) {
    return { ok: false, error: "Please choose a valid due date." };
  }
  if (cleanDueTime !== "" && !TIME_RE.test(cleanDueTime)) {
    return { ok: false, error: "Please enter a valid due time (HH:MM)." };
  }
  if (!PRIORITY_OPTIONS.includes(priority)) {
    return { ok: false, error: "Priority must be Low, Medium, or High." };
  }
  if (!STATUS_OPTIONS.includes(status)) {
    return { ok: false, error: "Status must be Pending, In Progress, or Completed." };
  }

  return {
    ok: true,
    data: {
      title: cleanTitle,
      description: cleanDesc,
      subjectId: cleanSubId,
      subjectLabel: cleanSubLabel,
      dueDate: cleanDueDate,
      dueTime: cleanDueTime,
      priority,
      status
    }
  };
}

export function isAssignmentOverdue(assignment, now = new Date()) {
  if (!assignment || assignment.status === "Completed") return false;
  const today = formatLocalDateKey(now);
  if (assignment.dueDate < today) return true;
  if (assignment.dueDate > today) return false;
  // Due today: overdue only if an explicit dueTime has already passed
  if (assignment.dueTime && TIME_RE.test(assignment.dueTime)) {
    return assignment.dueTime < formatLocalTimeKey(now);
  }
  return false;
}

export function isDueWithinDays(assignment, days = 7, now = new Date()) {
  if (!assignment || !DATE_RE.test(assignment.dueDate || "")) return false;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const startKey = formatLocalDateKey(start);
  const endKey = formatLocalDateKey(end);
  return assignment.dueDate >= startKey && assignment.dueDate <= endKey;
}

export function filterAssignments(assignments, filter = "all", now = new Date()) {
  const today = formatLocalDateKey(now);
  return assignments.filter(a => {
    if (filter === "completed") return a.status === "Completed";
    if (filter === "overdue") return isAssignmentOverdue(a, now);
    if (filter === "today") return a.status !== "Completed" && a.dueDate === today;
    if (filter === "week") return a.status !== "Completed" && isDueWithinDays(a, 6, now);
    return true;
  });
}

export function sortAssignments(assignments, now = new Date()) {
  const priorityWeight = { High: 0, Medium: 1, Low: 2 };
  return [...assignments].sort((a, b) => {
    const aDone = a.status === "Completed" ? 1 : 0;
    const bDone = b.status === "Completed" ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;

    const aOver = isAssignmentOverdue(a, now) ? 0 : 1;
    const bOver = isAssignmentOverdue(b, now) ? 0 : 1;
    if (aOver !== bOver) return aOver - bOver;

    if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    const aTime = a.dueTime || "23:59";
    const bTime = b.dueTime || "23:59";
    if (aTime !== bTime) return aTime.localeCompare(bTime);

    return (priorityWeight[a.priority] ?? 1) - (priorityWeight[b.priority] ?? 1);
  });
}

export function formatDueSummary(assignment, now = new Date()) {
  if (!assignment || !DATE_RE.test(assignment.dueDate || "")) return "";
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const [y, m, d] = assignment.dueDate.split("-").map(Number);
  const dueStart = new Date(y, m - 1, d).getTime();
  const diffDays = Math.round((dueStart - todayStart) / 86400000);
  const timePart = assignment.dueTime ? ` · ${assignment.dueTime}` : "";

  if (assignment.status === "Completed") return `Done${timePart}`;
  if (isAssignmentOverdue(assignment, now)) {
    return diffDays < 0 ? `${Math.abs(diffDays)}d overdue` : `Overdue${timePart}`;
  }
  if (diffDays === 0) return `Today${timePart}`;
  if (diffDays === 1) return `Tomorrow${timePart}`;
  if (diffDays <= 7) return `${diffDays} days`;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function validateTimetableSlot({ dayOfWeek, subjectId = "", subjectLabel, startTime, endTime, location = "", faculty = "" }) {
  const cleanDay = cleanText(dayOfWeek);
  const cleanSubId = cleanText(subjectId);
  const cleanSubLabel = cleanText(subjectLabel);
  const cleanStart = cleanText(startTime);
  const cleanEnd = cleanText(endTime);
  const cleanLoc = cleanText(location);
  const cleanFaculty = cleanText(faculty);

  if (!DAYS_OF_WEEK.includes(cleanDay)) {
    return { ok: false, error: "Please choose a valid day of the week." };
  }
  if (cleanSubId.length > 128) {
    return { ok: false, error: "Invalid subject reference." };
  }
  if (!cleanSubLabel || cleanSubLabel.length > 100) {
    return { ok: false, error: "Class or subject name must be between 1 and 100 characters." };
  }
  if (!TIME_RE.test(cleanStart) || !TIME_RE.test(cleanEnd)) {
    return { ok: false, error: "Please enter valid start and end times (HH:MM)." };
  }
  if (cleanEnd <= cleanStart) {
    return { ok: false, error: "End time must be after start time." };
  }
  if (cleanLoc.length > 80) {
    return { ok: false, error: "Location must be 80 characters or fewer." };
  }
  if (cleanFaculty.length > 80) {
    return { ok: false, error: "Faculty name must be 80 characters or fewer." };
  }

  return {
    ok: true,
    data: {
      dayOfWeek: cleanDay,
      subjectId: cleanSubId,
      subjectLabel: cleanSubLabel,
      startTime: cleanStart,
      endTime: cleanEnd,
      location: cleanLoc,
      faculty: cleanFaculty
    }
  };
}

export function sortTimetableSlots(slots) {
  return [...slots].sort((a, b) => {
    const dayDiff = DAYS_OF_WEEK.indexOf(a.dayOfWeek) - DAYS_OF_WEEK.indexOf(b.dayOfWeek);
    if (dayDiff !== 0) return dayDiff;
    return (a.startTime || "").localeCompare(b.startTime || "") || (a.endTime || "").localeCompare(b.endTime || "");
  });
}

export function findOverlappingSlotIds(daySlots) {
  const sorted = sortTimetableSlots(daySlots);
  const overlapping = new Set();
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[j].startTime < sorted[i].endTime) {
        overlapping.add(sorted[i].id);
        overlapping.add(sorted[j].id);
      } else {
        break;
      }
    }
  }
  return overlapping;
}

export function getClassStatuses(daySlots, dayName, now = new Date()) {
  const sorted = sortTimetableSlots(daySlots);
  const todayName = getDayNameFromDate(now);
  const isToday = dayName === todayName;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  let currentSlot = null;
  let nextSlot = null;
  let nextInMinutes = null;
  const statusMap = new Map();

  if (!isToday) {
    return { isToday: false, currentSlot: null, nextSlot: null, nextInMinutes: null, statusMap };
  }

  for (const slot of sorted) {
    const start = timeToMinutes(slot.startTime);
    const end = timeToMinutes(slot.endTime);
    if (start === null || end === null) continue;

    if (nowMinutes >= start && nowMinutes < end) {
      if (!currentSlot) currentSlot = slot;
      statusMap.set(slot.id, { kind: "current", label: "LIVE NOW" });
    } else if (start > nowMinutes && !nextSlot) {
      nextSlot = slot;
      nextInMinutes = start - nowMinutes;
      statusMap.set(slot.id, { kind: "next", label: formatCountdown(nextInMinutes) });
    } else if (end <= nowMinutes) {
      statusMap.set(slot.id, { kind: "done", label: "Done" });
    }
  }

  return { isToday: true, currentSlot, nextSlot, nextInMinutes, statusMap };
}
