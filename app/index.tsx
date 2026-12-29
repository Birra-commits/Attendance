import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  BarcodeScanningResult,
  CameraView,
  useCameraPermissions,
} from "expo-camera";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Modal,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import bridge from "react-native-http-bridge-refurbished";
import QRCode from "react-native-qrcode-svg";
import { SafeAreaView } from "react-native-safe-area-context";
import ExcelExportModal from "../src/components/ExcelExportModal";
import OnboardingScreens from "../src/components/OnboardingScreens";
import { StudentTestStatusCard } from "../src/components/StudentTestModal";
import TestsPanel, {
  MAX_TEACHER_TESTS,
  STORAGE_TESTS_KEY,
  TeacherTest,
} from "../src/components/TestsPanel";
import { SelectRoomScreen } from "../src/screens/SelectRoomScreen";
import { COLORS, sharedStyles } from "../src/theme/styles";
import { type RoomZone, type TeachingRoom } from "../src/types/roomTest";
import { SAVED_ROSTERS_KEY, SavedRoster } from "../src/types/roster";
import {
  AttendanceStatus,
  ClassSection,
  ETHIOPIAN_MONTHS,
  EthiopianMonth,
  formatEthiopianDate,
  getTodayEthiopian,
  pickAndParseRosterExcel,
} from "../src/utils/attendanceUtils";
import {
  AuditedStudent,
  CycleSessionData,
  MAX_CYCLE_SESSIONS,
  RosterCycleState,
  StaffProfile,
  analyzeSessionIntegrity,
  clampCycleLimit,
  exportSessionsToStyledExcel,
  findDuplicateStudent,
  normalizeId,
  normalizeName,
  normalizeRosterKey,
} from "../src/utils/cycleExportUtils";
import type { AvailableTestInfo } from "../src/utils/testTimer";

type ScreenName =
  | "dashboard"
  | "setup"
  | "room"
  | "qr"
  | "student"
  | "list"
  | "sessions"
  | "hotspot"
  | "tests";
type StatusFilter = "ALL" | AttendanceStatus;
type PopupTone = "info" | "success" | "warning" | "danger";

interface FancyPopupButton {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void | Promise<void>;
}

interface FancyPopupState {
  title: string;
  message: string;
  tone?: PopupTone;
  buttons?: FancyPopupButton[];
}

interface LastScanStatus {
  title: string;
  message: string;
  tone: PopupTone;
  sessionId: string;
  checkedAt: string;
}

interface StudentProfile {
  name: string;
  id: string;
}

interface StudentCheckInLogItem {
  id: string;
  sessionId: string;
  teacherName: string;
  department?: string;
  course: string;
  classSection: string;
  ethiopianDate: string;
  checkedInAt: string;
  studentName: string;
  studentId: string;
}

interface QrSessionPayload {
  sessionId: string;
  serverUrl?: string;
  teacherName?: string;
  department?: string;
  course: string;
  classSection: string;
  ethiopianDate: string;
  token: string;
  expiresAt: number;
}

interface ExtendedSession {
  id: string;
  rosterId?: string;
  cycleNumber?: number;
  department?: string;
  course: string;
  classSection: ClassSection;
  ethiopianDate: string;
  createdAtTime?: string;
  isOpen: boolean;
  isLocked?: boolean;
  students: AuditedStudent[];
  roomLabel?: string;
  roomZone?: RoomZone;
}

interface GroupedSessionPackage {
  groupKey: string;
  rosterId?: string;
  cycleNumber: number;
  cycleLimit: number;
  course: string;
  department?: string;
  classSection: ClassSection;
  latestSession: ExtendedSession;
  allSessions: ExtendedSession[];
}

interface HotspotRequestLog {
  id: string;
  time: string;
  studentName: string;
  studentId: string;
  outcome: string;
}

interface StudentActiveSession {
  sessionId: string;
  serverUrl?: string;
  studentId: string;
  studentName: string;
  course: string;
  ethiopianDate: string;
}

const STORAGE_SESSIONS_KEY = "@attendance_sessions_v1";
const STORAGE_STUDENT_PROFILE_KEY = "@student_profile_v1";
const STORAGE_STUDENT_LOG_KEY = "@student_checkin_log_v1";
const STORAGE_ONBOARDING_KEY = "@onboarding_completed_v1";
const STORAGE_CLASS_SECTIONS_KEY = "@attendance_class_sections_v1";
const STORAGE_STAFF_PROFILE_KEY = "@attendance_staff_profile_v1";
const STORAGE_CYCLE_STATES_KEY = "@attendance_cycle_states_v1";
const STORAGE_HOTSPOT_IP_KEY = "@attendance_hotspot_ip_v1";
const DEFAULT_CLASS_SECTIONS: string[] = ["A", "B", "C", "D", "E", "F"];
const QR_REFRESH_MS = 300_000; // 5 minutes
const HOTSPOT_SERVER_PORT = 8080;
const DEFAULT_HOTSPOT_IP = "192.168.43.1";

function createQrToken(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function getSessionTimestamp(session: ExtendedSession): number {
  const num = Number(session.id.replace("SES-", ""));
  return Number.isFinite(num) ? num : 0;
}

function formatCreatedTimeLabel(session: ExtendedSession): string {
  return session.createdAtTime?.trim() || "Recorded earlier";
}

function closePreviousSessions(list: ExtendedSession[]): ExtendedSession[] {
  return list.map((s) => (s.isOpen ? { ...s, isOpen: false } : s));
}

function reindexStudents(list: AuditedStudent[]): AuditedStudent[] {
  return list.map((st, idx) => ({ ...st, sn: idx + 1 }));
}

function deduplicateStudents(
  list: { id: string; name: string; status?: AttendanceStatus }[],
): AuditedStudent[] {
  const seen = new Set<string>();
  const out: AuditedStudent[] = [];
  for (const st of list) {
    const key = normalizeId(st.id) || normalizeName(st.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      sn: out.length + 1,
      id: st.id.trim(),
      name: st.name.trim(),
      status: st.status ?? "Absent",
      checkedInAt: null,
      source: "manual",
    });
  }
  return out;
}

function extractQueryParam(rawUrl: string | undefined, key: string): string {
  if (!rawUrl || !rawUrl.includes("?")) return "";
  const query = rawUrl.split("?")[1] || "";
  for (const pair of query.split("&")) {
    const [k, v] = pair.split("=");
    if (decodeURIComponent(k || "") === key) {
      return decodeURIComponent((v || "").replace(/\+/g, " ")).trim();
    }
  }
  return "";
}

function sameStudentRow(a: AuditedStudent, b: AuditedStudent): boolean {
  if (a.markedAt && b.markedAt) {
    return a.markedAt === b.markedAt && a.id === b.id && a.name === b.name;
  }
  return a.sn === b.sn && a.id === b.id && a.name === b.name;
}

function namesRoughlyMatch(a: string, b: string): boolean {
  const ta = normalizeName(a).split(/\s+/).filter(Boolean);
  const tb = normalizeName(b).split(/\s+/).filter(Boolean);
  if (!ta.length || !tb.length) return false;
  const [small, big] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  return small.every((t) => big.includes(t));
}
export default function Index() {
  const [screen, setScreen] = useState<ScreenName>("dashboard");
  const [selectedRoom, setSelectedRoom] = useState<TeachingRoom | null>(null);
  const [sessions, setSessions] = useState<ExtendedSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(false);
  const [onboardingChecked, setOnboardingChecked] = useState<boolean>(false);
  const [showExcelModal, setShowExcelModal] = useState(false);
  // Tests State (Max 10)
  const [tests, setTests] = useState<TeacherTest[]>([]);
  const [activeStudentSession, setActiveStudentSession] =
    useState<StudentActiveSession | null>(null);
  const [availableTest, setAvailableTest] = useState<AvailableTestInfo | null>(
    null,
  );
  const [showTakeTestModal, setShowTakeTestModal] = useState<boolean>(false);
  const [testAnswers, setTestAnswers] = useState<number[]>([]);
  const [submittingTest, setSubmittingTest] = useState<boolean>(false);

  // Hotspot HTTP Server State
  const [hotspotIp, setHotspotIp] = useState<string>(DEFAULT_HOTSPOT_IP);
  const [serverRunning, setServerRunning] = useState<boolean>(false);
  const [hotspotLogs, setHotspotLogs] = useState<HotspotRequestLog[]>([]);

  // Fancy Pop-Up State
  const [popup, setPopup] = useState<FancyPopupState | null>(null);
  const [lastScanStatus, setLastScanStatus] = useState<LastScanStatus | null>(
    null,
  );

  // Quick New Session Date Modal State
  const [showQuickDateModal, setShowQuickDateModal] = useState<boolean>(false);
  const [quickDept, setQuickDept] = useState<string>("");
  const [quickCourse, setQuickCourse] = useState<string>("");
  const [quickSection, setQuickSection] = useState<ClassSection>("D");
  const [quickRosterId, setQuickRosterId] = useState<string | undefined>(
    undefined,
  );
  const [quickCycleNum, setQuickCycleNum] = useState<number>(1);
  const [quickStudents, setQuickStudents] = useState<AuditedStudent[]>([]);
  const [quickMonth, setQuickMonth] = useState<EthiopianMonth>("Meskerem");
  const [quickDay, setQuickDay] = useState<string>("01");
  const [quickYear, setQuickYear] = useState<string>("2019");

  // Persisted Teacher & Department Head Profile
  const [staffProfile, setStaffProfile] = useState<StaffProfile>({
    teacherName: "",
    departmentHeadName: "",
  });
  const [staffSavedBanner, setStaffSavedBanner] = useState<boolean>(false);

  // Configurable Cycle Length (1..20) & Cycle State per Roster
  const [cycleLimitInput, setCycleLimitInput] = useState<string>("20");
  const [cycleStates, setCycleStates] = useState<
    Record<string, RosterCycleState>
  >({});
  const [cycleModalRoster, setCycleModalRoster] = useState<SavedRoster | null>(
    null,
  );
  const [isExportingCycle, setIsExportingCycle] = useState<boolean>(false);

  // Dynamic Class Sections
  const [classSections, setClassSections] = useState<string[]>(
    DEFAULT_CLASS_SECTIONS,
  );
  const [showAddClassModal, setShowAddClassModal] = useState<boolean>(false);
  const [newClassInput, setNewClassInput] = useState<string>("");

  // Session Setup State
  const [department, setDepartment] = useState<string>("");
  const [course, setCourse] = useState<string>(
    "CP 301 - Intro to Compounding.",
  );
  const [classSection, setClassSection] = useState<string>("D");
  const [selectedRosterId, setSelectedRosterId] = useState<string | null>(null);
  const [ethDateSeed, setEthDateSeed] = useState(() => getTodayEthiopian());
  const [ethMonth, setEthMonth] = useState<EthiopianMonth>(ethDateSeed.month);
  const [ethDay, setEthDay] = useState<string>(ethDateSeed.day);
  const [ethYear, setEthYear] = useState<string>(ethDateSeed.year);
  const [uploadedFileName, setUploadedFileName] = useState<string>("");
  const [uploadedStudents, setUploadedStudents] = useState<AuditedStudent[]>(
    [],
  );

  // Saved Rosters Modal State
  const [savedRosters, setSavedRosters] = useState<SavedRoster[]>([]);
  const [showRosterPrompt, setShowRosterPrompt] = useState<boolean>(false);
  const [showSavedRosterList, setShowSavedRosterList] =
    useState<boolean>(false);

  // Transfer / Manual Student Modal State
  const [showTransferModal, setShowTransferModal] = useState<boolean>(false);
  const [transferId, setTransferId] = useState<string>("");
  const [transferName, setTransferName] = useState<string>("");
  const [saveAddedToRoster, setSaveAddedToRoster] = useState<boolean>(true);

  // Student Check-In & Recovery Log State
  const [studentName, setStudentName] = useState<string>("");
  const [studentId, setStudentId] = useState<string>("");
  const [profileSaved, setProfileSaved] = useState<boolean>(false);
  const [scannerOpen, setScannerOpen] = useState<boolean>(false);
  const [scannedLock, setScannedLock] = useState<boolean>(false);
  const [scannedTeacherName, setScannedTeacherName] = useState<string>("");
  const [studentLogs, setStudentLogs] = useState<StudentCheckInLogItem[]>([]);
  const [logSearchQuery, setLogSearchQuery] = useState<string>("");
  const [permission, requestPermission] = useCameraPermissions();

  // Live List Filter & Date Search State
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [dateSearchQuery, setDateSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

  // 5-Minute Rotating QR Token State
  const [qrToken, setQrToken] = useState<string>(() => createQrToken());
  const [qrExpiresAt, setQrExpiresAt] = useState<number>(
    () => Date.now() + QR_REFRESH_MS,
  );
  const [secondsLeft, setSecondsLeft] = useState<number>(300);

  const openFancyPopup = useCallback((config: FancyPopupState) => {
    setPopup({
      tone: config.tone ?? "info",
      buttons: config.buttons ?? [{ text: "Got It", style: "default" }],
      ...config,
    });
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const onboarded = await AsyncStorage.getItem(STORAGE_ONBOARDING_KEY);
        setShowOnboarding(onboarded !== "true");
        setOnboardingChecked(true);

        const savedHotspotIp = await AsyncStorage.getItem(
          STORAGE_HOTSPOT_IP_KEY,
        );
        if (savedHotspotIp?.trim()) {
          setHotspotIp(savedHotspotIp.trim());
        }

        const savedSessions = await AsyncStorage.getItem(STORAGE_SESSIONS_KEY);
        if (savedSessions) {
          const parsed: ExtendedSession[] = JSON.parse(savedSessions);
          if (Array.isArray(parsed)) {
            setSessions(parsed);
            if (parsed.length > 0) setActiveSessionId(parsed[0].id);
          }
        }

        const testsRaw = await AsyncStorage.getItem(STORAGE_TESTS_KEY);
        if (testsRaw) {
          const parsedTests: TeacherTest[] = JSON.parse(testsRaw);
          if (Array.isArray(parsedTests)) {
            setTests(parsedTests);
          }
        }

        const savedProfile = await AsyncStorage.getItem(
          STORAGE_STUDENT_PROFILE_KEY,
        );
        if (savedProfile) {
          const profile: StudentProfile = JSON.parse(savedProfile);
          setStudentName(profile.name ?? "");
          setStudentId(profile.id ?? "");
          if (profile.name && profile.id) setProfileSaved(true);
        }

        const logsRaw = await AsyncStorage.getItem(STORAGE_STUDENT_LOG_KEY);
        if (logsRaw) {
          const parsedLogs: StudentCheckInLogItem[] = JSON.parse(logsRaw);
          if (Array.isArray(parsedLogs)) {
            setStudentLogs(parsedLogs);
          }
        }

        const staffRaw = await AsyncStorage.getItem(STORAGE_STAFF_PROFILE_KEY);
        if (staffRaw) {
          const parsedStaff: StaffProfile = JSON.parse(staffRaw);
          setStaffProfile({
            teacherName: parsedStaff.teacherName ?? "",
            departmentHeadName: parsedStaff.departmentHeadName ?? "",
          });
        }

        const cyclesRaw = await AsyncStorage.getItem(STORAGE_CYCLE_STATES_KEY);
        if (cyclesRaw) {
          const parsedCycles: Record<string, RosterCycleState> =
            JSON.parse(cyclesRaw);
          if (parsedCycles && typeof parsedCycles === "object") {
            setCycleStates(parsedCycles);
          }
        }

        const rostersRaw = await AsyncStorage.getItem(SAVED_ROSTERS_KEY);
        if (rostersRaw) {
          const parsedRosters: SavedRoster[] = JSON.parse(rostersRaw);
          if (Array.isArray(parsedRosters)) {
            setSavedRosters(parsedRosters);
          }
        }

        const sectionsRaw = await AsyncStorage.getItem(
          STORAGE_CLASS_SECTIONS_KEY,
        );
        if (sectionsRaw) {
          const parsedSections: string[] = JSON.parse(sectionsRaw);
          if (Array.isArray(parsedSections) && parsedSections.length > 0) {
            setClassSections(parsedSections);
          }
        }
      } catch (e) {
        console.warn("Storage load error", e);
        setOnboardingChecked(true);
      }
    })();
  }, []);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  const latestStateRef = useRef({
    sessions,
    activeSessionId,
    cycleStates,
    savedRosters,
    studentLogs,
    tests,
  });
  latestStateRef.current = {
    sessions,
    activeSessionId,
    cycleStates,
    savedRosters,
    studentLogs,
    tests,
  };

  // Serialize concurrent check-in writes to prevent race conditions
  const checkinQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const enqueueCheckIn = useCallback(
    <T,>(task: () => Promise<T>): Promise<T> => {
      const next = checkinQueueRef.current.then(task, task);
      checkinQueueRef.current = next.catch(() => undefined);
      return next;
    },
    [],
  );

  const persistSessions = useCallback(
    async (updated: ExtendedSession[]): Promise<void> => {
      setSessions(updated);
      latestStateRef.current.sessions = updated;
      await AsyncStorage.setItem(STORAGE_SESSIONS_KEY, JSON.stringify(updated));
    },
    [],
  );

  const persistTests = useCallback(
    async (updated: TeacherTest[]): Promise<void> => {
      setTests(updated);
      latestStateRef.current.tests = updated;
      await AsyncStorage.setItem(STORAGE_TESTS_KEY, JSON.stringify(updated));
    },
    [],
  );

  const persistSavedRosters = useCallback(
    async (nextList: SavedRoster[]): Promise<void> => {
      setSavedRosters(nextList);
      latestStateRef.current.savedRosters = nextList;
      await AsyncStorage.setItem(SAVED_ROSTERS_KEY, JSON.stringify(nextList));
    },
    [],
  );

  const persistCycleStates = useCallback(
    async (nextStates: Record<string, RosterCycleState>): Promise<void> => {
      setCycleStates(nextStates);
      latestStateRef.current.cycleStates = nextStates;
      await AsyncStorage.setItem(
        STORAGE_CYCLE_STATES_KEY,
        JSON.stringify(nextStates),
      );
    },
    [],
  );

  const recordHotspotLog = useCallback(
    (entry: Omit<HotspotRequestLog, "id" | "time">) => {
      const nowTime = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      setHotspotLogs((prev) => [
        {
          id: `HLOG-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          time: nowTime,
          ...entry,
        },
        ...prev.slice(0, 29),
      ]);
    },
    [],
  );

  const applyCheckInToSession = useCallback(
    async (params: {
      sessionId: string;
      studentId: string;
      studentName: string;
      teacherName?: string;
    }): Promise<{
      ok: boolean;
      code: number;
      title: string;
      message: string;
      tone: PopupTone;
      matchedName?: string;
      matchedId?: string;
      session?: ExtendedSession;
    }> => {
      return enqueueCheckIn(async () => {
        const currentSessions = latestStateRef.current.sessions;
        const targetSession =
          currentSessions.find((s) => s.id === params.sessionId) ?? null;

        if (!targetSession) {
          return {
            ok: false,
            code: 404,
            title: "Session Not Found",
            message: "No matching active session was found.",
            tone: "warning" as PopupTone,
          };
        }

        if (!targetSession.isOpen || targetSession.isLocked) {
          return {
            ok: false,
            code: 403,
            title: "Session Closed",
            message: "The teacher has closed or finalized this QR session.",
            tone: "warning" as PopupTone,
          };
        }

        const normalizedId = normalizeId(params.studentId);
        const normalizedName = normalizeName(params.studentName);

        const notOnList = {
          ok: false,
          code: 404,
          title: "You're Not on the List",
          message:
            "Your ID and name were not found on this class list. Ask your teacher to add you, then scan again.",
          tone: "warning" as PopupTone,
        };
        const mismatch = {
          ok: false,
          code: 422,
          title: "Your ID & Name Doesn't Match",
          message:
            "The ID and name you entered don't belong to the same student on this list. Check them and try again.",
          tone: "warning" as PopupTone,
        };

        let matchIndex = -1;

        if (normalizedId) {
          const idRow = targetSession.students.findIndex(
            (st) => normalizeId(st.id) === normalizedId,
          );
          if (idRow === -1) return notOnList;
          if (
            !normalizedName ||
            !namesRoughlyMatch(
              params.studentName,
              targetSession.students[idRow].name,
            )
          ) {
            return mismatch;
          }
          matchIndex = idRow;
        } else {
          const nameExists =
            normalizedName &&
            targetSession.students.some((st) =>
              namesRoughlyMatch(params.studentName, st.name),
            );
          return nameExists ? mismatch : notOnList;
        }

        const nowTime = new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });

        const matchedStudent = targetSession.students[matchIndex];
        if (matchedStudent.status === "Attended") {
          return {
            ok: true,
            code: 200,
            title: "Already Checked In",
            message: `You're already checked in for this session, ${matchedStudent.name}. You can open any active test below.`,
            tone: "info" as PopupTone,
            matchedName: matchedStudent.name,
            matchedId: matchedStudent.id,
            session: targetSession,
          };
        }

        const updatedStudents: AuditedStudent[] = targetSession.students.map(
          (st, idx) =>
            idx === matchIndex
              ? {
                  ...st,
                  status: "Attended" as AttendanceStatus,
                  checkedInAt: nowTime,
                  source: "qr",
                  markedAt: new Date().toISOString(),
                }
              : st,
        );

        const updatedSessions = currentSessions.map((s) =>
          s.id === targetSession.id ? { ...s, students: updatedStudents } : s,
        );
        await persistSessions(updatedSessions);

        return {
          ok: true,
          code: 200,
          title: "Attended Confirmed",
          message: `${matchedStudent.name} (${matchedStudent.id}) marked Attended via QR. If your teacher opened a test, Start Test is now available.`,
          tone: "success" as PopupTone,
          matchedName: matchedStudent.name,
          matchedId: matchedStudent.id,
          session: targetSession,
        };
      });
    },
    [enqueueCheckIn, persistSessions],
  );

  const resolveDefaultHotspotIp = useCallback(async (): Promise<string> => {
    const saved = (await AsyncStorage.getItem(STORAGE_HOTSPOT_IP_KEY))?.trim();
    if (saved) return saved;
    return DEFAULT_HOTSPOT_IP;
  }, []);

  const startHotspotHttpServer = useCallback(async () => {
    try {
      bridge.stop();
    } catch {}

    const resolvedIp =
      hotspotIp.trim() ||
      (await resolveDefaultHotspotIp()) ||
      DEFAULT_HOTSPOT_IP;
    setHotspotIp(resolvedIp);
    await AsyncStorage.setItem(STORAGE_HOTSPOT_IP_KEY, resolvedIp);

    try {
      bridge.start(
        HOTSPOT_SERVER_PORT,
        "hotspot-attendance",
        async (req: {
          type?: string;
          url?: string;
          postData?: unknown;
          postBody?: unknown;
          requestId?: string;
        }) => {
          const reqId = req.requestId;
          if (!reqId) return;

          const method = (req.type || "GET").toUpperCase();
          const rawUrl = req.url || "/";
          const path = rawUrl.split("?")[0];
          const requestedSessionId = extractQueryParam(rawUrl, "sessionId");

          const sendJson = (statusCode: number, payload: unknown) => {
            bridge.respond(
              reqId,
              statusCode,
              "application/json",
              JSON.stringify(payload),
            );
          };

          const {
            sessions: currentSessions,
            activeSessionId: currentActiveId,
            tests: currentTests,
          } = latestStateRef.current;
          const target = requestedSessionId
            ? (currentSessions.find((s) => s.id === requestedSessionId) ?? null)
            : (currentSessions.find((s) => s.id === currentActiveId) ?? null);

          if (method === "GET" && path === "/status") {
            sendJson(200, {
              ok: true,
              running: true,
              found: Boolean(target),
              sessionId: target?.id ?? null,
              isOpen: Boolean(target?.isOpen && !target?.isLocked),
            });
            return;
          }

          if (method === "GET" && path === "/attendance") {
            sendJson(200, {
              ok: true,
              sessionId: target?.id ?? null,
              students: target?.students ?? [],
            });
            return;
          }

          if (method === "GET" && path === "/test/available") {
            const studentId = normalizeId(
              extractQueryParam(rawUrl, "studentId"),
            );
            const ses = currentSessions.find(
              (s) => s.id === requestedSessionId,
            );
            const checkedIn = Boolean(
              ses?.students.some(
                (st) =>
                  normalizeId(st.id) === studentId && st.status === "Attended",
              ),
            );
            const openTest =
              currentTests.find(
                (t) =>
                  t.isOpen &&
                  (!t.sessionId ||
                    !requestedSessionId ||
                    t.sessionId === requestedSessionId),
              ) ?? null;
            const existing = openTest?.submissions.find(
              (sub) => normalizeId(sub.studentId) === studentId,
            );

            sendJson(200, {
              ok: true,
              checkedIn,
              test: openTest
                ? {
                    id: openTest.id,
                    title: openTest.title,
                    questionsCount: openTest.questionsCount,
                    resultsVisible: openTest.resultsVisible,
                    submitted: Boolean(existing),
                    score: openTest.resultsVisible
                      ? (existing?.score ?? null)
                      : null,
                    totalQuestions: openTest.resultsVisible
                      ? (existing?.totalQuestions ?? openTest.questionsCount)
                      : null,
                    questions: openTest.questions ?? [],
                  }
                : null,
            });
            return;
          }

          if (method === "GET" && path === "/test/results") {
            const testId = extractQueryParam(rawUrl, "testId");
            const foundTest = currentTests.find((t) => t.id === testId) ?? null;
            sendJson(200, {
              ok: Boolean(foundTest),
              test: foundTest,
            });
            return;
          }

          if (method === "POST" && path === "/checkin") {
            try {
              const incoming = req.postData ?? req.postBody;
              const rawBody =
                typeof incoming === "string"
                  ? incoming
                  : incoming && typeof incoming === "object"
                    ? JSON.stringify(incoming)
                    : "";
              const body = rawBody.trim() ? JSON.parse(rawBody) : {};
              const sid = String(body.sessionId ?? "").trim();
              const sId = String(body.studentId ?? "").trim();
              const sName = String(body.studentName ?? "").trim();

              if (!sid || (!sId && !sName)) {
                sendJson(400, {
                  ok: false,
                  title: "Missing Details",
                  message: "Session ID and Student ID or Name are required.",
                  tone: "warning",
                });
                return;
              }

              const outcome = await applyCheckInToSession({
                sessionId: sid,
                studentId: sId,
                studentName: sName,
                teacherName: body.teacherName,
              });

              recordHotspotLog({
                studentName: outcome.matchedName || sName || "Unknown",
                studentId: outcome.matchedId || sId || "-",
                outcome: outcome.title,
              });

              sendJson(outcome.code, {
                ok: outcome.ok,
                title: outcome.title,
                message: outcome.message,
                tone: outcome.tone,
                matchedName: outcome.matchedName,
                matchedId: outcome.matchedId,
              });
            } catch (err) {
              const reason =
                err instanceof Error ? err.message : "Invalid payload";
              sendJson(400, {
                ok: false,
                title: "Invalid Request",
                message: `Could not parse check-in payload (${reason}).`,
                tone: "danger",
              });
            }
            return;
          }

          if (method === "POST" && path === "/test/submit") {
            try {
              const incoming = req.postData ?? req.postBody;
              const rawBody =
                typeof incoming === "string"
                  ? incoming
                  : incoming && typeof incoming === "object"
                    ? JSON.stringify(incoming)
                    : "";
              const body = rawBody.trim() ? JSON.parse(rawBody) : {};
              const testId = String(body.testId ?? "").trim();
              const sid = String(body.sessionId ?? "").trim();
              const rawId = String(body.studentId ?? "").trim();
              const sId = normalizeId(rawId);
              const sName = String(body.studentName ?? "").trim();
              const answers: number[] = Array.isArray(body.answers)
                ? body.answers
                : [];

              const ses = currentSessions.find((s) => s.id === sid);
              const isCheckedIn = Boolean(
                ses?.students.some(
                  (st) =>
                    normalizeId(st.id) === sId && st.status === "Attended",
                ),
              );
              if (!isCheckedIn) {
                sendJson(403, {
                  ok: false,
                  title: "Check-In Required",
                  message:
                    "Check in to the attendance session first to start the test.",
                });
                return;
              }

              const idx = currentTests.findIndex((t) => t.id === testId);
              if (idx === -1 || !currentTests[idx].isOpen) {
                sendJson(403, {
                  ok: false,
                  title: "Test Closed",
                  message: "This test is closed or no longer available.",
                });
                return;
              }

              const targetTest = currentTests[idx];
              const existing = targetTest.submissions.find(
                (sub) => normalizeId(sub.studentId) === sId,
              );
              if (existing) {
                sendJson(200, {
                  ok: true,
                  resultsVisible: targetTest.resultsVisible,
                  score: targetTest.resultsVisible ? existing.score : null,
                  totalQuestions: targetTest.resultsVisible
                    ? existing.totalQuestions
                    : null,
                  message: targetTest.resultsVisible
                    ? `Submitted. Score: ${existing.score}/${existing.totalQuestions}`
                    : "Submitted. Waiting for teacher to enable results.",
                });
                return;
              }

              const authored = targetTest.questions ?? [];
              const totalQuestions =
                authored.length > 0
                  ? authored.length
                  : Math.max(1, targetTest.questionsCount);
              const score =
                authored.length > 0
                  ? authored.reduce(
                      (acc, q, i) =>
                        acc + (answers[i] === q.correctIndex ? 1 : 0),
                      0,
                    )
                  : Math.min(
                      totalQuestions,
                      answers.filter((a) => a === 1).length,
                    );

              const submittedAt = new Date().toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              });

              const nextTests = currentTests.map((t, i) =>
                i === idx
                  ? {
                      ...t,
                      submissions: [
                        ...t.submissions,
                        {
                          studentId: rawId,
                          studentName: sName || rawId,
                          submittedAt,
                          score,
                          totalQuestions,
                          answers,
                        },
                      ],
                    }
                  : t,
              );
              await persistTests(nextTests);

              recordHotspotLog({
                studentName: sName || rawId,
                studentId: rawId || "-",
                outcome: `Test submitted: ${targetTest.title}`,
              });

              sendJson(200, {
                ok: true,
                resultsVisible: targetTest.resultsVisible,
                score: targetTest.resultsVisible ? score : null,
                totalQuestions: targetTest.resultsVisible
                  ? totalQuestions
                  : null,
                message: targetTest.resultsVisible
                  ? `Test submitted! Your score: ${score}/${totalQuestions}.`
                  : "Test submitted! Your teacher has not enabled result viewing yet.",
              });
            } catch (err) {
              const reason =
                err instanceof Error ? err.message : "Invalid payload";
              sendJson(400, {
                ok: false,
                title: "Submission Failed",
                message: reason,
              });
            }
            return;
          }

          sendJson(404, { ok: false, message: "Not Found" });
        },
      );
      setServerRunning(true);
    } catch (err) {
      setServerRunning(false);
      const msg =
        err instanceof Error ? err.message : "Could not start hotspot server.";
      openFancyPopup({
        title: "Server Error",
        message: msg,
        tone: "danger",
      });
    }
  }, [
    applyCheckInToSession,
    hotspotIp,
    openFancyPopup,
    persistTests,
    recordHotspotLog,
    resolveDefaultHotspotIp,
  ]);

  const stopHotspotHttpServer = useCallback(() => {
    try {
      bridge.stop();
    } catch {}
    setServerRunning(false);
  }, []);

  useEffect(() => {
    return () => {
      stopHotspotHttpServer();
    };
  }, [stopHotspotHttpServer]);

  const handleSaveHotspotIp = async () => {
    const cleaned = hotspotIp.trim() || DEFAULT_HOTSPOT_IP;
    setHotspotIp(cleaned);
    await AsyncStorage.setItem(STORAGE_HOTSPOT_IP_KEY, cleaned);
    openFancyPopup({
      title: "Hotspot IP Saved",
      message: `QR codes will use http://${cleaned}:${HOTSPOT_SERVER_PORT} when server is active.`,
      tone: "success",
    });
  };

  // Teacher Test Actions
  const handleCreateTest = useCallback(
    async (params: {
      title: string;
      course: string;
      classSection: string;
      questionsCount: number;
      sessionId?: string;
    }) => {
      const current = latestStateRef.current.tests;
      if (current.length >= MAX_TEACHER_TESTS) {
        openFancyPopup({
          title: "Test Limit Reached",
          message: `You can create at most ${MAX_TEACHER_TESTS} tests.`,
          tone: "warning",
        });
        return;
      }

      const dateLabel = formatEthiopianDate({
        month: ethMonth,
        day: ethDay,
        year: ethYear,
      });

      const newTest: TeacherTest = {
        id: `TST-${Date.now()}`,
        sessionId: params.sessionId,
        title: params.title,
        course: params.course,
        classSection: params.classSection,
        ethiopianDate: dateLabel,
        isOpen: true,
        resultsVisible: false,
        questionsCount: params.questionsCount,
        submissions: [],
      };

      await persistTests([newTest, ...current]);
      if (!serverRunning) {
        await startHotspotHttpServer();
      }
      openFancyPopup({
        title: "Test Created",
        message: `"${newTest.title}" is live for checked-in students on the same Wi-Fi/hotspot.`,
        tone: "success",
      });
    },
    [
      ethDay,
      ethMonth,
      ethYear,
      openFancyPopup,
      persistTests,
      serverRunning,
      startHotspotHttpServer,
    ],
  );

  const handleToggleTestOpen = useCallback(
    async (testId: string) => {
      const next = latestStateRef.current.tests.map((t) =>
        t.id === testId ? { ...t, isOpen: !t.isOpen } : t,
      );
      await persistTests(next);
    },
    [persistTests],
  );

  const handleToggleTestResultsVisible = useCallback(
    async (testId: string) => {
      const next = latestStateRef.current.tests.map((t) =>
        t.id === testId ? { ...t, resultsVisible: !t.resultsVisible } : t,
      );
      await persistTests(next);
    },
    [persistTests],
  );

  const handleDeleteTest = useCallback(
    async (testId: string) => {
      const next = latestStateRef.current.tests.filter((t) => t.id !== testId);
      await persistTests(next);
    },
    [persistTests],
  );

  const cleanHostIp = hotspotIp.trim() || DEFAULT_HOTSPOT_IP;
  const hotspotServerUrl = serverRunning
    ? `http://${cleanHostIp}:${HOTSPOT_SERVER_PORT}`
    : undefined;

  const handleRefreshTestsProgress = useCallback(async () => {
    const raw = await AsyncStorage.getItem(STORAGE_TESTS_KEY);
    if (raw) {
      const parsed: TeacherTest[] = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        await persistTests(parsed);
      }
    }
    if (hotspotServerUrl && latestStateRef.current.tests.length > 0) {
      const refreshed = await Promise.all(
        latestStateRef.current.tests.map(async (t) => {
          try {
            const res = await fetch(
              `${hotspotServerUrl}/test/results?testId=${encodeURIComponent(t.id)}`,
            );
            const data = await res.json().catch(() => null);
            return res.ok && data?.test ? (data.test as TeacherTest) : t;
          } catch {
            return t;
          }
        }),
      );
      await persistTests(refreshed);
    }
  }, [hotspotServerUrl, persistTests]);

  const fetchAvailableTestForStudent = useCallback(
    async (ctx: StudentActiveSession) => {
      if (!ctx.serverUrl) return;
      try {
        const baseUrl = ctx.serverUrl.replace(/\/+$/, "");
        const res = await fetch(
          `${baseUrl}/test/available?sessionId=${encodeURIComponent(ctx.sessionId)}&studentId=${encodeURIComponent(ctx.studentId)}`,
        );
        const data = await res.json().catch(() => null);
        if (res.ok && data?.checkedIn && data.test) {
          setAvailableTest(data.test as AvailableTestInfo);
          setTestAnswers(Array(data.test.questionsCount || 5).fill(0));
        } else {
          setAvailableTest(null);
        }
      } catch {
        setAvailableTest(null);
      }
    },
    [],
  );

  const handleSubmitStudentTest = async () => {
    if (!activeStudentSession?.serverUrl || !availableTest || submittingTest) {
      return;
    }
    setSubmittingTest(true);
    try {
      const baseUrl = activeStudentSession.serverUrl.replace(/\/+$/, "");
      const res = await fetch(`${baseUrl}/test/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          testId: availableTest.id,
          sessionId: activeStudentSession.sessionId,
          studentId: activeStudentSession.studentId,
          studentName: activeStudentSession.studentName,
          answers: testAnswers,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setShowTakeTestModal(false);
      if (res.ok && data.ok) {
        setAvailableTest({
          ...availableTest,
          submitted: true,
          resultsVisible: Boolean(data.resultsVisible),
          score: data.resultsVisible ? (data.score ?? null) : null,
          totalQuestions: data.resultsVisible
            ? (data.totalQuestions ?? availableTest.questionsCount)
            : null,
        });
        openFancyPopup({
          title: "Test Submitted",
          message:
            data.message ||
            "Your test was submitted. Check back after your teacher enables results.",
          tone: "success",
        });
      } else {
        openFancyPopup({
          title: data.title || "Could Not Submit",
          message: data.message || "Check your Wi-Fi connection and try again.",
          tone: "warning",
        });
      }
    } finally {
      setSubmittingTest(false);
    }
  };

  // Ordered oldest-to-newest so Prev Session = older and Next Session = newer
  const orderedCycleSessions = useMemo(() => {
    if (!activeSession) return [];
    const group = activeSession.rosterId
      ? sessions.filter(
          (s) =>
            s.rosterId === activeSession.rosterId &&
            (s.cycleNumber ?? 1) === (activeSession.cycleNumber ?? 1),
        )
      : sessions.filter(
          (s) =>
            s.course.trim().toLowerCase() ===
              activeSession.course.trim().toLowerCase() &&
            String(s.classSection) === String(activeSession.classSection),
        );

    return [...group].sort(
      (a, b) => getSessionTimestamp(a) - getSessionTimestamp(b),
    );
  }, [activeSession, sessions]);

  const activeSessionIndex = useMemo(() => {
    if (!activeSession) return -1;
    return orderedCycleSessions.findIndex((s) => s.id === activeSession.id);
  }, [activeSession, orderedCycleSessions]);

  const activeCycleTarget = useMemo(() => {
    if (!activeSession) return clampCycleLimit(cycleLimitInput);
    if (
      activeSession.rosterId &&
      cycleStates[activeSession.rosterId]?.cycleLimit
    ) {
      return clampCycleLimit(cycleStates[activeSession.rosterId].cycleLimit);
    }
    return clampCycleLimit(cycleLimitInput);
  }, [activeSession, cycleStates, cycleLimitInput]);

  const previousSession =
    activeCycleTarget > 1 && activeSessionIndex > 0
      ? orderedCycleSessions[activeSessionIndex - 1]
      : null;

  const nextSession =
    activeCycleTarget > 1 &&
    activeSessionIndex >= 0 &&
    activeSessionIndex < orderedCycleSessions.length - 1
      ? orderedCycleSessions[activeSessionIndex + 1]
      : null;

  const canCreateNextSession =
    activeCycleTarget > 1 && orderedCycleSessions.length < activeCycleTarget;

  const sessionDateListText = useMemo(() => {
    if (orderedCycleSessions.length === 0) return "";
    return orderedCycleSessions.map((s) => s.ethiopianDate).join(" • ");
  }, [orderedCycleSessions]);

  const groupedSessionPackages = useMemo<GroupedSessionPackage[]>(() => {
    const map = new Map<string, ExtendedSession[]>();
    for (const s of sessions) {
      const cycleNum = s.cycleNumber ?? 1;
      const key = s.rosterId
        ? `ROSTER:${s.rosterId}:C${cycleNum}`
        : `COURSE:${s.course.trim().toLowerCase()}:SEC:${String(s.classSection).toUpperCase()}:C${cycleNum}`;
      const existing = map.get(key) ?? [];
      existing.push(s);
      map.set(key, existing);
    }

    const packages: GroupedSessionPackage[] = [];
    map.forEach((groupSessions, groupKey) => {
      const sortedDesc = [...groupSessions].sort(
        (a, b) => getSessionTimestamp(b) - getSessionTimestamp(a),
      );
      const latest = sortedDesc[0];
      const limit = latest.rosterId
        ? clampCycleLimit(
            cycleStates[latest.rosterId]?.cycleLimit ?? cycleLimitInput,
          )
        : clampCycleLimit(cycleLimitInput);
      packages.push({
        groupKey,
        rosterId: latest.rosterId,
        cycleNumber: latest.cycleNumber ?? 1,
        cycleLimit: limit,
        course: latest.course,
        department: latest.department,
        classSection: latest.classSection,
        latestSession: latest,
        allSessions: sortedDesc,
      });
    });

    return packages.sort(
      (a, b) =>
        getSessionTimestamp(b.latestSession) -
        getSessionTimestamp(a.latestSession),
    );
  }, [sessions, cycleStates, cycleLimitInput]);

  useEffect(() => {
    if (screen !== "qr" || !activeSession?.isOpen) return;

    let currentExpiry = Date.now() + QR_REFRESH_MS;
    setQrToken(createQrToken());
    setQrExpiresAt(currentExpiry);
    setSecondsLeft(300);

    const refreshInterval = setInterval(() => {
      currentExpiry = Date.now() + QR_REFRESH_MS;
      setQrToken(createQrToken());
      setQrExpiresAt(currentExpiry);
      setSecondsLeft(300);
    }, QR_REFRESH_MS);

    const countdownInterval = setInterval(() => {
      const remaining = Math.max(
        0,
        Math.ceil((currentExpiry - Date.now()) / 1000),
      );
      setSecondsLeft(remaining);
    }, 1000);

    return () => {
      clearInterval(refreshInterval);
      clearInterval(countdownInterval);
    };
  }, [screen, activeSession?.id, activeSession?.isOpen]);

  const appendStudentCheckInLog = useCallback(
    async (params: {
      session: ExtendedSession;
      checkedInAt: string;
      resolvedName: string;
      resolvedId: string;
      qrTeacherName?: string;
    }): Promise<void> => {
      const entry: StudentCheckInLogItem = {
        id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sessionId: params.session.id,
        teacherName:
          params.qrTeacherName?.trim() ||
          staffProfile.teacherName.trim() ||
          "Unlisted Teacher",
        department: params.session.department,
        course: params.session.course,
        classSection: String(params.session.classSection),
        ethiopianDate: params.session.ethiopianDate,
        checkedInAt: params.checkedInAt,
        studentName: params.resolvedName,
        studentId: params.resolvedId,
      };

      const nextLogs = [entry, ...latestStateRef.current.studentLogs];
      latestStateRef.current.studentLogs = nextLogs;
      setStudentLogs(nextLogs);
      await AsyncStorage.setItem(
        STORAGE_STUDENT_LOG_KEY,
        JSON.stringify(nextLogs),
      );
    },
    [staffProfile.teacherName],
  );

  const handleSaveStaffProfile = async () => {
    const cleaned: StaffProfile = {
      teacherName: staffProfile.teacherName.trim(),
      departmentHeadName: staffProfile.departmentHeadName.trim(),
    };
    setStaffProfile(cleaned);
    await AsyncStorage.setItem(
      STORAGE_STAFF_PROFILE_KEY,
      JSON.stringify(cleaned),
    );
    setStaffSavedBanner(true);
    setTimeout(() => setStaffSavedBanner(false), 2000);
  };

  const getRosterCycleSessions = (rosterId: string): ExtendedSession[] => {
    const currentCycles = latestStateRef.current.cycleStates;
    const currentSessions = latestStateRef.current.sessions;
    const cycleNum = currentCycles[rosterId]?.cycleNumber ?? 1;
    return currentSessions.filter(
      (s) => s.rosterId === rosterId && (s.cycleNumber ?? 1) === cycleNum,
    );
  };

  const getRosterCycleInfo = (rosterId: string) => {
    const currentCycles = latestStateRef.current.cycleStates;
    const state: RosterCycleState = currentCycles[rosterId] ?? {
      rosterId,
      cycleLimit: MAX_CYCLE_SESSIONS,
      cycleNumber: 1,
      isExported: false,
    };
    const cycleLimit = clampCycleLimit(state.cycleLimit);
    const activeCycleSessions = getRosterCycleSessions(rosterId);
    return {
      cycleLimit,
      cycleNumber: state.cycleNumber,
      isExported: state.isExported,
      count: activeCycleSessions.length,
      isFull: activeCycleSessions.length >= cycleLimit,
      sessions: activeCycleSessions,
    };
  };

  const handleDeletePackage = (pkg: GroupedSessionPackage) => {
    openFancyPopup({
      title: "Delete Session List",
      message: `Remove ${pkg.allSessions.length} session(s) for "${pkg.course}" (Class ${pkg.classSection})?`,
      tone: "danger",
      buttons: [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            const idsToRemove = new Set(pkg.allSessions.map((s) => s.id));
            const currentSessions = latestStateRef.current.sessions;
            const remaining = currentSessions.filter(
              (s) => !idsToRemove.has(s.id),
            );
            await persistSessions(remaining);
            if (activeSessionId && idsToRemove.has(activeSessionId)) {
              setActiveSessionId(remaining[0]?.id ?? null);
            }
            if (!pkg.rosterId && !selectedRosterId) {
              setUploadedStudents([]);
              setUploadedFileName("");
            }
          },
        },
      ],
    });
  };

  const handleClearSetupStudentDraft = () => {
    openFancyPopup({
      title: "Clear Student List",
      message:
        "Clear the currently selected/added students from Session Setup?",
      tone: "warning",
      buttons: [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear",
          style: "destructive",
          onPress: () => {
            setSelectedRosterId(null);
            setUploadedFileName("");
            setUploadedStudents([]);
          },
        },
      ],
    });
  };

  const handleRemoveUploadedStudent = (student: AuditedStudent) => {
    const nextList = reindexStudents(
      uploadedStudents.filter((st) => !sameStudentRow(st, student)),
    );
    setUploadedStudents(nextList);

    if (nextList.length === 0 && !selectedRosterId) {
      setUploadedFileName("");
    }

    if (selectedRosterId) {
      const targetRoster = latestStateRef.current.savedRosters.find(
        (r) => r.id === selectedRosterId,
      );
      if (targetRoster) {
        const updatedRoster: SavedRoster = {
          ...targetRoster,
          students: nextList.map((st) => ({
            id: st.id,
            name: st.name,
            status: "Absent",
          })),
        };
        const updatedRosters = latestStateRef.current.savedRosters.map((r) =>
          r.id === selectedRosterId ? updatedRoster : r,
        );
        void persistSavedRosters(updatedRosters);
      }
    }
  };

  const handleRemoveSessionStudent = async (student: AuditedStudent) => {
    if (!activeSession) return;
    if (activeSession.isLocked) {
      openFancyPopup({
        title: "Session Locked",
        message: "This exported cycle session is locked and cannot be edited.",
        tone: "warning",
      });
      return;
    }

    const updatedStudents = reindexStudents(
      activeSession.students.filter((st) => !sameStudentRow(st, student)),
    );

    const updatedSessions = latestStateRef.current.sessions.map((s) =>
      s.id === activeSession.id ? { ...s, students: updatedStudents } : s,
    );
    await persistSessions(updatedSessions);

    if (activeSession.rosterId) {
      const targetRoster = latestStateRef.current.savedRosters.find(
        (r) => r.id === activeSession.rosterId,
      );
      if (targetRoster) {
        const updatedRoster: SavedRoster = {
          ...targetRoster,
          students: updatedStudents.map((st) => ({
            id: st.id,
            name: st.name,
            status: "Absent",
          })),
        };
        const updatedRosters = latestStateRef.current.savedRosters.map((r) =>
          r.id === activeSession.rosterId ? updatedRoster : r,
        );
        await persistSavedRosters(updatedRosters);
      }
    }
  };

  const syncTodayEthiopianDate = () => {
    const today = getTodayEthiopian();
    setEthDateSeed(today);
    setEthMonth(today.month);
    setEthDay(today.day);
    setEthYear(today.year);
  };

  const openSessionSetup = (presetSection?: string) => {
    syncTodayEthiopianDate();
    if (presetSection) {
      setClassSection(presetSection);
    }
    setScreen("setup");
  };

  const openQuickNewSessionModal = () => {
    if (!activeSession) return;
    if (!canCreateNextSession) {
      openFancyPopup({
        title: "Single Session Limit",
        message:
          "Cycle Sessions Target is 1, so only one session exists for this cycle.",
        tone: "warning",
      });
      return;
    }

    const today = getTodayEthiopian();
    setQuickDept(activeSession.department?.trim() || "Not Specified");
    setQuickCourse(activeSession.course);
    setQuickSection(activeSession.classSection);
    setQuickRosterId(activeSession.rosterId);
    setQuickCycleNum(activeSession.cycleNumber ?? 1);

    const matchedRoster = activeSession.rosterId
      ? savedRosters.find((r) => r.id === activeSession.rosterId)
      : undefined;

    if (matchedRoster) {
      setQuickStudents(deduplicateStudents(matchedRoster.students));
    } else {
      setQuickStudents(
        deduplicateStudents(
          activeSession.students.map((st) => ({
            id: st.id,
            name: st.name,
            status: "Absent",
          })),
        ),
      );
    }

    setQuickMonth(today.month);
    setQuickDay(today.day);
    setQuickYear(today.year);
    setShowQuickDateModal(true);
  };

  const handleConfirmQuickNewSession = async () => {
    const parsedDay = Number(quickDay.trim());
    const parsedYear = Number(quickYear.trim());
    if (
      !quickMonth ||
      !Number.isInteger(parsedDay) ||
      parsedDay < 1 ||
      parsedDay > 30 ||
      !Number.isInteger(parsedYear) ||
      parsedYear < 1900
    ) {
      openFancyPopup({
        title: "Invalid Date",
        message:
          "Select an Ethiopian month and enter a valid Day (1–30) and Year (E.C.).",
        tone: "warning",
      });
      return;
    }

    if (quickStudents.length === 0) {
      openFancyPopup({
        title: "No Students",
        message: "This session list has no students to start a new session.",
        tone: "warning",
      });
      return;
    }

    const ethiopianDate = formatEthiopianDate({
      month: quickMonth,
      day: String(parsedDay),
      year: String(parsedYear),
    });

    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    const newSession: ExtendedSession = {
      id: `SES-${Date.now()}`,
      rosterId: quickRosterId,
      cycleNumber: quickCycleNum,
      department: quickDept === "Not Specified" ? undefined : quickDept,
      roomLabel: activeSession?.roomLabel,
      roomZone: activeSession?.roomZone,
      course: quickCourse,
      classSection: quickSection,
      ethiopianDate,
      createdAtTime: nowTime,
      isOpen: true,
      isLocked: false,
      students: deduplicateStudents(quickStudents),
    };

    const currentSessions = latestStateRef.current.sessions;
    const updated = [newSession, ...closePreviousSessions(currentSessions)];
    await persistSessions(updated);
    setActiveSessionId(newSession.id);
    setShowQuickDateModal(false);
    setQrToken(createQrToken());
    setQrExpiresAt(Date.now() + QR_REFRESH_MS);
    setSecondsLeft(300);
    setScreen("qr");
  };

  const handleAddClassSection = async () => {
    const cleaned = newClassInput.trim().toUpperCase();
    if (!cleaned) {
      openFancyPopup({
        title: "Missing Section",
        message: "Enter a section label like G or H.",
        tone: "warning",
      });
      return;
    }

    if (!classSections.includes(cleaned)) {
      const nextSections = [...classSections, cleaned];
      setClassSections(nextSections);
      await AsyncStorage.setItem(
        STORAGE_CLASS_SECTIONS_KEY,
        JSON.stringify(nextSections),
      );
    }

    setClassSection(cleaned);
    setNewClassInput("");
    setShowAddClassModal(false);
  };

  const applySavedRoster = async (roster: SavedRoster) => {
    const chosenLimit = clampCycleLimit(cycleLimitInput);
    const existingState = latestStateRef.current.cycleStates[roster.id];
    const effectiveLimit = existingState
      ? clampCycleLimit(existingState.cycleLimit)
      : chosenLimit;

    setCycleLimitInput(String(effectiveLimit));

    const updatedStates: Record<string, RosterCycleState> = {
      ...latestStateRef.current.cycleStates,
      [roster.id]: {
        rosterId: roster.id,
        cycleLimit: effectiveLimit,
        cycleNumber: existingState?.cycleNumber ?? 1,
        isExported: existingState?.isExported ?? false,
        lastExportedAt: existingState?.lastExportedAt,
      },
    };
    await persistCycleStates(updatedStates);

    const cycleInfo = getRosterCycleInfo(roster.id);

    if (cycleInfo.isFull) {
      setCycleModalRoster(roster);
      setShowSavedRosterList(false);
      setShowRosterPrompt(false);
      return;
    }

    const normalizedStudents = deduplicateStudents(roster.students);
    setSelectedRosterId(roster.id);
    setUploadedFileName(roster.fileName);
    setUploadedStudents(normalizedStudents);
    if (roster.department && !department.trim()) {
      setDepartment(roster.department);
    }
    if (roster.classSection) {
      const sec = String(roster.classSection).toUpperCase();
      if (!classSections.includes(sec)) {
        const nextSections = [...classSections, sec];
        setClassSections(nextSections);
        void AsyncStorage.setItem(
          STORAGE_CLASS_SECTIONS_KEY,
          JSON.stringify(nextSections),
        );
      }
      setClassSection(sec);
    }
    setShowSavedRosterList(false);
    setShowRosterPrompt(false);
  };

  const handleUploadNewRoster = async () => {
    setShowRosterPrompt(false);
    try {
      const parsed = await pickAndParseRosterExcel();
      if (!parsed) return;

      const cleanUniqueStudents = deduplicateStudents(parsed.students);
      if (cleanUniqueStudents.length === 0) {
        openFancyPopup({
          title: "Empty File",
          message:
            "No valid student rows with ID and Name were found after skipping blank rows/columns.",
          tone: "warning",
        });
        return;
      }

      const detectedSec = parsed.detectedClass
        ? String(parsed.detectedClass).toUpperCase()
        : classSection;

      if (parsed.detectedClass && !classSections.includes(detectedSec)) {
        const nextSections = [...classSections, detectedSec];
        setClassSections(nextSections);
        await AsyncStorage.setItem(
          STORAGE_CLASS_SECTIONS_KEY,
          JSON.stringify(nextSections),
        );
      }

      const incomingKey = normalizeRosterKey(parsed.fileName);
      const existingMatch = savedRosters.find(
        (r) =>
          normalizeRosterKey(r.title || r.fileName) === incomingKey &&
          String(r.classSection || "").toUpperCase() === detectedSec,
      );

      if (existingMatch) {
        const updatedRoster: SavedRoster = {
          ...existingMatch,
          fileName: parsed.fileName,
          sheetName: parsed.sheetName,
          students: cleanUniqueStudents.map((s) => ({
            id: s.id,
            name: s.name,
            status: "Absent",
          })),
        };
        const nextList = savedRosters.map((r) =>
          r.id === existingMatch.id ? updatedRoster : r,
        );
        await persistSavedRosters(nextList);
        await applySavedRoster(updatedRoster);
        openFancyPopup({
          title: "Existing Roster Loaded",
          message: `Matched "${updatedRoster.title}" (${cleanUniqueStudents.length} unique students) and kept its existing cycle progress.`,
          tone: "success",
        });
        return;
      }

      const limitForRoster = clampCycleLimit(cycleLimitInput);
      setCycleLimitInput(String(limitForRoster));

      const newRoster: SavedRoster = {
        id: `ROSTER-${Date.now()}`,
        title: parsed.fileName.replace(/\.(xlsx|xls|csv)$/i, ""),
        fileName: parsed.fileName,
        sheetName: parsed.sheetName,
        department: department.trim() || undefined,
        classSection: detectedSec,
        createdAt: new Date().toISOString(),
        students: cleanUniqueStudents.map((s) => ({
          id: s.id,
          name: s.name,
          status: "Absent",
        })),
      };

      const nextList = [newRoster, ...savedRosters];
      await persistSavedRosters(nextList);
      await persistCycleStates({
        ...latestStateRef.current.cycleStates,
        [newRoster.id]: {
          rosterId: newRoster.id,
          cycleLimit: limitForRoster,
          cycleNumber: 1,
          isExported: false,
        },
      });

      setSelectedRosterId(newRoster.id);
      setUploadedFileName(newRoster.fileName);
      setUploadedStudents(cleanUniqueStudents);
      setClassSection(detectedSec);

      openFancyPopup({
        title: "Roster Saved",
        message: `Saved "${newRoster.title}" (${cleanUniqueStudents.length} students) with a ${limitForRoster}-session cycle limit.`,
        tone: "success",
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not read Excel file.";
      openFancyPopup({
        title: "Upload Failed",
        message,
        tone: "danger",
      });
    }
  };

  const handleDeleteSavedRoster = async (rosterId: string) => {
    const filteredRosters = latestStateRef.current.savedRosters.filter(
      (r) => r.id !== rosterId,
    );
    await persistSavedRosters(filteredRosters);

    const nextCycles = { ...latestStateRef.current.cycleStates };
    delete nextCycles[rosterId];
    await persistCycleStates(nextCycles);

    const currentSessions = latestStateRef.current.sessions;
    const remainingSessions = currentSessions.filter(
      (s) => s.rosterId !== rosterId,
    );
    if (remainingSessions.length !== currentSessions.length) {
      await persistSessions(remainingSessions);
      if (
        activeSessionId &&
        !remainingSessions.some((s) => s.id === activeSessionId)
      ) {
        setActiveSessionId(remainingSessions[0]?.id ?? null);
      }
    }
    if (selectedRosterId === rosterId) {
      setSelectedRosterId(null);
      setUploadedFileName("");
      setUploadedStudents([]);
    }
  };

  const handleExportCycleReport = async (roster: SavedRoster) => {
    const cycleSessions = getRosterCycleSessions(roster.id);
    const mappedSessions: CycleSessionData[] = cycleSessions.map((s) => ({
      ...s,
      roomLabel: s.roomLabel,
    }));
    if (cycleSessions.length === 0) {
      openFancyPopup({
        title: "No Sessions",
        message: "There are no sessions to export for this cycle.",
        tone: "warning",
      });
      return;
    }

    setIsExportingCycle(true);
    try {
      const shared = await exportSessionsToStyledExcel({
        sessions: cycleSessions as CycleSessionData[],
        rosterStudents: roster.students,
        course: course.trim() || cycleSessions[0].course,
        classSection: roster.classSection || classSection,
        room:
          activeSession?.roomLabel ||
          selectedRoom?.label ||
          roster.department ||
          cycleSessions[0].department,
        staffProfile,
      });

      if (shared) {
        const currentState = latestStateRef.current.cycleStates[roster.id] ?? {
          rosterId: roster.id,
          cycleLimit: clampCycleLimit(cycleLimitInput),
          cycleNumber: 1,
          isExported: false,
        };
        const updatedStates = {
          ...latestStateRef.current.cycleStates,
          [roster.id]: {
            ...currentState,
            isExported: true,
            lastExportedAt: new Date().toISOString(),
          },
        };
        await persistCycleStates(updatedStates);

        const lockedIds = new Set(cycleSessions.map((s) => s.id));
        const updatedSessions = latestStateRef.current.sessions.map((s) =>
          lockedIds.has(s.id) ? { ...s, isLocked: true, isOpen: false } : s,
        );
        await persistSessions(updatedSessions);

        openFancyPopup({
          title: "Report Exported",
          message:
            "Export succeeded. You can now clean these cycle sessions and start the next cycle.",
          tone: "success",
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not export Excel report.";
      openFancyPopup({
        title: "Export Failed",
        message: msg,
        tone: "danger",
      });
    } finally {
      setIsExportingCycle(false);
    }
  };

  const handleCleanExportedCycle = (roster: SavedRoster) => {
    const info = getRosterCycleInfo(roster.id);
    if (!info.isExported) {
      openFancyPopup({
        title: "Export Required First",
        message:
          "Please download/share the Excel report before cleaning this cycle.",
        tone: "warning",
      });
      return;
    }

    openFancyPopup({
      title: "Clean Sessions & Start Next Cycle",
      message: `This will clear the ${info.count} exported sessions for "${roster.title}" and start Cycle ${info.cycleNumber + 1}. Your student list stays saved.`,
      tone: "danger",
      buttons: [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clean Now",
          style: "destructive",
          onPress: async () => {
            const idsToRemove = new Set(info.sessions.map((s) => s.id));
            const remaining = latestStateRef.current.sessions.filter(
              (s) => !idsToRemove.has(s.id),
            );
            await persistSessions(remaining);

            if (activeSessionId && idsToRemove.has(activeSessionId)) {
              setActiveSessionId(remaining[0]?.id ?? null);
            }

            const nextLimit = clampCycleLimit(cycleLimitInput);
            const nextCycleNum = info.cycleNumber + 1;
            await persistCycleStates({
              ...latestStateRef.current.cycleStates,
              [roster.id]: {
                rosterId: roster.id,
                cycleLimit: nextLimit,
                cycleNumber: nextCycleNum,
                isExported: false,
              },
            });

            const resetStudents = deduplicateStudents(roster.students);
            setSelectedRosterId(roster.id);
            setUploadedFileName(roster.fileName);
            setUploadedStudents(resetStudents);
            setCycleModalRoster(null);

            openFancyPopup({
              title: "Cycle Cleaned",
              message: `"${roster.title}" is now ready for Cycle ${nextCycleNum} (0 / ${nextLimit} sessions).`,
              tone: "success",
            });
          },
        },
      ],
    });
  };

  const handleAddTransferStudent = async () => {
    const cleanId = transferId.trim();
    const cleanName = transferName.trim();

    if (!cleanName && !cleanId) {
      openFancyPopup({
        title: "Missing Student Info",
        message: "Enter a Student ID or Full Name for the transfer student.",
        tone: "warning",
      });
      return;
    }

    const tempId = cleanId || `TR-${Date.now().toString().slice(-4)}`;
    const displayName = cleanName || "Transfer Student";
    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    if (activeSession && screen === "list") {
      if (activeSession.isLocked) {
        openFancyPopup({
          title: "Session Locked",
          message:
            "This exported cycle session is locked and cannot be edited.",
          tone: "warning",
        });
        return;
      }

      const duplicate = findDuplicateStudent(
        activeSession.students,
        tempId,
        displayName,
      );
      if (duplicate) {
        openFancyPopup({
          title: "Duplicate Student",
          message: `${duplicate.name} (${duplicate.id}) is already in this session list.`,
          tone: "warning",
        });
        return;
      }

      const newStudent: AuditedStudent = {
        sn: activeSession.students.length + 1,
        id: tempId,
        name: displayName,
        status: "Attended",
        checkedInAt: nowTime,
        source: "manual",
        markedAt: new Date().toISOString(),
      };

      const updatedSessions = latestStateRef.current.sessions.map((s) =>
        s.id === activeSession.id
          ? { ...s, students: [...s.students, newStudent] }
          : s,
      );
      await persistSessions(updatedSessions);

      if (saveAddedToRoster && activeSession.rosterId) {
        const targetRoster = latestStateRef.current.savedRosters.find(
          (r) => r.id === activeSession.rosterId,
        );
        if (targetRoster) {
          const alreadyInRoster = findDuplicateStudent(
            targetRoster.students.map((st, idx) => ({
              ...st,
              sn: idx + 1,
              checkedInAt: null,
              source: "manual" as const,
            })),
            tempId,
            displayName,
          );
          if (!alreadyInRoster) {
            const updatedRoster: SavedRoster = {
              ...targetRoster,
              students: [
                ...targetRoster.students,
                { id: tempId, name: displayName, status: "Absent" },
              ],
            };
            await persistSavedRosters(
              latestStateRef.current.savedRosters.map((r) =>
                r.id === targetRoster.id ? updatedRoster : r,
              ),
            );
          }
        }
      }
    } else {
      const duplicate = findDuplicateStudent(
        uploadedStudents,
        tempId,
        displayName,
      );
      if (duplicate) {
        openFancyPopup({
          title: "Duplicate Student",
          message: `${duplicate.name} (${duplicate.id}) is already in the selected student list.`,
          tone: "warning",
        });
        return;
      }

      const newStudent: AuditedStudent = {
        sn: uploadedStudents.length + 1,
        id: tempId,
        name: displayName,
        status: "Absent",
        checkedInAt: null,
        source: "manual",
      };
      const nextUploaded = [...uploadedStudents, newStudent];
      setUploadedStudents(nextUploaded);

      if (selectedRosterId) {
        const targetRoster = latestStateRef.current.savedRosters.find(
          (r) => r.id === selectedRosterId,
        );
        if (targetRoster && saveAddedToRoster) {
          const updatedRoster: SavedRoster = {
            ...targetRoster,
            students: [
              ...targetRoster.students,
              { id: tempId, name: displayName, status: "Absent" },
            ],
          };
          await persistSavedRosters(
            latestStateRef.current.savedRosters.map((r) =>
              r.id === targetRoster.id ? updatedRoster : r,
            ),
          );
        }
      } else if (saveAddedToRoster) {
        const limitForRoster = clampCycleLimit(cycleLimitInput);
        const rosterTitle =
          course.trim() || `Class ${classSection} Manual Roster`;
        const newRoster: SavedRoster = {
          id: `ROSTER-${Date.now()}`,
          title: rosterTitle,
          fileName: `${rosterTitle} (Manual).xlsx`,
          sheetName: "Roster",
          department: department.trim() || undefined,
          classSection,
          createdAt: new Date().toISOString(),
          students: nextUploaded.map((st) => ({
            id: st.id,
            name: st.name,
            status: "Absent",
          })),
        };
        await persistSavedRosters([
          newRoster,
          ...latestStateRef.current.savedRosters,
        ]);
        await persistCycleStates({
          ...latestStateRef.current.cycleStates,
          [newRoster.id]: {
            rosterId: newRoster.id,
            cycleLimit: limitForRoster,
            cycleNumber: 1,
            isExported: false,
          },
        });
        setSelectedRosterId(newRoster.id);
        setUploadedFileName(newRoster.fileName);
      } else if (!uploadedFileName) {
        setUploadedFileName("Manual Student Draft");
      }
    }

    setTransferId("");
    setTransferName("");
    setShowTransferModal(false);
    openFancyPopup({
      title: "Student Added",
      message: `${displayName} (${tempId}) added${saveAddedToRoster ? " and saved to List of Uploaded." : "."}`,
      tone: "success",
    });
  };

  const parsedCycleInputNum = Number(cycleLimitInput.trim());
  const isCycleLimitOverMax =
    Number.isFinite(parsedCycleInputNum) &&
    parsedCycleInputNum > MAX_CYCLE_SESSIONS;

  const handleCreateSessionQR = async () => {
    if (!selectedRoom) {
      openFancyPopup({
        title: "Select Room First",
        message:
          "Choose a teaching room (RF/LF building room or lab) before creating a list or QR session.",
        tone: "warning",
        buttons: [
          { text: "Cancel", style: "cancel" },
          { text: "Choose Room", onPress: () => setScreen("room") },
        ],
      });
      return;
    }
    const chosenRoom = selectedRoom;
    if (isCycleLimitOverMax) {
      openFancyPopup({
        title: "Cycle Limit Too High",
        message: `Cycle Sessions Target cannot be above ${MAX_CYCLE_SESSIONS}. Enter 1 to ${MAX_CYCLE_SESSIONS}.`,
        tone: "warning",
      });
      return;
    }
    if (!course.trim()) {
      openFancyPopup({
        title: "Missing Course",
        message: "Please enter a course title.",
        tone: "warning",
      });
      return;
    }
    if (uploadedStudents.length === 0) {
      openFancyPopup({
        title: "Missing Student List",
        message:
          "Please select a saved roster, add a student, or upload a student Excel (.xlsx) list first.",
        tone: "warning",
      });
      return;
    }

    const parsedDay = Number(ethDay.trim());
    const parsedYear = Number(ethYear.trim());
    if (
      !ethMonth ||
      !Number.isInteger(parsedDay) ||
      parsedDay < 1 ||
      parsedDay > 30 ||
      !Number.isInteger(parsedYear) ||
      parsedYear < 1900
    ) {
      openFancyPopup({
        title: "Session Date Required",
        message:
          "Please select the Ethiopian month and enter a valid Day (1–30) and Year (E.C.) for this session date.",
        tone: "warning",
      });
      return;
    }

    const chosenLimit = clampCycleLimit(cycleLimitInput);
    setCycleLimitInput(String(chosenLimit));

    if (selectedRosterId) {
      const matchedRoster = savedRosters.find((r) => r.id === selectedRosterId);
      const prevState = latestStateRef.current.cycleStates[selectedRosterId];
      const nextStates: Record<string, RosterCycleState> = {
        ...latestStateRef.current.cycleStates,
        [selectedRosterId]: {
          rosterId: selectedRosterId,
          cycleLimit: chosenLimit,
          cycleNumber: prevState?.cycleNumber ?? 1,
          isExported: prevState?.isExported ?? false,
          lastExportedAt: prevState?.lastExportedAt,
        },
      };
      await persistCycleStates(nextStates);

      const cycleSessions = getRosterCycleSessions(selectedRosterId);
      if (cycleSessions.length >= chosenLimit && matchedRoster) {
        setCycleModalRoster(matchedRoster);
        return;
      }
    }

    const ethiopianDate = formatEthiopianDate({
      month: ethMonth,
      day: String(parsedDay),
      year: String(parsedYear),
    });

    const cycleNumber = selectedRosterId
      ? (latestStateRef.current.cycleStates[selectedRosterId]?.cycleNumber ?? 1)
      : 1;

    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    const newSession: ExtendedSession = {
      id: `SES-${Date.now()}`,
      rosterId: selectedRosterId ?? undefined,
      cycleNumber,
      department: department.trim() || undefined,
      roomLabel: selectedRoom.label,
      roomZone: selectedRoom.zone,
      course: course.trim(),
      classSection: classSection as ClassSection,
      ethiopianDate,
      createdAtTime: nowTime,
      isOpen: true,
      isLocked: false,
      students: deduplicateStudents(uploadedStudents),
    };

    const updated = [
      newSession,
      ...closePreviousSessions(latestStateRef.current.sessions),
    ];
    await persistSessions(updated);
    setActiveSessionId(newSession.id);
    if (!serverRunning) {
      await startHotspotHttpServer();
    }
    setQrToken(createQrToken());
    setQrExpiresAt(Date.now() + QR_REFRESH_MS);
    setSecondsLeft(300);
    setScreen("qr");
  };

  const handleSaveStudentProfile = async () => {
    if (!studentName.trim() || !studentId.trim()) {
      openFancyPopup({
        title: "Required Fields",
        message:
          "Please enter both your Full Name and Student ID before saving.",
        tone: "warning",
      });
      return;
    }
    const profile: StudentProfile = {
      name: studentName.trim(),
      id: studentId.trim(),
    };
    await AsyncStorage.setItem(
      STORAGE_STUDENT_PROFILE_KEY,
      JSON.stringify(profile),
    );
    setProfileSaved(true);
    openFancyPopup({
      title: "Profile Saved",
      message: "Your Name and Student ID are saved. Ready to scan QR.",
      tone: "success",
    });
  };

  const recordScanStatus = useCallback(
    (title: string, message: string, tone: PopupTone, sessionId: string) => {
      setLastScanStatus({
        title,
        message,
        tone,
        sessionId,
        checkedAt: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      });
    },
    [],
  );

  const markStudentPresent = async (payload: Partial<QrSessionPayload>) => {
    const sessionIdFromQr = String(payload.sessionId ?? "").trim();
    const qrTeacherName = payload.teacherName;
    const serverBaseUrl = payload.serverUrl?.trim();

    if (serverBaseUrl) {
      const baseUrl = serverBaseUrl.replace(/\/+$/, "");

      const statusController = new AbortController();
      const statusTimeout = setTimeout(() => statusController.abort(), 5000);
      try {
        const statusRes = await fetch(
          `${baseUrl}/status?sessionId=${encodeURIComponent(sessionIdFromQr)}`,
          { signal: statusController.signal },
        );
        clearTimeout(statusTimeout);
        const statusData = await statusRes.json().catch(() => ({}));
        if (
          statusRes.ok &&
          statusData.found !== false &&
          statusData.isOpen === false
        ) {
          const msg =
            "The teacher has closed this QR session. Check-ins are paused until reopened.";
          recordScanStatus("Session Closed", msg, "warning", sessionIdFromQr);
          openFancyPopup({
            title: "Session Closed",
            message: msg,
            tone: "warning",
          });
          return;
        }
      } catch {
        clearTimeout(statusTimeout);
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(`${baseUrl}/checkin`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: sessionIdFromQr,
            studentId: studentId.trim(),
            studentName: studentName.trim(),
            teacherName: qrTeacherName,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          const nowTime = new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          });
          const resolvedName =
            data.matchedName || studentName.trim() || "Student";
          const resolvedId = data.matchedId || studentId.trim() || "-";
          const fallbackSession: ExtendedSession =
            latestStateRef.current.sessions.find(
              (s) => s.id === sessionIdFromQr,
            ) ?? {
              id: sessionIdFromQr,
              course: payload.course || "Class Session",
              classSection: (payload.classSection || "A") as ClassSection,
              ethiopianDate: payload.ethiopianDate || "",
              isOpen: true,
              students: [],
            };
          const ctx: StudentActiveSession = {
            sessionId: sessionIdFromQr,
            serverUrl: baseUrl,
            studentId: resolvedId,
            studentName: resolvedName,
            course: fallbackSession.course,
            ethiopianDate: fallbackSession.ethiopianDate,
          };
          setActiveStudentSession(ctx);
          await appendStudentCheckInLog({
            session: fallbackSession,
            checkedInAt: nowTime,
            resolvedName,
            resolvedId,
            qrTeacherName: qrTeacherName ?? scannedTeacherName,
          });
          await fetchAvailableTestForStudent(ctx);
          const title = data.title || "Attended Confirmed";
          const message =
            data.message ||
            "Marked Attended! If your teacher opened a test, Start Test is now available below.";
          const tone = (data.tone as PopupTone) || "success";
          recordScanStatus(title, message, tone, sessionIdFromQr);
          openFancyPopup({ title, message, tone });
          return;
        }

        const title =
          res.status === 403
            ? "Session Closed"
            : data.title || "Check-In Rejected";
        const message =
          data.message ||
          (res.status === 403
            ? "The teacher has closed this QR session."
            : "Could not mark attendance. Check Wi-Fi/hotspot connection and session status.");
        const tone = (data.tone as PopupTone) || "warning";
        recordScanStatus(title, message, tone, sessionIdFromQr);
        openFancyPopup({ title, message, tone });
        return;
      } catch (err) {
        clearTimeout(timeout);
        const errDetail = err instanceof Error ? err.message : String(err);
        const message = `Could not reach ${baseUrl}/checkin (${errDetail}). Make sure you are connected to the teacher's Wi-Fi/hotspot.`;
        recordScanStatus(
          "Hotspot Unreachable",
          message,
          "warning",
          sessionIdFromQr,
        );
        openFancyPopup({
          title: "Hotspot Unreachable",
          message,
          tone: "warning",
        });
        return;
      }
    }

    const outcome = await applyCheckInToSession({
      sessionId: sessionIdFromQr,
      studentId,
      studentName,
      teacherName: qrTeacherName,
    });

    if (!outcome.ok) {
      recordScanStatus(
        outcome.title,
        outcome.message,
        outcome.tone,
        sessionIdFromQr,
      );
      openFancyPopup({
        title: outcome.title,
        message: outcome.message,
        tone: outcome.tone,
      });
      return;
    }

    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    if (outcome.session) {
      await appendStudentCheckInLog({
        session: outcome.session,
        checkedInAt: nowTime,
        resolvedName: outcome.matchedName || studentName.trim() || "Student",
        resolvedId: outcome.matchedId || studentId.trim() || "-",
        qrTeacherName: qrTeacherName ?? scannedTeacherName,
      });
    }

    recordScanStatus(
      outcome.title,
      outcome.message,
      outcome.tone,
      sessionIdFromQr,
    );
    openFancyPopup({
      title: outcome.title,
      message: outcome.message,
      tone: outcome.tone,
      buttons: [
        {
          text: "View List",
          style: "default",
          onPress: () => {
            setActiveSessionId(sessionIdFromQr);
            setScreen("list");
          },
        },
      ],
    });
  };

  const handleOpenScanner = async () => {
    if (!studentName.trim() && !studentId.trim()) {
      openFancyPopup({
        title: "Enter Details First",
        message: "Please enter your Name or Student ID and tap Save first.",
        tone: "warning",
      });
      return;
    }
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        openFancyPopup({
          title: "Permission Needed",
          message: "Camera permission is required to scan QR codes.",
          tone: "warning",
        });
        return;
      }
    }
    setScannedLock(false);
    setScannerOpen(true);
  };

  const handleBarcodeScanned = ({ data }: BarcodeScanningResult) => {
    if (scannedLock) return;
    setScannedLock(true);
    setScannerOpen(false);

    try {
      const payload = JSON.parse(data) as Partial<QrSessionPayload>;
      if (!payload?.sessionId) {
        openFancyPopup({
          title: "Invalid QR",
          message: "This QR code is not a valid class session code.",
          tone: "danger",
        });
        return;
      }
      if (
        typeof payload.expiresAt === "number" &&
        Date.now() > payload.expiresAt
      ) {
        recordScanStatus(
          "Expired QR Code",
          "This QR code expired because it refreshes every 5 minutes.",
          "warning",
          payload.sessionId,
        );
        openFancyPopup({
          title: "Expired QR Code",
          message:
            "This QR code expired because it refreshes every 5 minutes. Scan the current QR displayed by your teacher.",
          tone: "warning",
        });
        return;
      }
      setScannedTeacherName(payload.teacherName ?? "");
      void markStudentPresent(payload);
    } catch {
      openFancyPopup({
        title: "Invalid QR",
        message: "Could not read session data from QR code.",
        tone: "danger",
      });
    }
  };

  const cycleStudentStatus = async (student: AuditedStudent) => {
    if (!activeSession) return;
    if (activeSession.isLocked) {
      openFancyPopup({
        title: "Session Locked",
        message: "This cycle report has already been exported and locked.",
        tone: "warning",
      });
      return;
    }

    const order: AttendanceStatus[] = ["Attended", "Excused", "Absent"];
    const nextStatus =
      order[(order.indexOf(student.status) + 1) % order.length];

    const updatedStudents: AuditedStudent[] = activeSession.students.map(
      (st) =>
        sameStudentRow(st, student)
          ? {
              ...st,
              status: nextStatus,
              source: "manual",
              markedAt: new Date().toISOString(),
              checkedInAt:
                nextStatus === "Attended"
                  ? (st.checkedInAt ??
                    new Date().toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    }))
                  : null,
            }
          : st,
    );

    const updatedSessions = latestStateRef.current.sessions.map((s) =>
      s.id === activeSession.id ? { ...s, students: updatedStudents } : s,
    );
    await persistSessions(updatedSessions);
  };

  const toggleSessionOpen = async () => {
    if (!activeSession || activeSession.isLocked) return;
    const updatedSessions = latestStateRef.current.sessions.map((s) =>
      s.id === activeSession.id ? { ...s, isOpen: !s.isOpen } : s,
    );
    await persistSessions(updatedSessions);
  };

  const handleExportActiveSession = async (
    mode: "share" | "download" = "share",
  ): Promise<boolean> => {
    if (!activeSession) return false;

    const matchingRoster = activeSession.rosterId
      ? savedRosters.find((r) => r.id === activeSession.rosterId)
      : undefined;
    const batch = activeSession.rosterId
      ? getRosterCycleSessions(activeSession.rosterId)
      : [activeSession];
    const mappedSessions: CycleSessionData[] = batch.map((s) => ({
      ...s,
      roomLabel: s.roomLabel,
    }));

    try {
      const exported = await exportSessionsToStyledExcel({
        sessions: mappedSessions,
        rosterStudents: matchingRoster?.students,
        course: activeSession.course,
        classSection: activeSession.classSection,
        room:
          activeSession.roomLabel ||
          selectedRoom?.label ||
          activeSession.department,
        staffProfile,
        mode,
      });
      return Boolean(exported);
    } catch (err) {
      throw err instanceof Error
        ? err
        : new Error("Could not export Excel file.");
    }
  };

  const counts = useMemo(() => {
    if (!activeSession) return { total: 0, attended: 0, absent: 0, excused: 0 };
    return activeSession.students.reduce(
      (acc, s) => {
        acc.total += 1;
        if (s.status === "Attended") acc.attended += 1;
        else if (s.status === "Excused") acc.excused += 1;
        else acc.absent += 1;
        return acc;
      },
      { total: 0, attended: 0, absent: 0, excused: 0 },
    );
  }, [activeSession]);

  const activeIntegrity = useMemo(
    () => (activeSession ? analyzeSessionIntegrity(activeSession) : null),
    [activeSession],
  );

  const matchingDateSessions = useMemo(() => {
    const q = dateSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return orderedCycleSessions.filter((s) =>
      s.ethiopianDate.toLowerCase().includes(q),
    );
  }, [dateSearchQuery, orderedCycleSessions]);

  const filteredStudents = useMemo(() => {
    if (!activeSession) return [];
    return activeSession.students.filter((s) => {
      const matchesQuery =
        s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.id.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesStatus = statusFilter === "ALL" || s.status === statusFilter;
      return matchesQuery && matchesStatus;
    });
  }, [activeSession, searchQuery, statusFilter]);

  const filteredStudentLogs = useMemo(() => {
    const q = logSearchQuery.trim().toLowerCase();
    if (!q) return studentLogs;
    return studentLogs.filter((item) =>
      [
        item.teacherName,
        item.course,
        item.ethiopianDate,
        item.classSection,
        item.studentId,
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(q)),
    );
  }, [studentLogs, logSearchQuery]);

  const renderStatusBadge = (student: AuditedStudent) => {
    if (student.status === "Attended") {
      return (
        <View style={[styles.badge, { backgroundColor: COLORS.attendedBg }]}>
          <Text style={[styles.badgeText, { color: COLORS.attendedText }]}>
            ✅ Attended{student.source === "qr" ? " • QR" : " • Manual"}
          </Text>
        </View>
      );
    }
    if (student.status === "Excused") {
      return (
        <View style={[styles.badge, { backgroundColor: COLORS.excusedBg }]}>
          <Text style={[styles.badgeText, { color: COLORS.excusedText }]}>
            ⚠️ Excused
          </Text>
        </View>
      );
    }
    return (
      <View style={[styles.badge, { backgroundColor: COLORS.absentBg }]}>
        <Text style={[styles.badgeText, { color: COLORS.absentText }]}>
          ❌ Absent
        </Text>
      </View>
    );
  };

  const handleCompleteOnboarding = async () => {
    setShowOnboarding(false);
    await AsyncStorage.setItem(STORAGE_ONBOARDING_KEY, "true");
  };

  if (onboardingChecked && showOnboarding) {
    return (
      <SafeAreaView style={sharedStyles.safeArea}>
        <StatusBar barStyle="dark-content" />
        <OnboardingScreens onComplete={() => void handleCompleteOnboarding()} />
      </SafeAreaView>
    );
  }

  const qrPayload: QrSessionPayload | null = activeSession
    ? {
        sessionId: activeSession.id,
        serverUrl: hotspotServerUrl,
        teacherName: staffProfile.teacherName.trim() || undefined,
        department: activeSession.department,
        course: activeSession.course,
        classSection: activeSession.classSection,
        ethiopianDate: activeSession.ethiopianDate,
        token: qrToken,
        expiresAt: qrExpiresAt,
      }
    : null;

  const currentCycleLimit = clampCycleLimit(cycleLimitInput);
  const trimmedCycleStr = cycleLimitInput.trim();
  const parsedCycleNum = Number(trimmedCycleStr);
  const hasValidLiveCycleInput =
    trimmedCycleStr.length > 0 &&
    Number.isInteger(parsedCycleNum) &&
    parsedCycleNum >= 1 &&
    parsedCycleNum <= MAX_CYCLE_SESSIONS;

  const liveCycleLimit = hasValidLiveCycleInput
    ? parsedCycleNum
    : currentCycleLimit;

  const popupMeta = (() => {
    switch (popup?.tone) {
      case "success":
        return {
          icon: "checkmark-circle" as const,
          bg: COLORS.attendedBg,
          color: COLORS.attendedText,
          tag: "SUCCESS",
        };
      case "warning":
        return {
          icon: "warning" as const,
          bg: COLORS.excusedBg,
          color: COLORS.excusedText,
          tag: "NOTICE",
        };
      case "danger":
        return {
          icon: "alert-circle" as const,
          bg: COLORS.absentBg,
          color: COLORS.absentText,
          tag: "ACTION",
        };
      default:
        return {
          icon: "sparkles" as const,
          bg: COLORS.lightblue,
          color: COLORS.textPrimary,
          tag: "INFO",
        };
    }
  })();

  return (
    <SafeAreaView
      style={sharedStyles.safeArea}
      edges={["top", "left", "right", "bottom"]}
    >
      <StatusBar barStyle="dark-content" />

      <View style={styles.topSwitcher}>
        <TouchableOpacity
          style={[
            styles.switchPill,
            screen !== "student" && styles.switchPillActive,
          ]}
          onPress={() => setScreen("dashboard")}
        >
          <Text
            style={[
              styles.switchText,
              screen !== "student" && styles.switchTextActive,
            ]}
          >
            Teacher Mode
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.switchPill,
            screen === "student" && styles.switchPillActive,
          ]}
          onPress={() => setScreen("student")}
        >
          <Text
            style={[
              styles.switchText,
              screen === "student" && styles.switchTextActive,
            ]}
          >
            Student Check-In
          </Text>
        </TouchableOpacity>
      </View>

      {screen === "dashboard" && (
        <View style={{ flex: 1 }}>
          <ScrollView
            style={sharedStyles.container}
            contentContainerStyle={{ paddingBottom: 24 }}
            showsVerticalScrollIndicator={false}
          >
            <View style={sharedStyles.headerRow}>
              <Text style={sharedStyles.headerTitle}>Teacher Dashboard</Text>
              <View
                style={{ flexDirection: "row", gap: 6, alignItems: "center" }}
              >
                <TouchableOpacity
                  style={styles.hotspotChipBtn}
                  onPress={() => setScreen("hotspot")}
                >
                  <Ionicons
                    name="wifi"
                    size={14}
                    color={
                      serverRunning ? COLORS.attendedText : COLORS.textPrimary
                    }
                  />
                  <Text style={styles.hotspotChipText}>
                    {serverRunning ? "Server ON" : "Hotspot Setup"}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setShowOnboarding(true)}>
                  <Text style={styles.introbtn}>✦</Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.testBtn}>
              <TouchableOpacity
                style={styles.hotspotChipBtn}
                onPress={() => setScreen("tests")}
              >
                <Ionicons
                  name="document-text-outline"
                  size={14}
                  color={COLORS.textPrimary}
                />
                <Text style={styles.hotspotChipText}>
                  Tests ({tests.length}/{MAX_TEACHER_TESTS})
                </Text>
              </TouchableOpacity>
            </View>
            <View style={sharedStyles.card}>
              <Text style={sharedStyles.subtitle}>Course overview summary</Text>
              <Text style={[sharedStyles.pageTitle, { marginTop: 4 }]}>
                {staffProfile.teacherName
                  ? `Hello, ${staffProfile.teacherName}`
                  : "Hello, Teacher"}
              </Text>
              <View style={styles.termChip}>
                <Text style={styles.termChipText}>
                  Active Term: {ethYear} E.C. • Cycle Limit: {currentCycleLimit}{" "}
                  (Max {MAX_CYCLE_SESSIONS}) • Hotspot:{" "}
                  {serverRunning
                    ? `${cleanHostIp}:${HOTSPOT_SERVER_PORT}`
                    : "Off"}
                </Text>
              </View>

              <Text style={[sharedStyles.cardLabel, { marginTop: 14 }]}>
                Teacher / Instructor Name
              </Text>
              <TextInput
                style={[sharedStyles.input, { marginTop: 6 }]}
                value={staffProfile.teacherName}
                onChangeText={(t) =>
                  setStaffProfile((prev) => ({ ...prev, teacherName: t }))
                }
                placeholder="Enter instructor full name"
              />

              <Text style={[sharedStyles.cardLabel, { marginTop: 12 }]}>
                Department Head Name
              </Text>
              <TextInput
                style={[sharedStyles.input, { marginTop: 6 }]}
                value={staffProfile.departmentHeadName}
                onChangeText={(t) =>
                  setStaffProfile((prev) => ({
                    ...prev,
                    departmentHeadName: t,
                  }))
                }
                placeholder="Enter department head name"
              />

              <TouchableOpacity
                style={[sharedStyles.secondaryBtn, { marginTop: 12 }]}
                onPress={() => void handleSaveStaffProfile()}
              >
                <Text style={sharedStyles.secondaryBtnText}>
                  {staffSavedBanner
                    ? "Saved ✓"
                    : "Save Teacher & Department Head"}
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.sectionHeading}>Your Classes</Text>
            <View style={styles.classGrid}>
              {classSections.map((sec) => (
                <TouchableOpacity
                  key={sec}
                  style={styles.classGridItem}
                  onPress={() => openSessionSetup(sec)}
                >
                  <Text style={styles.classChipText}>Class {sec}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={[styles.classGridItem, styles.addClassGridItem]}
                onPress={() => setShowAddClassModal(true)}
              >
                <Text style={styles.classChipText}>+ Add Class</Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.sectionHeading, { marginTop: 18 }]}>
              Recent Sessions (Ethiopian Calendar)
            </Text>
            {groupedSessionPackages.length === 0 ? (
              <View style={sharedStyles.card}>
                <Text style={sharedStyles.subtitle}>
                  No sessions yet. Tap &ldquo;New Attendance Session&rdquo;
                  below and upload your Excel roster.
                </Text>
              </View>
            ) : (
              groupedSessionPackages.map((pkg) => {
                const latest = pkg.latestSession;
                const att = latest.students.filter(
                  (s) => s.status === "Attended",
                ).length;
                const abs = latest.students.filter(
                  (s) => s.status === "Absent",
                ).length;
                const exc = latest.students.filter(
                  (s) => s.status === "Excused",
                ).length;
                const integrity = analyzeSessionIntegrity(latest);

                return (
                  <View
                    key={pkg.groupKey}
                    style={[sharedStyles.card, styles.sessionCardRow]}
                  >
                    <TouchableOpacity
                      style={{ flex: 1 }}
                      onPress={() => {
                        setActiveSessionId(latest.id);
                        setScreen("list");
                      }}
                    >
                      <Text style={styles.sessionCardTitle}>
                        {pkg.course} • Class {pkg.classSection}
                        {latest.isLocked ? " 🔒" : ""}
                      </Text>
                      <Text style={sharedStyles.subtitle}>
                        {pkg.department ? `${pkg.department} • ` : ""}
                        {pkg.allSessions.length}/{pkg.cycleLimit} session(s) •
                        Latest: {latest.ethiopianDate}
                      </Text>
                      <View style={styles.miniStatsRow}>
                        <Text
                          style={{ color: COLORS.attendedText, fontSize: 12 }}
                        >
                          ✅ {att} attended
                        </Text>
                        <Text
                          style={{ color: COLORS.absentText, fontSize: 12 }}
                        >
                          ❌ {abs} absent
                        </Text>
                        <Text
                          style={{ color: COLORS.excusedText, fontSize: 12 }}
                        >
                          ⚠️ {exc} excused
                        </Text>
                      </View>
                      {integrity.suspiciousFlag && (
                        <Text style={styles.auditWarningText}>
                          ⚠️ {integrity.suspiciousFlag}
                        </Text>
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity
                      hitSlop={8}
                      onPress={() => handleDeletePackage(pkg)}
                      style={styles.sessionDeleteBtn}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={COLORS.absentText}
                      />
                    </TouchableOpacity>
                  </View>
                );
              })
            )}

            {groupedSessionPackages.length > 0 && (
              <TouchableOpacity
                style={[sharedStyles.secondaryBtn, { marginTop: 8 }]}
                onPress={() => setScreen("sessions")}
              >
                <Text style={sharedStyles.secondaryBtnText}>
                  View Current Class Attendance List
                </Text>
              </TouchableOpacity>
            )}

            <View style={styles.guideSection}>
              <View style={styles.guideHeaderRow}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={16}
                  color={COLORS.textPrimary}
                />
                <Text style={[styles.sectionHeading, { marginBottom: 0 }]}>
                  Teacher Do &amp; Don&apos;ts
                </Text>
              </View>

              <View style={styles.guideCard}>
                {[
                  {
                    num: "1",
                    icon: "document-text-outline" as const,
                    doText:
                      "Upload a clean .xlsx roster with Student ID & Name, then reuse it each day.",
                    dontText: "Start a session with missing ID columns.",
                  },
                  {
                    num: "2",
                    icon: "people-outline" as const,
                    doText:
                      "Select or add the exact Class section (A–F+) and cycle session target (1–20).",
                    dontText: "Mix two sections into a single session QR.",
                  },
                  {
                    num: "3",
                    icon: "calendar-outline" as const,
                    doText:
                      "Fill the exact Ethiopian Calendar date (E.C.) for each session day.",
                    dontText: "Leave an outdated date on saved records.",
                  },
                  {
                    num: "4",
                    icon: "qr-code-outline" as const,
                    doText:
                      "Open Hotspot Wi-Fi, start the server, and have students disconnect after confirmation.",
                    dontText: "Reuse an old QR code from an earlier class.",
                  },
                  {
                    num: "5",
                    icon: "person-outline" as const,
                    doText:
                      "Have students save their Name & ID once before scanning (one scan per session).",
                    dontText: "Allow check-ins with blank student profiles.",
                  },
                  {
                    num: "6",
                    icon: "checkmark-done-outline" as const,
                    doText:
                      "Tap a student's badge to manually check in students without smartphones.",
                    dontText: "Forget excused absences before closing.",
                  },
                  {
                    num: "7",
                    icon: "download-outline" as const,
                    doText:
                      "Export the .xlsx report anytime for QA, and clean sessions after completing a cycle.",
                    dontText:
                      "Clean or delete cycle sessions before sharing the exported report.",
                  },
                ].map((rule, index, arr) => (
                  <View
                    key={rule.num}
                    style={[
                      styles.guideRow,
                      index === arr.length - 1 && {
                        borderBottomWidth: 0,
                        paddingBottom: 0,
                        marginBottom: 0,
                      },
                    ]}
                  >
                    <View style={styles.guideIconBadge}>
                      <Ionicons
                        name={rule.icon}
                        size={16}
                        color={COLORS.textPrimary}
                      />
                    </View>

                    <View style={styles.guideTextCol}>
                      <View style={styles.ruleLine}>
                        <Ionicons
                          name="checkmark-circle"
                          size={14}
                          color={COLORS.attendedText}
                          style={{ marginTop: 2 }}
                        />
                        <Text style={styles.guideItemText}>
                          <Text style={styles.doTag}>{rule.num}. DO </Text>
                          {rule.doText}
                        </Text>
                      </View>

                      <View style={[styles.ruleLine, { marginTop: 4 }]}>
                        <Ionicons
                          name="close-circle"
                          size={14}
                          color={COLORS.absentText}
                          style={{ marginTop: 2 }}
                        />
                        <Text style={styles.guideItemText}>
                          <Text style={styles.dontTag}>DON&apos;T </Text>
                          {rule.dontText}
                        </Text>
                      </View>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          </ScrollView>

          <View style={styles.bottomActionBar}>
            <TouchableOpacity
              style={sharedStyles.primaryBtn}
              onPress={() => openSessionSetup()}
            >
              <Text style={sharedStyles.primaryBtnText}>
                New Attendance Session
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {screen === "tests" && (
        <TestsPanel
          tests={tests}
          activeSessionId={activeSessionId}
          defaultCourse={activeSession?.course || course}
          defaultClassSection={String(
            activeSession?.classSection || classSection,
          )}
          ethiopianDate={formatEthiopianDate({
            month: ethMonth,
            day: ethDay,
            year: ethYear,
          })}
          serverRunning={serverRunning}
          hotspotServerUrl={hotspotServerUrl}
          onBack={() => setScreen("dashboard")}
          onRefresh={handleRefreshTestsProgress}
          onCreateTest={handleCreateTest}
          onToggleOpen={handleToggleTestOpen}
          onToggleResultsVisible={handleToggleTestResultsVisible}
          onSaveTestQuestions={async (testId, questions) => {
            const next = latestStateRef.current.tests.map((test) =>
              test.id === testId
                ? {
                    ...test,
                    questions,
                    questionsCount: questions.length,
                  }
                : test,
            );
            await persistTests(next);
          }}
          onDeleteTest={handleDeleteTest}
        />
      )}

      {screen === "hotspot" && (
        <ScrollView
          style={sharedStyles.container}
          contentContainerStyle={{ paddingBottom: 28 }}
          showsVerticalScrollIndicator={false}
        >
          <View style={sharedStyles.headerRow}>
            <TouchableOpacity onPress={() => setScreen("dashboard")}>
              <Text style={styles.backBtn}>‹ Dashboard</Text>
            </TouchableOpacity>
            <Text style={sharedStyles.headerTitle}>Hotspot Server Setup</Text>
            <View style={{ width: 64 }} />
          </View>

          <View style={sharedStyles.card}>
            <View style={styles.dateHeaderRow}>
              <Text style={sharedStyles.cardLabel}>Server Status</Text>
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: serverRunning
                      ? COLORS.liveBg
                      : COLORS.absentBg,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    {
                      color: serverRunning
                        ? COLORS.liveText
                        : COLORS.absentText,
                    },
                  ]}
                >
                  {serverRunning ? "RUNNING" : "STOPPED"}
                </Text>
              </View>
            </View>

            <Text style={sharedStyles.subtitle}>
              Endpoint: http://{cleanHostIp}:{HOTSPOT_SERVER_PORT} (Works on
              same Wi-Fi or hotspot; no internet required)
            </Text>

            <Text style={[sharedStyles.cardLabel, { marginTop: 14 }]}>
              Teacher Wi-Fi / Hotspot IP Address
            </Text>
            <Text style={[sharedStyles.subtitle, { marginBottom: 6 }]}>
              Enter any IPv4 address on your current Wi-Fi/hotspot, or pick a
              common preset below.
            </Text>
            <TextInput
              style={sharedStyles.input}
              value={hotspotIp}
              onChangeText={setHotspotIp}
              placeholder={DEFAULT_HOTSPOT_IP}
              keyboardType="numeric"
            />

            <View style={[styles.pillWrap, { marginTop: 10 }]}>
              {["192.168.43.1", "172.20.10.1", "192.168.137.1"].map((ipOpt) => (
                <TouchableOpacity
                  key={ipOpt}
                  style={[
                    styles.sectionPill,
                    cleanHostIp === ipOpt && styles.sectionPillSelected,
                  ]}
                  onPress={() => setHotspotIp(ipOpt)}
                >
                  <Text
                    style={[
                      styles.sectionPillText,
                      cleanHostIp === ipOpt && styles.sectionPillTextSelected,
                    ]}
                  >
                    {ipOpt}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={[sharedStyles.secondaryBtn, { flex: 1 }]}
                onPress={() => void handleSaveHotspotIp()}
              >
                <Text style={sharedStyles.secondaryBtnText}>Save IP</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[sharedStyles.primaryBtn, { flex: 1 }]}
                onPress={() =>
                  serverRunning
                    ? stopHotspotHttpServer()
                    : void startHotspotHttpServer()
                }
              >
                <Text style={sharedStyles.primaryBtnText}>
                  {serverRunning ? "Stop Server" : "Start Server"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={sharedStyles.card}>
            <Text style={sharedStyles.cardLabel}>
              Recent Student Check-In Activity ({hotspotLogs.length})
            </Text>
            <Text style={[sharedStyles.subtitle, { marginBottom: 10 }]}>
              Shows incoming student check-ins and test submissions received
              over Wi-Fi/hotspot HTTP.
            </Text>
            {hotspotLogs.length === 0 ? (
              <Text style={sharedStyles.subtitle}>
                No student check-in requests received yet.
              </Text>
            ) : (
              hotspotLogs.map((entry) => (
                <View
                  key={entry.id}
                  style={{
                    paddingVertical: 8,
                    borderTopWidth: 1,
                    borderTopColor: COLORS.border,
                  }}
                >
                  <Text style={styles.studentNameText}>
                    {entry.studentName} ({entry.studentId})
                  </Text>
                  <Text style={sharedStyles.subtitle}>
                    {entry.outcome} • {entry.time}
                  </Text>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      )}

      {screen === "sessions" && (
        <ScrollView
          style={sharedStyles.container}
          contentContainerStyle={{ paddingBottom: 24 }}
          showsVerticalScrollIndicator={false}
        >
          <View style={sharedStyles.headerRow}>
            <TouchableOpacity onPress={() => setScreen("dashboard")}>
              <Text style={styles.backBtn}>‹ Back</Text>
            </TouchableOpacity>
            <Text style={sharedStyles.headerTitle}>Session Lists</Text>
            <View style={{ width: 40 }} />
          </View>

          <Text style={[sharedStyles.subtitle, { marginBottom: 12 }]}>
            Same-course lists are grouped once. Tap a list to open Live
            Attendance.
          </Text>

          {groupedSessionPackages.length === 0 ? (
            <View style={sharedStyles.card}>
              <Text style={sharedStyles.subtitle}>
                No session lists available yet.
              </Text>
            </View>
          ) : (
            groupedSessionPackages.map((pkg) => {
              const latest = pkg.latestSession;
              const att = latest.students.filter(
                (s) => s.status === "Attended",
              ).length;
              const abs = latest.students.filter(
                (s) => s.status === "Absent",
              ).length;
              const exc = latest.students.filter(
                (s) => s.status === "Excused",
              ).length;

              return (
                <View
                  key={pkg.groupKey}
                  style={[sharedStyles.card, styles.sessionCardRow]}
                >
                  <TouchableOpacity
                    style={{ flex: 1 }}
                    onPress={() => {
                      setActiveSessionId(latest.id);
                      setDateSearchQuery("");
                      setScreen("list");
                    }}
                  >
                    <Text style={styles.sessionCardTitle}>
                      {pkg.course} • Class {pkg.classSection}
                    </Text>
                    <Text style={sharedStyles.subtitle}>
                      {pkg.allSessions.length}/{pkg.cycleLimit} day(s) •{" "}
                      {pkg.allSessions.map((s) => s.ethiopianDate).join(" • ")}
                    </Text>
                    <View style={styles.miniStatsRow}>
                      <Text
                        style={{ color: COLORS.attendedText, fontSize: 12 }}
                      >
                        ✅ {att} attended
                      </Text>
                      <Text style={{ color: COLORS.absentText, fontSize: 12 }}>
                        ❌ {abs} absent
                      </Text>
                      <Text style={{ color: COLORS.excusedText, fontSize: 12 }}>
                        ⚠️ {exc} excused
                      </Text>
                    </View>
                  </TouchableOpacity>
                  <TouchableOpacity
                    hitSlop={8}
                    onPress={() => handleDeletePackage(pkg)}
                    style={styles.sessionDeleteBtn}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={18}
                      color={COLORS.absentText}
                    />
                  </TouchableOpacity>
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      {screen === "setup" && (
        <ScrollView
          style={sharedStyles.container}
          showsVerticalScrollIndicator={false}
        >
          <View style={sharedStyles.headerRow}>
            <TouchableOpacity onPress={() => setScreen("dashboard")}>
              <Text style={styles.backBtn}>‹ Back</Text>
            </TouchableOpacity>
            <Text style={sharedStyles.headerTitle}>Session Setup</Text>
            <View style={{ width: 40 }} />
          </View>

          <View style={sharedStyles.card}>
            <Text style={sharedStyles.cardLabel}>Department</Text>
            <TextInput
              style={sharedStyles.input}
              value={department}
              onChangeText={setDepartment}
              placeholder="e.g. Computer Science / Pharmacy"
            />
          </View>

          <View style={sharedStyles.card}>
            <Text style={sharedStyles.cardLabel}>Course</Text>
            <TextInput
              style={sharedStyles.input}
              value={course}
              onChangeText={setCourse}
              placeholder="e.g. CS 301 - Intro to Software Eng."
            />
          </View>

          <View style={sharedStyles.card}>
            <Text style={sharedStyles.cardLabel}>
              Cycle Sessions Target (1–{MAX_CYCLE_SESSIONS}, Max{" "}
              {MAX_CYCLE_SESSIONS})
            </Text>
            <TextInput
              style={sharedStyles.input}
              value={cycleLimitInput}
              onChangeText={setCycleLimitInput}
              keyboardType="number-pad"
              maxLength={2}
              placeholder="20"
            />
            {isCycleLimitOverMax && (
              <Text style={styles.auditWarningText}>
                ⚠️ Target cannot be above {MAX_CYCLE_SESSIONS}. Enter{" "}
                {MAX_CYCLE_SESSIONS} or less to enable Create List QR.
              </Text>
            )}
          </View>

          <View style={sharedStyles.card}>
            <Text style={sharedStyles.cardLabel}>Section / Class</Text>
            <View style={styles.pillWrap}>
              {classSections.map((sec) => {
                const selected = classSection === sec;
                return (
                  <TouchableOpacity
                    key={sec}
                    style={[
                      styles.sectionPill,
                      selected && styles.sectionPillSelected,
                    ]}
                    onPress={() => setClassSection(sec)}
                  >
                    <Text
                      style={[
                        styles.sectionPillText,
                        selected && styles.sectionPillTextSelected,
                      ]}
                    >
                      Class {sec}
                    </Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity
                style={styles.sectionPill}
                onPress={() => setShowAddClassModal(true)}
              >
                <Text style={styles.sectionPillText}>+ Add Class</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={sharedStyles.card}>
            <View style={styles.dateHeaderRow}>
              <Text style={sharedStyles.cardLabel}>
                Session Date (Ethiopian Calendar — Required)
              </Text>
              <TouchableOpacity onPress={syncTodayEthiopianDate}>
                <Text style={styles.todayLink}>Today</Text>
              </TouchableOpacity>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 10 }}
            >
              {ETHIOPIAN_MONTHS.map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[
                    styles.monthChip,
                    ethMonth === m && styles.sectionPillSelected,
                  ]}
                  onPress={() => setEthMonth(m)}
                >
                  <Text
                    style={[
                      styles.sectionPillText,
                      ethMonth === m && styles.sectionPillTextSelected,
                    ]}
                  >
                    {m}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={sharedStyles.subtitle}>Day (1–30)</Text>
                <TextInput
                  style={[sharedStyles.input, { marginTop: 4 }]}
                  value={ethDay}
                  onChangeText={setEthDay}
                  keyboardType="number-pad"
                  maxLength={2}
                  placeholder="e.g. 08"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={sharedStyles.subtitle}>Year (E.C.)</Text>
                <TextInput
                  style={[sharedStyles.input, { marginTop: 4 }]}
                  value={ethYear}
                  onChangeText={setEthYear}
                  keyboardType="number-pad"
                  maxLength={4}
                  placeholder="e.g. 2019"
                />
              </View>
            </View>
          </View>

          <View style={sharedStyles.card}>
            <View style={styles.dateHeaderRow}>
              <Text style={sharedStyles.cardLabel}>Student List</Text>
              <View style={{ flexDirection: "row", gap: 12 }}>
                {uploadedStudents.length > 0 && (
                  <TouchableOpacity onPress={handleClearSetupStudentDraft}>
                    <Text
                      style={[styles.todayLink, { color: COLORS.absentText }]}
                    >
                      Clear
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity onPress={() => setShowTransferModal(true)}>
                  <Text style={styles.todayLink}>+ Add Student</Text>
                </TouchableOpacity>
              </View>
            </View>
            <TouchableOpacity
              style={styles.uploadBox}
              onPress={() => setShowRosterPrompt(true)}
            >
              <Text style={styles.uploadTitle}>
                {uploadedFileName
                  ? `📄 ${uploadedFileName}`
                  : "Select saved roster or upload Excel (.xlsx / .xls)"}
              </Text>
              <Text style={sharedStyles.subtitle}>
                {uploadedStudents.length > 0
                  ? `${uploadedStudents.length} students ready • ${
                      selectedRosterId
                        ? `${getRosterCycleInfo(selectedRosterId).count} / ${liveCycleLimit} sessions`
                        : `Cycle limit: ${liveCycleLimit}`
                    }`
                  : `Tap to choose from ${savedRosters.length} saved list(s) or upload new • Target: ${liveCycleLimit}`}
              </Text>
            </TouchableOpacity>

            {uploadedStudents.length > 0 && (
              <View style={{ marginTop: 12 }}>
                {uploadedStudents.map((st, idx) => (
                  <View
                    key={`${st.sn}-${st.id}-${idx}`}
                    style={styles.draftStudentRow}
                  >
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={styles.studentNameText}>
                        {st.sn}. {st.name}
                      </Text>
                      <Text style={sharedStyles.subtitle}>{st.id}</Text>
                    </View>
                    <TouchableOpacity
                      hitSlop={8}
                      onPress={() => handleRemoveUploadedStudent(st)}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={COLORS.absentText}
                      />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </View>

          <TouchableOpacity
            style={[sharedStyles.secondaryBtn, { marginBottom: 10 }]}
            onPress={() => setScreen("room")}
          >
            <Text style={sharedStyles.secondaryBtnText}>
              {selectedRoom
                ? `Room: ${selectedRoom.zone} · ${selectedRoom.label} (Change)`
                : "Select Teaching Room (Required)"}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            disabled={isCycleLimitOverMax}
            style={[
              sharedStyles.primaryBtn,
              { marginBottom: 24 },
              isCycleLimitOverMax && { opacity: 0.4 },
            ]}
            onPress={() => void handleCreateSessionQR()}
          >
            <Text style={sharedStyles.primaryBtnText}>Create List QR</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {screen === "room" && (
        <View style={{ flex: 1 }}>
          <View
            style={[
              sharedStyles.headerRow,
              { paddingHorizontal: 16, paddingTop: 12 },
            ]}
          >
            <TouchableOpacity onPress={() => setScreen("setup")}>
              <Text style={styles.backBtn}>‹ Back to Setup</Text>
            </TouchableOpacity>
            <Text style={sharedStyles.headerTitle}>Teaching Room</Text>
            <View style={{ width: 64 }} />
          </View>
          <SelectRoomScreen
            initialRoomId={selectedRoom?.id ?? null}
            onConfirmRoom={(room: TeachingRoom) => {
              setSelectedRoom(room);
              setScreen("setup");
            }}
          />
        </View>
      )}

      {screen === "qr" && activeSession && qrPayload && (
        <ScrollView
          style={sharedStyles.container}
          showsVerticalScrollIndicator={false}
        >
          <View style={sharedStyles.headerRow}>
            <TouchableOpacity onPress={() => setScreen("dashboard")}>
              <Text style={styles.backBtn}>‹ Dashboard</Text>
            </TouchableOpacity>
            <View
              style={[
                styles.badge,
                {
                  backgroundColor: activeSession.isOpen
                    ? COLORS.liveBg
                    : COLORS.absentBg,
                },
              ]}
            >
              <Text
                style={[
                  styles.badgeText,
                  {
                    color: activeSession.isOpen
                      ? COLORS.liveText
                      : COLORS.absentText,
                  },
                ]}
              >
                {activeSession.isOpen ? "LIVE • Waiting for Scans" : "Closed"}
              </Text>
            </View>
          </View>

          <Text style={sharedStyles.pageTitle}>Active Session QR</Text>
          <Text style={sharedStyles.subtitle}>
            {qrPayload.department ? `${qrPayload.department} • ` : ""}
            {activeSession.course} • Class {activeSession.classSection} •{" "}
            {activeSession.ethiopianDate}
          </Text>

          <View style={[sharedStyles.card, styles.qrContainer]}>
            {activeSession.isOpen ? (
              <>
                <QRCode
                  key={`${qrPayload.sessionId}-${qrPayload.token}`}
                  value={JSON.stringify(qrPayload)}
                  size={220}
                  color={COLORS.textPrimary}
                  backgroundColor={COLORS.white}
                />
                <Text style={[sharedStyles.subtitle, { marginTop: 14 }]}>
                  Connect to teacher Wi-Fi/hotspot &amp; scan to check in
                </Text>
                <Text
                  style={[
                    sharedStyles.subtitle,
                    {
                      marginTop: 4,
                      fontWeight: "700",
                      color: COLORS.textPrimary,
                    },
                  ]}
                >
                  {`Refreshes every 5 min • Next in ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`}
                </Text>
              </>
            ) : (
              <View style={{ alignItems: "center", paddingVertical: 20 }}>
                <Ionicons
                  name="lock-closed"
                  size={44}
                  color={COLORS.absentText}
                />
                <Text style={[styles.modalTitle, { marginTop: 12 }]}>
                  Session Is Closed
                </Text>
                <Text
                  style={[
                    sharedStyles.subtitle,
                    { textAlign: "center", marginTop: 6 },
                  ]}
                >
                  QR scanning is paused. Students who scan will see Session
                  Closed until reopened.
                </Text>
              </View>
            )}
          </View>

          <View style={[sharedStyles.card, styles.checkInRow]}>
            <View>
              <Text style={sharedStyles.cardLabel}>Check-ins</Text>
              <Text style={sharedStyles.subtitle}>
                {counts.attended} of {counts.total} students registered
              </Text>
            </View>
            <TouchableOpacity
              style={styles.liveListLink}
              onPress={() => setScreen("list")}
            >
              <Text style={{ color: COLORS.liveText, fontWeight: "600" }}>
                Open List ›
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[sharedStyles.primaryBtn, { marginBottom: 24 }]}
            onPress={() => void toggleSessionOpen()}
          >
            <Text style={sharedStyles.primaryBtnText}>
              {activeSession.isOpen ? "Close Session" : "Reopen Session"}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {screen === "student" && (
        <ScrollView
          style={sharedStyles.container}
          showsVerticalScrollIndicator={false}
        >
          <View style={{ marginTop: 10, marginBottom: 16 }}>
            <Text style={sharedStyles.pageTitle}>Student Check-In</Text>
            <Text style={sharedStyles.subtitle}>
              Enter your name and ID, save, connect to teacher Wi-Fi/hotspot,
              then scan QR
            </Text>
          </View>

          {lastScanStatus && (
            <View
              style={[
                sharedStyles.card,
                {
                  borderColor:
                    lastScanStatus.tone === "success"
                      ? COLORS.attendedText
                      : lastScanStatus.tone === "warning"
                        ? COLORS.excusedText
                        : COLORS.border,
                  marginBottom: 12,
                },
              ]}
            >
              <View style={styles.dateHeaderRow}>
                <Text
                  style={[
                    styles.studentNameText,
                    {
                      color:
                        lastScanStatus.tone === "success"
                          ? COLORS.attendedText
                          : lastScanStatus.tone === "warning"
                            ? COLORS.excusedText
                            : COLORS.textPrimary,
                    },
                  ]}
                >
                  {lastScanStatus.title}
                </Text>
                <Text style={sharedStyles.subtitle}>
                  {lastScanStatus.checkedAt}
                </Text>
              </View>
              <Text style={sharedStyles.subtitle}>
                {lastScanStatus.message}
              </Text>
            </View>
          )}

          {activeStudentSession && (
            <StudentTestStatusCard
              course={activeStudentSession.course}
              availableTest={availableTest}
              onRefresh={() =>
                void fetchAvailableTestForStudent(activeStudentSession)
              }
              onOpenTest={() => setShowTakeTestModal(true)}
              onExpired={() => {
                setShowTakeTestModal(false);
                setAvailableTest((prev) =>
                  prev ? { ...prev, isOpen: false, endsAt: null } : null,
                );
                openFancyPopup({
                  title: "Time Ended",
                  message:
                    "The test timer finished and the test is now closed.",
                  tone: "warning",
                });
              }}
            />
          )}

          <View style={sharedStyles.card}>
            <Text style={sharedStyles.cardLabel}>Student Full Name</Text>
            <TextInput
              style={[sharedStyles.input, { marginBottom: 14 }]}
              value={studentName}
              onChangeText={(t) => {
                setStudentName(t);
                setProfileSaved(false);
              }}
              placeholder="e.g. DEGINESH MESELE"
            />

            <Text style={sharedStyles.cardLabel}>Student ID</Text>
            <TextInput
              style={[sharedStyles.input, { marginBottom: 16 }]}
              value={studentId}
              onChangeText={(t) => {
                setStudentId(t);
                setProfileSaved(false);
              }}
              placeholder="e.g. D-01"
              autoCapitalize="characters"
            />

            <TouchableOpacity
              style={sharedStyles.primaryBtn}
              onPress={() => void handleSaveStudentProfile()}
            >
              <Text style={sharedStyles.primaryBtnText}>
                {profileSaved ? "Saved ✓" : "Save"}
              </Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.orDivider}>OR SCAN QR CODE</Text>

          <TouchableOpacity
            style={[sharedStyles.card, styles.scanCard]}
            onPress={() => void handleOpenScanner()}
          >
            <Text style={{ fontSize: 28, marginBottom: 6 }}>📷</Text>
            <Text style={styles.scanTitle}>Scan Teacher QR</Text>
            <Text style={sharedStyles.subtitle}>
              Position camera over teacher&apos;s session QR code
            </Text>
          </TouchableOpacity>

          <View
            style={[sharedStyles.card, { marginTop: 14, marginBottom: 24 }]}
          >
            <Text style={sharedStyles.cardLabel}>
              Student Check-In Log ({filteredStudentLogs.length})
            </Text>
            <Text style={[sharedStyles.subtitle, { marginTop: 2 }]}>
              Search by teacher name, course, or Ethiopian date
            </Text>
            <TextInput
              style={[sharedStyles.input, { marginTop: 10, marginBottom: 12 }]}
              value={logSearchQuery}
              onChangeText={setLogSearchQuery}
              placeholder="Search teacher, course, or date..."
            />

            {filteredStudentLogs.length === 0 ? (
              <Text style={sharedStyles.subtitle}>
                No check-in logs match your search yet.
              </Text>
            ) : (
              filteredStudentLogs.map((log) => (
                <View
                  key={log.id}
                  style={{
                    paddingVertical: 10,
                    borderTopWidth: 1,
                    borderTopColor: COLORS.border,
                  }}
                >
                  <Text style={styles.studentNameText}>
                    {log.course} • Class {log.classSection}
                  </Text>
                  <Text style={sharedStyles.subtitle}>
                    Teacher: {log.teacherName}
                  </Text>
                  <Text style={sharedStyles.subtitle}>
                    Date: {log.ethiopianDate} • Time: {log.checkedInAt}
                  </Text>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      )}

      {screen === "list" && activeSession && (
        <View style={sharedStyles.container}>
          <View style={sharedStyles.headerRow}>
            <TouchableOpacity onPress={() => setScreen("dashboard")}>
              <Text style={styles.backBtn}>‹ Back</Text>
            </TouchableOpacity>
            <View
              style={{ flexDirection: "row", gap: 12, alignItems: "center" }}
            >
              <TouchableOpacity onPress={() => setShowTransferModal(true)}>
                <Text style={styles.backBtn}>+ Transfer</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setScreen("qr")}>
                <Text style={styles.backBtn}>Show QR</Text>
              </TouchableOpacity>
            </View>
          </View>

          <Text style={sharedStyles.pageTitle}>Live Attendance</Text>
          <Text style={[sharedStyles.subtitle, { marginBottom: 4 }]}>
            {activeSession.ethiopianDate} • {activeSession.course} • Class{" "}
            {activeSession.classSection}
          </Text>
          <Text
            style={[
              sharedStyles.subtitle,
              { marginBottom: 4, fontWeight: "600", color: COLORS.textPrimary },
            ]}
          >
            Created at: {formatCreatedTimeLabel(activeSession)}
          </Text>
          <Text style={[sharedStyles.subtitle, { marginBottom: 6 }]}>
            Tap any student badge for manual check-in or status toggle; tap
            trash to remove a student.
          </Text>

          {orderedCycleSessions.length > 0 && (
            <Text style={[sharedStyles.subtitle, { marginBottom: 4 }]}>
              Days ({orderedCycleSessions.length}/{activeCycleTarget}):{" "}
              {sessionDateListText}
            </Text>
          )}

          {activeIntegrity && (
            <Text style={[sharedStyles.subtitle, { marginBottom: 8 }]}>
              Audit: {activeIntegrity.qrCount} QR •{" "}
              {activeIntegrity.manualCount} Manual (
              {activeIntegrity.manualAbsentCount} manual Absent)
            </Text>
          )}

          <TextInput
            style={[sharedStyles.input, { marginBottom: 8 }]}
            value={dateSearchQuery}
            onChangeText={setDateSearchQuery}
            placeholder="Search session by date (e.g. Tahsas 08)..."
          />
          {dateSearchQuery.trim().length > 0 && (
            <View style={{ marginBottom: 8, gap: 6 }}>
              {matchingDateSessions.length === 0 ? (
                <Text style={sharedStyles.subtitle}>
                  No session found for &ldquo;{dateSearchQuery.trim()}&rdquo;.
                </Text>
              ) : (
                matchingDateSessions.map((dSession) => (
                  <TouchableOpacity
                    key={dSession.id}
                    onPress={() => {
                      setActiveSessionId(dSession.id);
                      setDateSearchQuery("");
                    }}
                    style={[
                      styles.sectionPill,
                      dSession.id === activeSession.id &&
                        styles.sectionPillSelected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.sectionPillText,
                        dSession.id === activeSession.id &&
                          styles.sectionPillTextSelected,
                      ]}
                    >
                      Open {dSession.ethiopianDate} (
                      {
                        dSession.students.filter(
                          (st) => st.status === "Attended",
                        ).length
                      }
                      /{dSession.students.length} attended)
                    </Text>
                  </TouchableOpacity>
                ))
              )}
            </View>
          )}

          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 10,
              gap: 8,
            }}
          >
            <TouchableOpacity
              disabled={!previousSession}
              onPress={() => {
                if (previousSession) setActiveSessionId(previousSession.id);
              }}
              style={[
                styles.sectionPill,
                { flex: 1, alignItems: "center", paddingHorizontal: 8 },
                !previousSession && { opacity: 0.35 },
              ]}
            >
              <Text style={styles.sectionPillText}>‹ Prev Session</Text>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={!nextSession}
              onPress={() => {
                if (nextSession) setActiveSessionId(nextSession.id);
              }}
              style={[
                styles.sectionPill,
                { flex: 1, alignItems: "center", paddingHorizontal: 8 },
                !nextSession && { opacity: 0.35 },
              ]}
            >
              <Text style={styles.sectionPillText}>Next Session ›</Text>
            </TouchableOpacity>

            {activeCycleTarget > 1 && (
              <TouchableOpacity
                disabled={!canCreateNextSession}
                onPress={openQuickNewSessionModal}
                style={[
                  styles.sectionPill,
                  styles.sectionPillSelected,
                  { flex: 1, alignItems: "center", paddingHorizontal: 8 },
                  !canCreateNextSession && { opacity: 0.35 },
                ]}
              >
                <Text style={styles.sectionPillTextSelected}>
                  + New Session
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            style={[sharedStyles.primaryBtn, { marginBottom: 12 }]}
            onPress={() => setShowExcelModal(true)}
          >
            <Text style={sharedStyles.primaryBtnText}>
              Share / Export Excel (.xlsx)
            </Text>
          </TouchableOpacity>

          <View style={styles.summaryBar}>
            {(
              [
                { key: "ALL", label: `Total: ${counts.total}` },
                { key: "Attended", label: `✅ ${counts.attended}` },
                { key: "Absent", label: `❌ ${counts.absent}` },
                { key: "Excused", label: `⚠️ ${counts.excused}` },
              ] as const
            ).map((tab) => (
              <TouchableOpacity
                key={tab.key}
                onPress={() => setStatusFilter(tab.key)}
                style={[
                  styles.filterTab,
                  statusFilter === tab.key && styles.filterTabActive,
                ]}
              >
                <Text
                  style={[
                    styles.filterTabText,
                    statusFilter === tab.key && styles.filterTabTextActive,
                  ]}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <TextInput
            style={[sharedStyles.input, { marginBottom: 10 }]}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search student name or ID..."
          />

          <FlatList
            data={filteredStudents}
            keyExtractor={(item, index) => `${item.sn}-${item.id}-${index}`}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: 24 }}
            renderItem={({ item }) => (
              <View style={styles.studentRow}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={styles.studentNameText}>
                    {item.sn}. {item.name}
                  </Text>
                  <Text style={sharedStyles.subtitle}>
                    {item.id}
                    {item.checkedInAt
                      ? ` • Checked in ${item.checkedInAt}`
                      : ""}
                  </Text>
                </View>
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                >
                  <TouchableOpacity
                    onPress={() => void cycleStudentStatus(item)}
                  >
                    {renderStatusBadge(item)}
                  </TouchableOpacity>
                  {!activeSession.isLocked && (
                    <TouchableOpacity
                      hitSlop={8}
                      onPress={() => void handleRemoveSessionStudent(item)}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={COLORS.absentText}
                      />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}
          />
        </View>
      )}

      {/* Student Take Test Modal */}
      <Modal
        visible={showTakeTestModal && availableTest !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setShowTakeTestModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.fancyModalCard}>
            <Text style={styles.modalTitle}>{availableTest?.title}</Text>
            <Text style={styles.modalSubtitle}>
              Toggle answers for each question, then submit.
            </Text>
            <ScrollView style={{ maxHeight: 320, marginTop: 12 }}>
              {(availableTest?.questions?.length ?? 0) > 0
                ? availableTest!.questions!.map((q, qIdx) => {
                    const selectedChoice = testAnswers[qIdx] ?? -1;
                    const labels = ["A", "B", "C", "D"];
                    return (
                      <View key={q.id ?? qIdx} style={{ paddingVertical: 10 }}>
                        <Text style={styles.studentNameText}>
                          {qIdx + 1}. {q.prompt}
                        </Text>
                        <View style={{ gap: 6, marginTop: 8 }}>
                          {q.options.map((opt, optIdx) => {
                            const picked = selectedChoice === optIdx;
                            return (
                              <TouchableOpacity
                                key={optIdx}
                                style={[
                                  styles.sectionPill,
                                  picked && styles.sectionPillSelected,
                                ]}
                                onPress={() =>
                                  setTestAnswers((prev) => {
                                    const base =
                                      prev.length ===
                                      availableTest!.questions!.length
                                        ? [...prev]
                                        : Array(
                                            availableTest!.questions!.length,
                                          ).fill(0);
                                    base[qIdx] = optIdx;
                                    return base;
                                  })
                                }
                              >
                                <Text
                                  style={[
                                    styles.sectionPillText,
                                    picked && styles.sectionPillTextSelected,
                                  ]}
                                >
                                  {labels[optIdx] ?? optIdx + 1}. {opt}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })
                : testAnswers.map((ans, i) => (
                    <View key={i} style={styles.questionRow}>
                      <Text style={styles.studentNameText}>
                        Question {i + 1}
                      </Text>
                      <TouchableOpacity
                        style={[
                          styles.sectionPill,
                          ans === 1 && styles.sectionPillSelected,
                        ]}
                        onPress={() =>
                          setTestAnswers((prev) =>
                            prev.map((v, idx) =>
                              idx === i ? (v === 1 ? 0 : 1) : v,
                            ),
                          )
                        }
                      >
                        <Text
                          style={[
                            styles.sectionPillText,
                            ans === 1 && styles.sectionPillTextSelected,
                          ]}
                        >
                          {ans === 1 ? "Selected" : "Tap to Answer"}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ))}
            </ScrollView>

            <View style={styles.fancyActionRow}>
              <TouchableOpacity
                style={styles.fancyCloseBtn}
                onPress={() => setShowTakeTestModal(false)}
              >
                <Text style={styles.fancyCloseBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.fancyConfirmBtn}
                disabled={submittingTest}
                onPress={() => void handleSubmitStudentTest()}
              >
                <Text style={styles.fancyConfirmBtnText}>
                  {submittingTest ? "Submitting..." : "Submit Test"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Fancy New Session Date Pop-Up */}
      <Modal
        visible={showQuickDateModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowQuickDateModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.fancyModalCard}>
            <View style={styles.fancyBadgeRow}>
              <View
                style={[
                  styles.fancyTagPill,
                  { backgroundColor: COLORS.lightblue },
                ]}
              >
                <Ionicons
                  name="calendar"
                  size={14}
                  color={COLORS.textPrimary}
                />
                <Text style={styles.fancyTagText}>NEW CYCLE SESSION</Text>
              </View>
              <Text style={sharedStyles.subtitle}>Class {quickSection}</Text>
            </View>

            <Text style={[styles.modalTitle, { marginTop: 10 }]}>
              Schedule Next Session Date
            </Text>
            <Text style={styles.modalSubtitle}>
              Department and course are locked to this list. Pick the Ethiopian
              date to launch QR.
            </Text>

            <View style={styles.lockedFieldBox}>
              <Text style={styles.lockedFieldLabel}>DEPARTMENT (LOCKED)</Text>
              <Text style={styles.lockedFieldValue}>{quickDept}</Text>
            </View>

            <View style={[styles.lockedFieldBox, { marginTop: 8 }]}>
              <Text style={styles.lockedFieldLabel}>COURSE (LOCKED)</Text>
              <Text style={styles.lockedFieldValue}>{quickCourse}</Text>
            </View>

            <View style={[styles.dateHeaderRow, { marginTop: 14 }]}>
              <Text style={sharedStyles.cardLabel}>Session Date (E.C.)</Text>
              <TouchableOpacity
                onPress={() => {
                  const today = getTodayEthiopian();
                  setQuickMonth(today.month);
                  setQuickDay(today.day);
                  setQuickYear(today.year);
                }}
              >
                <Text style={styles.todayLink}>Today</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 10 }}
            >
              {ETHIOPIAN_MONTHS.map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[
                    styles.monthChip,
                    quickMonth === m && styles.sectionPillSelected,
                  ]}
                  onPress={() => setQuickMonth(m)}
                >
                  <Text
                    style={[
                      styles.sectionPillText,
                      quickMonth === m && styles.sectionPillTextSelected,
                    ]}
                  >
                    {m}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={sharedStyles.subtitle}>Day (1–30)</Text>
                <TextInput
                  style={[sharedStyles.input, { marginTop: 4 }]}
                  value={quickDay}
                  onChangeText={setQuickDay}
                  keyboardType="number-pad"
                  maxLength={2}
                  placeholder="08"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={sharedStyles.subtitle}>Year (E.C.)</Text>
                <TextInput
                  style={[sharedStyles.input, { marginTop: 4 }]}
                  value={quickYear}
                  onChangeText={setQuickYear}
                  keyboardType="number-pad"
                  maxLength={4}
                  placeholder="2019"
                />
              </View>
            </View>

            <View style={styles.fancyActionRow}>
              <TouchableOpacity
                style={styles.fancyCloseBtn}
                onPress={() => setShowQuickDateModal(false)}
              >
                <Text style={styles.fancyCloseBtnText}>Close</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.fancyConfirmBtn}
                onPress={() => void handleConfirmQuickNewSession()}
              >
                <Text style={styles.fancyConfirmBtnText}>Confirm</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Universal Fancy Pop-Up Modal */}
      <Modal
        visible={popup !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPopup(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.fancyModalCard}>
            <View style={styles.fancyBadgeRow}>
              <View
                style={[styles.fancyTagPill, { backgroundColor: popupMeta.bg }]}
              >
                <Ionicons
                  name={popupMeta.icon}
                  size={15}
                  color={popupMeta.color}
                />
                <Text style={[styles.fancyTagText, { color: popupMeta.color }]}>
                  {popupMeta.tag}
                </Text>
              </View>
            </View>

            <Text style={[styles.modalTitle, { marginTop: 10 }]}>
              {popup?.title}
            </Text>
            <Text
              style={[styles.modalSubtitle, { lineHeight: 19, marginTop: 6 }]}
            >
              {popup?.message}
            </Text>

            <View style={[styles.fancyActionRow, { marginTop: 16 }]}>
              {(popup?.buttons ?? [{ text: "OK", style: "default" }]).map(
                (btn, idx) => {
                  const isCancel = btn.style === "cancel";
                  const isDestructive = btn.style === "destructive";
                  return (
                    <TouchableOpacity
                      key={`${btn.text}-${idx}`}
                      style={[
                        isCancel
                          ? styles.fancyCloseBtn
                          : isDestructive
                            ? styles.fancyDestructiveBtn
                            : styles.fancyConfirmBtn,
                      ]}
                      onPress={() => {
                        const action = btn.onPress;
                        setPopup(null);
                        if (action) void action();
                      }}
                    >
                      <Text
                        style={[
                          isCancel
                            ? styles.fancyCloseBtnText
                            : styles.fancyConfirmBtnText,
                        ]}
                      >
                        {btn.text}
                      </Text>
                    </TouchableOpacity>
                  );
                },
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* Cycle Limit Reached / Export & Clean Modal */}
      <Modal
        visible={cycleModalRoster !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setCycleModalRoster(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.fancyModalCard}>
            <Text style={styles.modalTitle}>
              Cycle Complete (
              {cycleModalRoster
                ? `${getRosterCycleInfo(cycleModalRoster.id).count} / ${
                    getRosterCycleInfo(cycleModalRoster.id).cycleLimit
                  }`
                : ""}
              )
            </Text>
            <Text style={styles.modalSubtitle}>
              {cycleModalRoster
                ? `Export "${cycleModalRoster.title}" for Department Head & QA, then clean the sessions to start the next cycle.`
                : ""}
            </Text>

            {cycleModalRoster && (
              <>
                <TouchableOpacity
                  style={[sharedStyles.primaryBtn, { marginTop: 14 }]}
                  disabled={isExportingCycle}
                  onPress={() => void handleExportCycleReport(cycleModalRoster)}
                >
                  <Text style={sharedStyles.primaryBtnText}>
                    {isExportingCycle
                      ? "Exporting..."
                      : "1. Export Cycle Excel Report"}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modalSecondaryBtn,
                    !getRosterCycleInfo(cycleModalRoster.id).isExported && {
                      opacity: 0.45,
                    },
                  ]}
                  disabled={!getRosterCycleInfo(cycleModalRoster.id).isExported}
                  onPress={() => handleCleanExportedCycle(cycleModalRoster)}
                >
                  <Text style={styles.modalSecondaryText}>
                    2. Clean Sessions & Start Next Cycle
                  </Text>
                </TouchableOpacity>
              </>
            )}

            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setCycleModalRoster(null)}
            >
              <Text style={styles.modalCancelText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Roster Prompt Modal */}
      <Modal
        visible={showRosterPrompt}
        transparent
        animationType="fade"
        onRequestClose={() => setShowRosterPrompt(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.fancyModalCard}>
            <Text style={styles.modalTitle}>Student Roster</Text>
            <Text style={styles.modalSubtitle}>
              Pick from previously uploaded lists or upload a new Excel file.
            </Text>
            <TouchableOpacity
              style={[sharedStyles.primaryBtn, { marginTop: 14 }]}
              onPress={() => {
                setShowRosterPrompt(false);
                setShowSavedRosterList(true);
              }}
            >
              <Text style={sharedStyles.primaryBtnText}>
                List of Uploaded ({savedRosters.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalSecondaryBtn}
              onPress={() => void handleUploadNewRoster()}
            >
              <Text style={styles.modalSecondaryText}>Create New List</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setShowRosterPrompt(false)}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Saved Rosters Picker Modal */}
      <Modal
        visible={showSavedRosterList}
        transparent
        animationType="slide"
        onRequestClose={() => setShowSavedRosterList(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.fancyModalCard, { maxHeight: "75%" }]}>
            <Text style={styles.modalTitle}>Uploaded Rosters</Text>
            <Text style={styles.modalSubtitle}>
              Custom cycle length up to {MAX_CYCLE_SESSIONS} sessions per cycle.
            </Text>
            <ScrollView style={{ marginTop: 12 }}>
              {savedRosters.length === 0 ? (
                <Text style={sharedStyles.subtitle}>
                  No rosters saved yet. Tap &ldquo;Create New List&rdquo; below.
                </Text>
              ) : (
                savedRosters.map((roster) => {
                  const info = getRosterCycleInfo(roster.id);
                  return (
                    <View key={roster.id} style={styles.savedRosterRow}>
                      <TouchableOpacity
                        style={{ flex: 1 }}
                        onPress={() => void applySavedRoster(roster)}
                      >
                        <Text style={styles.savedRosterTitle}>
                          {roster.title} (Cycle {info.cycleNumber})
                        </Text>
                        <Text style={sharedStyles.subtitle}>
                          {roster.students.length} students • {info.count}/
                          {info.cycleLimit} sessions
                          {roster.classSection
                            ? ` • Class ${roster.classSection}`
                            : ""}
                        </Text>
                      </TouchableOpacity>
                      {info.isFull && (
                        <TouchableOpacity
                          onPress={() => {
                            setShowSavedRosterList(false);
                            setCycleModalRoster(roster);
                          }}
                          style={{ paddingHorizontal: 8 }}
                        >
                          <Text style={styles.todayLink}>Export/Clean</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        onPress={() => void handleDeleteSavedRoster(roster.id)}
                        style={{ paddingLeft: 6 }}
                      >
                        <Ionicons
                          name="trash-outline"
                          size={18}
                          color={COLORS.absentText}
                        />
                      </TouchableOpacity>
                    </View>
                  );
                })
              )}
            </ScrollView>
            <TouchableOpacity
              style={styles.modalSecondaryBtn}
              onPress={() => {
                setShowSavedRosterList(false);
                void handleUploadNewRoster();
              }}
            >
              <Text style={styles.modalSecondaryText}>Create New List</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setShowSavedRosterList(false)}
            >
              <Text style={styles.modalCancelText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Add Class Section Modal */}
      <Modal
        visible={showAddClassModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowAddClassModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.fancyModalCard}>
            <Text style={styles.modalTitle}>Add Class Section</Text>
            <Text style={styles.modalSubtitle}>
              Add another section such as G or H.
            </Text>
            <TextInput
              style={[sharedStyles.input, { marginTop: 12 }]}
              value={newClassInput}
              onChangeText={setNewClassInput}
              placeholder="e.g. G"
              autoCapitalize="characters"
            />
            <TouchableOpacity
              style={[sharedStyles.primaryBtn, { marginTop: 12 }]}
              onPress={() => void handleAddClassSection()}
            >
              <Text style={sharedStyles.primaryBtnText}>Save Class</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setShowAddClassModal(false)}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Add Transfer / Manual Student Modal */}
      <Modal
        visible={showTransferModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowTransferModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.fancyModalCard}>
            <Text style={styles.modalTitle}>Add Transfer / Manual Student</Text>
            <Text style={styles.modalSubtitle}>
              Add a student to the list and optionally save to Uploaded Rosters.
            </Text>
            <TextInput
              style={[sharedStyles.input, { marginTop: 12 }]}
              value={transferId}
              onChangeText={setTransferId}
              placeholder="Student ID (optional)"
              autoCapitalize="characters"
            />
            <TextInput
              style={[sharedStyles.input, { marginTop: 10 }]}
              value={transferName}
              onChangeText={setTransferName}
              placeholder="Full Name"
            />
            <TouchableOpacity
              style={styles.toggleSaveRow}
              onPress={() => setSaveAddedToRoster((prev) => !prev)}
            >
              <Ionicons
                name={saveAddedToRoster ? "checkbox" : "square-outline"}
                size={20}
                color={COLORS.textPrimary}
              />
              <Text style={styles.toggleSaveText}>
                Save in List of Uploaded (Saved Rosters)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[sharedStyles.primaryBtn, { marginTop: 12 }]}
              onPress={() => void handleAddTransferStudent()}
            >
              <Text style={sharedStyles.primaryBtnText}>Add Student</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setShowTransferModal(false)}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* QR Scanner Modal */}
      <Modal visible={scannerOpen} animationType="slide">
        <SafeAreaView style={{ flex: 1, backgroundColor: "#000" }}>
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={handleBarcodeScanned}
          />
          <View style={styles.scannerOverlay}>
            <Text style={styles.scannerText}>
              Align Teacher&apos;s Session QR inside the frame
            </Text>
            <TouchableOpacity
              style={[sharedStyles.secondaryBtn, { marginTop: 14 }]}
              onPress={() => setScannerOpen(false)}
            >
              <Text style={sharedStyles.secondaryBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
      <ExcelExportModal
        visible={showExcelModal}
        onClose={() => setShowExcelModal(false)}
        onShare={() => handleExportActiveSession("share")}
        onDownload={() => handleExportActiveSession("download")}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topSwitcher: {
    flexDirection: "row",
    backgroundColor: "#E4E4E7",
    marginHorizontal: 18,
    marginTop: 8,
    borderRadius: 12,
    padding: 3,
  },
  switchPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: "center",
  },
  switchPillActive: {
    backgroundColor: COLORS.white,
  },
  switchText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.textSecondary,
  },
  switchTextActive: {
    color: COLORS.textPrimary,
  },
  hotspotChipBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
  },
  hotspotChipText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  termChip: {
    alignSelf: "flex-start",
    backgroundColor: COLORS.bg,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    marginTop: 10,
  },
  termChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.textSecondary,
  },
  sectionHeading: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.textPrimary,
    marginBottom: 10,
  },
  pillWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  classChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.textPrimary,
  },
  sessionCardTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  miniStatsRow: {
    flexDirection: "row",
    gap: 14,
    marginTop: 10,
  },
  auditWarningText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.excusedText,
    marginTop: 6,
  },
  introbtn: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.textPrimary,
    backgroundColor: COLORS.lightblue,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 30,
    borderWidth: 1,
    borderColor: COLORS.borderBlue,
    opacity: 0.9,
    shadowColor: "#5a709a",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 1.41,
    elevation: 9,
  },
  guideSection: {
    marginTop: 18,
  },
  guideHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 10,
  },
  guideCard: {
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 14,
  },
  guideRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingBottom: 12,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  guideIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  guideTextCol: {
    flex: 1,
  },
  ruleLine: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 5,
  },
  guideItemText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.textSecondary,
  },
  doTag: {
    fontWeight: "700",
    color: COLORS.attendedText,
  },
  dontTag: {
    fontWeight: "700",
    color: COLORS.absentText,
  },
  classGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 10,
  },
  classGridItem: {
    width: "31.5%",
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
  },
  addClassGridItem: {
    borderStyle: "dashed",
    backgroundColor: COLORS.card,
  },
  bottomActionBar: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 16,
    backgroundColor: COLORS.bg,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  backBtn: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.textPrimary,
  },
  dateHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  todayLink: {
    fontSize: 12.5,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  sectionPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },
  monthChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
    marginRight: 6,
  },
  sectionPillSelected: {
    backgroundColor: COLORS.charcoal,
    borderColor: COLORS.charcoal,
  },
  sectionPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.textPrimary,
  },
  sectionPillTextSelected: {
    color: COLORS.white,
  },
  uploadBox: {
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: "center",
    backgroundColor: COLORS.card,
  },
  uploadTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.textPrimary,
    marginBottom: 4,
    textAlign: "center",
  },
  draftStudentRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
    marginBottom: 6,
  },
  toggleSaveRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
  },
  toggleSaveText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.textPrimary,
  },
  qrContainer: {
    alignItems: "center",
    paddingVertical: 28,
    marginTop: 14,
  },
  checkInRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  liveListLink: {
    backgroundColor: COLORS.liveBg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  orDivider: {
    textAlign: "center",
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.textSecondary,
    marginVertical: 10,
    letterSpacing: 0.8,
  },
  scanCard: {
    alignItems: "center",
    paddingVertical: 24,
  },
  scanTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.textPrimary,
    marginBottom: 4,
  },
  summaryBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 10,
    gap: 6,
  },
  filterTab: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: "center",
  },
  filterTabActive: {
    backgroundColor: COLORS.charcoal,
    borderColor: COLORS.charcoal,
  },
  filterTabText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.textPrimary,
  },
  filterTabTextActive: {
    color: COLORS.white,
  },
  studentRow: {
    backgroundColor: COLORS.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  studentNameText: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: "700",
  },
  questionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  scannerOverlay: {
    padding: 20,
    backgroundColor: "rgba(0,0,0,0.8)",
  },
  scannerText: {
    color: COLORS.white,
    textAlign: "center",
    fontSize: 15,
    fontWeight: "600",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    padding: 20,
  },
  fancyModalCard: {
    backgroundColor: COLORS.white,
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 12,
  },
  fancyBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  fancyTagPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  fancyTagText: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.6,
    color: COLORS.textPrimary,
  },
  lockedFieldBox: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  lockedFieldLabel: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.5,
    color: COLORS.textSecondary,
  },
  lockedFieldValue: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.textPrimary,
    marginTop: 2,
  },
  fancyActionRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 18,
  },
  fancyCloseBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
    alignItems: "center",
  },
  fancyCloseBtnText: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  fancyConfirmBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: COLORS.charcoal,
    alignItems: "center",
  },
  fancyDestructiveBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: COLORS.absentText,
    alignItems: "center",
  },
  fancyConfirmBtnText: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.white,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  modalSubtitle: {
    fontSize: 13,
    color: COLORS.textSecondary,
    marginTop: 4,
  },
  modalSecondaryBtn: {
    marginTop: 10,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
    alignItems: "center",
  },
  modalSecondaryText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.textPrimary,
  },
  modalCancelBtn: {
    marginTop: 10,
    paddingVertical: 8,
    alignItems: "center",
  },
  modalCancelText: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  savedRosterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  savedRosterTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  sessionCardRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sessionDeleteBtn: {
    padding: 8,
    borderRadius: 8,
  },
  testBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
    marginTop: 3,
  },
});
