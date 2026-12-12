# Signal path

Audio stays in Rust. Tauri passes configuration snapshots and returns peak values. The WebView never transports audio buffers.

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
- [process.rs](../src/process.rs) uses event-driven [Windows application loopback](https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/). A selected audio session identifies the process. Capture includes its children. The process must be playing audio and may need reselecting after restart.
- [sessions.rs](../src/sessions.rs) enumerates render sessions and groups them by PID. Session volume and mute affect every session of that PID. They remain Windows settings.
- [voice.rs](../src/voice.rs) processes 480-sample frames through [nnnoiseless](https://github.com/jneem/nnnoiseless). The speech path adds buffering. It is off by default.
- [dsp.rs](../src/dsp.rs) validates settings and computes biquad coefficients outside callbacks. Each input has one shared processor. The mix controls apply independently after that point. The graph previews the combined EQ response at 48 kHz.

## Buffering and limits

Each tap holds up to 8,192 stereo frames. It primes with roughly 10 ms of source audio, then uses linear interpolation with a small queue-depth correction for clock drift. The actual end-to-end delay also includes device buffering, capture and any voice processing. When a queue runs dry the tap outputs silence until primed again. The drop counter reports queue overflow. It does not count underruns.

Device names must be unique. Windows shared mode must expose Float32. Only the first two channels are processed. Feedback detection rejects a playback endpoint captured by Loop and used as a sink in the same graph. It cannot infer connections inside third-party virtual cables or external mixers.

## Reproducible CPU check

```sh
cargo test --locked --release bench_five_channels -- --ignored --nocapture
```

A local Apple M4 Max run with Rust 1.95 processed 10 seconds at 48 kHz on five stereo channels in 67.2 ms. The synthetic input exercises 50 peaking filters, gates and compressors. This isolated CPU check excludes audio I/O, neural denoising, optional crossfeed and normalization, mix queues, meters and rendering. It provides no Windows latency figure or comparison with another product.

## Windows verification

The hardware checks below remain open. Record the Windows build, audio driver, devices, sample rates and commit for each run.

- [ ] Open the unsigned executable on a Windows 11 x64 system with WebView2. Verify it remains idle and silent before Start.
- [ ] Play distinct sources in two apps. Check session volume and mute, then restore both original values.
- [ ] Capture each app independently. Verify game/chat balance, solo and mute on an OBS test recording while original playback continues.
- [ ] Route two separate virtual inputs to headphones. Check EQ changes, 44.1/48 kHz conversion, an individual monitor override and the 48 kHz speech path.
- [ ] Mute the mic globally and confirm silence in both Fadewire mixes. Check the effect of profile switching and a shortcut conflict.
- [ ] Disconnect the monitor during playback. Verify the backup path and the error when no backup is configured. Test reconnect and repeated start/stop.
- [ ] Measure round-trip latency with a wired loopback, record CPU and working set while idle, visible and minimized, and monitor dropouts for at least an hour.
