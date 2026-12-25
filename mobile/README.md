# Anavrin mobile

The Expo app stores meals, the profile, selected goal, activity and optional saved dish features in local SQLite. It does not synchronize with Flask. An updated model uses its own feature version, so previous visual examples stay on the device but do not influence the new model.

## Development

Use Node 24 and run these commands in `mobile`.

```sh
npm ci
npx @expo/agent-cli typecheck
npx @expo/agent-cli lint src App.tsx index.ts
npm test
```

Use a development build containing the native TFLite, Nitro, BLE and step sensor modules. Rebuild after native dependencies or permission changes. Expo Go cannot run the full scanner and sensor flow.

```sh
npx @expo/agent-cli dev --android
npx @expo/agent-cli smoke --android
```

A local Android build requires a configured Android SDK, JDK and authorized device or emulator. A cloud build is optional and can use EAS credits. For a JavaScript bundle check alone, use `npx expo export --platform android`.

## Device checks

1. Open a fresh installation. Check that steps and activity calories are zero. Save your profile and goal. Reopen and confirm they persisted.
2. Pick a plate photo. Tap one dish, confirm its label, then tap another and confirm again. Adjust servings, save the meal and check the total on Today. For a single dish you can opt into local visual matching.
3. On Activity, grant motion permission and start counting. Walk with the screen open, stop counting and save. Tracking stops in the background or when leaving the screen. Manual entry remains available.
4. Connect a Bluetooth LE sensor advertising service 0x180D. Confirm live BPM, disconnect and save. Review the last 3,600 readings, then check that only Apply changes intensity. Test denied permissions and manual entry as well.
5. In Profile, check the last seven calendar days and open the PDF and CSV share sheets. Reports contain personal data. Choose recipients carefully.
