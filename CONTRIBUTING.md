# Working on Fadewire

Release builds and Windows CI use Rust 1.95.0 with rustfmt and Clippy. Use one branch per change. Keep the Rust audio callback independent of UI refresh and disk access. Document changes to profile fields and defaults. For any signal-path change, include a deterministic test and a hardware test plan.

```sh
cargo fmt --all --check
cargo clippy --workspace --locked --all-targets -- -D warnings
cargo test --workspace --locked
node --check ui/app.js
node --check ui/features.js
node --check ui/frame.js
```

## Browser fixtures

Install Playwright locally for UI checks only. The test substitutes a device inventory, sessions, control bridge and stereo levels. It checks ten window sizes, fader geometry, filter types, linked gains, MIDI, dragging between virtual channels, settings, master scaling, profile migration and behavior when the driver is missing. It writes captures to the ignored review directory. Never use these fixtures as evidence of Windows audio performance.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/console.cjs
THEME=light node tests/console.cjs
```

Both runs check shortcut capture and rollback, loading placeholders, live processing controls, vertical and horizontal faders, scrolling inside the Focus inspector, keyboard dismissal, rapid reversal, reduced motion, palette linking, persistence and all eight channel colors across six palettes. In PowerShell, set `$env:THEME = "light"` before the light run. The console screenshots in `docs/` are captures from this test. The title bar and favicon use `ui/ribbon.js`. After changing the mark, run `node scripts/icons.cjs` with Playwright installed to regenerate the classic SVG, PNG and multi-size Windows ICO. Keep the inline mark in `docs/banner.svg` in sync. The console lettering and banner are original SVG paths.

## Offline installer

Run `scripts/windows-release.ps1` on Windows. Public updates additionally require [offline signing](docs/UPDATES.md). The script pins the unmodified USB/IP x64 package by SHA-256, checks Authenticode and verifies the final NSIS payload. Provide a signing certificate thumbprint only when a release certificate is available. The outer setup and Fadewire.exe need independent signatures. Keep binaries, recordings, local profile exports and keys out of Git. Follow the [hardware checklist](docs/ENGINE.md#windows-verification) before promoting a build.

For full caption integration coverage, point `TAURI_DRAG_SCRIPT` at `tauri-2.13.0/src/window/scripts/drag.js` and `TAURI_SNAP_SCRIPT` at `tauri-plugin-snap-layout-1.0.9/dist-js/inline-injection.js` under the local Cargo registry before running `node tests/console.cjs`. The fixture injects the installed handlers into Chromium and records their native calls without modifying the host window.

## Desktop checks since 0.12

Run `node tests/translations.cjs` to validate Russian and English keys, then use the existing Playwright setup to run `node tests/layout.cjs` and `node tests/performance.cjs`. The console suite also runs the isolated profile, settings and recovery fixtures. See [measurement scope](docs/VERIFICATION.md). All tests use a mock bridge except Rust and installer checks. Avoid unescaped user text in templates and keep UI decisions independent of displayed translations.
