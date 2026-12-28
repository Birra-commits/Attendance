import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { TEACHING_ROOMS, TeachingRoom } from "../types/roomTest";
// Option A (svg-transformer):
// import GreenRoomSvg from "../assets/green_room.svg";
// import RedRoomSvg from "../assets/red_room.svg";

interface Props {
  initialRoomId?: string | null;
  onConfirmRoom: (room: TeachingRoom) => void;
}

function RoomStatusArtwork({ room }: { room: TeachingRoom }) {
  // Replace this placeholder with:
  // return room.available ? <GreenRoomSvg width={44} height={44} /> : <RedRoomSvg width={44} height={44} />;
  return (
    <View
      style={[
        styles.svgFallback,
        room.available ? styles.svgGreen : styles.svgRed,
      ]}
    >
      <Text style={styles.svgFallbackText}>
        {room.available ? "OPEN" : "BUSY"}
      </Text>
    </View>
  );
}

export function SelectRoomScreen({
  initialRoomId = null,
  onConfirmRoom,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(initialRoomId);

  const selectedRoom = useMemo(
    () => TEACHING_ROOMS.find((r) => r.id === selectedId) ?? null,
    [selectedId],
  );

  const frontLeft = TEACHING_ROOMS.filter(
    (r) => r.zone === "Building-Front" && r.side === "Left Floor",
  );
  const frontRight = TEACHING_ROOMS.filter(
    (r) => r.zone === "Building-Front" && r.side === "Right Floor",
  );
  const backLeft = TEACHING_ROOMS.filter(
    (r) => r.zone === "Building-Back" && r.side === "Left Floor",
  );
  const backRight = TEACHING_ROOMS.filter(
    (r) => r.zone === "Building-Back" && r.side === "Right Floor",
  );
  const labs = TEACHING_ROOMS.filter((r) =>
    ["IT Lab", "Pharmacy Lab", "Nursing Lab", "Other"].includes(r.zone),
  );

  const renderTile = (room: TeachingRoom) => {
    const active = room.id === selectedId;
    return (
      <Pressable
        key={room.id}
        onPress={() => setSelectedId(room.id)}
        style={[
          styles.tile,
          room.available ? styles.tileGreen : styles.tileRed,
          active && styles.tileSelected,
        ]}
      >
        <RoomStatusArtwork room={room} />
        <Text style={styles.tileLabel}>{room.label}</Text>
      </Pressable>
    );
  };

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.title}>Select Teaching Room</Text>
        <Text style={styles.subtitle}>
          RF = Right Floor · LF = Left Floor · Required before creating a list
        </Text>

        <Text style={styles.zonePill}>Building-Front</Text>
        <View style={styles.twoCol}>
          <View style={styles.col}>
            <Text style={styles.colLabel}>Left Floor (LF)</Text>
            <View style={styles.grid}>{frontLeft.map(renderTile)}</View>
          </View>
          <View style={styles.col}>
            <Text style={styles.colLabel}>Right Floor (RF)</Text>
            <View style={styles.grid}>{frontRight.map(renderTile)}</View>
          </View>
        </View>

        <Text style={styles.zonePill}>Building-Back</Text>
        <View style={styles.twoCol}>
          <View style={styles.col}>
            <Text style={styles.colLabel}>Left Floor (LF)</Text>
            <View style={styles.grid}>{backLeft.map(renderTile)}</View>
          </View>
          <View style={styles.col}>
            <Text style={styles.colLabel}>Right Floor (RF)</Text>
            <View style={styles.grid}>{backRight.map(renderTile)}</View>
          </View>
        </View>

        <Text style={styles.zonePill}>Specialized Labs</Text>
        <View style={styles.grid}>{labs.map(renderTile)}</View>
      </ScrollView>

      <View style={styles.footer}>
        <View style={[styles.banner, !selectedRoom && styles.bannerWarn]}>
          <Text
            style={[styles.bannerText, !selectedRoom && styles.bannerWarnText]}
          >
            {selectedRoom
              ? `${selectedRoom.zone} · ${selectedRoom.label} is selected`
              : "Select a room first to continue"}
          </Text>
        </View>
        <Pressable
          disabled={!selectedRoom}
          style={[styles.cta, !selectedRoom && styles.ctaDisabled]}
          onPress={() => selectedRoom && onConfirmRoom(selectedRoom)}
        >
          <Text style={styles.ctaText}>Submit Class</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FFFFFF" },
  scroll: { padding: 16, paddingBottom: 128 },
  title: { fontSize: 20, fontWeight: "700", color: "#1F2A37" },
  subtitle: {
    fontSize: 12.5,
    color: "#4B5563",
    marginTop: 2,
    marginBottom: 14,
  },
  zonePill: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    fontWeight: "700",
    color: "#1F2A37",
    marginTop: 14,
    marginBottom: 8,
  },
  twoCol: { flexDirection: "row", gap: 10 },
  col: { flex: 1 },
  colLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: "#6B7280",
    marginBottom: 6,
  },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tile: {
    width: "31%",
    alignItems: "center",
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    backgroundColor: "#FFFFFF",
  },
  tileGreen: { borderColor: "#BBF7D0" },
  tileRed: { borderColor: "#FECACA" },
  tileSelected: {
    borderColor: "#008E18",
    borderWidth: 2.5,
    backgroundColor: "#F0FDF4",
  },
  tileLabel: {
    marginTop: 3,
    fontSize: 11,
    fontWeight: "700",
    color: "#1F2A37",
  },
  svgFallback: {
    width: 38,
    height: 38,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  svgGreen: { backgroundColor: "#DCFCE7" },
  svgRed: { backgroundColor: "#FEE2E2" },
  svgFallbackText: { fontSize: 9, fontWeight: "800", color: "#1F2A37" },
  footer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    padding: 14,
    backgroundColor: "#FFFFFF",
    borderTopWidth: 1,
    borderTopColor: "#E5E7EB",
  },
  banner: {
    backgroundColor: "#4ADE80",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginBottom: 8,
  },
  bannerWarn: { backgroundColor: "#FEF3C7" },
  bannerText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  bannerWarnText: { color: "#92400E" },
  cta: {
    backgroundColor: "#0B0F17",
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
  },
  ctaDisabled: { opacity: 0.4 },
  ctaText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
});
