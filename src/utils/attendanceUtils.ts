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

export function getTodayEthiopian(): EthiopianDateParts {
  const now = new Date();
  const jd = Math.floor(now.getTime() / 86400000) + 2440587.5;
  const r = (jd - 1723856) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const year =
    4 * Math.floor((jd - 1723856) / 1461) +
    Math.floor(r / 365) -
    Math.floor(r / 1460);
  const monthIndex = Math.floor(n / 30);
  const day = Math.floor(n % 30) + 1;

  return {
    month: ETHIOPIAN_MONTHS[monthIndex] ?? "Tahsas",
    day: String(day).padStart(2, "0"),
    year: String(year),
  };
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
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
    defval: "",
  });

  const students: StudentRecord[] = rawRows.flatMap(
    (row, idx): StudentRecord[] => {
      const rawSn = row.SN ?? row.sn ?? idx + 1;
      const id = String(row.ID ?? row.id ?? row["Student ID"] ?? "").trim();
      const name = String(
        row.Name ?? row.name ?? row["Full Name"] ?? "",
      ).trim();

      if (!id && !name) return [];

      return [
        {
          sn: Number(rawSn) || idx + 1,
          id,
          name,
          status: "Absent" as AttendanceStatus,
          checkedInAt: null,
        },
      ];
    },
  );

  const sourceLabel = `${firstSheetName} ${file.name}`;
  const match = sourceLabel.match(/(?:section|class)\s*([A-F])/i);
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
