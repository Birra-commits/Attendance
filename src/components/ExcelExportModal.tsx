import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import {
    ActivityIndicator,
    Modal,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import { COLORS } from "../theme/styles";

type State = "idle" | "downloading" | "sharing" | "done" | "error";

interface Props {
  visible: boolean;
  onClose: () => void;
  onShare: () => Promise<boolean>;
  onDownload: () => Promise<boolean>;
}

export default function ExcelExportModal({
  visible,
  onClose,
  onShare,
  onDownload,
}: Props) {
  const [state, setState] = useState<State>("idle");
  const [msg, setMsg] = useState("");

  const close = () => {
    setState("idle");
    setMsg("");
    onClose();
  };

  const run = async (mode: "share" | "download") => {
    setState(mode === "download" ? "downloading" : "sharing");
    setMsg(
      mode === "download" ? "Saving to Downloads..." : "Opening share sheet...",
    );
    try {
      const ok = mode === "download" ? await onDownload() : await onShare();
      if (!ok) {
        setState("error");
        setMsg(
          mode === "download"
            ? "Download cancelled or folder permission denied."
            : "Share cancelled.",
        );
        return;
      }
      setState("done");
      setMsg(mode === "download" ? "Saved to Downloads" : "Done");
      setTimeout(close, 800);
    } catch (e) {
      setState("error");
      setMsg(e instanceof Error ? e.message : "Export failed");
    }
  };

  const busy = state === "downloading" || state === "sharing";

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={close}
    >
      <View style={s.backdrop}>
        <View style={s.box}>
          <View style={s.top}>
            <Text style={s.title}>Export Excel (.xlsx)</Text>
            <TouchableOpacity onPress={close} hitSlop={10}>
              <Ionicons name="close" size={22} color={COLORS.textPrimary} />
            </TouchableOpacity>
          </View>

          {state !== "idle" && (
            <View style={s.status}>
              {busy && (
                <ActivityIndicator size="small" color={COLORS.textPrimary} />
              )}
              <Text
                style={[
                  s.statusText,
                  state === "done" && { color: COLORS.attendedText },
                  state === "error" && { color: COLORS.absentText },
                ]}
              >
                {msg}
              </Text>
            </View>
          )}

          <View style={s.row}>
            <TouchableOpacity
              style={s.btn}
              disabled={busy}
              onPress={() => void run("share")}
            >
              <Text style={s.btnText}>Share</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.btn, s.primary]}
              disabled={busy}
              onPress={() => void run("download")}
            >
              <Text style={[s.btnText, { color: COLORS.white }]}>Download</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    padding: 20,
  },
  box: { backgroundColor: COLORS.white, borderRadius: 16, padding: 18 },
  top: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: { fontSize: 16, fontWeight: "700", color: COLORS.textPrimary },
  status: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12 },
  statusText: { fontSize: 13, fontWeight: "700", color: COLORS.textPrimary },
  row: { flexDirection: "row", gap: 10, marginTop: 16 },
  btn: {
    flex: 1,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: "center",
  },
  primary: { backgroundColor: COLORS.charcoal, borderColor: COLORS.charcoal },
  btnText: { fontWeight: "700", color: COLORS.textPrimary },
});
