import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import {
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { COLORS, sharedStyles } from "../theme/styles";
import {
    TestQuestion,
    TimedTeacherTest,
    computeEndsAt,
    formatRemainingMmSs,
    normalizeDurationMinutes,
} from "../utils/testTimer";

export const MAX_TEACHER_TESTS = 10;
export const STORAGE_TESTS_KEY = "@teacher_tests_v1";

export interface TeacherTestSubmission {
  studentId: string;
  studentName: string;
  submittedAt: string;
  score: number;
  totalQuestions: number;
  answers: number[];
}

export interface TeacherTest {
  id: string;
  sessionId?: string;
  title: string;
  course: string;
  classSection: string;
  ethiopianDate: string;
  isOpen: boolean;
  resultsVisible: boolean;
  questionsCount: number;
  questions?: TestQuestion[];
  submissions: TeacherTestSubmission[];
}

interface TestsPanelProps {
  tests: TimedTeacherTest[];
  activeSessionId: string | null;
  defaultCourse: string;
  defaultClassSection: string;
  ethiopianDate: string;
  serverRunning: boolean;
  hotspotServerUrl?: string;
  defaultDurationMinutes?: number | null;
  onBack: () => void;
  onRefresh: () => Promise<void> | void;
  onCreateTest: (params: {
    title: string;
    course: string;
    classSection: string;
    questionsCount: number;
    sessionId?: string;
    durationMinutes?: number | null;
  }) => Promise<void> | void;
  onSaveTestQuestions: (
    testId: string,
    questions: TestQuestion[],
  ) => Promise<void> | void;
  onToggleOpen: (
    testId: string,
    durationMinutes?: number | null,
  ) => Promise<void> | void;
  onToggleResultsVisible: (testId: string) => Promise<void> | void;
  onDeleteTest: (testId: string) => Promise<void> | void;
}

const OPTION_LABELS = ["A", "B", "C", "D"] as const;

export default function TestsPanel({
  tests,
  activeSessionId,
  defaultCourse,
  defaultClassSection,
  ethiopianDate,
  serverRunning,
  hotspotServerUrl,
  defaultDurationMinutes = 15,
  onBack,
  onRefresh,
  onCreateTest,
  onSaveTestQuestions,
  onToggleOpen,
  onToggleResultsVisible,
  onDeleteTest,
}: TestsPanelProps) {
  const [title, setTitle] = useState("");
  const [questionsCountInput, setQuestionsCountInput] = useState("5");
  const [durationInput, setDurationInput] = useState(
    defaultDurationMinutes ? String(defaultDurationMinutes) : "",
  );
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Question Builder Modal state
  const [editingTestId, setEditingTestId] = useState<string | null>(null);
  const [draftQuestions, setDraftQuestions] = useState<TestQuestion[]>([]);
  const [promptInput, setPromptInput] = useState("");
  const [choices, setChoices] = useState<[string, string, string, string]>([
    "",
    "",
    "",
    "",
  ]);
  const [correctIndex, setCorrectIndex] = useState<number>(0);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const editingTest = tests.find((t) => t.id === editingTestId) ?? null;

  const openBuilder = (test: TimedTeacherTest) => {
    setEditingTestId(test.id);
    setDraftQuestions(test.questions ? [...test.questions] : []);
    setPromptInput("");
    setChoices(["", "", "", ""]);
    setCorrectIndex(0);
  };

  const handleAddQuestion = () => {
    const cleanPrompt = promptInput.trim();
    const cleanOptions: [string, string, string, string] = [
      choices[0].trim() || "Choice A",
      choices[1].trim() || "Choice B",
      choices[2].trim() || "Choice C",
      choices[3].trim() || "Choice D",
    ];
    if (!cleanPrompt) return;

    setDraftQuestions((prev) => [
      ...prev,
      {
        id: `Q-${Date.now()}-${prev.length + 1}`,
        prompt: cleanPrompt,
        options: cleanOptions,
        correctIndex,
      },
    ]);
    setPromptInput("");
    setChoices(["", "", "", ""]);
    setCorrectIndex(0);
  };

  const handleSaveBuilder = async () => {
    if (!editingTestId) return;
    await onSaveTestQuestions(editingTestId, draftQuestions);
    setEditingTestId(null);
  };

  const handleCreate = async () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const qCount = Math.max(1, Math.min(50, Number(questionsCountInput) || 5));
    const durationMinutes = normalizeDurationMinutes(
      durationInput.trim() ? Number(durationInput.trim()) : null,
    );

    await onCreateTest({
      title: trimmed,
      course: defaultCourse,
      classSection: defaultClassSection,
      questionsCount: qCount,
      sessionId: activeSessionId ?? undefined,
      durationMinutes,
    });
    setTitle("");
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <ScrollView
        style={sharedStyles.container}
        contentContainerStyle={{ paddingBottom: 28 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={sharedStyles.headerRow}>
          <TouchableOpacity onPress={onBack}>
            <Text style={styles.backBtn}>‹ Dashboard</Text>
          </TouchableOpacity>
          <Text style={sharedStyles.headerTitle}>
            Tests ({tests.length}/{MAX_TEACHER_TESTS})
          </Text>
          <TouchableOpacity onPress={() => void handleManualRefresh()}>
            <Text style={styles.backBtn}>{refreshing ? "..." : "Refresh"}</Text>
          </TouchableOpacity>
        </View>

        <View style={sharedStyles.card}>
          <Text style={sharedStyles.cardLabel}>Hotspot Test Endpoint</Text>
          <Text style={sharedStyles.subtitle}>
            {serverRunning && hotspotServerUrl
              ? `Live on ${hotspotServerUrl}`
              : "Start Hotspot Server to let checked-in students take tests."}
          </Text>

          <Text style={[sharedStyles.cardLabel, { marginTop: 12 }]}>
            Test Title
          </Text>
          <TextInput
            style={[sharedStyles.input, { marginTop: 6 }]}
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Quiz 1 - Compounding"
          />

          <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={sharedStyles.subtitle}>Questions</Text>
              <TextInput
                style={[sharedStyles.input, { marginTop: 4 }]}
                value={questionsCountInput}
                onChangeText={setQuestionsCountInput}
                keyboardType="number-pad"
                maxLength={2}
                placeholder="5"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={sharedStyles.subtitle}>
                Timer (min, blank = none)
              </Text>
              <TextInput
                style={[sharedStyles.input, { marginTop: 4 }]}
                value={durationInput}
                onChangeText={setDurationInput}
                keyboardType="number-pad"
                maxLength={3}
                placeholder="15"
              />
            </View>
          </View>

          <TouchableOpacity
            style={[sharedStyles.primaryBtn, { marginTop: 12 }]}
            onPress={() => void handleCreate()}
          >
            <Text style={sharedStyles.primaryBtnText}>
              Create &amp; Open Test
            </Text>
          </TouchableOpacity>
        </View>

        {tests.map((test) => {
          const previewEndsAt = test.isOpen
            ? (test.endsAt ?? computeEndsAt(test.durationMinutes, nowMs))
            : null;
          const remainingLabel =
            test.isOpen && typeof previewEndsAt === "number"
              ? formatRemainingMmSs(previewEndsAt - nowMs)
              : null;
          const reopenDuration =
            test.durationMinutes ??
            normalizeDurationMinutes(Number(durationInput.trim()));
          const authoredCount = test.questions?.length ?? 0;

          return (
            <View key={test.id} style={sharedStyles.card}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={styles.titleText}>{test.title}</Text>
                  <Text style={sharedStyles.subtitle}>
                    {test.course} • Class {test.classSection} • {ethiopianDate}
                  </Text>
                  <Text style={[sharedStyles.subtitle, { marginTop: 4 }]}>
                    Status: {test.isOpen ? "OPEN" : "CLOSED"}
                    {remainingLabel ? ` • Ends in ${remainingLabel}` : ""}
                    {` • ${authoredCount}/${test.questionsCount} Qs built`}
                    {` • ${test.submissions.length} submitted`}
                  </Text>
                </View>
                <TouchableOpacity
                  hitSlop={8}
                  onPress={() => void onDeleteTest(test.id)}
                >
                  <Ionicons
                    name="trash-outline"
                    size={18}
                    color={COLORS.absentText}
                  />
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
                <TouchableOpacity
                  style={styles.actionPill}
                  onPress={() => openBuilder(test)}
                >
                  <Text style={styles.actionPillText}>
                    Questions ({authoredCount})
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.actionPill,
                    test.isOpen && styles.actionPillActive,
                  ]}
                  onPress={() => void onToggleOpen(test.id, reopenDuration)}
                >
                  <Text
                    style={[
                      styles.actionPillText,
                      test.isOpen && styles.actionPillTextActive,
                    ]}
                  >
                    {test.isOpen ? "Close" : "Open"}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.actionPill,
                    test.resultsVisible && styles.actionPillActive,
                  ]}
                  onPress={() => void onToggleResultsVisible(test.id)}
                >
                  <Text
                    style={[
                      styles.actionPillText,
                      test.resultsVisible && styles.actionPillTextActive,
                    ]}
                  >
                    {test.resultsVisible ? "Results ON" : "Results OFF"}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })}
      </ScrollView>

      {/* Question Builder Modal */}
      <Modal
        visible={editingTest !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingTestId(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.titleText}>
                Questions: {editingTest?.title}
              </Text>
              <TouchableOpacity onPress={() => setEditingTestId(null)}>
                <Ionicons name="close" size={22} color={COLORS.textPrimary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 420, marginTop: 10 }}>
              <TextInput
                style={sharedStyles.input}
                value={promptInput}
                onChangeText={setPromptInput}
                placeholder="Question prompt..."
              />

              {OPTION_LABELS.map((label, idx) => (
                <View key={label} style={styles.choiceRow}>
                  <TouchableOpacity
                    style={styles.radioBtn}
                    onPress={() => setCorrectIndex(idx)}
                  >
                    <Ionicons
                      name={
                        correctIndex === idx
                          ? "radio-button-on"
                          : "radio-button-off"
                      }
                      size={20}
                      color={
                        correctIndex === idx
                          ? COLORS.attendedText
                          : COLORS.textSecondary
                      }
                    />
                  </TouchableOpacity>
                  <TextInput
                    style={[sharedStyles.input, { flex: 1 }]}
                    value={choices[idx]}
                    onChangeText={(val) =>
                      setChoices((prev) => {
                        const next: [string, string, string, string] = [
                          ...prev,
                        ] as [string, string, string, string];
                        next[idx] = val;
                        return next;
                      })
                    }
                    placeholder={`Choice ${label} (tap radio if correct)`}
                  />
                </View>
              ))}

              <TouchableOpacity
                style={[sharedStyles.secondaryBtn, { marginTop: 10 }]}
                onPress={handleAddQuestion}
              >
                <Text style={sharedStyles.secondaryBtnText}>
                  + Add Question
                </Text>
              </TouchableOpacity>

              {draftQuestions.map((q, i) => (
                <View key={q.id} style={styles.qPreview}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.qPreviewTitle}>
                      {i + 1}. {q.prompt}
                    </Text>
                    <TouchableOpacity
                      onPress={() =>
                        setDraftQuestions((prev) =>
                          prev.filter((item) => item.id !== q.id),
                        )
                      }
                    >
                      <Ionicons
                        name="trash-outline"
                        size={16}
                        color={COLORS.absentText}
                      />
                    </TouchableOpacity>
                  </View>
                  <Text style={sharedStyles.subtitle}>
                    Answer: {OPTION_LABELS[q.correctIndex]} —{" "}
                    {q.options[q.correctIndex]}
                  </Text>
                </View>
              ))}
            </ScrollView>

            <TouchableOpacity
              style={[sharedStyles.primaryBtn, { marginTop: 12 }]}
              onPress={() => void handleSaveBuilder()}
            >
              <Text style={sharedStyles.primaryBtnText}>
                Save {draftQuestions.length} Question(s)
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  backBtn: { fontSize: 15, fontWeight: "600", color: COLORS.textPrimary },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  titleText: { fontSize: 15, fontWeight: "700", color: COLORS.textPrimary },
  actionPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
    alignItems: "center",
  },
  actionPillActive: {
    backgroundColor: COLORS.charcoal,
    borderColor: COLORS.charcoal,
  },
  actionPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  actionPillTextActive: { color: COLORS.white },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    padding: 18,
  },
  modalCard: {
    backgroundColor: COLORS.white,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  choiceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 8,
  },
  radioBtn: { padding: 4 },
  qPreview: {
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
  },
  qPreviewTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
});
