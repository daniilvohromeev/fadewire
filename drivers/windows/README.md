# FadewireBus

FadewireBus builds into the desktop project. The app owns the setup flow, endpoint status, delay controls and removal under **Маршруты → Виртуальные устройства Fadewire**. The kernel component is C++ PortCls/WaveRT. The Rust provisioning module in `src/mod.rs` is linked into the same Tauri executable. There is no separate driver manager.

## Origin

Adapted under the [MIT license](LICENSE) from [Cableloom at 58f72a6](https://github.com/n3dypop/cableloom/tree/58f72a6abc0aec3672561c4c81c6618344f64643). Changes include the Fadewire hardware ID, service, package, interface GUID, channel labels, Rust 2024 bindings, embedded package handling, provisioning and rollback. The upstream GUI and VST host are excluded.

The six managed slots are Game, Chat, Media, Aux, Mic and Stream. Each pair is a 48 kHz stereo cable. For Game through Aux, send the Windows app to the playback side and select the recording side as a Fadewire input. For Mic and Stream select the playback side as a Fadewire output and the recording side in the receiving program. The kernel transfer queue accepts 16/24/32-bit PCM. The desktop uses shared-mode float.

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
