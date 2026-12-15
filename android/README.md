# Time Clock – Android app

A small native shell (Kotlin, one `WebView`) around the **Time Clock app for Nextcloud**. All time-clock logic, pay rules,
leave tracking and reports run on the server, so the numbers are identical to the web and desktop apps.

**Status: source only.** It could not be compiled in the environment where it was written (no Android SDK), so build and
test it before relying on it. CI (`.github/workflows/build.yml`) builds a debug APK.

## What it does

* **PIN station mode** – full-screen kiosk for a tablet: employees punch in/out, request time off, enter tips and see
  their hours and leave balances. Optional *screen pinning* (kiosk lock), screen kept on, system bars hidden, Back disabled.
* **Admin mode** – the full Nextcloud Time Clock UI (log in with your Nextcloud account).
* Camera for the optional punch photo, GPS for the optional location stamp.
* File picker for CSV / JSON import; exports (CSV, backup) are saved into **Downloads**; *Print / PDF* uses Android's
  print service (choose "Save as PDF").
* A "no connection" screen that retries automatically; punches are recorded on the server, so a connection is required.
* Settings (the gear in the corner) can be protected with a PIN. Only `https://` addresses are accepted.

## Build

```bash
cd android
gradle assembleDebug           # needs the Android SDK (platform 34), JDK 17, Gradle 8.7
adb install app/build/outputs/apk/debug/app-debug.apk
```

Or open the `android` folder in Android Studio.

## Set up

1. In Nextcloud: *Time Clock → Setup → Public PIN station* – enable it and copy the link.
2. Start the app, paste the link, choose *PIN station* or *Admin*, **Save**.
3. For a wall tablet enable *Kiosk lock*; Android asks for confirmation the first time it pins the app.


## Build status

The project builds with Gradle 8.7, JDK 21, Android SDK platform 34 and build-tools 34.0.0 (`gradle assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`, about 3 MB, debug-signed).
It has been compiled but not yet run on a device or emulator. For a release build, create your own keystore and signing config.
