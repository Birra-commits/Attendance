export type RoomZone =
  | "Building-Front"
  | "Building-Back"
  | "IT Lab"
  | "Pharmacy Lab"
  | "Nursing Lab"
  | "Other";

export interface TeachingRoom {
  id: string;
  label: string;
  zone: RoomZone;
  side?: "Left Floor" | "Right Floor";
  floor?: number;
  roomNumber?: number;
  available: boolean;
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
}

export interface ActiveTestSession {
  sessionId: string;
  course: string;
  roomId: string;
  roomLabel: string;
  roomZone: RoomZone;
  isOpen: boolean;
  isLocked: boolean;
  questions: QuizQuestion[];
}

export const TEACHING_ROOMS: TeachingRoom[] = [
  // Building-Front (Left Floor & Right Floor)
  {
    id: "FRONT-LF23",
    label: "LF23",
    zone: "Building-Front",
    side: "Left Floor",
    floor: 2,
    roomNumber: 3,
    available: true,
  },
  {
    id: "FRONT-LF22",
    label: "LF22",
    zone: "Building-Front",
    side: "Left Floor",
    floor: 2,
    roomNumber: 2,
    available: true,
  },
  {
    id: "FRONT-LF21",
    label: "LF21",
    zone: "Building-Front",
    side: "Left Floor",
    floor: 2,
    roomNumber: 1,
    available: true,
  },
  {
    id: "FRONT-RF21",
    label: "RF21",
    zone: "Building-Front",
    side: "Right Floor",
    floor: 2,
    roomNumber: 1,
    available: true,
  },
  {
    id: "FRONT-RF22",
    label: "RF22",
    zone: "Building-Front",
    side: "Right Floor",
    floor: 2,
    roomNumber: 2,
    available: true,
  },
  {
    id: "FRONT-RF23",
    label: "RF23",
    zone: "Building-Front",
    side: "Right Floor",
    floor: 2,
    roomNumber: 3,
    available: true,
  },
  {
    id: "FRONT-LF13",
    label: "LF13",
    zone: "Building-Front",
    side: "Left Floor",
    floor: 1,
    roomNumber: 3,
    available: true,
  },
  {
    id: "FRONT-LF12",
    label: "LF12",
    zone: "Building-Front",
    side: "Left Floor",
    floor: 1,
    roomNumber: 2,
    available: true,
  },
  {
    id: "FRONT-LF11",
    label: "LF11",
    zone: "Building-Front",
    side: "Left Floor",
    floor: 1,
    roomNumber: 1,
    available: true,
  },
  {
    id: "FRONT-RF11",
    label: "RF11",
    zone: "Building-Front",
    side: "Right Floor",
    floor: 1,
    roomNumber: 1,
    available: true,
  },
  {
    id: "FRONT-RF12",
    label: "RF12",
    zone: "Building-Front",
    side: "Right Floor",
    floor: 1,
    roomNumber: 2,
    available: true,
  },
  {
    id: "FRONT-RF13",
    label: "RF13",
    zone: "Building-Front",
    side: "Right Floor",
    floor: 1,
    roomNumber: 3,
    available: true,
  },

  // Building-Back
  {
    id: "BACK-LF23",
    label: "LF23",
    zone: "Building-Back",
    side: "Left Floor",
    floor: 2,
    roomNumber: 3,
    available: true,
  },
  {
    id: "BACK-LF22",
    label: "LF22",
    zone: "Building-Back",
    side: "Left Floor",
    floor: 2,
    roomNumber: 2,
    available: true,
  },
  {
    id: "BACK-LF21",
    label: "LF21",
    zone: "Building-Back",
    side: "Left Floor",
    floor: 2,
    roomNumber: 1,
    available: true,
  },
  {
    id: "BACK-RF21",
    label: "RF21",
    zone: "Building-Back",
    side: "Right Floor",
    floor: 2,
    roomNumber: 1,
    available: true,
  },
  {
    id: "BACK-RF22",
    label: "RF22",
    zone: "Building-Back",
    side: "Right Floor",
    floor: 2,
    roomNumber: 2,
    available: true,
  },
  {
    id: "BACK-RF23",
    label: "RF23",
    zone: "Building-Back",
    side: "Right Floor",
    floor: 2,
    roomNumber: 3,
    available: true,
  },
  {
    id: "BACK-LF13",
    label: "LF13",
    zone: "Building-Back",
    side: "Left Floor",
    floor: 1,
    roomNumber: 3,
    available: true,
  },
  {
    id: "BACK-LF12",
    label: "LF12",
    zone: "Building-Back",
    side: "Left Floor",
    floor: 1,
    roomNumber: 2,
    available: true,
  },
  {
    id: "BACK-LF11",
    label: "LF11",
    zone: "Building-Back",
    side: "Left Floor",
    floor: 1,
    roomNumber: 1,
    available: true,
  },
  {
    id: "BACK-RF11",
    label: "RF11",
    zone: "Building-Back",
    side: "Right Floor",
    floor: 1,
    roomNumber: 1,
    available: true,
  },
  {
    id: "BACK-RF12",
    label: "RF12",
    zone: "Building-Back",
    side: "Right Floor",
    floor: 1,
    roomNumber: 2,
    available: true,
  },
  {
    id: "BACK-RF13",
    label: "RF13",
    zone: "Building-Back",
    side: "Right Floor",
    floor: 1,
    roomNumber: 3,
    available: true,
  },
  {
    id: "BACK-RF01",
    label: "RF01",
    zone: "Building-Back",
    side: "Right Floor",
    floor: 0,
    roomNumber: 1,
    available: true,
  },
  {
    id: "BACK-RF02",
    label: "RF02",
    zone: "Building-Back",
    side: "Right Floor",
    floor: 0,
    roomNumber: 2,
    available: true,
  },

  // Specialized Labs (2 IT, 2 Pharmacy, 2 Nursing, Other)
  { id: "IT-1", label: "IT-1", zone: "IT Lab", available: true },
  { id: "IT-2", label: "IT-2", zone: "IT Lab", available: true },
  { id: "PH-1", label: "PH-1", zone: "Pharmacy Lab", available: true },
  { id: "PH-2", label: "PH-2", zone: "Pharmacy Lab", available: true },
  { id: "NU-1", label: "NU-1", zone: "Nursing Lab", available: true },
  { id: "NU-2", label: "NU-2", zone: "Nursing Lab", available: true },
  { id: "Oth", label: "Oth", zone: "Other", available: true },
];
