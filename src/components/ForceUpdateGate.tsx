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

const UPDATE_CONFIG_URL =
  "https://gist.githubusercontent.com/Birra-commits/68a3197579c5c6ccb84888816a1de8d3/raw/version.json";
const REQUEST_TIMEOUT_MS = 3500;

// Set to true while testing Gist behavior in `npx expo start`;
// set to false before building production APK if you don't want Metro dev sessions checking remote config.
const ALLOW_REMOTE_IN_DEV = false;

interface RemoteUpdateConfig {
  minSupportedVersion?: string;
  latestVersion?: string;
  forceUpdate?: boolean;
  devMode?: boolean;
  devBannerText?: string;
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
  const [showDevBanner, setShowDevBanner] = useState(false);
  const [config, setConfig] = useState<RemoteUpdateConfig | null>(null);

  useEffect(() => {
    let active = true;

    const checkForUpdate = async () => {
      try {
        if (__DEV__ && !ALLOW_REMOTE_IN_DEV) {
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

        setConfig(data);

        // 1. If remote devMode is true: show "Development Mode / Coming Soon" banner and do NOT lock app
        if (data.devMode) {
          setShowDevBanner(true);
          setMustUpdate(false);
          return;
        }

        setShowDevBanner(false);

        // 2. If remote devMode is false: enforce update if app version is behind
        const belowMinVersion = data.minSupportedVersion
          ? compareSemver(currentVersion, data.minSupportedVersion) < 0
          : false;

        const forcedBehindLatest =
          Boolean(data.forceUpdate) && data.latestVersion
            ? compareSemver(currentVersion, data.latestVersion) < 0
            : false;

        if (belowMinVersion || forcedBehindLatest) {
          setMustUpdate(true);
        } else {
          setMustUpdate(false);
        }
      } catch {
        // Offline or timeout (>3500ms): fail silently so offline attendance works normally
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

  return (
    <>
      {/* Non-blocking banner when remote devMode is true */}
      {showDevBanner && !mustUpdate ? (
        <View pointerEvents="none" style={styles.devBannerContainer}>
          <View style={styles.devBannerPill}>
            <Text style={styles.devBannerText}>
              {config?.devBannerText ??
                "Development Mode • New features coming soon"}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Blocking modal when remote devMode is false and update is required */}
      <Modal
        transparent
        animationType="fade"
        visible={mustUpdate}
        onRequestClose={() => {
          // Blocked while force update is required
        }}
      >
        <View style={styles.backdrop}>
          <View style={styles.card}>
            <Text style={styles.badge}>UPDATE REQUIRED</Text>
            <Text style={styles.title}>
              {config?.title ?? "Update Available"}
            </Text>
            <Text style={styles.message}>
              {config?.message ??
                "Please update to the latest version of the Attendance app to continue."}
            </Text>

            {config?.downloadUrl ? (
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
    </>
  );
}

const styles = StyleSheet.create({
  devBannerContainer: {
    position: "absolute",
    top: 44,
    left: 16,
    right: 16,
    alignItems: "center",
    zIndex: 999,
  },
  devBannerPill: {
    backgroundColor: "#FEF3C7",
    borderColor: "#F59E0B",
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    elevation: 4,
  },
  devBannerText: {
    color: "#92400E",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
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

/**
 * OLD LINK
 * const UPDATE_CONFIG_URL =
  "https://https://gist.githubusercontent.com/Birra-commits/68a3197579c5c6ccb84888816a1de8d3/raw/9e22c21c434d166e6ad196947aa250e180c7d666/version.json";
 * 
 */
