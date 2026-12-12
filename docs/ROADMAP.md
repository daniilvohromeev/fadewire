# Coverage and next milestones

The starting point is the workflow described in SteelSeries documentation for the [mixer](https://support.steelseries.com/hc/en-us/articles/16954265292173-How-does-Sonar-work), [streaming](https://support.steelseries.com/hc/en-us/articles/13761015491725-Setting-up-Sonar-for-Streaming) and [device manager](https://support.steelseries.com/hc/en-us/articles/34430664112909-Sound-Device-Manager). The implementation and presets are original.

| Area | In the alpha | Remaining work |
| --- | --- | --- |
| Mixer | Five source strips and master, personal and broadcast levels | Multiple applications per strip, automatic reconnection after process restart |
| Windows routing | App capture, endpoint loopback, physical inputs, Windows volume and mute | Signed virtual playback endpoints and a virtual microphone. Persistent per-app routing inside Fadewire |
| Streaming | Independent mix to a second output | Built-in stream endpoint for OBS and linked level controls |
| Headphones | Stereo width, balance and crossfeed | Multichannel decoding, binaural HRTF rendering and spatial calibration |
| Voice | Neural mono denoising, gate, compression, leveling | Echo cancellation, test recordings and more sample rates |
| Devices | Per-channel monitor assignment, one shared backup | Ordered backup lists, exclusions, stable device identifiers and plug/unplug stress testing |
| Controls | Seven global actions and local profiles | Per-channel key maps, device shortcuts, tray controls and supported hardware integration |
| EQ | Ten peaking filters per strip, five presets, JSON profiles | Shelf and cut filters, per-game libraries and per-app profile switching |

## Release gates

1. **Hardware validation.** Complete the [Windows test matrix](ENGINE.md#windows-verification) and address capture failures or dropouts. Collect latency numbers alongside CPU and memory.
2. **Native routing.** Separate the user-mode audio engine from a signed virtual-device package. Test installation, coexistence with other devices, upgrades and rollback on clean Windows systems.
3. **Spatial and voice processing.** Measure channel placement, speech intelligibility and added delay. Keep every additional processor optional.
4. **Distribution.** Ship a signed installer after verifying diagnostics, data removal, crash recovery and safe device defaults.
