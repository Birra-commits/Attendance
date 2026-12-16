import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import XLSX from "xlsx-js-style";
import { StudentRecord } from "./attendanceUtils";

export const MAX_CYCLE_SESSIONS = 20;

export type CheckInSource = "qr" | "manual";

export interface StaffProfile {
  teacherName: string;
  departmentHeadName: string;
}

export interface AuditedStudent extends StudentRecord {
  source?: CheckInSource;
  markedAt?: string;
}

export interface CycleSessionData {
  id: string;
  rosterId?: string;
  cycleNumber?: number;
  department?: string;
  course: string;
  classSection: string;
  ethiopianDate: string;
  createdAtTime?: string;
  isOpen: boolean;
  isLocked?: boolean;
  students: AuditedStudent[];
}

export interface RosterCycleState {
  rosterId: string;
  cycleLimit: number;
  cycleNumber: number;
  isExported: boolean;
  lastExportedAt?: string;
}

const STATUS_FILLS: Record<string, string> = {
  Attended: "CCFECC",
  Excused: "FFCB00",
  Absent: "D66565",
};

export function clampCycleLimit(value: number | string | undefined): number {
  const parsed =
    typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  if (Number.isNaN(parsed)) return MAX_CYCLE_SESSIONS;
  return Math.min(MAX_CYCLE_SESSIONS, Math.max(1, parsed));
}

export function normalizeId(id?: string): string {
  return (id ?? "").trim().toUpperCase();
}

export function normalizeName(name?: string): string {
  return (name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeRosterKey(titleOrFileName?: string): string {
  return (titleOrFileName ?? "")
    .replace(/\.(xlsx|xls|csv)$/i, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function findDuplicateStudent<T extends { id: string; name: string }>(
  existing: T[],
  candidateId: string,
  candidateName: string,
): T | undefined {
  const targetId = normalizeId(candidateId);
  const targetName = normalizeName(candidateName);

  return existing.find((st) => {
    const sameId = targetId.length > 0 && normalizeId(st.id) === targetId;
    const sameName =
      targetName.length > 0 && normalizeName(st.name) === targetName;
    return sameId || sameName;
  });
}

function sanitizePart(value?: string, fallback = "Unknown"): string {
  const cleaned = (value ?? "")
    .replace(/[:]/g, "-")
    .replace(/[\\/*?"<>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

function getSessionTimestampLabel(session: CycleSessionData): string {
  const firstAttendedTime = session.students.find(
    (s) => s.status === "Attended" && s.checkedInAt,
  )?.checkedInAt;
  const timePart = sanitizePart(
    firstAttendedTime || session.createdAtTime || "NoTime",
    "NoTime",
  );
  return `${sanitizePart(session.ethiopianDate, "Date")} ${timePart}`;
}

export function buildExportFileName(
  sessions: CycleSessionData[],
  fallbackCourse: string,
  fallbackClass: string,
): string {
  const ordered = [...sessions];
  const firstSession = ordered[ordered.length - 1] ?? ordered[0];
  const lastSession = ordered[0];

  const classLabel = sanitizePart(
    lastSession?.classSection
      ? `Class ${lastSession.classSection}`
      : fallbackClass,
    "Class",
  );
  const courseLabel = sanitizePart(
    lastSession?.course || fallbackCourse,
    "Course",
  );

  const firstStamp = firstSession
    ? getSessionTimestampLabel(firstSession)
    : "NoSession";
  const lastStamp = lastSession
    ? getSessionTimestampLabel(lastSession)
    : firstStamp;

  const raw = `${classLabel} - ${courseLabel} - ${firstStamp} - ${lastStamp}.xlsx`;
  return raw.length > 180 ? `${raw.slice(0, 175).trim()}.xlsx` : raw;
}

export function analyzeSessionIntegrity(session: CycleSessionData): {
  qrCount: number;
  manualCount: number;
  manualAbsentCount: number;
  suspiciousFlag: string | null;
} {
  let qrCount = 0;
  let manualCount = 0;
  let manualAbsentCount = 0;

  for (const st of session.students) {
    if (st.source === "qr") qrCount += 1;
    else {
      manualCount += 1;
      if (st.status === "Absent") manualAbsentCount += 1;
    }
  }

  let suspiciousFlag: string | null = null;
  if (
    session.students.length > 0 &&
    qrCount === 0 &&
    manualCount === session.students.length
  ) {
    suspiciousFlag = "100% Manual Entries (No QR Scans)";
  }

  return { qrCount, manualCount, manualAbsentCount, suspiciousFlag };
}

export async function exportSessionsToStyledExcel(params: {
  sessions: CycleSessionData[];
  rosterStudents?: { id: string; name: string }[];
  course: string;
  classSection: string;
  staffProfile: StaffProfile;
}): Promise<boolean> {
  const { sessions, rosterStudents, course, classSection, staffProfile } =
    params;
  if (sessions.length === 0) return false;

  const orderedSessions = [...sessions].reverse().slice(0, MAX_CYCLE_SESSIONS);
  const primarySession = orderedSessions[orderedSessions.length - 1];

  const studentMap = new Map<string, { id: string; name: string }>();
  for (const st of rosterStudents ?? []) {
    const key = normalizeId(st.id);
    if (key && !studentMap.has(key)) {
      studentMap.set(key, { id: st.id, name: st.name });
    }
  }
  for (const ses of orderedSessions) {
    for (const st of ses.students) {
      const key = normalizeId(st.id);
      if (key && !studentMap.has(key)) {
        studentMap.set(key, { id: st.id, name: st.name });
      }
    }
  }

  const masterStudents = Array.from(studentMap.values());
  const sessionColCount = orderedSessions.length * 2;
  const lastDateColIdx = Math.max(5 + sessionColCount - 1, 6);

  const row1: (string | null)[] = [
    null,
    null,
    null,
    null,
    null,
    "Date (Ethiopian Calendar)",
  ];
  const row2: (string | null)[] = [null, null, null, null, null];
  const row3: string[] = ["SN", "ID", "Name", "Course", "Class"];

  const merges: XLSX.Range[] = [
    { s: { r: 0, c: 5 }, e: { r: 0, c: lastDateColIdx } },
  ];

  orderedSessions.forEach((ses, idx) => {
    const startCol = 5 + idx * 2;
    row2[startCol] = ses.ethiopianDate;
    row2[startCol + 1] = null;
    row3.push("Status", "Check-In Time");
    merges.push({ s: { r: 1, c: startCol }, e: { r: 1, c: startCol + 1 } });
  });

  const rows: (string | number | null)[][] = [row1, row2, row3];

  masterStudents.forEach((student, idx) => {
    const row: (string | number | null)[] = [
      idx + 1,
      student.id,
      student.name,
      primarySession?.course || course,
      `Class ${primarySession?.classSection || classSection}`,
    ];

    for (const ses of orderedSessions) {
      const found = ses.students.find(
        (s) => normalizeId(s.id) === normalizeId(student.id),
      );
      const status = found?.status ?? "Absent";
      const time =
        status === "Attended" && found?.checkedInAt ? found.checkedInAt : "-";
      row.push(status, time);
    }

    rows.push(row);
  });

  rows.push([]);
  rows.push([]);
  rows.push([
    "",
    "Teacher / Instructor:",
    staffProfile.teacherName.trim() || "-",
  ]);
  rows.push([
    "",
    "Department Head:",
    staffProfile.departmentHeadName.trim() || "-",
  ]);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!merges"] = merges;

  const firstDataRowIdx = 3;
  const lastDataRowIdx = 3 + masterStudents.length - 1;
  for (let r = firstDataRowIdx; r <= lastDataRowIdx; r++) {
    for (let d = 0; d < orderedSessions.length; d++) {
      const statusCol = 5 + d * 2;
      const ref = XLSX.utils.encode_cell({ r, c: statusCol });
      const cell = ws[ref];
      if (cell && typeof cell.v === "string" && STATUS_FILLS[cell.v]) {
        cell.s = {
          fill: {
            patternType: "solid",
            fgColor: { rgb: STATUS_FILLS[cell.v] },
          },
          alignment: { horizontal: "center", vertical: "center" },
        };
      }
    }
  }

  const sheetTitle = sanitizePart(
    `Class_${primarySession?.classSection || classSection}`,
    "Attendance",
  ).slice(0, 31);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetTitle);

  const base64 = XLSX.write(wb, { type: "base64", bookType: "xlsx" });
  const fileName = buildExportFileName(
    orderedSessions,
    course,
    `Class ${classSection}`,
  );
  const fileUri = `${FileSystem.cacheDirectory}${fileName}`;

  await FileSystem.writeAsStringAsync(fileUri, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new Error("Sharing is not available on this device.");
  }

  await Sharing.shareAsync(fileUri, {
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    dialogTitle: fileName,
  });

  return true;
}
