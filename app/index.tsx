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
  AttendanceSession,
  AttendanceStatus,
  ClassSection,
  ETHIOPIAN_MONTHS,
  EthiopianMonth,
  StudentRecord,
  exportAttendanceToExcel,
  formatEthiopianDate,
  getTodayEthiopian,
  pickAndParseRosterExcel,
} from "../src/utils/attendanceUtils";

type ScreenName = "dashboard" | "setup" | "qr" | "student" | "list";
type StatusFilter = "ALL" | AttendanceStatus;

interface StudentProfile {
  name: string;
  id: string;
}

interface QrSessionPayload {
  sessionId: string;
  department?: string;
  course: string;
  classSection: string;
  ethiopianDate: string;
}

const STORAGE_SESSIONS_KEY = "@attendance_sessions_v1";
const STORAGE_STUDENT_PROFILE_KEY = "@student_profile_v1";
const STORAGE_ONBOARDING_KEY = "@onboarding_completed_v1";
const STORAGE_CLASS_SECTIONS_KEY = "@attendance_class_sections_v1";
const DEFAULT_CLASS_SECTIONS: string[] = ["A", "B", "C", "D", "E", "F"];

export default function Index() {
  const [screen, setScreen] = useState<ScreenName>("dashboard");
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(false);
  const [onboardingChecked, setOnboardingChecked] = useState<boolean>(false);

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
  const [ethDateSeed, setEthDateSeed] = useState(() => getTodayEthiopian());
  const [ethMonth, setEthMonth] = useState<EthiopianMonth>(ethDateSeed.month);
  const [ethDay, setEthDay] = useState<string>(ethDateSeed.day);
  const [ethYear, setEthYear] = useState<string>(ethDateSeed.year);
  const [uploadedFileName, setUploadedFileName] = useState<string>("");
  const [uploadedStudents, setUploadedStudents] = useState<StudentRecord[]>([]);

  // Saved Rosters Modal State
  const [savedRosters, setSavedRosters] = useState<SavedRoster[]>([]);
  const [showRosterPrompt, setShowRosterPrompt] = useState<boolean>(false);
  const [showSavedRosterList, setShowSavedRosterList] =
    useState<boolean>(false);

  // Transfer Student Modal State
  const [showTransferModal, setShowTransferModal] = useState<boolean>(false);
  const [transferId, setTransferId] = useState<string>("");
  const [transferName, setTransferName] = useState<string>("");

  // Student Check-In State
  const [studentName, setStudentName] = useState<string>("");
  const [studentId, setStudentId] = useState<string>("");
  const [profileSaved, setProfileSaved] = useState<boolean>(false);
  const [scannerOpen, setScannerOpen] = useState<boolean>(false);
  const [scannedLock, setScannedLock] = useState<boolean>(false);
  const [permission, requestPermission] = useCameraPermissions();

  // Live List Filter State
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

  useEffect(() => {
    (async () => {
      try {
        const onboarded = await AsyncStorage.getItem(STORAGE_ONBOARDING_KEY);
        setShowOnboarding(onboarded !== "true");
        setOnboardingChecked(true);

        const savedSessions = await AsyncStorage.getItem(STORAGE_SESSIONS_KEY);
        if (savedSessions) {
          const parsed: AttendanceSession[] = JSON.parse(savedSessions);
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

  const persistSessions = async (updated: AttendanceSession[]) => {
    setSessions(updated);
    await AsyncStorage.setItem(STORAGE_SESSIONS_KEY, JSON.stringify(updated));
  };

  const persistSavedRosters = async (nextList: SavedRoster[]) => {
    setSavedRosters(nextList);
    await AsyncStorage.setItem(SAVED_ROSTERS_KEY, JSON.stringify(nextList));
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

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  const applySavedRoster = (roster: SavedRoster) => {
    const normalizedStudents: StudentRecord[] = roster.students.map(
      (st, idx) => ({
        sn: idx + 1,
        id: st.id,
        name: st.name,
        status: st.status ?? "Absent",
        checkedInAt: null,
      }),
    );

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

  // 1. Upload New Excel Roster & Save to Roster List
  const handleUploadNewRoster = async () => {
    setShowRosterPrompt(false);
    try {
      const parsed = await pickAndParseRosterExcel();
      if (!parsed) return;

      if (parsed.students.length === 0) {
        Alert.alert(
          "Empty File",
          "No student rows with ID and Name were found in the selected Excel file.",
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

      const newRoster: SavedRoster = {
        id: `ROSTER-${Date.now()}`,
        title: parsed.fileName.replace(/\.(xlsx|xls|csv)$/i, ""),
        fileName: parsed.fileName,
        sheetName: parsed.sheetName,
        department: department.trim() || undefined,
        classSection: detectedSec,
        createdAt: new Date().toISOString(),
        students: parsed.students.map((s) => ({
          id: s.id,
          name: s.name,
          status: s.status ?? "Absent",
        })),
      };

      const nextList = [newRoster, ...savedRosters];
      await persistSavedRosters(nextList);
      applySavedRoster(newRoster);

      Alert.alert(
        "Roster Saved",
        `Saved "${newRoster.title}" (${parsed.students.length} students) from "${parsed.sheetName}".`,
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not read Excel file.";
      Alert.alert("Upload Failed", message);
    }
  };

  const handleDeleteSavedRoster = async (rosterId: string) => {
    const filtered = savedRosters.filter((r) => r.id !== rosterId);
    await persistSavedRosters(filtered);
  };

  // Add Transfer Student (in Setup or Active Session)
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

    if (activeSession && screen === "list") {
      const nextSn = activeSession.students.length + 1;
      const newStudent: StudentRecord = {
        sn: nextSn,
        id: tempId,
        name: displayName,
        status: "Attended",
        checkedInAt: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      };

      const updatedSessions = sessions.map((s) =>
        s.id === activeSession.id
          ? { ...s, students: [...s.students, newStudent] }
          : s,
      );
      await persistSessions(updatedSessions);
    } else {
      const newStudent: StudentRecord = {
        sn: uploadedStudents.length + 1,
        id: tempId,
        name: displayName,
        status: "Absent",
        checkedInAt: null,
      };
      setUploadedStudents((prev) => [...prev, newStudent]);
    }

    setTransferId("");
    setTransferName("");
    setShowTransferModal(false);
    Alert.alert("Transfer Added", `${displayName} (${tempId}) added.`);
  };

  // 2. Create Session & Generate QR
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

    const ethiopianDate = formatEthiopianDate({
      month: ethMonth,
      day: ethDay,
      year: ethYear,
    });

    const newSession: AttendanceSession = {
      id: `SES-${Date.now()}`,
      department: department.trim() || undefined,
      course: course.trim(),
      classSection: classSection as ClassSection,
      ethiopianDate,
      isOpen: true,
      students: uploadedStudents,
    } as AttendanceSession;

    const updated = [newSession, ...sessions];
    await persistSessions(updated);
    setActiveSessionId(newSession.id);
    setScreen("qr");
  };

  // 3. Save Student Name & ID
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

  // 4. Process QR Scan & Mark Attended (handles spelling/missing ID gracefully)
  const markStudentPresent = async (sessionIdFromQr: string) => {
    const targetSession =
      sessions.find((s) => s.id === sessionIdFromQr) ?? activeSession;

    if (!targetSession) {
      Alert.alert("Session Not Found", "No matching active session was found.");
      return;
    }
    if (!targetSession.isOpen) {
      Alert.alert(
        "Session Closed",
        "The teacher has already closed this QR session.",
      );
      return;
    }

    const normalizedId = studentId.trim().toLowerCase();
    const normalizedName = studentName
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");

    let matchIndex = -1;
    if (normalizedId) {
      matchIndex = targetSession.students.findIndex(
        (st) => st.id.trim().toLowerCase() === normalizedId,
      );
    }
    if (matchIndex === -1 && normalizedName) {
      matchIndex = targetSession.students.findIndex(
        (st) =>
          st.name.trim().toLowerCase().replace(/\s+/g, " ") === normalizedName,
      );
    }

    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    if (matchIndex === -1) {
      const flaggedStudent: StudentRecord = {
        sn: targetSession.students.length + 1,
        id: studentId.trim() || `CHK-${Date.now().toString().slice(-4)}`,
        name: `${studentName.trim() || "Student"} (Check Spelling/ID)`,
        status: "Attended",
        checkedInAt: nowTime,
      };
      const updatedSessions = sessions.map((s) =>
        s.id === targetSession.id
          ? { ...s, students: [...s.students, flaggedStudent] }
          : s,
      );
      await persistSessions(updatedSessions);
      setActiveSessionId(targetSession.id);
      Alert.alert(
        "Recorded for Review ⚠️",
        `Marked Attended and added to Class ${targetSession.classSection} so your teacher can verify ID/spelling.`,
        [{ text: "View List", onPress: () => setScreen("list") }],
      );
      return;
    }

    const updatedStudents = targetSession.students.map((st, idx) =>
      idx === matchIndex
        ? {
            ...st,
            status: "Attended" as AttendanceStatus,
            checkedInAt: nowTime,
          }
        : st,
    );

    const updatedSessions = sessions.map((s) =>
      s.id === targetSession.id ? { ...s, students: updatedStudents } : s,
    );

    await persistSessions(updatedSessions);
    setActiveSessionId(targetSession.id);
    Alert.alert(
      "Attended ✅",
      `${targetSession.students[matchIndex].name} (${targetSession.students[matchIndex].id}) marked Attended for ${targetSession.course}.`,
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
      if (payload?.sessionId) {
        void markStudentPresent(payload.sessionId);
      } else {
        Alert.alert(
          "Invalid QR",
          "This QR code is not a valid class session code.",
        );
      }
    } catch {
      Alert.alert("Invalid QR", "Could not read session data from QR code.");
    }
  };

  // 5. Teacher Manual Status Toggle (Attended -> Excused -> Absent)
  const cycleStudentStatus = async (student: StudentRecord) => {
    if (!activeSession) return;
    const order: AttendanceStatus[] = ["Attended", "Excused", "Absent"];
    const nextStatus =
      order[(order.indexOf(student.status) + 1) % order.length];

    const updatedStudents = activeSession.students.map((st) =>
      st.id === student.id && st.sn === student.sn
        ? {
            ...st,
            status: nextStatus,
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
    if (!activeSession) return;
    const updatedSessions = sessions.map((s) =>
      s.id === activeSession.id ? { ...s, isOpen: !s.isOpen } : s,
    );
    await persistSessions(updatedSessions);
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

  const renderStatusBadge = (status: AttendanceStatus) => {
    if (status === "Attended") {
      return (
        <View style={[styles.badge, { backgroundColor: COLORS.attendedBg }]}>
          <Text style={[styles.badgeText, { color: COLORS.attendedText }]}>
            ✅ Attended
          </Text>
        </View>
      );
    }
    if (status === "Excused") {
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
        department: (
          activeSession as AttendanceSession & { department?: string }
        ).department,
        course: activeSession.course,
        classSection: activeSession.classSection,
        ethiopianDate: activeSession.ethiopianDate,
      }
    : null;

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
                <Text style={styles.introbtn}>✦ Intro</Text>
              </TouchableOpacity>
            </View>

            <View style={sharedStyles.card}>
              <Text style={sharedStyles.subtitle}>Course overview summary</Text>
              <Text style={[sharedStyles.pageTitle, { marginTop: 4 }]}>
                Hello, Teacher
              </Text>
              <View style={styles.termChip}>
                <Text style={styles.termChipText}>
                  Active Term: {ethYear} E.C.
                </Text>
              </View>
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
                const dept = (
                  item as AttendanceSession & { department?: string }
                ).department;

                return (
                  <TouchableOpacity
                    key={item.id}
                    style={sharedStyles.card}
                    onPress={() => {
                      setActiveSessionId(item.id);
                      setScreen("list");
                    }}
                  >
                    <Text style={styles.sessionCardTitle}>
                      {item.ethiopianDate} • Class {item.classSection}
                    </Text>
                    <Text style={sharedStyles.subtitle}>
                      {dept ? `${dept} • ` : ""}
                      {item.course}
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
                );
              })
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
                      "Upload a clean .xlsx roster with Student ID & Name.",
                    dontText: "Start a session with missing ID columns.",
                  },
                  {
                    num: "2",
                    icon: "people-outline" as const,
                    doText:
                      "Select or add the exact Class section (A–F+) for your room.",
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
                      "Export and share the .xlsx report right after class.",
                    dontText: "Clear local sessions before backing up.",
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
                  ? `${uploadedStudents.length} students ready • ${savedRosters.length} saved list(s)`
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
              value={JSON.stringify(qrPayload)}
              size={220}
              color={COLORS.textPrimary}
              backgroundColor={COLORS.white}
            />
            <Text style={[sharedStyles.subtitle, { marginTop: 14 }]}>
              Students: Scan this code to check in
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
          <Text style={[sharedStyles.subtitle, { marginBottom: 12 }]}>
            {activeSession.ethiopianDate} • {activeSession.course} • Class{" "}
            {activeSession.classSection}
          </Text>

          <TouchableOpacity
            style={[sharedStyles.primaryBtn, { marginBottom: 12 }]}
            onPress={() => void exportAttendanceToExcel(activeSession)}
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

          <Text style={[sharedStyles.subtitle, { marginBottom: 8 }]}>
            Tip: Tap a status pill to cycle Attended ✅ / Excused ⚠️ / Absent ❌
          </Text>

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
                  {renderStatusBadge(item.status)}
                </TouchableOpacity>
              </View>
            )}
          />
        </View>
      )}

      {/* Roster Prompt Modal: List of Uploaded vs Create New List */}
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
              Tap a saved roster to load it for this session.
            </Text>

            <ScrollView style={{ marginTop: 12 }}>
              {savedRosters.length === 0 ? (
                <Text style={sharedStyles.subtitle}>
                  No rosters saved yet. Tap &ldquo;Create New List&rdquo; below.
                </Text>
              ) : (
                savedRosters.map((roster) => (
                  <View key={roster.id} style={styles.savedRosterRow}>
                    <TouchableOpacity
                      style={{ flex: 1 }}
                      onPress={() => applySavedRoster(roster)}
                    >
                      <Text style={styles.savedRosterTitle}>
                        {roster.title}
                      </Text>
                      <Text style={sharedStyles.subtitle}>
                        {roster.students.length} students • {roster.sheetName}
                        {roster.classSection
                          ? ` • Class ${roster.classSection}`
                          : ""}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => void handleDeleteSavedRoster(roster.id)}
                      style={{ paddingLeft: 10 }}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={COLORS.absentText}
                      />
                    </TouchableOpacity>
                  </View>
                ))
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

      {/* Add Class Section Modal (G, H, etc.) */}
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
  introbtn: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.textPrimary,
    backgroundColor: COLORS.lightblue,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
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
