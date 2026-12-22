import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import XLSX from "xlsx-js-style";
import { StudentRecord } from "./attendanceUtils";

export const MAX_CYCLE_SESSIONS = 20;

export type CheckInSource = "qr" | "manual";
export type ExportMode = "share" | "download";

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

export const REPORT_SHEET_NAMES = {
  status: "Status Report",
  executive: "Executive Report",
  charts: "Reports and Charts",
} as const;

const DOWNLOAD_DIR_URI_KEY = "@attendance_export_dir_uri_v1";

// Palette (muted navy/slate executive theme matching Executive_Attendance_Report-v2)
const COLORS = {
  navy: "1B2A4A",
  navyLight: "2C3E66",
  slate: "4A5D7A",
  bannerSub: "E8EDF5",
  cardBg: "F4F6FA",
  zebra: "F8FAFC",
  white: "FFFFFF",
  border: "CBD5E1",
  borderDark: "94A3B8",
  text: "1E293B",
  muted: "64748B",
  okBg: "DCFCE7",
  okText: "166534",
  warnBg: "FEF3C7",
  warnText: "92400E",
  riskBg: "FEE2E2",
  riskText: "991B1B",
  // Class sheet status fills
  attended: "CCFECC",
  excused: "FFCB00",
  absent: "D66565",
};

const THIN_BORDER = {
  top: { style: "thin", color: { rgb: COLORS.border } },
  bottom: { style: "thin", color: { rgb: COLORS.border } },
  left: { style: "thin", color: { rgb: COLORS.border } },
  right: { style: "thin", color: { rgb: COLORS.border } },
};

const CARD_BORDER = {
  top: { style: "medium", color: { rgb: COLORS.navyLight } },
  bottom: { style: "thin", color: { rgb: COLORS.borderDark } },
  left: { style: "thin", color: { rgb: COLORS.border } },
  right: { style: "thin", color: { rgb: COLORS.border } },
};

const STATUS_FILLS: Record<string, string> = {
  Attended: COLORS.attended,
  Excused: COLORS.excused,
  Absent: COLORS.absent,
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

export function normalizeClassTab(classSection: string): string {
  const cleaned =
    String(classSection || "A")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "") || "A";
  return `Class ${cleaned}`.slice(0, 31);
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
  const lastSession = ordered[ordered.length - 1] ?? ordered[0];
  const classLabel = sanitizePart(
    lastSession?.classSection
      ? `Class_${lastSession.classSection}`
      : fallbackClass,
    "Class",
  ).replace(/\s+/g, "_");
  const stamp = lastSession
    ? sanitizePart(lastSession.ethiopianDate, "Report").replace(/\s+/g, "_")
    : "Report";
  const courseShort = sanitizePart(
    (lastSession?.course || fallbackCourse).split("-")[0],
    "Course",
  ).replace(/\s+/g, "_");

  const raw = `${classLabel}_${courseShort}_${stamp}.xlsx`;
  return raw.length > 80 ? `${raw.slice(0, 75).trim()}.xlsx` : raw;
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

async function getAndroidDownloadDirectoryUri(): Promise<string | null> {
  const saf = FileSystem.StorageAccessFramework;
  if (!saf) return null;

  const saved = await AsyncStorage.getItem(DOWNLOAD_DIR_URI_KEY);
  if (saved) {
    try {
      await saf.readDirectoryAsync(saved);
      return saved;
    } catch {
      await AsyncStorage.removeItem(DOWNLOAD_DIR_URI_KEY);
    }
  }

  const initialUri = saf.getUriForDirectoryInRoot("Download");
  const perm = await saf.requestDirectoryPermissionsAsync(initialUri);
  if (!perm.granted || !perm.directoryUri) {
    return null;
  }

  await AsyncStorage.setItem(DOWNLOAD_DIR_URI_KEY, perm.directoryUri);
  return perm.directoryUri;
}

export async function deliverExcelFile(params: {
  fileName: string;
  base64Xlsx: string;
  mode: ExportMode;
}): Promise<boolean> {
  const { fileName, base64Xlsx, mode } = params;
  const mimeType =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  const baseDir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!baseDir) {
    throw new Error("No writable storage directory available.");
  }

  const tempUri = `${baseDir}${fileName}`;
  await FileSystem.writeAsStringAsync(tempUri, base64Xlsx, {
    encoding: FileSystem.EncodingType.Base64,
  });

  if (mode === "download" && Platform.OS === "android") {
    const dirUri = await getAndroidDownloadDirectoryUri();
    if (!dirUri) return false;

    const saf = FileSystem.StorageAccessFramework;
    const destUri = await saf.createFileAsync(dirUri, fileName, mimeType);
    await FileSystem.writeAsStringAsync(destUri, base64Xlsx, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return true;
  }

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new Error("Sharing is not available on this device.");
  }

  await Sharing.shareAsync(tempUri, {
    mimeType,
    dialogTitle: "Export Attendance (.xlsx)",
    UTI: "org.openxmlformats.spreadsheetml.sheet",
  });
  return true;
}

// ---------------------------------------------------------------------------
// Cell styling helpers (xlsx-js-style)
// ---------------------------------------------------------------------------

function colLetter(c: number): string {
  return XLSX.utils.encode_col(c);
}

function setCell(
  ws: XLSX.WorkSheet,
  r: number,
  c: number,
  value: string | number | null,
  style?: Record<string, any>,
  formula?: string,
  numFmt?: string,
) {
  const ref = XLSX.utils.encode_cell({ r, c });
  const cell: Record<string, any> = formula
    ? { t: "n", f: formula }
    : {
        t:
          typeof value === "number"
            ? "n"
            : value === null || value === undefined
              ? "z"
              : "s",
        v: value ?? "",
      };
  if (numFmt) cell.z = numFmt;
  if (style) cell.s = style;
  ws[ref] = cell;
}

function styleRange(
  ws: XLSX.WorkSheet,
  r1: number,
  c1: number,
  r2: number,
  c2: number,
  style: Record<string, any>,
) {
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (!ws[ref]) ws[ref] = { t: "s", v: "" };
      ws[ref].s = { ...(ws[ref].s || {}), ...style };
    }
  }
}

function setSheetBounds(
  ws: XLSX.WorkSheet,
  maxRow: number,
  maxCol: number,
  colWidths: number[],
  rowHeights?: Record<number, number>,
) {
  ws["!ref"] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: maxRow, c: maxCol },
  });
  ws["!cols"] = colWidths.map((wch) => ({ wch }));
  if (rowHeights) {
    ws["!rows"] = Array.from({ length: maxRow + 1 }, (_, r) =>
      rowHeights[r] ? { hpt: rowHeights[r] } : {},
    );
  }
}

function shortEthDate(raw: string): string {
  const clean = (raw || "").replace(/,?\s*\d{4}\s*E\.?C\.?/i, "").trim();
  return clean.slice(0, 12) || raw.slice(0, 12);
}

// ---------------------------------------------------------------------------
// 4-Tab Executive Workbook Builder (matches Executive_Attendance_Report-v2)
// ---------------------------------------------------------------------------

export function appendAllAttendanceSheets(params: {
  wb: XLSX.WorkBook;
  sessions: CycleSessionData[];
  rosterStudents?: { id: string; name: string }[];
  course: string;
  classSection: string;
  staffProfile: StaffProfile;
}): void {
  const { wb, sessions, rosterStudents, course, classSection, staffProfile } =
    params;

  const orderedSessions = [...sessions].slice(0, MAX_CYCLE_SESSIONS);
  const classTab = normalizeClassTab(classSection);
  const classRef = `'${classTab}'`;
  const rcRef = `'${REPORT_SHEET_NAMES.charts}'`;

  const instructor = staffProfile.teacherName?.trim() || "Instructor";
  const deptHead = staffProfile.departmentHeadName?.trim() || "Department Head";

  // Build unified student roster
  const studentMap = new Map<string, { id: string; name: string }>();
  for (const st of rosterStudents ?? []) {
    const key = normalizeId(st.id) || normalizeName(st.name);
    if (key && !studentMap.has(key)) {
      studentMap.set(key, { id: st.id.trim(), name: st.name.trim() });
    }
  }
  for (const ses of orderedSessions) {
    for (const st of ses.students) {
      const key = normalizeId(st.id) || normalizeName(st.name);
      if (key && !studentMap.has(key)) {
        studentMap.set(key, { id: st.id.trim(), name: st.name.trim() });
      }
    }
  }
  const roster = Array.from(studentMap.values());
  const nStudents = roster.length;
  const nSessions = orderedSessions.length;

  // Precompute session stats for highlights/timeline text
  const sessionStats = orderedSessions.map((ses) => {
    let att = 0;
    let abs = 0;
    let exc = 0;
    for (const st of roster) {
      const key = normalizeId(st.id) || normalizeName(st.name);
      const found = ses.students.find(
        (s) => (normalizeId(s.id) || normalizeName(s.name)) === key,
      );
      const status = found?.status ?? "Absent";
      if (status === "Attended") att += 1;
      else if (status === "Excused") exc += 1;
      else abs += 1;
    }
    const denom = att + abs;
    const rate = denom > 0 ? Math.round((att / denom) * 100) : 0;
    return { date: ses.ethiopianDate, att, abs, exc, rate };
  });

  // -------------------------------------------------------------------------
  // TAB 1: Class [A/B/C/D...] (Data Matrix)
  // -------------------------------------------------------------------------
  const wsClass: XLSX.WorkSheet = {};
  const lastDateCol = Math.max(5 + nSessions * 2 - 1, 6);
  const classMerges: XLSX.Range[] = [
    { s: { r: 0, c: 5 }, e: { r: 0, c: lastDateCol } },
  ];

  setCell(wsClass, 0, 5, "Date (Ethiopian Calendar)", {
    font: { bold: true, color: { rgb: COLORS.white }, sz: 11 },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
    alignment: { horizontal: "center", vertical: "center" },
    border: THIN_BORDER,
  });
  styleRange(wsClass, 0, 5, 0, lastDateCol, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
    border: THIN_BORDER,
  });

  const baseHeaders = ["SN", "ID", "Name", "Course", "Class"];
  baseHeaders.forEach((h, c) => {
    setCell(wsClass, 2, c, h, {
      font: { bold: true, color: { rgb: COLORS.white }, sz: 10 },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
      alignment: { horizontal: "center", vertical: "center" },
      border: THIN_BORDER,
    });
  });

  orderedSessions.forEach((ses, i) => {
    const sc = 5 + i * 2;
    setCell(wsClass, 1, sc, ses.ethiopianDate, {
      font: { bold: true, color: { rgb: COLORS.white }, sz: 10 },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.slate } },
      alignment: { horizontal: "center", vertical: "center" },
      border: THIN_BORDER,
    });
    styleRange(wsClass, 1, sc, 1, sc + 1, {
      fill: { patternType: "solid", fgColor: { rgb: COLORS.slate } },
      border: THIN_BORDER,
    });
    classMerges.push({ s: { r: 1, c: sc }, e: { r: 1, c: sc + 1 } });

    ["Status", "Check-In Time"].forEach((lbl, offset) => {
      setCell(wsClass, 2, sc + offset, lbl, {
        font: { bold: true, color: { rgb: COLORS.white }, sz: 10 },
        fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
        alignment: { horizontal: "center", vertical: "center" },
        border: THIN_BORDER,
      });
    });
  });

  roster.forEach((st, idx) => {
    const r = 3 + idx;
    const key = normalizeId(st.id) || normalizeName(st.name);
    const rowBg = idx % 2 === 1 ? COLORS.zebra : COLORS.white;
    const baseStyle = {
      font: { color: { rgb: COLORS.text }, sz: 10 },
      fill: { patternType: "solid", fgColor: { rgb: rowBg } },
      border: THIN_BORDER,
      alignment: { vertical: "center" },
    };

    setCell(wsClass, r, 0, idx + 1, {
      ...baseStyle,
      alignment: { horizontal: "center", vertical: "center" },
    });
    setCell(wsClass, r, 1, st.id, baseStyle);
    setCell(wsClass, r, 2, st.name, baseStyle);
    setCell(wsClass, r, 3, course, baseStyle);
    setCell(wsClass, r, 4, `Class ${classSection}`, {
      ...baseStyle,
      alignment: { horizontal: "center", vertical: "center" },
    });

    orderedSessions.forEach((ses, sIdx) => {
      const sc = 5 + sIdx * 2;
      const found = ses.students.find(
        (s) => (normalizeId(s.id) || normalizeName(s.name)) === key,
      );
      const status = found?.status ?? "Absent";
      const time =
        status === "Attended" && found?.checkedInAt ? found.checkedInAt : "-";

      setCell(wsClass, r, sc, status, {
        font: { bold: true, color: { rgb: COLORS.text }, sz: 10 },
        fill: {
          patternType: "solid",
          fgColor: { rgb: STATUS_FILLS[status] || COLORS.white },
        },
        alignment: { horizontal: "center", vertical: "center" },
        border: THIN_BORDER,
      });
      setCell(wsClass, r, sc + 1, time, {
        ...baseStyle,
        alignment: { horizontal: "center", vertical: "center" },
      });
    });
  });

  const signRow = 3 + nStudents + 2;
  setCell(wsClass, signRow, 1, "Teacher / Instructor:", {
    font: { bold: true, color: { rgb: COLORS.navy } },
  });
  setCell(wsClass, signRow, 2, instructor, {
    font: { color: { rgb: COLORS.text } },
  });
  setCell(wsClass, signRow + 1, 1, "Department Head:", {
    font: { bold: true, color: { rgb: COLORS.navy } },
  });
  setCell(wsClass, signRow + 1, 2, deptHead, {
    font: { color: { rgb: COLORS.text } },
  });

  wsClass["!merges"] = classMerges;
  setSheetBounds(
    wsClass,
    signRow + 2,
    lastDateCol,
    [6, 15, 26, 28, 12, ...Array(nSessions * 2).fill(14)],
    { 0: 24, 1: 22, 2: 22 },
  );
  XLSX.utils.book_append_sheet(wb, wsClass, classTab);

  // Key Excel row numbers (1-indexed for formulas)
  const classFirstDataRow = 4;
  const classLastDataRow = Math.max(4, 3 + nStudents);
  const rcSessionStartRow = 10;
  const rcSessionEndRow = Math.max(10, 9 + nSessions);
  const rcTotalRow = rcSessionEndRow + 1;
  const rcStudentHeaderRow = rcTotalRow + 3;
  const rcStudentStartRow = rcStudentHeaderRow + 1;
  const rcStudentEndRow = Math.max(
    rcStudentStartRow,
    rcStudentHeaderRow + nStudents,
  );

  // -------------------------------------------------------------------------
  // TAB 4: Reports and Charts (Formula engine + visual bar column)
  // Built before Tabs 2 & 3 only conceptually—order appended is 1,2,3,4
  // -------------------------------------------------------------------------
  const wsCharts: XLSX.WorkSheet = {};
  const chartMerges: XLSX.Range[] = [
    { s: { r: 0, c: 1 }, e: { r: 0, c: 8 } },
    { s: { r: 1, c: 1 }, e: { r: 1, c: 8 } },
    { s: { r: 7, c: 1 }, e: { r: 7, c: 8 } },
    {
      s: { r: rcTotalRow + 1, c: 1 },
      e: { r: rcTotalRow + 1, c: 8 },
    },
    {
      s: { r: rcStudentHeaderRow - 2, c: 1 },
      e: { r: rcStudentHeaderRow - 2, c: 8 },
    },
  ];

  setCell(wsCharts, 0, 1, course, {
    font: { bold: true, sz: 15, color: { rgb: COLORS.white } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
    alignment: { vertical: "center", horizontal: "left" },
  });
  styleRange(wsCharts, 0, 1, 0, 8, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
  });

  setCell(
    wsCharts,
    1,
    1,
    `Class ${classSection}  ·  Ethiopian calendar  ·  Instructor: ${instructor}  ·  Department head: ${deptHead}`,
    {
      font: { sz: 10, color: { rgb: COLORS.navy } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.bannerSub } },
      alignment: { vertical: "center" },
    },
  );
  styleRange(wsCharts, 1, 1, 1, 8, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.bannerSub } },
  });

  // KPI strip (row 4 labels, row 5 formulas)
  const rcKpis = [
    {
      label: "Students",
      formula: `COUNTA(${classRef}!C${classFirstDataRow}:C${classLastDataRow})`,
      fmt: "0",
    },
    {
      label: "Sessions",
      formula: `COUNTIF(${classRef}!A3:${colLetter(lastDateCol)}3,"Status")`,
      fmt: "0",
    },
    {
      label: "Average attendance",
      formula: `IFERROR(C${rcTotalRow}/(C${rcTotalRow}+D${rcTotalRow}),0)`,
      fmt: "0%",
    },
    {
      label: "At-risk students",
      formula: `COUNTIF(H${rcStudentStartRow}:H${rcStudentEndRow},"At risk")`,
      fmt: "0",
    },
    {
      label: "Minimum required",
      value: 0.75,
      fmt: "0%",
    },
  ];

  rcKpis.forEach((k, i) => {
    const c = 1 + i;
    setCell(wsCharts, 3, c, k.label, {
      font: { bold: true, sz: 9, color: { rgb: COLORS.muted } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
      alignment: { horizontal: "center", vertical: "center" },
      border: CARD_BORDER,
    });
    if ("formula" in k && k.formula) {
      setCell(
        wsCharts,
        4,
        c,
        null,
        {
          font: { bold: true, sz: 14, color: { rgb: COLORS.navy } },
          fill: { patternType: "solid", fgColor: { rgb: COLORS.white } },
          alignment: { horizontal: "center", vertical: "center" },
          border: THIN_BORDER,
        },
        k.formula,
        k.fmt,
      );
    } else {
      setCell(
        wsCharts,
        4,
        c,
        (k as any).value,
        {
          font: { bold: true, sz: 14, color: { rgb: COLORS.navy } },
          fill: { patternType: "solid", fgColor: { rgb: COLORS.white } },
          alignment: { horizontal: "center", vertical: "center" },
          border: THIN_BORDER,
        },
        undefined,
        k.fmt,
      );
    }
  });

  // Attendance by session table
  setCell(wsCharts, 7, 1, "Attendance by session", {
    font: { bold: true, sz: 11, color: { rgb: COLORS.white } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
    alignment: { vertical: "center" },
  });
  styleRange(wsCharts, 7, 1, 7, 8, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
  });

  [
    "Session date",
    "Attended",
    "Absent",
    "Excused",
    "Rate",
    "Visual Distribution",
  ].forEach((h, i) => {
    const col = 1 + i;
    setCell(wsCharts, 8, col, h, {
      font: { bold: true, sz: 10, color: { rgb: COLORS.navy } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.bannerSub } },
      alignment: {
        horizontal: i === 0 ? "left" : "center",
        vertical: "center",
      },
      border: THIN_BORDER,
    });
  });

  orderedSessions.forEach((ses, i) => {
    const r = 9 + i;
    const excelRow = r + 1;
    const scCol = colLetter(5 + i * 2);
    const rangeRef = `${classRef}!${scCol}${classFirstDataRow}:${scCol}${classLastDataRow}`;
    const bg = i % 2 === 1 ? COLORS.zebra : COLORS.white;

    setCell(wsCharts, r, 1, ses.ethiopianDate, {
      font: { color: { rgb: COLORS.text }, sz: 10 },
      fill: { patternType: "solid", fgColor: { rgb: bg } },
      border: THIN_BORDER,
    });
    setCell(
      wsCharts,
      r,
      2,
      null,
      {
        font: { color: { rgb: COLORS.okText }, bold: true },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        alignment: { horizontal: "center" },
        border: THIN_BORDER,
      },
      `COUNTIF(${rangeRef},"Attended")`,
      "0",
    );
    setCell(
      wsCharts,
      r,
      3,
      null,
      {
        font: { color: { rgb: COLORS.riskText } },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        alignment: { horizontal: "center" },
        border: THIN_BORDER,
      },
      `COUNTIF(${rangeRef},"Absent")`,
      "0",
    );
    setCell(
      wsCharts,
      r,
      4,
      null,
      {
        font: { color: { rgb: COLORS.warnText } },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        alignment: { horizontal: "center" },
        border: THIN_BORDER,
      },
      `COUNTIF(${rangeRef},"Excused")`,
      "0",
    );
    setCell(
      wsCharts,
      r,
      5,
      null,
      {
        font: { bold: true, color: { rgb: COLORS.navy } },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        alignment: { horizontal: "center" },
        border: THIN_BORDER,
      },
      `IFERROR(C${excelRow}/(C${excelRow}+D${excelRow}),0)`,
      "0%",
    );
    // In-cell visual bar chart (Option A: 100% offline compatible)
    setCell(
      wsCharts,
      r,
      6,
      null,
      {
        font: { name: "Consolas", color: { rgb: COLORS.navy }, sz: 10 },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        alignment: { horizontal: "left" },
        border: THIN_BORDER,
      },
      `IF(ISNUMBER(F${excelRow}),REPT("█",ROUND(F${excelRow}*12,0))&REPT("░",12-ROUND(F${excelRow}*12,0)),"")`,
    );
  });

  // Total row
  const totR = rcTotalRow - 1;
  setCell(wsCharts, totR, 1, "Total", {
    font: { bold: true, color: { rgb: COLORS.navy } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
    border: THIN_BORDER,
  });
  setCell(
    wsCharts,
    totR,
    2,
    null,
    {
      font: { bold: true, color: { rgb: COLORS.okText } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
      alignment: { horizontal: "center" },
      border: THIN_BORDER,
    },
    `SUM(C${rcSessionStartRow}:C${rcSessionEndRow})`,
    "0",
  );
  setCell(
    wsCharts,
    totR,
    3,
    null,
    {
      font: { bold: true, color: { rgb: COLORS.riskText } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
      alignment: { horizontal: "center" },
      border: THIN_BORDER,
    },
    `SUM(D${rcSessionStartRow}:D${rcSessionEndRow})`,
    "0",
  );
  setCell(
    wsCharts,
    totR,
    4,
    null,
    {
      font: { bold: true, color: { rgb: COLORS.warnText } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
      alignment: { horizontal: "center" },
      border: THIN_BORDER,
    },
    `SUM(E${rcSessionStartRow}:E${rcSessionEndRow})`,
    "0",
  );
  setCell(
    wsCharts,
    totR,
    5,
    null,
    {
      font: { bold: true, color: { rgb: COLORS.navy } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
      alignment: { horizontal: "center" },
      border: THIN_BORDER,
    },
    `IFERROR(C${rcTotalRow}/(C${rcTotalRow}+D${rcTotalRow}),0)`,
    "0%",
  );
  setCell(
    wsCharts,
    totR,
    6,
    null,
    {
      font: { name: "Consolas", bold: true, color: { rgb: COLORS.navy } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
      border: THIN_BORDER,
    },
    `IF(ISNUMBER(F${rcTotalRow}),REPT("█",ROUND(F${rcTotalRow}*12,0))&REPT("░",12-ROUND(F${rcTotalRow}*12,0)),"")`,
  );

  setCell(
    wsCharts,
    rcTotalRow,
    1,
    "Rate = Attended ÷ (Attended + Absent). Excused is left out of the rate.",
    { font: { italic: true, sz: 9, color: { rgb: COLORS.muted } } },
  );

  // Attendance by student table
  setCell(wsCharts, rcStudentHeaderRow - 2, 1, "Attendance by student", {
    font: { bold: true, sz: 11, color: { rgb: COLORS.white } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
    alignment: { vertical: "center" },
  });
  styleRange(wsCharts, rcStudentHeaderRow - 2, 1, rcStudentHeaderRow - 2, 8, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
  });

  [
    "Name",
    "ID",
    "Attended",
    "Absent",
    "Excused",
    "Rate",
    "Status",
    "Bar",
  ].forEach((h, i) => {
    setCell(wsCharts, rcStudentHeaderRow - 1, 1 + i, h, {
      font: { bold: true, sz: 10, color: { rgb: COLORS.navy } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.bannerSub } },
      alignment: { horizontal: i <= 1 ? "left" : "center", vertical: "center" },
      border: THIN_BORDER,
    });
  });

  const lastClassColLtr = colLetter(lastDateCol);
  roster.forEach((_, idx) => {
    const r = rcStudentStartRow - 1 + idx;
    const excelRow = r + 1;
    const cRow = classFirstDataRow + idx;
    const bg = idx % 2 === 1 ? COLORS.zebra : COLORS.white;
    const rowRef = `${classRef}!F${cRow}:${lastClassColLtr}${cRow}`;

    setCell(
      wsCharts,
      r,
      1,
      null,
      {
        font: { color: { rgb: COLORS.text } },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        border: THIN_BORDER,
      },
      `${classRef}!C${cRow}`,
    );
    setCell(
      wsCharts,
      r,
      2,
      null,
      {
        font: { color: { rgb: COLORS.muted } },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        border: THIN_BORDER,
      },
      `${classRef}!B${cRow}&""`,
    );
    setCell(
      wsCharts,
      r,
      3,
      null,
      {
        alignment: { horizontal: "center" },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        border: THIN_BORDER,
      },
      `COUNTIF(${rowRef},"Attended")`,
      "0",
    );
    setCell(
      wsCharts,
      r,
      4,
      null,
      {
        alignment: { horizontal: "center" },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        border: THIN_BORDER,
      },
      `COUNTIF(${rowRef},"Absent")`,
      "0",
    );
    setCell(
      wsCharts,
      r,
      5,
      null,
      {
        alignment: { horizontal: "center" },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        border: THIN_BORDER,
      },
      `COUNTIF(${rowRef},"Excused")`,
      "0",
    );
    setCell(
      wsCharts,
      r,
      6,
      null,
      {
        font: { bold: true },
        alignment: { horizontal: "center" },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        border: THIN_BORDER,
      },
      `IFERROR(D${excelRow}/(D${excelRow}+E${excelRow}),0)`,
      "0%",
    );
    setCell(
      wsCharts,
      r,
      7,
      null,
      {
        font: { bold: true },
        alignment: { horizontal: "center" },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        border: THIN_BORDER,
      },
      `IF(ISNUMBER(G${excelRow}),IF(G${excelRow}<$F$5,"At risk","OK"),"-")`,
    );
    setCell(
      wsCharts,
      r,
      8,
      null,
      {
        font: { name: "Consolas", sz: 9, color: { rgb: COLORS.navy } },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        border: THIN_BORDER,
      },
      `IF(ISNUMBER(G${excelRow}),REPT("█",ROUND(G${excelRow}*10,0))&REPT("░",10-ROUND(G${excelRow}*10,0)),"")`,
    );
  });

  wsCharts["!merges"] = chartMerges;
  setSheetBounds(
    wsCharts,
    rcStudentEndRow + 1,
    8,
    [3, 25, 16, 12, 12, 12, 12, 14, 16],
    { 0: 30, 1: 20, 3: 18, 4: 26, 7: 22, 8: 20 },
  );

  // -------------------------------------------------------------------------
  // TAB 2: Status Report (Executive Overview Dashboard)
  // -------------------------------------------------------------------------
  const wsStatus: XLSX.WorkSheet = {};
  const statusMaxCol = Math.max(10, 6 + nSessions);
  const statusMerges: XLSX.Range[] = [
    { s: { r: 1, c: 1 }, e: { r: 1, c: statusMaxCol } },
    { s: { r: 2, c: 1 }, e: { r: 2, c: statusMaxCol } },
    { s: { r: 8, c: 1 }, e: { r: 8, c: 5 } },
    { s: { r: 8, c: 6 }, e: { r: 8, c: statusMaxCol } },
  ];

  setCell(wsStatus, 1, 1, "ATTENDANCE STATUS REPORT — EXECUTIVE OVERVIEW", {
    font: { bold: true, sz: 15, color: { rgb: COLORS.white } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
    alignment: { vertical: "center", horizontal: "left" },
  });
  styleRange(wsStatus, 1, 1, 1, statusMaxCol, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
  });

  setCell(
    wsStatus,
    2,
    1,
    `Course: ${course}  |  Class: Class ${classSection}  |  Calendar: Ethiopian (E.C.)  |  Instructor: ${instructor}  |  Dept. Head: ${deptHead}`,
    {
      font: { sz: 10, color: { rgb: COLORS.navy } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.bannerSub } },
      alignment: { vertical: "center" },
    },
  );
  styleRange(wsStatus, 2, 1, 2, statusMaxCol, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.bannerSub } },
  });

  // KPI strip (rows 5 & 6)
  const statusKpis = [
    { label: "OVERALL", col: 1, formula: `${rcRef}!D5`, fmt: "0%" },
    { label: "STUDENTS", col: 2, formula: `${rcRef}!B5`, fmt: "0" },
    { label: "SESSIONS", col: 3, formula: `${rcRef}!C5`, fmt: "0" },
    { label: "AT-RISK (<75%)", col: 4, formula: `${rcRef}!E5`, fmt: "0" },
    { label: "THRESHOLD", col: 5, formula: `${rcRef}!F5`, fmt: "0%" },
    {
      label: "STATUS",
      col: 6,
      formula: `IF(${rcRef}!E5=0,"ON TRACK","ACTION NEEDED")`,
    },
  ];
  statusKpis.forEach((k) => {
    setCell(wsStatus, 4, k.col, k.label, {
      font: { bold: true, sz: 9, color: { rgb: COLORS.muted } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
      alignment: { horizontal: "center", vertical: "center" },
      border: CARD_BORDER,
    });
    setCell(
      wsStatus,
      5,
      k.col,
      null,
      {
        font: { bold: true, sz: 13, color: { rgb: COLORS.navy } },
        fill: { patternType: "solid", fgColor: { rgb: COLORS.white } },
        alignment: { horizontal: "center", vertical: "center" },
        border: THIN_BORDER,
      },
      k.formula,
      k.fmt,
    );
  });

  // Callout headers
  setCell(wsStatus, 8, 1, "KEY HIGHLIGHTS & SESSION SUMMARY", {
    font: { bold: true, sz: 10, color: { rgb: COLORS.white } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
  });
  styleRange(wsStatus, 8, 1, 8, 5, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
  });
  setCell(wsStatus, 8, 6, "DEPARTMENT HEAD ACTION REQUIRED", {
    font: { bold: true, sz: 10, color: { rgb: COLORS.white } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.slate } },
  });
  styleRange(wsStatus, 8, 6, 8, statusMaxCol, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.slate } },
  });

  const highlights = [
    ...sessionStats
      .slice(0, 3)
      .map(
        (s, i) =>
          `• Session ${i + 1} (${s.date}): ${s.att}/${nStudents} attended (${s.rate}%)`,
      ),
    "• Excused absences are excluded from attendance rate calculations",
    "• Full formulas & session bars available on 'Reports and Charts'",
  ].slice(0, 4);

  const actions = [
    "• Follow up with students marked 'At risk' (<75%)",
    "• Confirm check-in timestamps for recorded sessions",
    "• Archive signed copy for department audit records",
    "• Review next session's attendance target",
  ];

  for (let i = 0; i < 4; i++) {
    const r = 9 + i;
    statusMerges.push({ s: { r, c: 1 }, e: { r, c: 5 } });
    statusMerges.push({ s: { r, c: 6 }, e: { r, c: statusMaxCol } });
    setCell(wsStatus, r, 1, highlights[i] || "", {
      font: { sz: 9.5, color: { rgb: COLORS.text } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
      border: THIN_BORDER,
    });
    setCell(wsStatus, r, 6, actions[i] || "", {
      font: { sz: 9.5, color: { rgb: COLORS.text } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
      border: THIN_BORDER,
    });
  }

  // Student table header
  const stHeaderRow = 14;
  const stHeaders = [
    "SN",
    "ID",
    "Student Name",
    ...orderedSessions.map((_, i) => `S${i + 1}`),
    "Att",
    "Abs",
    "Rate",
    "Progress",
    "Status",
    "Owner",
  ];
  stHeaders.forEach((h, i) => {
    setCell(wsStatus, stHeaderRow, 1 + i, h, {
      font: { bold: true, sz: 10, color: { rgb: COLORS.white } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
      alignment: {
        horizontal: i === 2 ? "left" : "center",
        vertical: "center",
      },
      border: THIN_BORDER,
    });
  });

  roster.forEach((_, idx) => {
    const r = stHeaderRow + 1 + idx;
    const cRow = classFirstDataRow + idx;
    const rcRow = rcStudentStartRow + idx;
    const excelRow = r + 1;
    const bg = idx % 2 === 1 ? COLORS.zebra : COLORS.white;
    const rateCol = colLetter(4 + nSessions);

    const cellStyle = {
      font: { sz: 9.5, color: { rgb: COLORS.text } },
      fill: { patternType: "solid", fgColor: { rgb: bg } },
      border: THIN_BORDER,
      alignment: { horizontal: "center", vertical: "center" },
    };

    setCell(wsStatus, r, 1, null, cellStyle, `${classRef}!A${cRow}`, "0");
    setCell(wsStatus, r, 2, null, cellStyle, `${classRef}!B${cRow}&""`);
    setCell(
      wsStatus,
      r,
      3,
      null,
      { ...cellStyle, alignment: { horizontal: "left", vertical: "center" } },
      `${classRef}!C${cRow}`,
    );

    orderedSessions.forEach((__, sIdx) => {
      const scCol = colLetter(5 + sIdx * 2);
      setCell(
        wsStatus,
        r,
        4 + sIdx,
        null,
        cellStyle,
        `${classRef}!${scCol}${cRow}`,
      );
    });

    const attCol = 4 + nSessions;
    setCell(wsStatus, r, attCol, null, cellStyle, `${rcRef}!D${rcRow}`, "0");
    setCell(
      wsStatus,
      r,
      attCol + 1,
      null,
      cellStyle,
      `${rcRef}!E${rcRow}`,
      "0",
    );
    setCell(
      wsStatus,
      r,
      attCol + 2,
      null,
      {
        ...cellStyle,
        font: { bold: true, sz: 9.5, color: { rgb: COLORS.navy } },
      },
      `${rcRef}!G${rcRow}`,
      "0%",
    );
    setCell(
      wsStatus,
      r,
      attCol + 3,
      null,
      {
        font: { name: "Consolas", sz: 9, color: { rgb: COLORS.navy } },
        fill: { patternType: "solid", fgColor: { rgb: bg } },
        border: THIN_BORDER,
      },
      `IF(ISNUMBER(${rateCol}${excelRow}),REPT("█",ROUND(${rateCol}${excelRow}*10,0))&REPT("░",10-ROUND(${rateCol}${excelRow}*10,0)),"")`,
    );
    setCell(
      wsStatus,
      r,
      attCol + 4,
      null,
      { ...cellStyle, font: { bold: true, sz: 9.5 } },
      `${rcRef}!H${rcRow}`,
    );
    setCell(wsStatus, r, attCol + 5, deptHead, cellStyle);
  });

  wsStatus["!merges"] = statusMerges;
  setSheetBounds(
    wsStatus,
    stHeaderRow + nStudents + 2,
    Math.max(statusMaxCol, 4 + nSessions + 5),
    [3, 7, 14, 24, ...Array(nSessions).fill(10), 7, 7, 9, 14, 11, 14],
    { 1: 30, 2: 20, 4: 18, 5: 28, 8: 22, [stHeaderRow]: 22 },
  );

  // -------------------------------------------------------------------------
  // TAB 3: Executive Report (Tactical Summary)
  // -------------------------------------------------------------------------
  const wsExec: XLSX.WorkSheet = {};
  const execMaxCol = 7;
  const execMerges: XLSX.Range[] = [
    { s: { r: 1, c: 1 }, e: { r: 1, c: execMaxCol } },
    { s: { r: 2, c: 1 }, e: { r: 2, c: execMaxCol } },
    { s: { r: 4, c: 1 }, e: { r: 4, c: 2 } },
    { s: { r: 4, c: 5 }, e: { r: 4, c: 7 } },
    { s: { r: 6, c: 1 }, e: { r: 6, c: execMaxCol } },
    { s: { r: 7, c: 1 }, e: { r: 7, c: 2 } },
    { s: { r: 7, c: 3 }, e: { r: 7, c: 4 } },
    { s: { r: 7, c: 5 }, e: { r: 7, c: 7 } },
    { s: { r: 9, c: 1 }, e: { r: 9, c: execMaxCol } },
  ];

  setCell(wsExec, 1, 1, "WEEKLY TACTICAL  |  EXECUTIVE SUMMARY", {
    font: { bold: true, sz: 9, color: { rgb: COLORS.bannerSub } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
  });
  styleRange(wsExec, 1, 1, 1, execMaxCol, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
  });
  setCell(wsExec, 2, 1, "Executive Attendance Status Report", {
    font: { bold: true, sz: 16, color: { rgb: COLORS.white } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
    alignment: { vertical: "center" },
  });
  styleRange(wsExec, 2, 1, 2, execMaxCol, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navy } },
  });

  // Meta bar
  const metaStyle = {
    font: { bold: true, sz: 9.5, color: { rgb: COLORS.navy } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.bannerSub } },
    border: THIN_BORDER,
    alignment: { vertical: "center", horizontal: "center" },
  };
  setCell(wsExec, 4, 1, `COURSE: ${course}`, metaStyle);
  setCell(wsExec, 4, 3, `CLASS: Class ${classSection}`, metaStyle);
  setCell(wsExec, 4, 4, `INSTRUCTOR: ${instructor}`, metaStyle);
  setCell(
    wsExec,
    4,
    5,
    null,
    {
      ...metaStyle,
      fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
    },
    `"STATUS: "&IF(${rcRef}!E5=0,"ON PLAN","ACTION NEEDED")`,
  );

  // Milestones timeline
  setCell(wsExec, 6, 1, "MILESTONES — SESSION TIMELINE", {
    font: { bold: true, sz: 10, color: { rgb: COLORS.white } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
  });
  styleRange(wsExec, 6, 1, 6, execMaxCol, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
  });

  const firstStat = sessionStats[0];
  const lastStat = sessionStats[sessionStats.length - 1];
  const milestoneStyle = {
    font: { sz: 9.5, color: { rgb: COLORS.text } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.cardBg } },
    border: CARD_BORDER,
    alignment: { wrapText: true, vertical: "center", horizontal: "center" },
  };
  setCell(
    wsExec,
    7,
    1,
    firstStat
      ? `First Session — ${shortEthDate(firstStat.date)}\n${firstStat.att}/${nStudents} attended (${firstStat.rate}%)`
      : "No session recorded",
    milestoneStyle,
  );
  setCell(
    wsExec,
    7,
    3,
    lastStat
      ? `Latest Session — ${shortEthDate(lastStat.date)}\n${lastStat.att}/${nStudents} attended (${lastStat.rate}%)`
      : "No session recorded",
    milestoneStyle,
  );
  setCell(
    wsExec,
    7,
    5,
    `Next Session Target\n75%+ attendance · Dept. review`,
    milestoneStyle,
  );

  // Student tracker
  setCell(wsExec, 9, 1, "MILESTONES — STUDENT ATTENDANCE TRACKER", {
    font: { bold: true, sz: 10, color: { rgb: COLORS.white } },
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
  });
  styleRange(wsExec, 9, 1, 9, execMaxCol, {
    fill: { patternType: "solid", fgColor: { rgb: COLORS.navyLight } },
  });

  [
    "Activity (Student)",
    firstStat ? shortEthDate(firstStat.date) : "S1",
    lastStat && nSessions > 1 ? shortEthDate(lastStat.date) : "LATEST",
    "NEXT",
    "Pct",
    "Status",
    "Owner",
  ].forEach((h, i) => {
    setCell(wsExec, 10, 1 + i, h, {
      font: { bold: true, sz: 9.5, color: { rgb: COLORS.navy } },
      fill: { patternType: "solid", fgColor: { rgb: COLORS.bannerSub } },
      alignment: { horizontal: i === 0 ? "left" : "center" },
      border: THIN_BORDER,
    });
  });

  roster.forEach((st, idx) => {
    const r = 11 + idx;
    const rcRow = rcStudentStartRow + idx;
    const key = normalizeId(st.id) || normalizeName(st.name);
    const firstStatus =
      orderedSessions[0]?.students.find(
        (s) => (normalizeId(s.id) || normalizeName(s.name)) === key,
      )?.status ?? "Absent";
    const lastStatus =
      orderedSessions[orderedSessions.length - 1]?.students.find(
        (s) => (normalizeId(s.id) || normalizeName(s.name)) === key,
      )?.status ?? "Absent";
    const bg = idx % 2 === 1 ? COLORS.zebra : COLORS.white;
    const cs = {
      font: { sz: 9.5, color: { rgb: COLORS.text } },
      fill: { patternType: "solid", fgColor: { rgb: bg } },
      alignment: { horizontal: "center", vertical: "center" },
      border: THIN_BORDER,
    };

    setCell(wsExec, r, 1, `${st.name} (${st.id})`, {
      ...cs,
      alignment: { horizontal: "left", vertical: "center" },
    });
    setCell(wsExec, r, 2, firstStatus, cs);
    setCell(wsExec, r, 3, lastStatus, cs);
    setCell(wsExec, r, 4, "-", cs);
    setCell(
      wsExec,
      r,
      5,
      null,
      { ...cs, font: { bold: true } },
      `${rcRef}!G${rcRow}`,
      "0%",
    );
    setCell(
      wsExec,
      r,
      6,
      null,
      { ...cs, font: { bold: true } },
      `${rcRef}!H${rcRow}`,
    );
    setCell(wsExec, r, 7, deptHead, cs);
  });

  wsExec["!merges"] = execMerges;
  setSheetBounds(
    wsExec,
    11 + nStudents + 1,
    execMaxCol,
    [3, 30, 14, 14, 10, 10, 12, 16],
    { 1: 18, 2: 28, 4: 22, 6: 22, 7: 34, 9: 22, 10: 20 },
  );

  // Append all 4 tabs in exact order
  XLSX.utils.book_append_sheet(wb, wsStatus, REPORT_SHEET_NAMES.status);
  XLSX.utils.book_append_sheet(wb, wsExec, REPORT_SHEET_NAMES.executive);
  XLSX.utils.book_append_sheet(wb, wsCharts, REPORT_SHEET_NAMES.charts);
}

export async function exportSessionsToStyledExcel(params: {
  sessions: CycleSessionData[];
  rosterStudents?: { id: string; name: string }[];
  course: string;
  classSection: string;
  staffProfile: StaffProfile;
  mode?: ExportMode;
}): Promise<boolean> {
  const { sessions, rosterStudents, course, classSection, staffProfile } =
    params;
  if (sessions.length === 0) return false;

  const orderedSessions = [...sessions].reverse().slice(0, MAX_CYCLE_SESSIONS);
  const primarySession = orderedSessions[orderedSessions.length - 1];
  const resolvedCourse = primarySession?.course || course;
  const resolvedSection = primarySession?.classSection || classSection;

  const wb = XLSX.utils.book_new();

  appendAllAttendanceSheets({
    wb,
    sessions: orderedSessions,
    rosterStudents,
    course: resolvedCourse,
    classSection: resolvedSection,
    staffProfile,
  });

  const base64Xlsx = XLSX.write(wb, { type: "base64", bookType: "xlsx" });
  const fileName = buildExportFileName(
    orderedSessions,
    resolvedCourse,
    `Class ${resolvedSection}`,
  );

  return deliverExcelFile({
    fileName,
    base64Xlsx,
    mode: params.mode ?? "share",
  });
}
