# Android Port

SoundNinja's Android port uses **Tauri v2** (`src-tauri/gen/android`) with the existing **Nuxt 4** UI and **Rust** audio/storage engine (`rodio` + `cpal` Oboe, `sqlx`, `axum`, `zip`).

## Prerequisites

- Android SDK (`platforms;android-36`, `build-tools;35.0.0`, `platform-tools`), minimum Android API 26 (Android 8.0+ for AAudio/Oboe)
- Android NDK `27.2.12479018` (`NDK_HOME` / `ANDROID_NDK_HOME`)
- Rust targets:
  ```bash
  rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android
  ```

## Build APK

```bash
export NDK_HOME=/opt/android-sdk/ndk/27.2.12479018
export ANDROID_NDK_HOME="$NDK_HOME"

# Debug APK (universal or single ABI)
bun run tauri:android:build:debug -- --target aarch64

# Release APK (unsigned by default unless `src-tauri/gen/android/keystore.properties` exists)
bun run tauri:android:build -- --target aarch64
```

To sign release builds automatically during Gradle assembly, create `src-tauri/gen/android/keystore.properties` (git-ignored):

```properties
storeFile=../../release.keystore
storePassword=...
keyAlias=...
keyPassword=...
```

Built APKs are placed under:
`src-tauri/gen/android/app/build/outputs/apk/`

## Size & Polish Optimizations

- **Rust release binary**: `opt-level = "z"`, full LTO, `codegen-units = 1`, `panic = "abort"`, and `strip = "symbols"`.
- **Android shrinking**: R8 code shrinking (`isMinifyEnabled = true`), resource shrinking (`isShrinkResources = true`), `androidResources.localeFilters` limited to SoundNinja's 6 supported languages, `META-INF` license exclusion, and compressed `jniLibs` (`useLegacyPackaging = true`).
- **Native branding & startup**: Safe-zone adaptive launcher icon generated from SoundNinja's `Icon.png` and dark `#222831` edge-to-edge window/system-bar theming to eliminate white startup flash.

## Android Adaptations

- **Single-WebView tool modals**: Record Editor, Theme Creator, and Playing List open as full-screen in-app overlays rather than desktop secondary windows.
- **Touch ergonomics**: Long-press on sound buttons, tabs, groups, or board background opens the context menu; toggle **Reorder mode** from the board context menu to drag-and-drop buttons/tabs without interfering with scrolling.
- **Responsive layout**: On narrow screens (`<= 680px`), the navigation rail adapts to a bottom bar, Settings uses a top horizontal tab strip, and dialogs clamp cleanly to viewport bounds.
- **Storage & SAF URIs**: Picked `content://` URIs (audio files, `.zip` soundboards, `.sninja` projects, GIFs, CSS themes, fonts) are streamed through `tauri-plugin-fs` into app-local storage so audio playback and project export/import work reliably across restarts.
- **Audio & Permissions**: Uses `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `INTERNET`, `ACCESS_NETWORK_STATE`, and `ACCESS_WIFI_STATE`. Recorded clips save automatically to the active project's `recordings/` directory.
- **Desktop-only features gated**: Global OS hotkeys, desktop app menu bar, system-wide PC audio loopback capture, and the desktop auto-updater are disabled on Android.
