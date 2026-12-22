import { useEffect, useState } from "react";
import {
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import { COLORS, sharedStyles } from "../theme/styles";
import {
    AvailableTestInfo,
    formatRemainingMmSs,
    isTestExpired,
} from "../utils/testTimer";

interface StudentTestStatusCardProps {
  course: string;
  availableTest: AvailableTestInfo | null;
  onRefresh: () => void;
  onOpenTest: () => void;
  onExpired: () => void;
}

export function StudentTestStatusCard({
  course,
  availableTest,
  onRefresh,
  onOpenTest,
  onExpired,
}: StudentTestStatusCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const expired =
    availableTest !== null &&
    !availableTest.submitted &&
    isTestExpired(availableTest, nowMs);

  useEffect(() => {
    if (expired) onExpired();
  }, [expired, onExpired]);

  const remainingMs =
    availableTest &&
    !availableTest.submitted &&
    !expired &&
    typeof availableTest.endsAt === "number"
      ? Math.max(0, availableTest.endsAt - nowMs)
      : null;

  return (
    <View style={[sharedStyles.card, { marginBottom: 12 }]}>
      <View style={styles.rowBetween}>
        <Text style={sharedStyles.cardLabel}>Checked In: {course}</Text>
        <TouchableOpacity onPress={onRefresh}>
          <Text style={styles.linkText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {!availableTest ? (
        <Text style={sharedStyles.subtitle}>
          No open test yet. Tap Refresh after your teacher starts one.
        </Text>
      ) : availableTest.submitted ? (
        <Text style={[styles.statusText, { color: COLORS.attendedText }]}>
          {availableTest.resultsVisible
            ? `Test Result: ${availableTest.score}/${availableTest.totalQuestions}`
            : "Test submitted. Waiting for teacher to enable results."}
        </Text>
      ) : expired ? (
        <Text style={[styles.statusText, { color: COLORS.absentText }]}>
          Time ended — test is closed.
        </Text>
      ) : (
        <>
          {remainingMs !== null && (
            <Text style={styles.timerText}>
              Time Left: {formatRemainingMmSs(remainingMs)}
            </Text>
          )}
          <TouchableOpacity
            style={[sharedStyles.primaryBtn, { marginTop: 8 }]}
            onPress={onOpenTest}
          >
            <Text style={sharedStyles.primaryBtnText}>
              Start Test: {availableTest.title}
            </Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

interface StudentTestModalProps {
  visible: boolean;
  availableTest: AvailableTestInfo | null;
  answers: number[];
  submitting: boolean;
  onSelectAnswer: (questionIndex: number, choiceIndex: number) => void;
  onClose: () => void;
  onSubmit: () => void;
  onExpired: () => void;
}

const OPTION_LABELS = ["A", "B", "C", "D"] as const;

export function StudentTestModal({
  visible,
  availableTest,
  answers,
  submitting,
  onSelectAnswer,
  onClose,
  onSubmit,
  onExpired,
}: StudentTestModalProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!visible) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [visible]);

  const expired = availableTest !== null && isTestExpired(availableTest, nowMs);

  useEffect(() => {
    if (visible && expired) {
      onClose();
      onExpired();
    }
  }, [visible, expired, onClose, onExpired]);

  const remainingMs =
    availableTest && typeof availableTest.endsAt === "number"
      ? Math.max(0, availableTest.endsAt - nowMs)
      : null;

  const questions = availableTest?.questions ?? [];

  return (
    <Modal
      visible={visible && availableTest !== null}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.title}>{availableTest?.title}</Text>
            {remainingMs !== null && (
              <Text style={styles.linkText}>
                {formatRemainingMmSs(remainingMs)}
              </Text>
            )}
          </View>
          <Text style={sharedStyles.subtitle}>
            {questions.length > 0
              ? "Select one answer per question, then submit."
              : "Toggle answers for each question, then submit."}
          </Text>

          <ScrollView style={{ maxHeight: 320, marginTop: 12 }}>
            {questions.length > 0
              ? questions.map((q, qIdx) => {
                  const selectedChoice = answers[qIdx] ?? -1;
                  return (
                    <View key={q.id} style={styles.questionBlock}>
                      <Text style={styles.qLabel}>
                        {qIdx + 1}. {q.prompt}
                      </Text>
                      {q.options.map((opt, optIdx) => {
                        const picked = selectedChoice === optIdx;
                        return (
                          <TouchableOpacity
                            key={optIdx}
                            style={[
                              styles.choicePill,
                              picked && styles.pillActive,
                            ]}
                            onPress={() => onSelectAnswer(qIdx, optIdx)}
                          >
                            <Text
                              style={[
                                styles.pillText,
                                picked && styles.pillTextActive,
                              ]}
                            >
                              {OPTION_LABELS[optIdx]}. {opt}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  );
                })
              : answers.map((ans, i) => (
                  <View key={i} style={styles.questionRow}>
                    <Text style={styles.qLabel}>Question {i + 1}</Text>
                    <TouchableOpacity
                      style={[styles.pill, ans === 1 && styles.pillActive]}
                      onPress={() => onSelectAnswer(i, ans === 1 ? 0 : 1)}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          ans === 1 && styles.pillTextActive,
                        ]}
                      >
                        {ans === 1 ? "Selected" : "Tap to Answer"}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
          </ScrollView>

          <View style={styles.actions}>
            <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.submitBtn,
                (submitting || expired) && { opacity: 0.45 },
              ]}
              disabled={submitting || expired}
              onPress={onSubmit}
            >
              <Text style={styles.submitText}>
                {submitting ? "Submitting..." : "Submit Test"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  linkText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  statusText: {
    fontWeight: "700",
    fontSize: 13,
    marginTop: 6,
  },
  timerText: {
    color: COLORS.textPrimary,
    fontWeight: "700",
    fontSize: 13,
    marginTop: 6,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    padding: 20,
  },
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  questionBlock: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 6,
  },
  questionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  qLabel: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  choicePill: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },
  pillActive: {
    backgroundColor: COLORS.charcoal,
    borderColor: COLORS.charcoal,
  },
  pillText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.textPrimary,
  },
  pillTextActive: {
    color: COLORS.white,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 16,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
    alignItems: "center",
  },
  cancelText: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.textPrimary,
  },
  submitBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: COLORS.charcoal,
    alignItems: "center",
  },
  submitText: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.white,
  },
});
