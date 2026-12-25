// Pure math and validation helpers for Subject Management and Attendance Management.
// Kept framework-free so both the browser app and Node unit tests can import it directly.

export const DEFAULT_TARGET_PERCENT = 75;
export const MAX_LECTURES = 10000;

export function cleanText(value) {
  return String(value ?? "").trim().replace(/[\u0000-\u001f\u007f]/g, "");
}

export function validateSubjectInput({ name, code, faculty, semester, targetPercent = DEFAULT_TARGET_PERCENT }) {
  const cleanName = cleanText(name);
  const cleanCode = cleanText(code);
  const cleanFaculty = cleanText(faculty);
  const cleanSemester = cleanText(semester);
  const target = Number(targetPercent);

  if (!cleanName || cleanName.length > 80) {
    return { ok: false, error: "Subject name must be between 1 and 80 characters." };
  }
  if (!cleanCode || cleanCode.length > 20) {
    return { ok: false, error: "Subject code must be between 1 and 20 characters." };
  }
  if (!cleanFaculty || cleanFaculty.length > 80) {
    return { ok: false, error: "Faculty name must be between 1 and 80 characters." };
  }
  if (!cleanSemester || cleanSemester.length > 30) {
    return { ok: false, error: "Semester must be between 1 and 30 characters." };
  }
  if (!Number.isInteger(target) || target < 1 || target > 100) {
    return { ok: false, error: "Target attendance must be a whole number from 1 to 100." };
  }

  return {
    ok: true,
    data: {
      name: cleanName,
      code: cleanCode,
      faculty: cleanFaculty,
      semester: cleanSemester,
      targetPercent: target
    }
  };
}

export function validateAttendanceInput({ attended, total, targetPercent }) {
  const a = Number(attended);
  const t = Number(total);
  const target = Number(targetPercent);

  if (!Number.isInteger(a) || a < 0 || a > MAX_LECTURES) {
    return { ok: false, error: `Attended lectures must be a whole number from 0 to ${MAX_LECTURES}.` };
  }
  if (!Number.isInteger(t) || t < 0 || t > MAX_LECTURES) {
    return { ok: false, error: `Total lectures must be a whole number from 0 to ${MAX_LECTURES}.` };
  }
  if (a > t) {
    return { ok: false, error: "Attended lectures cannot exceed total lectures." };
  }
  if (!Number.isInteger(target) || target < 1 || target > 100) {
    return { ok: false, error: "Target attendance must be a whole number from 1 to 100." };
  }

  return {
    ok: true,
    data: { attended: a, total: t, targetPercent: target }
  };
}

export function calculateAttendanceStats(attended, total, targetPercent = DEFAULT_TARGET_PERCENT) {
  const a = Math.max(0, Math.floor(Number(attended) || 0));
  const t = Math.max(a, Math.floor(Number(total) || 0));
  const target = Math.min(100, Math.max(1, Math.floor(Number(targetPercent) || DEFAULT_TARGET_PERCENT)));

  if (t === 0) {
    return {
      attended: 0,
      total: 0,
      targetPercent: target,
      percent: 0,
      percentLabel: "0%",
      status: "neutral",
      statusLabel: "Not started",
      classesNeeded: 0,
      safeAbsences: 0,
      isImpossible100: false,
      insight: target === 100
        ? "Attend every class once lectures begin to keep 100%."
        : `No lectures logged yet. Target is ${target}%.`
    };
  }

  const percent = (a / t) * 100;
  const roundedOneDecimal = Number(percent.toFixed(1));
  const percentLabel = Number.isInteger(roundedOneDecimal)
    ? `${Math.round(roundedOneDecimal)}%`
    : `${roundedOneDecimal.toFixed(1)}%`;

  // Exact integer comparison avoids floating-point boundary bugs
  const onOrAboveTarget = a * 100 >= target * t;

  if (target === 100) {
    if (a === t) {
      return {
        attended: a,
        total: t,
        targetPercent: 100,
        percent: 100,
        percentLabel: "100%",
        status: "green",
        statusLabel: "On Target",
        classesNeeded: 0,
        safeAbsences: 0,
        isImpossible100: false,
        insight: "You are at 100%. Do not miss any class to stay at 100%."
      };
    }

    return {
      attended: a,
      total: t,
      targetPercent: 100,
      percent,
      percentLabel,
      status: "red",
      statusLabel: "Target Missed",
      classesNeeded: null,
      safeAbsences: 0,
      isImpossible100: true,
      insight: "100% cannot be reached once a class has been missed. Adjust your target or lecture counts."
    };
  }

  if (onOrAboveTarget) {
    const safeAbsences = Math.floor((100 * a - target * t) / target);
    const insight = safeAbsences === 0
      ? `On target (${target}%). You cannot miss the next class without dropping below ${target}%.`
      : `Safe! You can miss ${safeAbsences} ${safeAbsences === 1 ? "class" : "classes"} without falling below ${target}%.`;

    return {
      attended: a,
      total: t,
      targetPercent: target,
      percent,
      percentLabel,
      status: "green",
      statusLabel: "On Target",
      classesNeeded: 0,
      safeAbsences,
      isImpossible100: false,
      insight
    };
  }

  // Below target: safeAbsences MUST be 0
  const classesNeeded = Math.ceil((target * t - 100 * a) / (100 - target));
  const closeToTarget = percent >= target - 5;

  return {
    attended: a,
    total: t,
    targetPercent: target,
    percent,
    percentLabel,
    status: closeToTarget ? "amber" : "red",
    statusLabel: closeToTarget ? "Close" : "Low",
    classesNeeded,
    safeAbsences: 0,
    isImpossible100: false,
    insight: `Attend ${classesNeeded} consecutive ${classesNeeded === 1 ? "class" : "classes"} to reach ${target}%.`
  };
}
