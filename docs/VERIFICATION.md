# Verification · 0.12.6-alpha.28

Versions 0.9 to 0.12 are cumulative. The signed 0.12.6 update delivers all four milestones and fixes switch sizing in Appearance. The installed USB/IP package is unchanged.

| Area | Automated evidence | Windows desktop checks still needed |
| --- | --- | --- |
| 0.9 · settings and profiles | Device change during playback, profile copy, manual and automatic selection, muted microphone, failed start rollback, delete confirmation independent of text. See [console tests](../tests/console.cjs). | Real driver rebind times and vendor-specific endpoints |
| 0.10 · Russian and English | [Catalog and native error references](../tests/translations.cjs), [keyboard, language and scale commands](../tests/preferences.cjs), [layout tests](../tests/layout.cjs). | WebView2 zoom with Snap, multi-monitor DPI, Narrator and native tray language |
| 0.11 · performance | [Level deltas and filter reuse](../src/audio.rs), [resampling phase coverage](../src/usb/resample.rs) and [browser measurements](../tests/performance.cjs). | Sustained load, power use and latency on representative PCs |
| 0.12 · recovery | [Independent queue counters](../src/audio/health.rs), [hot-plug, fallback, cancellation, retry and report privacy](../tests/recovery.cjs). | USB or Bluetooth disconnects during calls and actual Windows endpoint notifications |

## Interface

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

The Link fixture keeps Game as the Windows default, plays Chrome and Discord on Chat, and moves Chrome alone. It verifies the first assignment, internal moves, both undo paths, restart, conflict handling and a failed handoff with no USB packets. PID changes and pauses must not cause background preference writes. The native tests separately verify 24-bit USB/IP samples and route live PCM through simultaneous simulated outputs, checking that the independent Chat feed continues and disabled sends remain silent.

On a Windows audio PC, keep Fadewire Game as default. Play continuous audio in Chrome on Chat and a separate source on Chat. Enable streaming with Game excluded first. Drag Chrome to Game once. Check that Windows shows Link, that only Chrome follows the Game fader and that OBS stays silent for Game until enabled. Move Chrome between Chat and Game while playing, undo, then restart Fadewire. Confirm the Chrome output remains Link, including after a pause. This physical check is outstanding.

The alpha 28 browser fixtures add simultaneous Discord voice and notification sessions, a cold Link startup delayed beyond one second, a refused Link assignment, direct fallback, bounded failures and an anonymous last-move report. A Rust fixture checks that three Chrome processes sharing one policy produce one change per role. Mock sessions cannot verify the behavior of an installed browser or a real driver. Confirm the shared-mode probe and application audio separately on Windows.
