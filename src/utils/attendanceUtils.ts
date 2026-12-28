import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import * as XLSX from "xlsx";

export type AttendanceStatus = "Attended" | "Absent" | "Excused";

export type ClassSection = "A" | "B" | "C" | "D" | "E" | "F";

export const ETHIOPIAN_MONTHS = [
  "Meskerem",
  "Tikimt",
  "Hidar",
  "Tahsas",
  "Tir",
  "Yekatit",
  "Megabit",
  "Miazia",
  "Ginbot",
  "Sene",
  "Hamle",
  "Nehase",
  "Pagume",
] as const;

export type EthiopianMonth = (typeof ETHIOPIAN_MONTHS)[number];

export interface EthiopianDateParts {
  month: EthiopianMonth;
  day: string;
  year: string;
}

export interface StudentRecord {
  sn: number;
  id: string;
  name: string;
  status: AttendanceStatus;
  checkedInAt: string | null;
}

export interface AttendanceSession {
  id: string;
  course: string;
  classSection: ClassSection;
  ethiopianDate: string;
  isOpen: boolean;
  students: StudentRecord[];
}

export interface ParsedRosterResult {
  fileName: string;
  sheetName: string;
  detectedClass: ClassSection | null;
  students: StudentRecord[];
}

export interface CleanRosterRow {
  sn: number;
  id: string;
  name: string;
}

function normalizeStudentIdKey(id?: string): string {
  return (id ?? "").trim().toUpperCase();
}

export function parseCleanStudentRows(ws: XLSX.WorkSheet): {
  students: CleanRosterRow[];
  duplicateIdsRemoved: string[];
} {
  const matrix = XLSX.utils.sheet_to_json<(string | number | null)[]>(ws, {
    header: 1,
    defval: "",
    blankrows: false,
  });

  const nonEmptyCols: number[] = [];
  const maxCols = matrix.reduce((m, r) => Math.max(m, r.length), 0);
  for (let c = 0; c < maxCols; c++) {
    const hasAnyValue = matrix.some(
      (r) => String(r[c] ?? "").trim().length > 0,
    );
    if (hasAnyValue) nonEmptyCols.push(c);
  }

  const compactRows = matrix.map((r) =>
    nonEmptyCols.map((c) => String(r[c] ?? "").trim()),
  );

  let headerRowIdx = -1;
  let idCol = -1;
  let nameCol = -1;
  let snCol = -1;

  for (let r = 0; r < Math.min(compactRows.length, 15); r++) {
    const row = compactRows[r].map((cell) => cell.toLowerCase());
    const foundId = row.findIndex((h) =>
      ["id", "student id", "student_id", "reg no", "reg_no", "code"].includes(
        h,
      ),
    );
    const foundName = row.findIndex((h) =>
      ["name", "full name", "student name", "full_name"].includes(h),
    );
    const foundSn = row.findIndex((h) =>
      ["sn", "s.n", "no", "no.", "#", "roll"].includes(h),
    );

    if (foundId !== -1 && foundName !== -1) {
      headerRowIdx = r;
      idCol = foundId;
      nameCol = foundName;
      snCol = foundSn;
      break;
    }
  }

  const dataStartIdx = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
  if (idCol === -1 || nameCol === -1) {
    idCol = 0;
    nameCol = 1;
  }

  const seenIds = new Set<string>();
  const duplicateIdsRemoved: string[] = [];
  const students: CleanRosterRow[] = [];

  for (let r = dataStartIdx; r < compactRows.length; r++) {
    const row = compactRows[r];
    if (row.every((cell) => cell === "")) continue;

    const rawId = (row[idCol] ?? "").trim();
    const rawName = (row[nameCol] ?? "").trim();
    if (!rawId && !rawName) continue;

    const cleanId = rawId || `STU-${students.length + 1}`;
    const key = normalizeStudentIdKey(cleanId);

    if (seenIds.has(key)) {
      duplicateIdsRemoved.push(cleanId);
      continue;
    }

    seenIds.add(key);
    const parsedSn = snCol !== -1 ? parseInt(row[snCol] ?? "", 10) : Number.NaN;

    students.push({
      sn: Number.isNaN(parsedSn) ? students.length + 1 : parsedSn,
      id: cleanId,
      name: rawName || "Unnamed Student",
    });
  }

  return { students, duplicateIdsRemoved };
}

export function gregorianToEthiopian(
  gYear: number,
  gMonth: number,
  gDay: number,
): EthiopianDateParts {
  const a = Math.floor((14 - gMonth) / 12);
  const y = gYear + 4800 - a;
  const m = gMonth + 12 * a - 3;
  const jdn =
    gDay +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045;

  const r = (jdn - 1723856) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const year =
    4 * Math.floor((jdn - 1723856) / 1461) +
    Math.floor(r / 365) -
    Math.floor(r / 1460);
  const monthIndex = Math.floor(n / 30);
  const day = (n % 30) + 1;

  return {
    month: ETHIOPIAN_MONTHS[monthIndex] ?? "Tahsas",
    day: String(day).padStart(2, "0"),
    year: String(year),
  };
}

export function getTodayEthiopian(): EthiopianDateParts {
  const now = new Date();
  return gregorianToEthiopian(
    now.getFullYear(),
    now.getMonth() + 1,
    now.getDate(),
  );
}

export function formatEthiopianDate({
  month,
  day,
  year,
}: EthiopianDateParts): string {
  return `${month} ${String(day).padStart(2, "0")}, ${year} E.C.`;
}

export async function pickAndParseRosterExcel(): Promise<ParsedRosterResult | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel",
    ],
    copyToCacheDirectory: true,
  });

  if (result.canceled || !result.assets?.length) {
    return null;
  }

  const file = result.assets[0];
  const response = await fetch(file.uri);
  const arrayBuffer = await response.arrayBuffer();

  const workbook = XLSX.read(arrayBuffer, { type: "array" });
  const firstSheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[firstSheetName];
  const { students: cleanedStudents } = parseCleanStudentRows(worksheet);

  const students: StudentRecord[] = cleanedStudents.map((row, idx) => ({
    sn: row.sn || idx + 1,
    id: row.id,
    name: row.name,
    status: "Absent" as AttendanceStatus,
    checkedInAt: null,
  }));

  const sourceLabel = `${firstSheetName} ${file.name}`;
  const match = sourceLabel.match(/(?:section|class)\s*([A-Z])/i);
  const detectedClass: ClassSection | null = match
    ? (match[1].toUpperCase() as ClassSection)
    : null;

  return {
    fileName: file.name,
    sheetName: firstSheetName,
    detectedClass,
    students,
  };
}

export async function exportAttendanceToExcel(
  session: AttendanceSession,
): Promise<string> {
  const exportRows = session.students.map((student) => ({
    SN: student.sn,
    ID: student.id,
    Name: student.name,
    Course: session.course,
    Class: `Class ${session.classSection}`,
    "Date (Ethiopian Calendar)": session.ethiopianDate,
    Status: student.status,
    "Check-In Time": student.checkedInAt ?? "-",
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet["!cols"] = [
    { wch: 6 },
    { wch: 14 },
    { wch: 26 },
    { wch: 24 },
    { wch: 12 },
    { wch: 24 },
    { wch: 12 },
    { wch: 16 },
  ];

  const workbook = XLSX.utils.book_new();
  const safeSheetName = `Class_${session.classSection}`.slice(0, 31);
  XLSX.utils.book_append_sheet(workbook, worksheet, safeSheetName);

  const wbout = XLSX.write(workbook, { type: "base64", bookType: "xlsx" });
  const cleanCourse = session.course.replace(/[^a-zA-Z0-9]/g, "_");
  const cleanDate = session.ethiopianDate.replace(/[^a-zA-Z0-9]/g, "_");
  const fileUri = `${FileSystem.cacheDirectory}Attendance_${cleanCourse}_Class_${session.classSection}_${cleanDate}.xlsx`;

  await FileSystem.writeAsStringAsync(fileUri, wbout, {
    encoding: FileSystem.EncodingType.Base64,
  });

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(fileUri, {
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      dialogTitle: "Download / Share Attendance Excel",
      UTI: "com.microsoft.excel.xlsx",
    });
  }

  return fileUri;
}
