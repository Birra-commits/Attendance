import Constants from "expo-constants";
import { useEffect, useState } from "react";
import {
    Linking,
    Modal,
    Pressable,
    StyleSheet,
    Text,
    View,
} from "react-native";

const UPDATE_CONFIG_URL = "https://YOUR-PUBLIC-ENDPOINT/version.json";
const REQUEST_TIMEOUT_MS = 3500;

interface RemoteUpdateConfig {
  minSupportedVersion?: string;
  latestVersion?: string;
  forceUpdate?: boolean;
  devMode?: boolean;
  title?: string;
  message?: string;
  downloadUrl?: string;
}

function compareSemver(a: string, b: string): number {
  const cleanA = a
    .replace(/^v/i, "")
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  const cleanB = b
    .replace(/^v/i, "")
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(cleanA.length, cleanB.length);

  for (let i = 0; i < len; i++) {
    const partA = cleanA[i] ?? 0;
    const partB = cleanB[i] ?? 0;
    if (partA > partB) return 1;
    if (partA < partB) return -1;
  }
  return 0;
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const cacheBustedUrl = `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;

  try {
    return await fetch(cacheBustedUrl, {
      method: "GET",
      headers: { "Cache-Control": "no-cache" },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

export function ForceUpdateGate() {
  const [mustUpdate, setMustUpdate] = useState(false);
  const [config, setConfig] = useState<RemoteUpdateConfig | null>(null);

  useEffect(() => {
    let active = true;

    const checkForUpdate = async () => {
      try {
        const localDevFlag = Boolean(Constants.expoConfig?.extra?.devMode);
        if (__DEV__ || localDevFlag) {
          return;
        }

        const currentVersion = Constants.expoConfig?.version ?? "1.0.0";
        const response = await fetchWithTimeout(
          UPDATE_CONFIG_URL,
          REQUEST_TIMEOUT_MS,
        );

        if (!response.ok) return;

        const data: RemoteUpdateConfig = await response.json();
        if (!active || !data) return;

        // Turn development bypass ON when remote devMode is true
        if (data.devMode) {
          setMustUpdate(false);
          return;
        }

        const belowMinVersion = data.minSupportedVersion
          ? compareSemver(currentVersion, data.minSupportedVersion) < 0
          : false;

        const forcedBehindLatest =
          Boolean(data.forceUpdate) && data.latestVersion
            ? compareSemver(currentVersion, data.latestVersion) < 0
            : false;

        if (belowMinVersion || forcedBehindLatest) {
          setConfig(data);
          setMustUpdate(true);
        }
      } catch {
        // Offline, timeout (>3500ms), or network error: fail silently for offline use
      }
    };

    checkForUpdate();

    return () => {
      active = false;
    };
  }, []);

  const handleOpenUpdate = async () => {
    if (!config?.downloadUrl) return;
    const supported = await Linking.canOpenURL(config.downloadUrl);
    if (supported) {
      await Linking.openURL(config.downloadUrl);
    }
  };

  if (!mustUpdate || !config) return null;

  return (
    <Modal
      transparent
      animationType="fade"
      visible={mustUpdate}
      onRequestClose={() => {
        // Blocked while force update is active
      }}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.badge}>UPDATE REQUIRED</Text>
          <Text style={styles.title}>
            {config.title ?? "App Update Available"}
          </Text>
          <Text style={styles.message}>
            {config.message ??
              "Please update to the latest version of the Attendance app to continue."}
          </Text>

          {config.downloadUrl ? (
            <Pressable
              onPress={handleOpenUpdate}
              style={({ pressed }) => [
                styles.button,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.buttonText}>Download Update</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.65)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#F4F4F5",
    borderRadius: 24,
    borderWidth: 2,
    borderColor: "#06B6D4",
    padding: 24,
    alignItems: "center",
    elevation: 16,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
  },
  badge: {
    fontSize: 11,
    fontWeight: "700",
    color: "#0E7490",
    backgroundColor: "#CFFAFE",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 12,
  },
  title: {
    fontSize: 19,
    fontWeight: "700",
    color: "#111827",
    textAlign: "center",
    marginBottom: 8,
  },
  message: {
    fontSize: 14,
    color: "#4B5563",
    textAlign: "center",
    lineHeight: 20,
    marginBottom: 20,
  },
  button: {
    width: "100%",
    height: 46,
    borderRadius: 14,
    backgroundColor: "#0891B2",
    alignItems: "center",
    justifyContent: "center",
  },
  buttonPressed: {
    opacity: 0.88,
  },
  buttonText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
});
