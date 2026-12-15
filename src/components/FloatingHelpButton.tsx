import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { Image, Modal, Pressable, StyleSheet, Text, View } from "react-native";

const DEVELOPER_EMAIL = "birrashafi13@gmail.com";
const AQUA_BORDER = "#06B6D4";
const SURFACE_LIGHT = "#F4F4F5";

function formatCurrentTime(): string {
  const now = new Date();
  let hours = now.getHours();
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${hours}:${minutes} ${ampm}`;
}

export function FloatingHelpButton() {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const [timeLabel, setTimeLabel] = useState(formatCurrentTime);

  useEffect(() => {
    if (!visible) return;
    setTimeLabel(formatCurrentTime());
    const timer = setInterval(() => {
      setTimeLabel(formatCurrentTime());
    }, 15000);
    return () => clearInterval(timer);
  }, [visible]);

  const handleCopyEmail = async () => {
    await Clipboard.setStringAsync(DEVELOPER_EMAIL);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleClose = () => {
    setCopied(false);
    setVisible(false);
  };

  return (
    <>
      <Pressable
        accessibilityLabel="Open developer help"
        onPress={() => setVisible(true)}
        style={({ pressed }) => [styles.fab, pressed && styles.fabPressed]}
      >
        <Text style={styles.fabText}>?</Text>
      </Pressable>

      <Modal
        transparent
        animationType="fade"
        visible={visible}
        onRequestClose={handleClose}
      >
        <Pressable style={styles.backdrop} onPress={handleClose}>
          <View style={styles.cardShadowWrap}>
            {/* Layered bottom status strip matching the card layout */}
            <View style={styles.bottomStrip}>
              <Text style={styles.bottomStripText}>
                ⚡{" "}
                {copied
                  ? `Copied ${DEVELOPER_EMAIL}`
                  : "Built with care by Birra"}
              </Text>
            </View>

            <Pressable style={styles.card} onPress={(e) => e.stopPropagation()}>
              <View style={styles.topRow}>
                <Text style={styles.roleLabel}>Developer Info</Text>
                <Text style={styles.timeLabel}>🕒 {timeLabel}</Text>
              </View>

              <View style={styles.profileRow}>
                <Image
                  source={require("../../assets/icon.png")}
                  style={styles.avatar}
                  resizeMode="cover"
                />
                <View style={styles.profileTextGroup}>
                  <Text style={styles.title}>
                    This app is developed by Birra
                  </Text>
                  <Text style={styles.subtitle}>• {DEVELOPER_EMAIL}</Text>
                </View>
              </View>

              <View style={styles.actionRow}>
                <Pressable
                  onPress={handleClose}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.secondaryButtonText}>✕ Close</Text>
                </Pressable>

                <Pressable
                  onPress={handleCopyEmail}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    copied && styles.copiedButton,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.primaryButtonText}>
                    {copied ? "✓ Copied!" : "❐ Copy Email"}
                  </Text>
                </Pressable>
              </View>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: "absolute",
    right: 20,
    bottom: 84, // Positioned slightly above bottom action/tab buttons
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: SURFACE_LIGHT,
    borderWidth: 2,
    borderColor: AQUA_BORDER,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 60,
    elevation: 10,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22,
    shadowRadius: 14,
  },
  fabPressed: {
    transform: [{ scale: 0.95 }],
  },
  fabText: {
    color: "#111827",
    fontSize: 22,
    fontWeight: "700",
    lineHeight: 24,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.35)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  cardShadowWrap: {
    width: "100%",
    maxWidth: 380,
    borderRadius: 28,
    backgroundColor: AQUA_BORDER,
    borderWidth: 1.5,
    borderColor: AQUA_BORDER,
    elevation: 14,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.24,
    shadowRadius: 22,
    overflow: "hidden",
  },
  card: {
    backgroundColor: SURFACE_LIGHT,
    borderRadius: 26,
    borderWidth: 1.5,
    borderColor: AQUA_BORDER,
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: 20,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  roleLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#6B7280",
  },
  timeLabel: {
    fontSize: 13,
    fontWeight: "500",
    color: "#6B7280",
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 20,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1.5,
    borderColor: AQUA_BORDER,
    backgroundColor: "#E5E7EB",
    marginRight: 14,
  },
  profileTextGroup: {
    flex: 1,
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
    color: "#111827",
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: "500",
    color: "#0E7490",
  },
  actionRow: {
    flexDirection: "row",
    gap: 10,
  },
  secondaryButton: {
    flex: 1,
    height: 44,
    borderRadius: 14,
    backgroundColor: "#E5E7EB",
    borderWidth: 1,
    borderColor: AQUA_BORDER,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonText: {
    color: "#111827",
    fontSize: 14,
    fontWeight: "600",
  },
  primaryButton: {
    flex: 1,
    height: 44,
    borderRadius: 14,
    backgroundColor: "#0891B2",
    borderWidth: 1,
    borderColor: AQUA_BORDER,
    alignItems: "center",
    justifyContent: "center",
  },
  copiedButton: {
    backgroundColor: "#0F766E",
  },
  buttonPressed: {
    opacity: 0.88,
  },
  primaryButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
  bottomStrip: {
    paddingVertical: 9,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: AQUA_BORDER,
  },
  bottomStripText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
});
