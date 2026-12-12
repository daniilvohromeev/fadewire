# Release status

**0.7.1 alpha 13** targets Windows 11 x64. Rust tests, a Windows cross-build, a simulated browser session and installer payload checks are available. The [Windows checklist](ENGINE.md#windows-verification) is open.

| Area | In the build | Remaining verification |
| --- | --- | --- |
| Setup | Offline NSIS with pinned USB/IP package and driver registration checks | Elevation, Windows trust, USB hub restart, existing installations and rollback |
| Audio | One-way USB Audio devices, separate personal and stream levels, optional local WAV source | Native device enumeration, microphone clients, exclusivity, latency and long sessions |
| Console | Adaptive horizontal channel rows, Focus inspector, six paired palettes, independent program masters, side-by-side sends, fixed tile areas, profiles and window controls | Windows Snap, DPI, Narrator and WebView2 behavior |
| Processing | Parametric EQ, dynamics, KEMAR spatial processing, noise suppression, echo filter, pads and voice test | Listening tests, headset delays and quality comparisons |
| Controls | Tray restore, optional sign-in launch, shortcut recording, MIDI CC and profile triggers | Physical controllers and application-specific Windows assignments |

## Known limits

Virtual devices share the USB/IP controller's available USB 2.0 ports. Each channel uses one, including Mic and optional Stream. The transport is stereo. Applications that open hardware directly bypass Fadewire. No latency or CPU advantage has been established on Windows. The app and outer installer still need release signing.
