# Verification for 0.14.3-alpha.54

## Live spectrum and metering

Rust tests use stereo tones from 55 Hz to 16 kHz, a 6 dB filter change, bypass, phase-inverted and one-sided signals, silence, invalid samples and rapid microphone mute. A full analysis queue must leave every delivered audio sample unchanged. Tests also cover output summation, mirrored devices and excluding voice from the program master.

Run `cargo test --locked audio::` and `node tests/signal.cjs`. The console suite includes the browser check. It checks slot changes, stereo peak holds, stale data removal, microphone mute, tray and dialog suspension, reduced motion and microphone visibility while the soundboard gives its width back to the inspector. The browser bridge supplies isolated test data.

On a Windows desktop, send audio to Game and compare it with Chat in the inspector. Change the EQ while listening, check each send and master, then try global microphone mute and tray restore. Check long sessions, CPU usage, live hardware latency and WebView2 scaling on the target machine.

Versions 0.9 to 0.13 are cumulative. Alpha 44 replaces the application mark with a ribbon that follows the active palette. The console tests check the title bar and favicon, native RGBA payloads across the six palettes in both themes and system menu access. Check the tray, taskbar, Start shortcut and setup icon at multiple display scales on Windows. The installed USB/IP package is unchanged.

| Area | Automated evidence | Windows desktop checks still needed |
| --- | --- | --- |
| 0.9 settings and profiles | Device change during playback, profile copy, manual and automatic selection, muted microphone, failed start rollback, delete confirmation independent of text. See [console tests](../tests/console.cjs). | Real driver rebind times and vendor-specific endpoints |
| 0.10 Russian and English | [Catalog and native error references](../tests/translations.cjs), [keyboard, language and scale commands](../tests/preferences.cjs), [layout tests](../tests/layout.cjs). | WebView2 zoom with Snap, multi-monitor DPI, Narrator and native tray language |
| 0.11 performance | [Level deltas and filter reuse](../src/audio.rs), [resampling phase coverage](../src/usb/resample.rs) and [browser measurements](../tests/performance.cjs). | Sustained load, power use and latency on representative PCs |
| 0.12 recovery | [Independent queue counters](../src/audio/health.rs), [hot-plug, fallback, cancellation, retry and report privacy](../tests/recovery.cjs). | USB or Bluetooth disconnects during calls and actual Windows endpoint notifications |
| 0.13 Console layout | [Audit and captures](DESIGN-AUDIT.md), [format spacing, drawer and compact tile bounds](../tests/console.cjs), [layout summaries](../tests/preferences.cjs), [signal labels and privacy](../tests/recovery.cjs). | Real Windows text scaling, native select fallback and keyboard operation with Narrator |

## Overlay and live controls

Alpha 48 adds a [Win32 window ordering test](../src/overlay/fullscreen.rs) with two hidden topmost popups, a geometry test for scaled windows and a [simulated match](../tests/overlay.cjs) on a secondary display. The browser test checks native foreground events with the mixer in the tray, manual display, resolution changes, launcher-to-game matching, dismissal, the compatibility hint and the properties command. The executable path stays in native memory. These tests do not establish visibility in a real exclusive swap chain. Check League of Legends in practice mode with fullscreen optimizations on and off, Alt+Tab, manual and automatic display, focus and hotkeys. Repeat with a borderless game.

Alpha 47 adds a [Win32 frame regression](../src/overlay/native_frame.rs). It starts with a hidden top-level window that has a standard title bar, reapplies caption and system button styles, changes the no-activation flag, applies the rounded region and sends frame activation and paint messages. It checks the resulting native styles and client area. On a physical Windows desktop, set overlay transparency to 65%, switch between apps, reopen the panel manually and automatically, and drag it between monitors. Check for title bar flashes and verify the main window retains its system menu.

Alpha 46 tests drag the actual controls with a mouse, compare the overlay readout and track against the main mix, then change the volume from the main window. The fixture includes a desktop without active program sessions, tray mode, stopped audio and simulated automatic display. It checks the alpha channel in all four corners and a background pixel in each layout, plus every palette in both themes. The Windows-only test in [overlay.rs](../src/overlay.rs) verifies a hidden native popup excludes the corner pixels after resizing and retains the center of each edge. Check WebView2 repainting on a physical desktop and across monitors with different DPI settings.

[Two-window browser tests](../tests/overlay.cjs) exercise real document messaging, both languages, all layout families, compact mode, palette changes, independent sends and faders, shortcut registration, automatic display, dismissal and preference persistence. The fullscreen foreground window and OS window manager are simulated. [App assignment tests](../tests/remember.cjs) cover changed PID and endpoint, single restore, undo, removal and opt-out. Rust tests check policy conflicts, placement on secondary displays, ducking depth and release, mute and preview isolation.

On Windows, try a borderless game on a second screen. Confirm the shortcut while the main window is in the tray, pointer interaction, focus, monitor DPI and automatic hiding after leaving fullscreen. Compare the monitor with a Fadewire Stream recording before OBS processing. Check for feedback with headphones, alternate outputs, microphone mute and sound pads. Repeat routing after Windows sign-in. These physical checks are outstanding.

## Soundboard

The [preview guide](SOUNDBOARD.md) lists the manual checks. [Import tests](../tests/pad-import.cjs) simulate launch and repeat events, confirmation, duplicate handling, consent, key rejection, offline fallback, missing files, folder matching and zero playback in Russian and English. [List tests](../tests/soundpad-list.cjs) cover encodings, indexed categories, path filtering and size limits. [Native tests](../src/pad_links.rs) cover launch arguments, host validation, API-key scope, filename decoding and binary IPC framing. The [Windows installation test](../scripts/smoke_update.ps1) checks registration, command quoting, uninstall and preservation of other handlers. No live website download is part of these automated tests.

[Sound management tests](../tests/sound-management.cjs) cover drag cancellation, scrolling to additional folders, absence of playback during a move, persistence across reloads, deletion during playback, empty collections and recovery of built-ins in both languages.

[Browser tests](../tests/soundboard.cjs) exercise all layouts, persistence, search, folders, favorites, playback controls and the private queue using simulated devices. [Audio tests](../src/audio.rs) inject a signal into each destination combination and check the monitor and both microphone queues. [Pad tests](../src/pads.rs) cover resampling, gain, pause, invalid payloads and mute. Verify timing, acoustic pickup and the virtual recording devices with a physical Windows machine before relying on them for live broadcasts.

## App volume

[Volume tests](../tests/app-volume.cjs) exercise each preview, preference persistence, mute, dragging, wheel input, merging rapid changes, external volume changes and failed writes with a simulated bridge. On Windows, compare the affected session in Volume Mixer with the tile and verify the same executable on another endpoint stays unchanged. Test active and idle sessions and a device disconnect during a drag.

## Master output

[Output tests](../tests/outputs.cjs) use a simulated Tauri bridge to verify the six palettes in both themes, Russian and English, individual and multiple outputs, microphone selection, EQ panel changes, switching back to the main output, cancelled selections, global selection, keyboard actions, stopped playback and rollback on a failed start. On a physical Windows PC, switch between headphones and speakers during a call and a stream. Check the recipients, device icons and any interruption during graph restart.

## Audio startup

[Negotiation tests](../src/audio/hardware.rs) inject the CPAL error for 0x88890008, verify one retry, cover PCM conversions and ensure unrelated failures skip the retry. A Windows test checks worker cleanup when opening a missing endpoint. The [UI fixture](../tests/recovery.cjs) checks the localized output error and the diagnostic fields.

On physical Windows hardware, start and stop twice with an affected microphone and output. Confirm that Health reports the expected retry, audio reaches the selected outputs once, and Windows defaults and virtual cable formats stay unchanged. Repeat with the microphone disconnected. A simulated failure cannot verify a particular driver.

## Interface

The soundboard uses direct page buttons in the side panel and a page selector in the bottom layout and larger collections. The [console fixture](../tests/console.cjs) checks focus, keyboard paging, uninterrupted playback and reset label bounds. [Routing](../tests/routing.cjs) and [recovery](../tests/recovery.cjs) check the separate application, channel, output and queue fields. The [catalog check](../tests/translations.cjs) rejects hard-coded direction symbols. User-supplied names remain intact.

The test bridge supplies deterministic devices, levels, sessions and faults. The console suite covers both themes and six palettes, caption hit targets, drag and drop, EQ, independent sends and master controls. The preferences suite checks 34 × 20 px switch geometry at multiple viewport widths. The layout suite uses Chromium display factors 1, 1.25, 1.5 and 2, both languages, five key viewport sizes, a ten-channel desk and a 35% text expansion. The separate exploratory sweep covered 344 viewport sizes per language, including the 1150 px and 610 px transitions. Emulated factors cannot verify native Windows scaling.

## Performance

The following observations are from headless Chromium on macOS ARM64, with a simulated native bridge and synthetic changing meters. The baseline was 0.8.4-alpha.18. Budget checks in the current test focus on deterministic event counts. Run from the repository root with Playwright available on NODE_PATH. Set CHROME to a Chromium executable if needed.

```sh
node tests/translations.cjs
node tests/layout.cjs
PERF_OUTPUT=performance.json node tests/performance.cjs
```

| Scenario | Alpha 18 | 0.12 preview |
| --- | ---: | ---: |
| 100 single fader changes, 10 channels, writes to level properties | 2,200 | 100 |
| Same gesture, total argument bytes as UTF-8 JSON | 642,176 | 2,588 |
| Preferences open, 3 channels, writes to meter properties in 3.8 s | 876 | 0 |
| Hidden flag, 10 channels, writes to meter properties in 3.8 s | 280 | 0 |

An immediately resolved request can still produce one small IPC per input event. When blocked, only the newest level per fader is retained. The test sends 82 events while holding the first request and checks two calls and the final level. The graph reuses coefficients and mute, balance and solo weights when applying level deltas. Running in the tray keeps health checks and automatic profile triggers alive.

## Health data

The device list comes from the current host inventory. Audio paths combine the session snapshot, selected routes, active graph, send state and cable formats. A displayed path describes a route and cannot prove that a listener hears it. CPU is sampled from the native process with 100% per core. Memory is its working set. Both exclude separate WebView2 processes. The peak block time covers output mixing, excluding driver queues and USB transport. Queue depth is the largest most recently observed fill in 48 kHz frames across taps. A short block can occur at the end of playback. Interpret repeated shortages together with the event log and listening tests. The copied JSON omits host IDs, application names, route names, audio, log text and OBS URLs.

The native tests and browser fixture cover different layers. See the [physical verification list](ENGINE.md#windows-verification) before using a preview on a production streaming machine.

## Browser routing and signal checks

Run `node tests/routing.cjs` with the same Playwright configuration. This checks two active Chrome audio processes, a stale idle endpoint, a replacement PID, delayed activation, a refused change, silent USB input, mute, isolated reconnect and both languages. The fixture also rotates the system default through Game, Chat, Media and Aux and exercises all 12 return paths without dialogs. Rust tests verify explicit endpoint requests including the Windows default, separate console and multimedia defaults, guarded undo, rejected resets and partial failure rollback. A Windows runner compiles the private policy interface. Final verification of live Chrome to OBS routing needs Windows audio hardware, a running browser and an OBS capture client.

The direct routing fixture keeps Game as the Windows default and moves Chrome from Chat to Game while Discord has voice and notification sessions. It checks a delayed signal, undo, no background rewrites and report privacy. The format fixture checks the busy state and restoration without restarting the mixer. Native unit tests retain a second live callback through rate and precision changes and rollback, check retired device migration and validate Windows format descriptors.

On Windows, keep a continuous source playing in Chat, change Game from PCM16 at 48 kHz to PCM24 at 44.1 kHz and back, then drag Chrome directly to Game. Check for interruption on Chat, ensure the selected device is the only one being replaced and compare Windows and USB formats in Health. Reopen OBS after changing Stream if required. The physical checks are outstanding.


The PCM16 regression switches from 48 to 16 kHz and back twice and checks the frame count at the 48 kHz mixer boundary. A loopback USB/IP transfer sends 160 stereo frames in ten 64-byte packets at 16 kHz. Separate tests simulate stale and missing Windows endpoint formats, a disconnected port, short packets and rollback. Browser fixtures cover preserving the selected 16 kHz setting and surfacing the underlying error on a failed change. Physical Windows validation is still required.

The alpha 31 fixtures use fresh 24-bit Game connections, stale metadata, a failed endpoint, 24-bit samples in three- and four-byte containers, saving during an unfinished Chrome move, a simulated app restart and changed endpoint IDs. A browser page reload does not reproduce a Windows reboot. On a Windows audio PC move Chrome to Game, save PCM24 / 48 kHz, reboot Windows and test moving from Chat to Game again while playing. Repeat with the mixer launched at sign-in and with a manual launch. Check playback24 in Health and confirm the other channels remain independent.

The alpha 32 regression exercises idle Game, Chat, Media and Aux with 24-bit PCM at 48 kHz, both valid container sizes, stale and absent endpoint properties, the 16-bit return path, and the guard against unrelated or changed devices. UI fixtures check a successful idle switch, rollback and error code reporting. The Windows COM setter and physical audio remain unverified on a live Windows audio system.

The Windows-only regression test `format_worker_from_sta_avoids_rpc_e_changed_mode` initializes the caller as STA and reproduces RPC_E_CHANGED_MODE when the old path tries to select MTA on that same thread. It then verifies two successful calls on dedicated MTA workers and an error return while preserving the original STA. This test needs Windows but does not touch any audio device. Test Game and Chat separately on Windows with the USB devices attached, switching from PCM16 to PCM24 at 48 kHz and back.

The alpha 34 tests verify a 48 kHz stereo PCM32 descriptor, a signed USB/IP sample transfer, and rejection of the wrong precision or subtype when packet sizes coincide. Browser fixtures switch Game and Chat to PCM32 and back to the original 24/16-bit settings. A simulated driver rejection preserves the previous choice. On a Windows audio PC check a live switch from 24 to 32 bits and back at 48 kHz, the Windows endpoint format, and playback after a restart. This device test is outstanding.

Filter tests isolate a PCM32 / 48 kHz rejection on Game from other rates, Chat and float32. They verify persistence, removal of an encoding only when every rate was rejected, retry after a transient failure, and a per-channel reset without a USB operation. A mixed unsupported/temporary result for two PCM24 layouts stays retryable.

### Alpha 35

Run `cargo test --locked discord_mic_recovers -- --nocapture`. This synthetic 12-second test delays two 10 ms microphone deliveries every 400 ms and catches up on the next callback. Before adaptation it produced 30 short blocks and 30 re-primes. With adaptation it produced one of each and no attenuated blocks after the first 400 ms. These are deterministic mixer observations, not measurements from a live Discord session.

Loopback USB/IP tests check signed stereo capture through both recording slots. Fixtures switch each terminal across 16, 24 and 32 bits and back to 16, test fractional rates and verify the other terminal keeps playing. Browser tests cover the two controls and per-slot rejection lists. Physical checks still needed include live Discord and OBS, Windows device format readback and call latency with effects on and off.

Run `node tests/balance.cjs` with the browser fixture environment to check the main Game/Chat slider at 15 viewport sizes with the inspector open and closed, in Russian and English. Its width is 1.3 times the previous width. The test also moves the knob from the expanded hit area and double-clicks to reset.

### Alpha 36

Use `cargo test --locked speech_tail -- --nocapture` and `cargo test --locked short_scheduling_stalls -- --nocapture`. The 12-second simulation delays four 10 ms deliveries every 400 ms. It sends the missing audio in the next burst. Short-block counts fell from 30 to 2 on both microphone routes and from 30 to 3 on the tested program routes. No attenuated blocks appeared after the first 1.6 seconds of adaptation. The two-period mic fixture had zero short blocks. In a separate simulated clock test, thirty 16 ms stalls previously accumulated 480 ms of drift. The new schedule returns to its ideal deadline. This does not measure Windows wall-clock accuracy.

With a −36 dB gate, a test input of 0.025 for 100 ms followed by 0.003 for 220 ms retained 39.6% of the tail level before and 100% after. The test verifies later attenuation too. A second fixture sends a quiet 200 Hz tail through both microphone outputs with the gate on and off, then checks mute. These deterministic test signals cannot establish what a Discord listener hears. Verify on a Windows machine with a microphone, Discord and OBS.
