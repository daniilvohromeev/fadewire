# FadewireBus

FadewireBus builds into the desktop project. The app owns the setup flow, endpoint status, delay controls and removal under **Маршруты → Виртуальные устройства Fadewire**. The kernel component is C++ PortCls/WaveRT. The Rust provisioning module in `src/mod.rs` is linked into the same Tauri executable. There is no separate driver manager.

## Origin

Adapted under the [MIT license](LICENSE) from [Cableloom at 58f72a6](https://github.com/n3dypop/cableloom/tree/58f72a6abc0aec3672561c4c81c6618344f64643). Changes include the Fadewire hardware ID, service, package, interface GUID, channel labels, Rust 2024 bindings, embedded package handling, provisioning and rollback. The upstream GUI and VST host are excluded.

Each mix has a stable numbered endpoint pair. Slots 1–4 map to Game, Chat, Media and Aux. Slot 5 is reserved for Mic and 6 for Stream. IDs 7–9999 are available for additional mixes. The active profile requests only the slots it needs. Each Windows installation is explicit and requires a signed package and UAC. The driver receives a validated slot list, and rolls back only newly created devices on failure. The limit is a device ID range, not a simultaneous throughput guarantee.

For playback mixes the app consumes the capture side of each cable. For Mic and Stream the app sends to the render side. The [physical microphone effect](apo/README.md) uses neither side. The two pins accept 16/24/32-bit PCM independently. The kernel queue keeps left-aligned signed samples, preserving full-scale level and polarity across differing widths. An idle single-ended cable advances its clock without accumulating a stale audio backlog. The desktop uses shared-mode float.

## Build and verification

Run `scripts/windows-release.ps1` from the repository root in a Visual Studio Developer PowerShell with a matching WDK and SDK, NSIS, Rust and Python. Default WDK build 26100. The root Cargo build script invokes the WDK build and embeds its output. For development on a host without a WDK, plain `cargo build` still builds the mixer and diagnostics. To supply an existing build, point `FADEWIRE_DRIVER_DIR` at its files before building.

The cross-compiled alpha contains an unsigned SYS. Installation stays disabled. To release with provisioning enabled, validate the INF and catalog on Windows, complete [Microsoft hardware signing](https://learn.microsoft.com/en-us/windows-hardware/drivers/dashboard/code-signing-attestation) for the applicable distribution channel and pass the returned folder to `-SignedDriverDirectory`. The build checks both SYS and INF against the catalog with SignTool /kp. The desktop embeds the verified files and requests UAC only for an explicit device change. SetupAPI stages the package. Rollback removes only devices created by the failed operation. Removing active pairs does not delete staged packages from the Windows driver store.

`build-attestation-cab.ps1` and `verify-attestation-package.ps1` prepare and verify an input CAB for testing. They do not submit anything or grant certification. Use the appropriate HLK/WHCP process for production. Do not disable Secure Boot or signature enforcement.

Portable queue tests run independently of hardware from the repo root.

```sh
clang++ -std=c++17 -Wall -Wextra -Werror drivers/windows/tests/core_tests.cpp -o target/core-tests
target/core-tests
```

Cross-compilation and simulation cannot confirm kernel loading, signal delivery, suspend/resume, device teardown or uninstall. Those tests remain open.


On a Windows test machine with signed Game and Mic devices installed and no other playback, run `cargo test --locked windows_virtual_devices_isolate_test_tones -- --ignored --nocapture`. It emits a quiet synthetic tone into Game, verifies reception and checks isolation from Mic. It does not open a physical microphone or change the Windows default.
