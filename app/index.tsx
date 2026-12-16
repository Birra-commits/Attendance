import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  BarcodeScanningResult,
  CameraView,
  useCameraPermissions,
} from "expo-camera";
import { useEffect, useMemo, useState } from "react";
import {
  Alert,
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
import QRCode from "react-native-qrcode-svg";
import { SafeAreaView } from "react-native-safe-area-context";
import OnboardingScreens from "../src/components/OnboardingScreens";
import { COLORS, sharedStyles } from "../src/theme/styles";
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

type ScreenName = "dashboard" | "setup" | "qr" | "student" | "list";
type StatusFilter = "ALL" | AttendanceStatus;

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
}

const STORAGE_SESSIONS_KEY = "@attendance_sessions_v1";
const STORAGE_STUDENT_PROFILE_KEY = "@student_profile_v1";
const STORAGE_STUDENT_LOG_KEY = "@student_checkin_log_v1";
const STORAGE_ONBOARDING_KEY = "@onboarding_completed_v1";
const STORAGE_CLASS_SECTIONS_KEY = "@attendance_class_sections_v1";
const STORAGE_STAFF_PROFILE_KEY = "@attendance_staff_profile_v1";
const STORAGE_CYCLE_STATES_KEY = "@attendance_cycle_states_v1";
const DEFAULT_CLASS_SECTIONS: string[] = ["A", "B", "C", "D", "E", "F"];
const QR_REFRESH_MS = 120_000; // 2 minutes

function createQrToken(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

export default function Index() {
  const [screen, setScreen] = useState<ScreenName>("dashboard");
  const [sessions, setSessions] = useState<ExtendedSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(false);
  const [onboardingChecked, setOnboardingChecked] = useState<boolean>(false);

  // Persisted Teacher & Department Head Profile
  const [staffProfile, setStaffProfile] = useState<StaffProfile>({
    teacherName: "",
    departmentHeadName: "",
  });
  const [staffSavedBanner, setStaffSavedBanner] = useState<boolean>(false);

  // Configurable Cycle Length (1..20, max 20) & Cycle State per Roster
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
    "CS 301 - Intro to Software Eng.",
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

  // Transfer Student Modal State
  const [showTransferModal, setShowTransferModal] = useState<boolean>(false);
  const [transferId, setTransferId] = useState<string>("");
  const [transferName, setTransferName] = useState<string>("");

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

  // Live List Filter State
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

  // 2-Minute Rotating QR Token State
  const [qrToken, setQrToken] = useState<string>(() => createQrToken());
  const [qrExpiresAt, setQrExpiresAt] = useState<number>(
    () => Date.now() + QR_REFRESH_MS,
  );
  const [secondsLeft, setSecondsLeft] = useState<number>(120);

  useEffect(() => {
    (async () => {
      try {
        const onboarded = await AsyncStorage.getItem(STORAGE_ONBOARDING_KEY);
        setShowOnboarding(onboarded !== "true");
        setOnboardingChecked(true);

        const savedSessions = await AsyncStorage.getItem(STORAGE_SESSIONS_KEY);
        if (savedSessions) {
          const parsed: ExtendedSession[] = JSON.parse(savedSessions);
          setSessions(parsed);
          if (parsed.length > 0) setActiveSessionId(parsed[0].id);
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
          setStudentLogs(parsedLogs);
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
          setCycleStates(JSON.parse(cyclesRaw));
        }

        const rostersRaw = await AsyncStorage.getItem(SAVED_ROSTERS_KEY);
        if (rostersRaw) {
          const parsedRosters: SavedRoster[] = JSON.parse(rostersRaw);
          setSavedRosters(parsedRosters);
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

  useEffect(() => {
    if (screen !== "qr" || !activeSession?.isOpen) return;

    let currentExpiry = Date.now() + QR_REFRESH_MS;
    setQrToken(createQrToken());
    setQrExpiresAt(currentExpiry);
    setSecondsLeft(120);

    const refreshInterval = setInterval(() => {
      currentExpiry = Date.now() + QR_REFRESH_MS;
      setQrToken(createQrToken());
      setQrExpiresAt(currentExpiry);
      setSecondsLeft(120);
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

  const persistSessions = async (updated: ExtendedSession[]): Promise<void> => {
    setSessions(updated);
    await AsyncStorage.setItem(STORAGE_SESSIONS_KEY, JSON.stringify(updated));
  };

  const persistSavedRosters = async (
    nextList: SavedRoster[],
  ): Promise<void> => {
    setSavedRosters(nextList);
    await AsyncStorage.setItem(SAVED_ROSTERS_KEY, JSON.stringify(nextList));
  };

  const persistCycleStates = async (
    nextStates: Record<string, RosterCycleState>,
  ): Promise<void> => {
    setCycleStates(nextStates);
    await AsyncStorage.setItem(
      STORAGE_CYCLE_STATES_KEY,
      JSON.stringify(nextStates),
    );
  };

  const appendStudentCheckInLog = async (params: {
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

    const nextLogs = [entry, ...studentLogs];
    setStudentLogs(nextLogs);
    await AsyncStorage.setItem(
      STORAGE_STUDENT_LOG_KEY,
      JSON.stringify(nextLogs),
    );
  };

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
    const cycleNum = cycleStates[rosterId]?.cycleNumber ?? 1;
    return sessions.filter(
      (s) => s.rosterId === rosterId && (s.cycleNumber ?? 1) === cycleNum,
    );
  };

  const getRosterCycleInfo = (rosterId: string) => {
    const state: RosterCycleState = cycleStates[rosterId] ?? {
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

  const handleDeleteSession = (sessionId: string, label: string) => {
    Alert.alert(
      "Delete Session",
      `Remove "${label}" and its attendance records to free storage?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            const updatedSessions = sessions.filter((s) => s.id !== sessionId);
            await persistSessions(updatedSessions);

            if (activeSessionId === sessionId) {
              setActiveSessionId(updatedSessions[0]?.id ?? null);
            }
          },
        },
      ],
    );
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

  const handleAddClassSection = async () => {
    const cleaned = newClassInput.trim().toUpperCase();
    if (!cleaned) {
      Alert.alert("Missing Section", "Enter a section label like G or H.");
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

  const deduplicateStudents = (
    list: { id: string; name: string; status?: AttendanceStatus }[],
  ): AuditedStudent[] => {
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
  };

  const applySavedRoster = async (roster: SavedRoster) => {
    const chosenLimit = clampCycleLimit(cycleLimitInput);
    const existingState = cycleStates[roster.id];
    const effectiveLimit = existingState
      ? clampCycleLimit(existingState.cycleLimit)
      : chosenLimit;

    if (!existingState) {
      await persistCycleStates({
        ...cycleStates,
        [roster.id]: {
          rosterId: roster.id,
          cycleLimit: effectiveLimit,
          cycleNumber: 1,
          isExported: false,
        },
      });
    } else {
      setCycleLimitInput(String(effectiveLimit));
    }

    const cycleInfo = {
      ...getRosterCycleInfo(roster.id),
      cycleLimit: effectiveLimit,
      isFull: getRosterCycleSessions(roster.id).length >= effectiveLimit,
    };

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
        Alert.alert(
          "Empty File",
          "No valid student rows with ID and Name were found after skipping blank rows/columns.",
        );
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
        Alert.alert(
          "Existing Roster Loaded",
          `Matched "${updatedRoster.title}" (${cleanUniqueStudents.length} unique students) and kept its existing cycle progress.`,
        );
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
        ...cycleStates,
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

      Alert.alert(
        "Roster Saved",
        `Saved "${newRoster.title}" (${cleanUniqueStudents.length} students) with a ${limitForRoster}-session cycle limit.`,
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not read Excel file.";
      Alert.alert("Upload Failed", message);
    }
  };

  const handleDeleteSavedRoster = async (rosterId: string) => {
    const filteredRosters = savedRosters.filter((r) => r.id !== rosterId);
    await persistSavedRosters(filteredRosters);

    const nextCycles = { ...cycleStates };
    delete nextCycles[rosterId];
    await persistCycleStates(nextCycles);

    const remainingSessions = sessions.filter((s) => s.rosterId !== rosterId);
    if (remainingSessions.length !== sessions.length) {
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
    if (cycleSessions.length === 0) {
      Alert.alert(
        "No Sessions",
        "There are no sessions to export for this cycle.",
      );
      return;
    }

    setIsExportingCycle(true);
    try {
      const shared = await exportSessionsToStyledExcel({
        sessions: cycleSessions as CycleSessionData[],
        rosterStudents: roster.students,
        course: course.trim() || cycleSessions[0].course,
        classSection: roster.classSection || classSection,
        staffProfile,
      });

      if (shared) {
        const currentState = cycleStates[roster.id] ?? {
          rosterId: roster.id,
          cycleLimit: clampCycleLimit(cycleLimitInput),
          cycleNumber: 1,
          isExported: false,
        };
        const updatedStates = {
          ...cycleStates,
          [roster.id]: {
            ...currentState,
            isExported: true,
            lastExportedAt: new Date().toISOString(),
          },
        };
        await persistCycleStates(updatedStates);

        const lockedIds = new Set(cycleSessions.map((s) => s.id));
        const updatedSessions = sessions.map((s) =>
          lockedIds.has(s.id) ? { ...s, isLocked: true, isOpen: false } : s,
        );
        await persistSessions(updatedSessions);

        Alert.alert(
          "Report Exported",
          "Export succeeded. You can now clean these cycle sessions and start the next cycle.",
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not export Excel report.";
      Alert.alert("Export Failed", msg);
    } finally {
      setIsExportingCycle(false);
    }
  };

  const handleCleanExportedCycle = async (roster: SavedRoster) => {
    const info = getRosterCycleInfo(roster.id);
    if (!info.isExported) {
      Alert.alert(
        "Export Required First",
        "Please download/share the Excel report before cleaning this cycle.",
      );
      return;
    }

    Alert.alert(
      "Clean Sessions & Start Next Cycle",
      `This will clear the ${info.count} exported sessions for "${roster.title}" and start Cycle ${info.cycleNumber + 1}. Your student list stays saved.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clean Now",
          style: "destructive",
          onPress: async () => {
            const idsToRemove = new Set(info.sessions.map((s) => s.id));
            const remaining = sessions.filter((s) => !idsToRemove.has(s.id));
            await persistSessions(remaining);

            if (activeSessionId && idsToRemove.has(activeSessionId)) {
              setActiveSessionId(remaining[0]?.id ?? null);
            }

            const nextLimit = clampCycleLimit(cycleLimitInput);
            const nextCycleNum = info.cycleNumber + 1;
            await persistCycleStates({
              ...cycleStates,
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

            Alert.alert(
              "Cycle Cleaned",
              `"${roster.title}" is now ready for Cycle ${nextCycleNum} (0 / ${nextLimit} sessions).`,
            );
          },
        },
      ],
    );
  };

  const handleAddTransferStudent = async () => {
    const cleanId = transferId.trim();
    const cleanName = transferName.trim();

    if (!cleanName && !cleanId) {
      Alert.alert(
        "Missing Student Info",
        "Enter a Student ID or Full Name for the transfer student.",
      );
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
        Alert.alert(
          "Session Locked",
          "This exported cycle session is locked and cannot be edited.",
        );
        return;
      }

      const duplicate = findDuplicateStudent(
        activeSession.students,
        tempId,
        displayName,
      );
      if (duplicate) {
        Alert.alert(
          "Duplicate Student",
          `${duplicate.name} (${duplicate.id}) is already in this session list.`,
        );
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

      const updatedSessions = sessions.map((s) =>
        s.id === activeSession.id
          ? { ...s, students: [...s.students, newStudent] }
          : s,
      );
      await persistSessions(updatedSessions);
    } else {
      const duplicate = findDuplicateStudent(
        uploadedStudents,
        tempId,
        displayName,
      );
      if (duplicate) {
        Alert.alert(
          "Duplicate Student",
          `${duplicate.name} (${duplicate.id}) is already in the selected student list.`,
        );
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
      setUploadedStudents((prev) => [...prev, newStudent]);
    }

    setTransferId("");
    setTransferName("");
    setShowTransferModal(false);
    Alert.alert("Transfer Added", `${displayName} (${tempId}) added.`);
  };

  const handleCreateSessionQR = async () => {
    if (!course.trim()) {
      Alert.alert("Missing Course", "Please enter a course title.");
      return;
    }
    if (uploadedStudents.length === 0) {
      Alert.alert(
        "Missing Student List",
        "Please select a saved roster or upload a student Excel (.xlsx) list first.",
      );
      return;
    }

    const chosenLimit = clampCycleLimit(cycleLimitInput);
    setCycleLimitInput(String(chosenLimit));

    if (selectedRosterId) {
      const matchedRoster = savedRosters.find((r) => r.id === selectedRosterId);
      const prevState = cycleStates[selectedRosterId];
      const nextStates: Record<string, RosterCycleState> = {
        ...cycleStates,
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
      day: ethDay,
      year: ethYear,
    });

    const cycleNumber = selectedRosterId
      ? (cycleStates[selectedRosterId]?.cycleNumber ?? 1)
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
      course: course.trim(),
      classSection: classSection as ClassSection,
      ethiopianDate,
      createdAtTime: nowTime,
      isOpen: true,
      isLocked: false,
      students: deduplicateStudents(uploadedStudents),
    };

    const updated = [newSession, ...sessions];
    await persistSessions(updated);
    setActiveSessionId(newSession.id);
    setQrToken(createQrToken());
    setQrExpiresAt(Date.now() + QR_REFRESH_MS);
    setSecondsLeft(120);
    setScreen("qr");
  };

  const handleSaveStudentProfile = async () => {
    if (!studentName.trim() || !studentId.trim()) {
      Alert.alert(
        "Required Fields",
        "Please enter both your Full Name and Student ID before saving.",
      );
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
    Alert.alert(
      "Saved",
      "Your Name and Student ID are saved. Ready to scan QR.",
    );
  };

  const markStudentPresent = async (
    sessionIdFromQr: string,
    qrTeacherName?: string,
  ) => {
    const targetSession =
      sessions.find((s) => s.id === sessionIdFromQr) ?? activeSession;

    if (!targetSession) {
      Alert.alert("Session Not Found", "No matching active session was found.");
      return;
    }
    if (!targetSession.isOpen || targetSession.isLocked) {
      Alert.alert(
        "Session Closed",
        "The teacher has closed or finalized this QR session.",
      );
      return;
    }

    const normalizedId = normalizeId(studentId);
    const normalizedName = normalizeName(studentName);

    let matchIndex = -1;
    if (normalizedId) {
      matchIndex = targetSession.students.findIndex(
        (st) => normalizeId(st.id) === normalizedId,
      );
    }
    if (matchIndex === -1 && normalizedName) {
      matchIndex = targetSession.students.findIndex(
        (st) => normalizeName(st.name) === normalizedName,
      );
    }

    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    if (matchIndex === -1) {
      const flaggedStudent: AuditedStudent = {
        sn: targetSession.students.length + 1,
        id: studentId.trim() || `CHK-${Date.now().toString().slice(-4)}`,
        name: `${studentName.trim() || "Student"} (Check Spelling/ID)`,
        status: "Attended",
        checkedInAt: nowTime,
        source: "qr",
        markedAt: new Date().toISOString(),
      };
      const updatedSessions = sessions.map((s) =>
        s.id === targetSession.id
          ? { ...s, students: [...s.students, flaggedStudent] }
          : s,
      );
      await persistSessions(updatedSessions);
      await appendStudentCheckInLog({
        session: targetSession,
        checkedInAt: nowTime,
        resolvedName: studentName.trim() || "Student",
        resolvedId: studentId.trim() || flaggedStudent.id,
        qrTeacherName: qrTeacherName ?? scannedTeacherName,
      });
      setActiveSessionId(targetSession.id);
      Alert.alert(
        "Recorded for Review ⚠️",
        `Marked Attended via QR and added to Class ${targetSession.classSection} for teacher review.`,
        [{ text: "View List", onPress: () => setScreen("list") }],
      );
      return;
    }

    const matchedStudent = targetSession.students[matchIndex];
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

    const updatedSessions = sessions.map((s) =>
      s.id === targetSession.id ? { ...s, students: updatedStudents } : s,
    );

    await persistSessions(updatedSessions);
    await appendStudentCheckInLog({
      session: targetSession,
      checkedInAt: nowTime,
      resolvedName: matchedStudent.name,
      resolvedId: matchedStudent.id,
      qrTeacherName: qrTeacherName ?? scannedTeacherName,
    });
    setActiveSessionId(targetSession.id);
    Alert.alert(
      "Attended ✅",
      `${matchedStudent.name} (${matchedStudent.id}) marked Attended via QR.`,
      [{ text: "View List", onPress: () => setScreen("list") }],
    );
  };

  const handleOpenScanner = async () => {
    if (!studentName.trim() && !studentId.trim()) {
      Alert.alert(
        "Enter Details First",
        "Please enter your Name or Student ID and tap Save first.",
      );
      return;
    }
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        Alert.alert(
          "Permission Needed",
          "Camera permission is required to scan QR codes.",
        );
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
        Alert.alert(
          "Invalid QR",
          "This QR code is not a valid class session code.",
        );
        return;
      }
      if (
        typeof payload.expiresAt === "number" &&
        Date.now() > payload.expiresAt
      ) {
        Alert.alert(
          "Expired QR Code",
          "This QR code expired because it refreshes every 2 minutes. Scan the current QR displayed by your teacher.",
        );
        return;
      }
      setScannedTeacherName(payload.teacherName ?? "");
      void markStudentPresent(payload.sessionId, payload.teacherName);
    } catch {
      Alert.alert("Invalid QR", "Could not read session data from QR code.");
    }
  };

  const cycleStudentStatus = async (student: AuditedStudent) => {
    if (!activeSession) return;
    if (activeSession.isLocked) {
      Alert.alert(
        "Session Locked",
        "This cycle report has already been exported and locked.",
      );
      return;
    }

    const order: AttendanceStatus[] = ["Attended", "Excused", "Absent"];
    const nextStatus =
      order[(order.indexOf(student.status) + 1) % order.length];

    const updatedStudents: AuditedStudent[] = activeSession.students.map(
      (st) =>
        st.id === student.id && st.sn === student.sn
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

    const updatedSessions = sessions.map((s) =>
      s.id === activeSession.id ? { ...s, students: updatedStudents } : s,
    );
    await persistSessions(updatedSessions);
  };

  const toggleSessionOpen = async () => {
    if (!activeSession || activeSession.isLocked) return;
    const updatedSessions = sessions.map((s) =>
      s.id === activeSession.id ? { ...s, isOpen: !s.isOpen } : s,
    );
    await persistSessions(updatedSessions);
  };

  const handleExportActiveSession = async () => {
    if (!activeSession) return;
    const matchingRoster = activeSession.rosterId
      ? savedRosters.find((r) => r.id === activeSession.rosterId)
      : undefined;
    const batch = activeSession.rosterId
      ? getRosterCycleSessions(activeSession.rosterId)
      : [activeSession];

    try {
      await exportSessionsToStyledExcel({
        sessions: batch as CycleSessionData[],
        rosterStudents: matchingRoster?.students,
        course: activeSession.course,
        classSection: activeSession.classSection,
        staffProfile,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not export Excel file.";
      Alert.alert("Export Failed", msg);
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
            ✅ Attended{student.source === "qr" ? " • QR" : ""}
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
              <TouchableOpacity onPress={() => setShowOnboarding(true)}>
                <Text style={styles.introbtn}>✦</Text>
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
                  (Max {MAX_CYCLE_SESSIONS})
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
            {sessions.length === 0 ? (
              <View style={sharedStyles.card}>
                <Text style={sharedStyles.subtitle}>
                  No sessions yet. Tap &ldquo;New Attendance Session&rdquo;
                  below and upload your Excel roster.
                </Text>
              </View>
            ) : (
              sessions.map((item) => {
                const att = item.students.filter(
                  (s) => s.status === "Attended",
                ).length;
                const abs = item.students.filter(
                  (s) => s.status === "Absent",
                ).length;
                const exc = item.students.filter(
                  (s) => s.status === "Excused",
                ).length;
                const integrity = analyzeSessionIntegrity(item);

                return (
                  <View
                    key={item.id}
                    style={[sharedStyles.card, styles.sessionCardRow]}
                  >
                    <TouchableOpacity
                      style={{ flex: 1 }}
                      onPress={() => {
                        setActiveSessionId(item.id);
                        setScreen("list");
                      }}
                    >
                      <Text style={styles.sessionCardTitle}>
                        {item.ethiopianDate} • Class {item.classSection}
                        {item.isLocked ? " 🔒" : ""}
                      </Text>
                      <Text style={sharedStyles.subtitle}>
                        {item.department ? `${item.department} • ` : ""}
                        {item.course}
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
                      onPress={() =>
                        handleDeleteSession(
                          item.id,
                          `${item.course} (${item.ethiopianDate})`,
                        )
                      }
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
            {activeSession && (
              <TouchableOpacity
                style={[sharedStyles.secondaryBtn, { marginTop: 8 }]}
                onPress={() => setScreen("list")}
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
                    doText: "Verify the Ethiopian Calendar date (E.C.) first.",
                    dontText: "Leave an outdated date on saved records.",
                  },
                  {
                    num: "4",
                    icon: "qr-code-outline" as const,
                    doText: "Display the session QR clearly for seat scanning.",
                    dontText: "Reuse an old QR code from an earlier class.",
                  },
                  {
                    num: "5",
                    icon: "person-outline" as const,
                    doText:
                      "Have students save their Name & ID once before scanning.",
                    dontText: "Allow check-ins with blank student profiles.",
                  },
                  {
                    num: "6",
                    icon: "checkmark-done-outline" as const,
                    doText:
                      "Review Attended, Absent & Excused statuses or add transfers live.",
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
              onBlur={() =>
                setCycleLimitInput(String(clampCycleLimit(cycleLimitInput)))
              }
              keyboardType="number-pad"
              maxLength={2}
              placeholder="20"
            />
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
                Date (Ethiopian Calendar)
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
                />
              </View>
            </View>
          </View>

          <View style={sharedStyles.card}>
            <View style={styles.dateHeaderRow}>
              <Text style={sharedStyles.cardLabel}>Student List</Text>
              <TouchableOpacity onPress={() => setShowTransferModal(true)}>
                <Text style={styles.todayLink}>+ Add Student</Text>
              </TouchableOpacity>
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
                        ? `${getRosterCycleInfo(selectedRosterId).count} / ${
                            getRosterCycleInfo(selectedRosterId).cycleLimit
                          } sessions`
                        : `Cycle limit: ${currentCycleLimit}`
                    }`
                  : `Tap to choose from ${savedRosters.length} saved list(s) or upload new`}
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[sharedStyles.primaryBtn, { marginBottom: 24 }]}
            onPress={() => void handleCreateSessionQR()}
          >
            <Text style={sharedStyles.primaryBtnText}>Create List QR</Text>
          </TouchableOpacity>
        </ScrollView>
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
            <QRCode
              key={`${qrPayload.sessionId}-${qrPayload.token}`}
              value={JSON.stringify(qrPayload)}
              size={220}
              color={COLORS.textPrimary}
              backgroundColor={COLORS.white}
            />
            <Text style={[sharedStyles.subtitle, { marginTop: 14 }]}>
              Students: Scan this code to check in
            </Text>
            <Text
              style={[
                sharedStyles.subtitle,
                { marginTop: 4, fontWeight: "700", color: COLORS.textPrimary },
              ]}
            >
              {activeSession.isOpen
                ? `Refreshes every 2 min • Next in ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`
                : "Session closed — QR scanning paused"}
            </Text>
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
              Enter your name and ID, save, then scan your teacher&apos;s QR
            </Text>
          </View>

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
            <View style={{ flexDirection: "row", gap: 14 }}>
              <TouchableOpacity onPress={() => setShowTransferModal(true)}>
                <Text style={styles.backBtn}>+ Transfer</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setScreen("qr")}>
                <Text style={styles.backBtn}>Show QR</Text>
              </TouchableOpacity>
            </View>
          </View>

          <Text style={sharedStyles.pageTitle}>Live Attendance</Text>
          <Text style={[sharedStyles.subtitle, { marginBottom: 8 }]}>
            {activeSession.ethiopianDate} • {activeSession.course} • Class{" "}
            {activeSession.classSection}
          </Text>

          {activeIntegrity && (
            <Text style={[sharedStyles.subtitle, { marginBottom: 10 }]}>
              Audit: {activeIntegrity.qrCount} QR •{" "}
              {activeIntegrity.manualCount} Manual (
              {activeIntegrity.manualAbsentCount} manual Absent)
            </Text>
          )}

          <TouchableOpacity
            style={[sharedStyles.primaryBtn, { marginBottom: 12 }]}
            onPress={() => void handleExportActiveSession()}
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
            keyExtractor={(item) => `${item.sn}-${item.id}`}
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
                <TouchableOpacity onPress={() => void cycleStudentStatus(item)}>
                  {renderStatusBadge(item)}
                </TouchableOpacity>
              </View>
            )}
          />
        </View>
      )}

      {/* Cycle Limit Reached / Export & Clean Modal */}
      <Modal
        visible={cycleModalRoster !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setCycleModalRoster(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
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
                  onPress={() =>
                    void handleCleanExportedCycle(cycleModalRoster)
                  }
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
          <View style={styles.modalCard}>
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
          <View style={[styles.modalCard, { maxHeight: "75%" }]}>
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
          <View style={styles.modalCard}>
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

      {/* Add Transfer Student Modal */}
      <Modal
        visible={showTransferModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowTransferModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Add Transfer Student</Text>
            <Text style={styles.modalSubtitle}>
              Add a new or transfer student to the roster.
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
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    backgroundColor: COLORS.white,
    borderRadius: 14,
    padding: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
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
});

// introbtn: {
//     fontSize: 15,
//     fontWeight: "700",
//     color: COLORS.textPrimary,
//     backgroundColor: COLORS.lightblue,
//     paddingHorizontal: 10,
//     paddingVertical: 6,
//     borderRadius: 8,
//     borderWidth: 1,
//     borderColor: COLORS.borderBlue,
//     opacity: 0.9,
//     shadowColor: "#5a709a",
//     shadowOffset: { width: 0, height: 1 },
//     shadowOpacity: 0.2,
//     shadowRadius: 1.41,
//     elevation: 9,
//   },

{
  /* <TouchableOpacity onPress={() => setShowOnboarding(true)}>
                <Text style={styles.introbtn}>✦ Intro</Text>
              </TouchableOpacity> */
}
