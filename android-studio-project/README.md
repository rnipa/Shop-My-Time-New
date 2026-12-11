# SHOP TIME MASTER v3.0.0 — Android Native Foreground Service + WebView Shell

**Application ID**: `com.shoptimemaster.v30` (`versionCode = 300`, `versionName = "3.0.0"`)  
**Min SDK**: 26 (Android 8.0 Oreo) · **Target / Compile SDK**: 35

## What Is Included in Native v3.0.0
1. **`ShopLocationService.kt`** (`foregroundServiceType="location"`, `START_STICKY` + `AlarmManager` restart in `onTaskRemoved`):
   - Keeps a sticky notification in the top status bar showing live duty elapsed time and shop distance even when minimized or swiped from recent apps.
   - Polls FusedLocationProvider GPS every ~25s in background and triggers `AUTO_CHECKOUT` (with 2-consecutive-fix verification) if the device leaves `geofenceRadius + exitBuffer`.
   - Queues background exit events into `SharedPreferences("stm_native")` so the UI syncs them immediately on reopen (`consumePendingNativeEventsJson`).
2. **`BootAndDutyReceiver.kt`**:
   - Automatically resumes `ShopLocationService` after phone reboot or app update when duty is active.
3. **`AndroidBridge.kt` & `MainActivity.kt`**:
   - Runs `LoopbackAssetServer` (`http://127.0.0.1:18432/`) serving `app/src/main/assets/www/` so `localStorage`, IndexedDB, and offline sessions persist cleanly across restarts.
   - Full `AndroidBridge` JS interface for top-bar notifications, background location / battery optimization prompts, CSV/JSON file saving, and Google OAuth (`shoptimemaster://auth` deep link).

## Build APK via GitHub Actions (No Local Android Studio Needed)
1. Download `ShopTimeMaster-AndroidStudio.zip` from **Settings / Owner Dashboard**.
2. Extract it and push the contents (`ShopTimeMaster/` or root repository) to a GitHub repository.
3. Open the **Actions** tab on GitHub — the **Build Native APK (v3.0.0)** workflow will compile `app-debug.apk` automatically using Gradle 8.9 + JDK 17.
4. Download the **`SHOP-TIME-MASTER-v3.0.0-native`** artifact ZIP and install the APK on Android.

## Build Locally in Android Studio
Open the extracted `ShopTimeMaster` folder in **Android Studio Ladybug (2024.2+)** or newer, sync Gradle, and run:
```bash
./gradlew assembleDebug
```
Output APK: `app/build/outputs/apk/debug/app-debug.apk`
