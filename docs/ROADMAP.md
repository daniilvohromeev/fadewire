# Coverage and verification

Reference workflows include [app routing](https://support.steelseries.com/hc/en-us/articles/19318513397261-What-is-drag-drop-app-routing-and-how-does-it-work), [virtual device separation](https://support.steelseries.com/hc/en-us/articles/39626109805709-Virtual-Devices-not-Appearing-Within-SONAR-Mixers) and the SteelSeries [mixer](https://support.steelseries.com/hc/en-us/articles/16954265292173-How-does-Sonar-work), [streaming](https://support.steelseries.com/hc/en-us/articles/13761015491725-Setting-up-Sonar-for-Streaming) and [device manager](https://support.steelseries.com/hc/en-us/articles/34430664112909-Sound-Device-Manager). Fadewire has its own UI, routing model and presets.

| Area | Implemented in 0.3 | Remaining validation or limits |
| --- | --- | --- |
| Mixer | Game and Mic by default, dynamic strips, master gain, app tiles, two buses, executable-name reconnection | Test live process trees and overlapping parent/child sessions |
| Windows routing | Persistent Windows 11 per-app output, input and endpoint capture, monitor overrides | The Windows policy API is undocumented. Verify fallback using the system mixer |
| Virtual devices | Integrated [FadewireBus](../drivers/windows/README.md), per-mix slots, diagnostics, provisioning and removal | Microsoft-signed package, installation and live routing still required |
| Streaming | Local OBS Media Source, independent stream device and processed mic output | Check OBS reconnect, latency and long sessions |
| Headphones | Stereo crossfeed, quad, 5.1 and 7.1 downmix, KEMAR binaural processing and adjustable angle | Test real multichannel devices. App capture is stereo |
| Capture effect | Rust EFX, per-device control, heartbeat and DSP tests | Needs a targeted hardware extension and signed catalogs. Live COM activation unverified |
| Sound panel | Four cues, local import, stop, mute, DSP injection and recording | Check outbound audio in voice apps |
| Voice | Mono denoising with rate conversion, adaptive monitor echo suppression and a five-second test | Test double talk and measure acoustic delay |
| Devices | Stable endpoint IDs, ordered fallback and exclusions | Physical hotplug, reconnect, driver upgrade and sleep/wake |
| Controls | Per-strip shortcuts and MIDI CC, tray controls | Test MIDI hardware. No vendor-specific headset wheel protocol |
| EQ | Peak, low/high shelves and cuts, eight presets, app-linked profiles and JSON | Tune presets with user listening tests |
| Distribution | One desktop executable with integrated driver payload, per-user installer and portable ZIP | Windows signing credentials, verified install and removal, hardware benchmarks |

See [hardware verification](ENGINE.md#windows-verification) for acceptance checks. No feature or speed parity claim is made.
