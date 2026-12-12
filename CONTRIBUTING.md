# Working on Fadewire

Use one branch per change. Keep the Rust audio callback independent of UI refresh and disk access. Document changes to profile fields and defaults. For any signal-path change, include a deterministic test and a hardware test plan.

```sh
cargo fmt --all --check
cargo clippy --workspace --locked --all-targets -- -D warnings
cargo test --workspace --locked
node --check ui/app.js
node --check ui/features.js
node --check ui/frame.js
```

## Browser fixtures

Install Playwright locally for UI checks only. The test substitutes a device inventory, sessions, control bridge and stereo levels. It checks both window sizes, fader geometry, filter types, linked gains, MIDI, device routing, group selection, auto-profile switching and the unsigned driver gate. It writes captures to the ignored review directory. Never use these fixtures as evidence of Windows audio performance.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/console.cjs
```

The console screenshots in `docs/` are captures from this test. The app icons are rasterizations of `icons/mark.svg`. The console lettering and banner are original SVG paths.

## Portable build

Use `scripts/windows-release.ps1` for a combined WDK + desktop build. To compile UI and mixer alone without the WDK use `cargo build --release --locked` on Windows. The device manager is part of the executable. Include the executable, [quick start](docs/START-RU.md) and generated dependency notices in the archive. From the project root run `python scripts/notices.py THIRD-PARTY-NOTICES.txt`. Verify the SHA-256 digest and archive contents before sharing within the private repository. Do not commit recordings, local profile exports or signing keys.

For full caption integration coverage, point `TAURI_DRAG_SCRIPT` at `tauri-2.13.0/src/window/scripts/drag.js` and `TAURI_SNAP_SCRIPT` at `tauri-plugin-snap-layout-1.0.9/dist-js/inline-injection.js` under the local Cargo registry before running `node tests/console.cjs`. The fixture injects the installed handlers into Chromium and records their native calls without modifying the host window.
