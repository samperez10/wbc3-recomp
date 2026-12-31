# Warlords Battlecry III for Android

Native **Android ARM64** port of **Warlords Battlecry III** (2004, Infinite Interactive / SSG), built via static recompilation for smooth touch play with OpenGL ES 3.0 rendering, original audio and Bink cutscenes, enhanced mobile HUDs, and no Windows emulator required.

> **[Download Latest Android APK (`arm64-v8a`)](https://github.com/samperez10/wbc3-recomp/releases/tag/latest-apk)** · **[Download Data Pack (`wbc3_data.xcr`)](https://www.mediafire.com/file/y7dibraf97jfvpb/wbc3_data.xcr/file)** · **[Report an Issue](https://github.com/samperez10/wbc3-recomp/issues/new)**

---

## Project Status

- **Status:** **Playable — Work in Progress (`v1.5.7`)**
- **Device Compatibility:** Only tested on limited hardware — performance, layout scaling, and GPU behavior may not yet be optimized for all Android devices (**untested on other devices**).
- **What's Working:** Campaign, Skirmish, Tutorial, Hero creation/leveling/inventory, saving & loading, Bink cutscenes, original music & SFX, OpenGL ES 3.0 display modes (`800×600`–`1600×1200`), enhanced mobile HUDs, live pinch-to-zoom, customizable touch controls, and Tap-to-Type Android keyboard.
- **Multiplayer Status:**
  - **Wi-Fi / LAN:** **Playable (WIP)** — tested on two devices (up to 6 players); may still have edge-case bugs.
  - **Online (Room Code):** **Experimental** — requires configuring your own working **Cloudflare Workers + Durable Objects** relay server (deploy kit in [`relay/`](relay/README.md)).
- **Found a Bug or Crash?** Please [open an issue](https://github.com/samperez10/wbc3-recomp/issues/new) with your **device model**, **Android version**, **steps to reproduce**, and the **copied in-app Crash Report** (if shown on relaunch) or a screenshot.

---

## Preview

| Battle Gameplay | In-Game Quick Menu |
| :---: | :---: |
| <img src="docs/screenshots/battle_gameplay.jpg" alt="Warlords Battlecry III Android Battle Gameplay" height="220" /> | <img src="docs/screenshots/quick_menu.jpg" alt="Warlords Battlecry III Android Quick Menu" height="220" /> |

| Main Menu | Android Launcher |
| :---: | :---: |
| <img src="docs/screenshots/main_menu.jpg" alt="Warlords Battlecry III Android Main Menu" height="220" /> | <img src="docs/screenshots/launcher.jpg" alt="Warlords Battlecry III Android Launcher" height="220" /> |

---

## Features

- **Native ARM64 Static Recompilation:** Runs *Warlords Battlecry III* (`v1.03`) natively at up to 60 FPS with zero Wine/Box64 overhead and clean minimize/resume recovery.
- **Display & Enhanced Mobile HUD:** OpenGL ES 3.0 rendering in **Fit 4:3**, **16:10 Wide**, and **Full** modes (`800×600` to `1600×1200`), optional crisp upscaling, unified **Top-Right Resource & Population HUD**, and transparent **Enhanced Bottom HUD**.
- **Built for Touch:** Smooth floating left-side camera pan, live **Pinch-to-Zoom** (`1.0×–2.0×`), double-tap Minimap 2× pop-up, floating **`✓` / `✕`** touch base building, customizable button layout per view mode, and Responsive / Large in-battle dialogs.
- **Draggable Quick Menu (`‹` / `›`):** Slide along either screen edge for instant access to Display & Controls, Touch Layout Editor, Touch Guide, Soft Keyboard, and Online Relay settings.
- **Multiplayer (LAN & Experimental Online):** Local **Wi-Fi / LAN** *(playable WIP)* plus **Online Room Codes** *(experimental)* backed by a self-hosted Cloudflare Worker relay ([`relay/`](relay/README.md)).
- **Direct-Launch Launcher & Tap-to-Type IME:** Material 3 launcher with optional direct-to-game startup, save manager, and Tap-to-Type floating keyboard bar.

---

## Controls

- **1-Finger Tap / Drag:** Select heroes, units, buildings, or HUD buttons; drag to box-select armies.
- **Left Half Drag:** Smooth 360° analog camera pan independent of unit orders.
- **2-Finger Pinch / Quick Tap:** Live battlefield zoom (`1.0×–2.0×`) or Right-Click.
- **`ORDER`:** Tap once for a single attack/move order; **double-tap** to lock continuous orders (emerald ring) until tapped again.
- **Base Building:** Tap or drag anywhere to aim the building preview, then tap the floating **`✓`** to build or **`✕`** (or Back) to cancel.
- **`HERO` / `ARMY` / `PAUSE`:** Snap to Hero, select visible army, or pause battle (`F12`).
- **System Back & Quick Menu (`‹` / `›`):** Close dialogs/menus, open Game Menu in battle, or drag the edge tab to either side.

---

## Download & Install

1. Download and install **`wbc3-arm64.apk`** from the [latest release](https://github.com/samperez10/wbc3-recomp/releases/tag/latest-apk) (Android 8.0+, `arm64-v8a`).
2. Download the game data pack **`wbc3_data.xcr`** ([MediaFire download](https://www.mediafire.com/file/y7dibraf97jfvpb/wbc3_data.xcr/file)).
3. Open the app, select **`wbc3_data.xcr`** once in the launcher, and tap **Play**.

---

## Legal / Assets Notice

This repository contains **zero** copyrighted retail game files (`*.exe`, `*.dll`, `*.xcr`, `*.bik`, `*.mp3`). Port by **xnote12**; original game © Infinite Interactive / SSG.
