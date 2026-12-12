# Coverage and verification

Reference workflows come from the SteelSeries [mixer](https://support.steelseries.com/hc/en-us/articles/16954265292173-How-does-Sonar-work), [streaming](https://support.steelseries.com/hc/en-us/articles/13761015491725-Setting-up-Sonar-for-Streaming) and [device manager](https://support.steelseries.com/hc/en-us/articles/34430664112909-Sound-Device-Manager). Fadewire has its own UI, routing model and presets.

| Area | Implemented in 0.2 | Remaining validation or limits |
| --- | --- | --- |
| Mixer | Five strips, master, linked gain, two independent buses, eight apps per strip and executable-name reconnection | Test live process trees and overlapping parent/child sessions |
| Windows routing | Persistent Windows 11 per-app output, input and endpoint capture, monitor overrides | The Windows policy API is undocumented. Verify fallback using the system mixer |
| Virtual devices | Integrated [FadewireBus](../drivers/windows/README.md), six named pairs, diagnostics, provisioning and removal | Microsoft-signed package, installation and live routing still required |
| Streaming | Local OBS Media Source, independent stream device and processed mic output | Check OBS reconnect, latency and long sessions |
| Headphones | Stereo crossfeed, quad, 5.1 and 7.1 downmix, KEMAR binaural processing and adjustable angle | Test real multichannel devices. App capture is stereo |
| Voice | Mono denoising with rate conversion, adaptive monitor echo suppression and a five-second test | Test double talk and measure acoustic delay |
| Devices | Stable endpoint IDs, ordered fallback and exclusions | Physical hotplug, reconnect, driver upgrade and sleep/wake |
| Controls | 44 assignable commands, tray, seven MIDI CC mappings | Test MIDI hardware. No vendor-specific headset wheel protocol |
| EQ | Peak, low/high shelves and cuts, eight presets, app-linked profiles and JSON | Tune presets with user listening tests |
| Distribution | One desktop executable with integrated driver payload, per-user installer and portable ZIP | Windows signing credentials, verified install and removal, hardware benchmarks |

See [hardware verification](ENGINE.md#windows-verification) for acceptance checks. No feature or speed parity claim is made.
