import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ActiveTestSession } from "../types/roomTest";

interface Props {
  session: ActiveTestSession;
  studentName: string;
  studentId: string;
  isCheckedIn: boolean;
  onCheckIn: () => void;
  onSubmitAnswers: (answers: Record<string, number>) => void;
}

export function StudentTestScreen({
  session,
  studentName,
  studentId,
  isCheckedIn,
  onCheckIn,
  onSubmitAnswers,
}: Props) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});

  const isActiveTest = session.isOpen && !session.isLocked;
  const questions = session.questions;
  const current = questions[index];

  if (!current) {
    return (
      <View style={styles.lockedWrap}>
        <Text style={styles.lockedTitle}>No Active Question</Text>
        <Text style={styles.lockedSub}>
          Questions are not ready yet for Room {session.roomLabel}.
        </Text>
      </View>
    );
  }

  if (!isActiveTest || questions.length === 0) {
    return (
      <View style={styles.lockedWrap}>
        <Text style={styles.lockedTitle}>No Active Test Right Now</Text>
        <Text style={styles.lockedSub}>
          Room {session.roomLabel} is currently{" "}
          {session.isLocked ? "locked" : "closed"}.
        </Text>
      </View>
    );
  }

  if (!isCheckedIn) {
    return (
      <View style={styles.lockedWrap}>
        <Text style={styles.lockedTitle}>Check In Required</Text>
        <Text style={styles.lockedSub}>
          Confirm your attendance for {session.course} in Room{" "}
          {session.roomLabel}.
        </Text>
        <Pressable style={styles.primaryBtn} onPress={onCheckIn}>
          <Text style={styles.primaryBtnText}>Check In to Active Session</Text>
        </Pressable>
      </View>
    );
  }

  const selectedOption = answers[current.id];
  const isLast = index === questions.length - 1;

  return (
    <View style={styles.container}>
      <View style={styles.progressRow}>
        {questions.map((q, i) => (
          <View
            key={q.id}
            style={[styles.progressSeg, i <= index && styles.progressSegActive]}
          />
        ))}
      </View>

      <Text style={styles.meta}>
        QUESTION {String(index + 1).padStart(2, "0")} OF{" "}
        {String(questions.length).padStart(2, "0")} · ROOM {session.roomLabel}
      </Text>
      <Text style={styles.prompt}>{current.prompt}</Text>

      <View style={styles.options}>
        {current.options.map((opt, optIdx) => {
          const picked = selectedOption === optIdx;
          return (
            <Pressable
              key={opt}
              onPress={() =>
                setAnswers((prev) => ({ ...prev, [current.id]: optIdx }))
              }
              style={[styles.option, picked && styles.optionPicked]}
            >
              <View style={[styles.radio, picked && styles.radioPicked]} />
              <Text style={styles.optionText}>{opt}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.navRow}>
        <Pressable
          disabled={index === 0}
          onPress={() => setIndex((i) => Math.max(0, i - 1))}
          style={[styles.secondaryBtn, index === 0 && styles.disabled]}
        >
          <Text style={styles.secondaryText}>Back</Text>
        </Pressable>

        <Pressable
          onPress={() => {
            if (isLast) onSubmitAnswers(answers);
            else setIndex((i) => i + 1);
          }}
          style={styles.primaryBtn}
        >
          <Text style={styles.primaryBtnText}>
            {isLast ? "Submit" : "Next"}
          </Text>
        </Pressable>
      </View>

      <Text style={styles.footerNote}>
        Checked in as: {studentName} ({studentId}) · Room {session.roomLabel}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FFFFFF", padding: 20 },
  progressRow: { flexDirection: "row", gap: 6, marginBottom: 16 },
  progressSeg: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#E5E7EB",
  },
  progressSegActive: { backgroundColor: "#1F2A37" },
  meta: {
    fontSize: 11,
    fontWeight: "700",
    color: "#6B7280",
    letterSpacing: 0.6,
  },
  prompt: {
    fontSize: 20,
    fontWeight: "700",
    color: "#1F2A37",
    marginTop: 8,
    marginBottom: 16,
  },
  options: { gap: 10 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  optionPicked: { borderColor: "#008E18", backgroundColor: "#F7FAF4" },
  radio: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: "#6B7280",
    marginRight: 12,
  },
  radioPicked: { borderColor: "#008E18", backgroundColor: "#008E18" },
  optionText: { fontSize: 15, color: "#1F2A37" },
  navRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 24,
    gap: 12,
  },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    alignItems: "center",
  },
  secondaryText: { fontWeight: "600", color: "#1F2A37" },
  primaryBtn: {
    flex: 1,
    backgroundColor: "#A3E635",
    paddingVertical: 13,
    paddingHorizontal: 18,
    borderRadius: 10,
    alignItems: "center",
  },
  primaryBtnText: { fontWeight: "700", color: "#1F2A37" },
  disabled: { opacity: 0.4 },
  lockedWrap: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
    gap: 10,
  },
  lockedTitle: { fontSize: 18, fontWeight: "700", color: "#1F2A37" },
  lockedSub: { fontSize: 14, color: "#4B5563", textAlign: "center" },
  footerNote: { marginTop: "auto", fontSize: 12, color: "#6B7280" },
});
