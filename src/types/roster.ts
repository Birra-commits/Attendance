export type AttendanceStatus = "Attended" | "Absent" | "Excused";

export type RosterStudent = {
  id: string;
  name: string;
  status?: AttendanceStatus;
};

export type SavedRoster = {
  id: string;
  title: string;
  fileName: string;
  sheetName: string;
  department?: string;
  classSection?: string;
  createdAt: string;
  students: RosterStudent[];
};

export const SAVED_ROSTERS_KEY = "@attendance_saved_rosters_v1";
