import { Stack } from "expo-router";
import { StyleSheet, View } from "react-native";
import { FloatingHelpButton } from "../src/components/FloatingHelpButton";
import { ForceUpdateGate } from "../src/components/ForceUpdateGate";

export default function RootLayout() {
  return (
    <View style={styles.container}>
      <Stack screenOptions={{ headerShown: false }} />
      <FloatingHelpButton />
      <ForceUpdateGate />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
