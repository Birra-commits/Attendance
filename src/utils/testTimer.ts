import { TeacherTest } from "../components/TestsPanel";

export interface TimedTeacherTest extends TeacherTest {
  durationMinutes?: number | null;
  endsAt?: number | null;
}

export interface AvailableTestInfo {
  id: string;
  title: string;
  questionsCount: number;
  isOpen?: boolean;
  durationMinutes?: number | null;
  endsAt?: number | null;
  resultsVisible: boolean;
  submitted: boolean;
  score: number | null;
  totalQuestions: number | null;
}

export interface TestQuestion {
  id: string;
  prompt: string;
  options: [string, string, string, string];
  correctIndex: number; // 0..3
}

export interface TimedTeacherTest extends TeacherTest {
  durationMinutes?: number | null;
  endsAt?: number | null;
  questions?: TestQuestion[];
}

export interface AvailableTestInfo {
  id: string;
  title: string;
  questionsCount: number;
  questions?: Omit<TestQuestion, "correctIndex">[];
  isOpen?: boolean;
  durationMinutes?: number | null;
  endsAt?: number | null;
  resultsVisible: boolean;
  submitted: boolean;
  score: number | null;
  totalQuestions: number | null;
}

export function normalizeDurationMinutes(
  raw: number | null | undefined,
): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return null;
  return Math.min(240, Math.round(raw));
}

export function computeEndsAt(
  durationMinutes: number | null | undefined,
  nowMs = Date.now(),
): number | null {
  const mins = normalizeDurationMinutes(durationMinutes);
  return mins ? nowMs + mins * 60_000 : null;
}

export function isTestExpired(
  test: { isOpen?: boolean; endsAt?: number | null },
  nowMs = Date.now(),
): boolean {
  if (test.isOpen === false) return true;
  return typeof test.endsAt === "number" && nowMs >= test.endsAt;
}

export function formatRemainingMmSs(msRemaining: number): string {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function pruneExpiredTests(
  tests: TimedTeacherTest[],
  nowMs = Date.now(),
): { nextTests: TimedTeacherTest[]; changed: boolean } {
  let changed = false;
  const nextTests = tests.map((t) => {
    if (t.isOpen && typeof t.endsAt === "number" && nowMs >= t.endsAt) {
      changed = true;
      return { ...t, isOpen: false, endsAt: null };
    }
    return t;
  });
  return { nextTests, changed };
}
