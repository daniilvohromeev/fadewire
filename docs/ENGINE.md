# Signal path

Audio stays in Rust. Tauri passes configuration snapshots and returns peak values. The live mixer runs without sending audio through the WebView. An explicit five-second microphone test returns one WAV buffer to the player.

```mermaid
flowchart LR
  A[Input or endpoint loopback] --> D
  B[Application process tree] --> D
  D[Optional mono denoiser] --> E[EQ and dynamics]
  E --> M[Monitor queue]
  E --> S[Stream queue]
  M --> P[Personal mix and limiter]
  S --> T[Stream mix and limiter]
  P --> H[Headphones or channel override]
  T --> O[Separate output to OBS]
```

- [audio.rs](../src/audio.rs) owns the CPAL streams on a dedicated thread. Each source sends stereo frames to bounded single-producer, single-consumer queues. Equal monitor destinations share a sink. A bus master controls all its sinks. Each sink has a separate limiter.
- [process.rs](../src/process.rs) uses event-driven [Windows application loopback](https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/). Each selected executable has a capture watcher. It resolves the session PID every two seconds and reopens capture when it changes. Capture includes children. Multiple selected apps are processed independently before summing on the same fader.
- [sessions.rs](../src/sessions.rs) enumerates render sessions and groups them by PID. Session volume and mute affect every session of that PID. They remain Windows settings. [policy.rs](../src/policy.rs) implements explicit per-app destination changes through the undocumented Windows 11 AudioPolicyConfig interface, using the [EarTrumpet interface definition](https://github.com/File-New-Project/EarTrumpet/blob/master/EarTrumpet/Interop/MMDeviceAPI/IAudioPolicyConfigFactoryVariantFor21H2.cs) as an ABI reference. Use the Windows mixer if that interface is unavailable.
- [spatial.rs](../src/spatial.rs) supports mono, stereo, quad, 5.1 and 7.1 in Windows channel order. Each source is converted to 48 kHz before a direct stereo fold-down or convolution against horizontal KEMAR measurements. The app loopback client requests stereo. A discrete multichannel device is needed for surround input.
- [bridge.rs](../src/bridge.rs) exposes the stream bus only when selected, as 48 kHz stereo PCM16 WAV via a single-client loopback HTTP listener. The path uses 128 random bits per app run. Treat the URL as private. This source is independent of the optional virtual device.
- [driver](../drivers/windows/README.md) controls are compiled into the same Tauri binary. A signed package is required for activation.
- [voice.rs](../src/voice.rs) processes 480-sample frames through [nnnoiseless](https://github.com/jneem/nnnoiseless). A normalized LMS filter optionally uses delayed shared monitor audio as its echo reference. The speech path adds buffering. It is off by default.
- [dsp.rs](../src/dsp.rs) validates settings and computes biquad coefficients outside callbacks. Each input has one shared processor. The mix controls apply independently after that point. The graph previews the combined EQ response at 48 kHz.

## Buffering and limits

Each tap holds up to 8,192 stereo frames. It primes with roughly 10 ms of source audio, then uses linear interpolation with a small queue-depth correction for clock drift. The actual end-to-end delay also includes device buffering, capture and any voice processing. When a queue runs dry the tap outputs silence until primed again. The drop counter reports queue overflow. It does not count underruns.

CPAL device IDs are stored separately from friendly labels. Legacy name-only routes migrate when a single matching device exists. Windows shared mode must expose Float32. Feedback detection rejects a playback endpoint captured by Loop and used as a sink in the same graph. It cannot infer connections inside third-party virtual cables or external mixers.

## Reproducible CPU check

```sh
cargo test --locked --release bench_five_channels -- --ignored --nocapture
```

A local Apple M4 Max run with Rust 1.95 processed 10 seconds at 48 kHz on five stereo channels in 47.1 ms. The synthetic input exercises 50 peaking filters, gates and compressors. This isolated CPU check excludes audio I/O, neural denoising, optional crossfeed and normalization, HRTF, mix queues, meters and rendering. It provides no Windows latency figure or comparison with another product.

## Windows verification

The hardware checks below remain open. Record the Windows build, audio driver, devices, sample rates and commit for each run.

- [ ] Open the unsigned executable on a Windows 11 x64 system with WebView2. Verify it remains idle and silent before Start.
- [ ] Play distinct sources in two apps. Check session volume and mute, then restore both original values.
- [ ] Capture each app independently. Verify game/chat balance, solo and mute on an OBS test recording while original playback continues.
- [ ] Route two separate virtual inputs to headphones. Check EQ changes, 44.1/48 kHz conversion, an individual monitor override and the 48 kHz speech path.
- [ ] Mute the mic globally and confirm silence in both Fadewire mixes. Check the effect of profile switching and a shortcut conflict.
- [ ] Disconnect the monitor during playback. Verify the backup path and the error when no backup is configured. Test reconnect and repeated start/stop.
- [ ] Measure round-trip latency with a wired loopback, record CPU and working set while idle, visible and minimized, and monitor dropouts for at least an hour.


## Alpha 2 local evidence

On macOS, 21 Rust tests passed, including live HTTP sample delivery, rejected invalid URLs, channel grouping, mute behavior, multirate speech buffering, echo convergence and HRTF channel separation. An additional ten consecutive loopback connections succeeded. A separate C++ queue test checks PCM packing, wrap, overflow, underrun and eight independent cable queues. The 24-hour clock check uses simulated samples. Clippy passed for the host and Windows x64. A Windows executable and embedded SYS were cross-compiled, and the installer was built with NSIS. These checks do not exercise a live Windows driver or an OBS installation.

## Custom Windows frame

The [frame UI](../ui/frame.js) lives outside the mixer render cycle. [Tauri's drag region](https://v2.tauri.app/learn/window-customization/) handles caption dragging and double-clicks, while the resizable undecorated window keeps native edge handling. The [system menu](../src/frame.rs) runs on the window thread and dispatches native system commands. [tauri-plugin-snap-layout](https://github.com/Hyph-M/tauri-plugin-snap-layout) supplies a native child hit target over the HTML maximize button for [Windows 11 Snap Layouts](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/ui/apply-snap-layout-menu).

The browser test uses mock desktop IPC. When supplied the installed drag and Snap injection scripts, it also checks their commands and button bounds at each breakpoint. The OS flyout, native resizing, DPI changes between monitors, taskbar restore, Alt+F4 and Win+Z still need a Windows desktop smoke test.
