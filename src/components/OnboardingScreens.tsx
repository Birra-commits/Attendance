import React, { useRef, useState } from "react";
import {
    Dimensions,
    FlatList,
    NativeScrollEvent,
    NativeSyntheticEvent,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import QRCode from "react-native-qrcode-svg";

const { width: SCREEN_WIDTH } = Dimensions.get("window");

interface OnboardingSlide {
  id: string;
  titlePrefix: string;
  titleAccent: string;
  titleSuffix: string;
  description: string;
  renderPreview: () => React.ReactNode;
}

interface OnboardingScreensProps {
  onComplete: () => void;
}

const SLIDES: OnboardingSlide[] = [
  {
    id: "rosters",
    titlePrefix: "Upload Rosters,",
    titleAccent: "Master",
    titleSuffix: "Attendance.",
    description:
      "Import student lists (.xlsx), select Class A–F, and set Ethiopian Calendar dates in seconds.",
    renderPreview: () => (
      <View style={styles.previewStage}>
        <View style={[styles.floatingCard, styles.tiltLeft]}>
          <Text style={styles.miniCardTitle}>Section_D_upload.xlsx</Text>
          <Text style={styles.miniCardSub}>68 Students • SN, ID, Name</Text>
        </View>

        <View style={[styles.floatingCard, styles.miniClassRow]}>
          {["A", "B", "C", "D", "F"].map((sec) => (
            <View
              key={sec}
              style={[
                styles.miniClassPill,
                sec === "D" && styles.miniClassPillActive,
              ]}
            >
              <Text
                style={[
                  styles.miniClassText,
                  sec === "D" && styles.miniClassTextActive,
                ]}
              >
                {sec}
              </Text>
            </View>
          ))}
        </View>
      </View>
    ),
  },
  {
    id: "qr",
    titlePrefix: "Instant QR Check-In,",
    titleAccent: "Zero",
    titleSuffix: "Roll Call.",
    description:
      "Generate a session QR code. Students save their Name & ID once and scan to mark Attended.",
    renderPreview: () => (
      <View style={styles.previewStage}>
        <View style={[styles.floatingChip, styles.topRightChip]}>
          <Text style={styles.miniCardTitle}>Tahsas 06, 2017 E.C.</Text>
        </View>

        <View style={styles.qrMiniCard}>
          <QRCode
            value="DEMO-SESSION-QR"
            size={110}
            color="#18181B"
            backgroundColor="#FFFFFF"
          />
          <Text style={[styles.miniCardSub, { marginTop: 8 }]}>
            Scan Teacher QR to Check In
          </Text>
        </View>
      </View>
    ),
  },
  {
    id: "export",
    titlePrefix: "Track Live Status,",
    titleAccent: "Export",
    titleSuffix: "in One Tap.",
    description:
      "See Attended, Absent, and Excused in real time and download a clean Excel (.xlsx) sheet.",
    renderPreview: () => (
      <View style={styles.previewStage}>
        <View style={[styles.floatingCard, { width: "92%" }]}>
          <View style={styles.miniStatusRow}>
            <Text style={styles.miniStudentText}>D-01 • DEGINESH MESELE</Text>
            <View style={[styles.miniBadge, { backgroundColor: "#DCFCE7" }]}>
              <Text style={[styles.miniBadgeText, { color: "#15803D" }]}>
                Attended
              </Text>
            </View>
          </View>
          <View style={[styles.miniStatusRow, { marginTop: 8 }]}>
            <Text style={styles.miniStudentText}>D-02 • FIREHIWOT TAMIRAT</Text>
            <View style={[styles.miniBadge, { backgroundColor: "#FEE2E2" }]}>
              <Text style={[styles.miniBadgeText, { color: "#B91C1C" }]}>
                Absent
              </Text>
            </View>
          </View>
          <View style={[styles.miniStatusRow, { marginTop: 8 }]}>
            <Text style={styles.miniStudentText}>D-03 • IFTU AWEL AHMED</Text>
            <View style={[styles.miniBadge, { backgroundColor: "#FEF3C7" }]}>
              <Text style={[styles.miniBadgeText, { color: "#B45309" }]}>
                Excused
              </Text>
            </View>
          </View>
        </View>

        <View style={[styles.floatingChip, styles.bottomRightChip]}>
          <Text style={styles.miniCardTitle}>Download Excel (.xlsx)</Text>
        </View>
      </View>
    ),
  },
];

export default function OnboardingScreens({
  onComplete,
}: OnboardingScreensProps) {
  const flatListRef = useRef<FlatList<OnboardingSlide>>(null);
  const [activeIndex, setActiveIndex] = useState<number>(0);

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
    if (index !== activeIndex && index >= 0 && index < SLIDES.length) {
      setActiveIndex(index);
    }
  };

  const handleNext = () => {
    if (activeIndex < SLIDES.length - 1) {
      flatListRef.current?.scrollToIndex({
        index: activeIndex + 1,
        animated: true,
      });
    } else {
      onComplete();
    }
  };

  const isLastSlide = activeIndex === SLIDES.length - 1;

  return (
    <View style={styles.wrapper}>
      <FlatList
        ref={flatListRef}
        data={SLIDES}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={handleScroll}
        renderItem={({ item }) => (
          <View style={[styles.slide, { width: SCREEN_WIDTH }]}>
            <View style={styles.previewContainer}>{item.renderPreview()}</View>

            <View style={styles.copyContainer}>
              <Text style={styles.heroHeadline}>
                {item.titlePrefix}{" "}
                <Text style={styles.heroAccent}>{item.titleAccent}</Text>{" "}
                {item.titleSuffix}
              </Text>
              <Text style={styles.heroSubtitle}>{item.description}</Text>
            </View>
          </View>
        )}
      />

      <View style={styles.footer}>
        <View style={styles.dotsRow}>
          {SLIDES.map((s, idx) => (
            <View
              key={s.id}
              style={[styles.dot, idx === activeIndex && styles.dotActive]}
            />
          ))}
        </View>

        <TouchableOpacity style={styles.primaryBtn} onPress={handleNext}>
          <Text style={styles.primaryBtnText}>
            {isLastSlide ? "Start Using App" : "Next"}
          </Text>
        </TouchableOpacity>

        {!isLastSlide && (
          <TouchableOpacity style={styles.skipBtn} onPress={onComplete}>
            <Text style={styles.skipText}>Skip</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    backgroundColor: "#F4F4F5",
  },
  slide: {
    flex: 1,
    justifyContent: "space-between",
    paddingHorizontal: 24,
    paddingTop: 28,
  },
  previewContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  previewStage: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  floatingCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E4E4E7",
  },
  floatingChip: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#E4E4E7",
  },
  tiltLeft: {
    transform: [{ rotate: "-2deg" }],
    alignSelf: "flex-start",
    marginLeft: 8,
  },
  topRightChip: {
    alignSelf: "flex-end",
    marginRight: 8,
    transform: [{ rotate: "2deg" }],
  },
  bottomRightChip: {
    alignSelf: "flex-end",
    marginRight: 8,
    backgroundColor: "#FAFAFA",
  },
  miniClassRow: {
    flexDirection: "row",
    gap: 8,
    transform: [{ rotate: "1.5deg" }],
  },
  miniClassPill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: "#E4E4E7",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FAFAFA",
  },
  miniClassPillActive: {
    backgroundColor: "#27272A",
    borderColor: "#27272A",
  },
  miniClassText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#18181B",
  },
  miniClassTextActive: {
    color: "#FFFFFF",
  },
  qrMiniCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E4E4E7",
    alignItems: "center",
  },
  miniCardTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#18181B",
  },
  miniCardSub: {
    fontSize: 12,
    color: "#71717A",
    marginTop: 2,
  },
  miniStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  miniStudentText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#18181B",
    flexShrink: 1,
  },
  miniBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
  },
  miniBadgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  copyContainer: {
    alignItems: "center",
    paddingBottom: 12,
  },
  heroHeadline: {
    fontSize: 30,
    fontWeight: "700",
    color: "#18181B",
    textAlign: "center",
    lineHeight: 37,
    letterSpacing: -0.6,
  },
  heroAccent: {
    fontStyle: "italic",
    fontWeight: "600",
    color: "#9A6B43",
  },
  heroSubtitle: {
    fontSize: 14,
    color: "#71717A",
    textAlign: "center",
    marginTop: 10,
    lineHeight: 20,
    paddingHorizontal: 8,
  },
  footer: {
    paddingHorizontal: 24,
    paddingBottom: 24,
    paddingTop: 8,
  },
  dotsRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
    marginBottom: 18,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: "#D4D4D8",
  },
  dotActive: {
    width: 20,
    backgroundColor: "#27272A",
  },
  primaryBtn: {
    backgroundColor: "#27272A",
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "600",
  },
  skipBtn: {
    paddingVertical: 12,
    alignItems: "center",
  },
  skipText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#71717A",
  },
});
