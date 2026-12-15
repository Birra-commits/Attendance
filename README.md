# QR Attendance (one app, no server)

Setup:
  npx create-expo-app@latest qr-attendance --template blank-typescript
  cd qr-attendance
  npx expo install expo-camera expo-document-picker expo-file-system expo-sharing react-native-svg @react-native-async-storage/async-storage
  npm i react-native-qrcode-svg xlsx
Copy App.tsx, src/ and app.json over the generated files, then: npx expo start (scan with Expo Go).
Build an APK to hand out: npx eas build -p android --profile preview

Teacher: Session Setup -> Upload roster (columns ID, Name) -> Create List QR -> "Scan students' QR codes".
Student: Save name + ID once -> Scan Teacher QR -> show the code that appears to the teacher.
Everything is stored on each phone. Excel export is shared via the phone's share sheet.
