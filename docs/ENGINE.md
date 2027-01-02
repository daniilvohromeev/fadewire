# Signal path

```mermaid
flowchart LR
    Apps[Game and chat] -->|Windows playback| V[Virtual USB speakers]
    V -->|USB/IP on loopback| DSP[Channel DSP]
    DSP --> P[Personal faders]
    P --> H[Headphones or speakers]
    DSP --> B[Broadcast faders]
    M[Physical microphone] --> Voice[Voice processing and pads]
    Voice -->|Personal mic fader| Mic[Fadewire Mic]
    Voice --> B
    B --> S[Fadewire Stream]
    B --> W[Optional local WAV source]
```

## Local virtual devices

[USB/IP for Windows 0.9.8.1](https://github.com/vadimgrn/usbip-win2/releases/tag/v.0.9.8.1) supplies the Windows virtual USB controller and hub filter. Windows supplies its USB Audio class driver. [Fadewire's Rust code](../src/usb/) implements the audio functions. The embedded installer is pinned to SHA-256 `38cad6d4432b52d5bb9409d9ad03b72fdffc4ada4cd3a48fbeca1a2752a8518a`. Setup checks the CLI and both driver service registrations, then installs the bundled package if needed. A registration check alone cannot prove that the kernel loaded a driver.

- Each active slot uses one USB 2.0 port, a unique product ID and a stable descriptor serial. Game, Chat, Media, Aux and additional mixes expose playback only. Mic and optional Stream expose recording only. The default full-speed UAC1 format is stereo PCM16 at 48 kHz with 192 bytes per millisecond. Each port advertises one discrete format per attachment. See [format validation and codecs](../src/usb/format.rs). The experimental local IDs are not allocated hardware vendor IDs.
- PCM8 is unsigned. PCM16/24/32 use signed little-endian samples. IEEE float32 uses a separate Type I format tag. The peak packet size is the number of stereo frames per millisecond rounded up, multiplied by the frame size. Formats exceeding the [full-speed isochronous packet limit of 1023 bytes](https://learn.microsoft.com/en-us/windows-hardware/drivers/usbcon/transfer-data-to-isochronous-endpoints) are excluded. Capture retains fractional frame counts across USB transfers. [Windows USB Audio class support](https://learn.microsoft.com/en-us/windows-hardware/drivers/audio/usb-audio-class-system-driver--usbaudio-sys-/) and downstream client formats can differ from the USB payload.
- [Rate conversion](../src/usb/resample.rs) bypasses 48 kHz ports. Other rates use a precomputed polyphase windowed-sinc filter at the port boundary. The mixer remains float32 at 48 kHz. A 32-bit integer transport cannot guarantee bit-perfect integer round trips through float32 DSP. The OBS WAV alternative and local test clip remain 16-bit at 48 kHz.
- The active label reflects the format of a connected Fadewire USB port with a matching Windows endpoint. It does not measure a game’s source format, WASAPI shared-mode conversion or physical DAC resolution. [Changing a connected format](../src/usb/retune.rs) keeps the graph alive. A control thread replaces one USB terminal, refreshes the sample rate converter and rebinds the existing callback. Other channels do not share that callback lock. A failure triggers one attempt to restore the old terminal. Only successful choices are saved. Adding a strip still rebuilds the graph.
- [Windows endpoint format](https://learn.microsoft.com/en-us/windows/win32/coreaudio/pkey-audioengine-deviceformat) is read independently from the USB descriptor. An exact match on channels, valid precision, encoding and rate completes verification immediately. If the property is missing, an active endpoint with a host-selected single-format USB configuration also qualifies. If the property conflicts, playback can be verified by eight consecutive 1 ms packets of the expected size on this attachment. A silent shared playback probe can supply these packets. Capture endpoints are never opened for this test. Packet sizes establish transport activity, not source fidelity. The property remains visible in Health. Release, attachment and discovery share a nine-second waiting budget per attempt. Once an endpoint appears the additional probe window is 900 ms. Restoration gets its own attempt and does not repeat the optional metadata check. A 24-bit PCM endpoint in a 32-bit container is treated as 24-bit. The Windows engine may internally process this in float32.
- The app listens only on 127.0.0.1 with an ephemeral port and random bus ID per attachment. It requests a one-time import via the bundled provider's installed CLI. Fadewire exports no physical devices. Closing a slot closes its own TCP connection. Quitting releases the ports. Stopping audio leaves the endpoints available and silent.
- [Device enumeration](../src/endpoints.rs) matches the adapter or topology path, checks direction and rejects duplicate IDs. [Route validation](../src/routes.rs) requires an endpoint for every configured slot and groups channels once per physical output. Missing virtual channels block playback. The session list contains endpoint and process metadata, session activity and a signal-present flag. The application key is a hash of the case-normalized executable path with a PID fallback if the path is inaccessible. The webview displays one representative per key, favoring a session with signal, then an active session. Ties favor a requested destination, prior output and Windows default, in that order. Unassigned tiles remain separate from the audio graph. Dragging a tile requests a Windows output assignment through an undocumented Windows 11 interface. Apps with their own device selection may need an in-app change.
- Real devices may use different clocks. [The mixer](../src/audio.rs) uses per-destination bounded queues, linear interpolation and a small drift correction. A physical output drives its own render callback. Mic and Stream are pulled by recording clients. The first pull discards stale capture queues over 100 ms. The OBS WAV alternative serves an ephemeral local URL. Bind to a dynamic loopback port and report the bound address after startup. Reuse that port on graph changes when it remains available. Keep that URL private.

## Starting physical audio

When CPAL rejects the format (including WASAPI 0x88890008), [hardware startup](../src/audio/hardware.rs) makes one attempt on the same endpoint using the [Windows shared-mode mix format](https://learn.microsoft.com/en-us/windows/win32/api/audioclient/nf-audioclient-iaudioclient-getmixformat). The worker passes the original descriptor to Initialize, preserving the channel mask and valid bits. The mixer prepares its buffers using the opened rate and channel count. Each successful device gets one DSP callback. Access errors and disconnected devices skip this retry.

Health reports whether the microphone took this path and how many physical outputs used it. This retry leaves the virtual USB formats, routes, volumes and system defaults unchanged.

## Audio continuity

The USB worker schedules full-speed packets against successive millisecond deadlines. A short gap between a reply and the next request preserves the running clock. Idle periods rebase the clock. Each endpoint reuses its PCM buffers and clears the capture buffer before filling it. On Windows the worker requests [MMCSS audio scheduling](https://learn.microsoft.com/en-us/windows/win32/api/avrt/nf-avrt-avsetmmthreadcharacteristicsw) and a [1 ms timer period](https://learn.microsoft.com/en-us/windows/win32/api/timeapi/nf-timeapi-timebeginperiod) during transfers. These are best-effort requests. The guard releases them on an idle timeout or worker exit.

Each output waits for a complete block, at least 480 more source frames and interpolation lookahead. With 480-frame blocks at 48 kHz, program output starts on the third callback and microphone output on the fourth, for about 20 ms and 30 ms of buffering in the test. Actual end-to-end delay depends on hardware, USB scheduling and the host application. The echo reference keeps its own delay. Drift correction responds to sustained queue errors. A real shortage tapers the last 2 ms and the next block restarts after buffering. Short sounds can finish without another input packet.

### Repeatable regression

Run `cargo test --locked delayed_usb_and_wasapi_callbacks -- --nocapture`. Feed a 997 Hz stereo tone at 0.25 peak through each output for six seconds. Delay one 10 ms block by one callback every 11 blocks and deliver two blocks on the next callback. After startup, count adjacent sample jumps above 0.04 on the left channel. The corresponding peak step for a continuous tone is approximately 0.0326. The test also checks RMS to rule out silent output.

| Render path | Alpha 8 jumps | Alpha 9 jumps |
| --- | ---: | ---: |
| Headphones | 100 | 0 |
| Virtual microphone | 100 | 0 |
| Stream | 100 | 0 |

These are synthetic Rust mixer measurements. USB/IP loopback tests check packet contents separately. Native Windows capture, hardware playback and loopback latency still need measurement.

## Level model

Each bus stores a reference level per channel and one scale in profile version 3. Moving the master computes `min(1, reference × scale)` for each program fader on its own bus. The microphone is excluded, even at zero and even when its two faders are linked. Moving an individual fader updates its reference. Pulling the master to zero keeps the references. The engine receives the resulting levels and applies no additional master gain. Solo considers only program indices before the microphone. The engine ignores legacy solo flags on the mic. Per-bus microphone sends and global mic mute still apply. The personal mix excludes the physical microphone. Explicit audience monitoring can play the broadcast microphone on the main output. The global microphone switch silences both feeds.

Stream mode always includes virtual recording slot 6. The optional OBS bridge receives its own queue. Selecting a source twice in the recording application would duplicate the mix. Mode changes attach the extra port before stopping a live personal graph, then reopen the engine. A brief interruption during graph replacement is possible. Disabling stream mode releases slot 6.

The first time a profile enables streaming, audience sends start off. An existing enabled profile keeps its previous selection. The last stream target and per-channel levels, mute and solo flags survive toggling. The source callback writes silence to a disabled broadcast feed, and the renderer applies its own gain and mute to queued frames. Real-time level and send changes use the existing graph.

Earlier profiles migrate by folding the previous master level into the displayed levels once. The migration discards old process capture choices and resets unsupported stream targets. Review the selected physical devices after upgrading.

## Local audience monitoring and ducking

While streaming, the main physical output owns an independent set of broadcast taps. These receive samples only while the user is monitoring. They follow the stream sends, gain, mute, solo, balance, pad destination and limiter. Personal queues continue draining at zero gain and local pad playback advances silently. Monitoring does not open a fake USB capture client or consume OBS frames. Different destination clocks and resampling can change timing. It is an audition of the mix inside Fadewire.

The detector measures the processed microphone peak before pad injection. It holds for 240 ms using the engine clock. Per-output ramps approach the configured attenuation over 16 ms and recover over the selected interval. Rules address program slots and mix sides, leaving both microphone paths independent.

## Live processing

The frontend sends slot IDs and processing settings with each gain or filter update. Rust validates the channel order, range and echo reference before publishing a single immutable snapshot. The next input block picks up the changes. Microphone noise reduction uses mono. Program channels have independent left and right denoisers with linked speech gain before the spatial renderer. Models are initialized before the audio callback starts and bypassed until enabled.

Changing the spatial amount ramps the mix over 240 input frames. Adjusting the angle updates the KEMAR responses. Echo cancellation uses a preallocated reference queue and resets its adaptive state on delay changes. Unit tests compare impulse responses at different angles, measure stationary noise with processing enabled and bypassed, and check echo delay against the reference rate. Listening tests on Windows remain necessary.

## Live spectrum and stereo peaks

[The native analyser](../src/audio/spectrum.rs) receives 48 kHz stereo frames from the selected input after its processor, before the two sends and before injecting pads on the microphone path. Global mic mute revokes that request. Each input has one bounded, preallocated single-producer queue. The callback never waits for the UI, takes an analyser lock or computes an FFT. When full, the queue drops visual samples independently of audio delivery.

The asynchronous status command consumes at most 8192 queued frames per poll. A Hann window feeds a complex FFT with left and right packed into the real and imaginary inputs. Combining powers at opposite frequency bins preserves phase-opposed stereo. The UI receives only the slot ID and 44 normalized heights on a logarithmic 20 Hz to 20 kHz axis. A slot change discards previous samples. Capture expires after 250 ms without a renewed request. The UI omits the slot when the inspector is closed, obscured or hidden.

Program master meters measure each physical or virtual mix after strip gains and ducking, before microphone addition, soundboard output and final limiting. For mirrored destinations the display takes the maximum of each stereo side. The two original per-source peak arrays keep their channel ordering for the overlay.

## Window and session lifecycle

Windows sign-in is opt-in. The app reads back its own per-user registration and accepts only its current executable with a fixed tray or audio flag. Closing the main window keeps Tauri, audio and virtual ports alive. The single-instance plugin sends subsequent manual launches to the existing window. The tray exit action ends the process. Uninstall removes the login entry.

Tile movement captures the pointer locally. A pending destination is drawn before the Windows call returns. Writes for one application run in order. A newer drop supersedes a pending one and only the latest request may clear the marker. Only confirmed session metadata participates in the audio graph. The native command rechecks the process and active virtual playback endpoint on a blocking worker.

## Windows verification

Run on a disposable Windows 11 x64 system before deploying to a daily-use workstation. Record the OS build, USB/IP version, hardware model and sample format. No native run has been completed for this alpha.

- [ ] Create a restore point, pause USB transfers and verify installer hashes. Check the embedded publisher, catalog trust and driver status on Windows. Test elevation refusal, a clean installation, reboot and a second install with USB/IP present.
- [ ] Switch Game to 24-bit / 48 kHz, Chat to 16-bit / 44.1 kHz and Stream to 32-bit / 96 kHz. Inspect Windows endpoint formats, record low-level audio, verify independent rates, rollback, persistence and existing app assignments. Verify driver acceptance of each advertised mode, including 8-bit and float.
- [ ] Launch normally with a muted microphone. Verify playback starts once, the mic stays muted and the footer shows the installed version. Stop manually and verify that restoring focus leaves playback stopped.
- [ ] Verify close, Alt+F4, system close, tray restore and exit during playback. Test login disabled, tray-only, tray with audio, reopening via Start, and removal on uninstall.
- [ ] Drag between virtual channels, reverse immediately, cancel via Escape and try a program with its own device override. Solo a program and verify both Mic and Stream continue carrying voice.
- [ ] Under a standard account, launch twice across separate sessions. Verify stable endpoint IDs, friendly names, correct directions, exclusive ownership, WebView2, system menu, keyboard and Snap Layouts.
- [ ] Set the game to Game, Discord to Chat and headphones as the personal output. Play a single impulse. Check each hardware sink for exactly one impulse. Mute Game, then bypass it in the game and confirm Fadewire no longer receives the signal.
- [ ] Use 80% and 60% levels. Move the master to 50%, then 0% and 100%. Verify 40% and 30%, program silence and restoration. Leave Mic live at two different levels. Neither master should change either Mic level. Check broadcast isolation and a linked individual fader.
- [ ] Select Fadewire Mic in a call and Stream in OBS. Disable duplicate OBS sources. Check speech, pads, global mute, idle capture, restarting a call and independent stream levels.
- [ ] Check 44.1/48 kHz hardware, unplug, fallback, sleep, port exhaustion and recovery. Measure impulse latency, load, queue loss and drift over an hour. Verify app exit releases only Fadewire ports and uninstall leaves shared USB/IP available.

## 0.12 recovery and diagnostics

Profile switches use the same transaction for manual and automatic selection. Only a previously playing graph resumes. Failed topology changes attempt to reactivate the prior profile. The selected monitor is preserved while a configured reserve is active. The app can continue without an unavailable microphone and never substitutes an unrelated input. A user stop or explicit retry cancellation clears pending recovery. A repeated failure within 3.5 seconds of recovery stops the immediate restart cycle. When no route can open, automatic retries are bounded and later inventory changes can trigger another attempt.

The audio callback updates atomic counters for queue fill, short blocks, re-primes and peak render time. A diagnostics query reads these independently of the destructive peak-meter read. Off-screen indicators, hidden windows and inactive settings views avoid visual polling work. See [verification](VERIFICATION.md) for interpretation and limitations.


## Assignment versus live playback

The Windows 11 policy interface follows the [21H2 interface layout used by EarTrumpet](https://github.com/File-New-Project/EarTrumpet/blob/master/EarTrumpet/Interop/MMDeviceAPI/IAudioPolicyConfigFactoryVariantFor21H2.cs). A preference write and a change of live render session are separate observations. A move resolves the current audio PIDs of one executable identity, snapshots multimedia and console preferences, sets them and checks readback. A partial failure attempts rollback. Undo uses an expiring local ticket and checks current preferences before each restore. It cannot reset all system routes.

USB ports publish recent packet activity, signal and mute without retaining PCM. Mixer taps report post-fader activity separately. The Stream endpoint reads back the aggregate audience mix, so another channel can produce a nonzero Stream level while Game is silent. The indicator window is 1.5 seconds. These indicators describe recent activity within Fadewire, not the physical volume or the identity of a recording client.


For each Windows assignment, Fadewire queries [the Windows default render endpoint for each role](https://learn.microsoft.com/en-us/windows/win32/api/mmdeviceapi/nf-mmdeviceapi-immdeviceenumerator-getdefaultaudioendpoint) from the current MMDevice enumerator. A manual move requests the validated virtual render endpoint for both roles, even when it matches the system default. A null handle is reserved for undoing a change to an originally unassigned role. If readback returns no override, it is accepted only for a matching default. The system-wide default and the communications role are not modified.

During a gesture, the mixer can retry once for a replacement audio PID. Failed switches with a valid undo ticket attempt a guarded restore. Polling observes live sessions and never writes a Windows device preference. The private policy API can vary by Windows build.

### Direct routing

Assignments target one visible playback terminal. During upgrade, a saved retired route is considered only when its application identity, previously known endpoint and both Windows roles still match for every audio process. The mixer never attaches the retired port.

### Investigating a failed move

On a Chrome assignment to a cold virtual endpoint, the Windows control thread tries a shared-mode render stream of zeroes. It waits up to 120 ms for USB activity and holds the stream through the preference write. The probe never unmutes the device. Packet activity alone is insufficient to confirm audible playback. The session check distinguishes an open session from actual signal. Helper PIDs with a shared preference skip redundant writes.

Verification can continue for over two seconds while audio starts. A later external preference change blocks a guarded restore. The copied report includes the last move as anonymous port numbers, stages and flags. The probe rate describes the shared Windows engine. It can differ from the cable format. A null rate with packets already present means the probe was unnecessary.

For ambiguous sessions, the UI considers real activity, the Windows preference, the last local assignment and the previous tile. Discord may hold an active Chat session while a separate session renders notifications. Chat has priority when both exist and there is no competing local assignment. This is a display heuristic. It cannot determine a future voice output configured privately in Discord.

### 24-bit playback at startup

An idle terminal can be confirmed by a matching Windows endpoint format or by a selected USB configuration when the property is missing. Conflicting metadata can be checked against fresh playback packets. The initial probes run together for up to 1.4 seconds. The default 48 kHz stereo layout uses 288 bytes per millisecond. A second layout uses 384 bytes, with the same 24 significant bits left-aligned in each four-byte subframe, following [USB Audio Data Formats 1.0, section 2.2.6.1](https://www.usb.org/sites/default/files/frmts10.pdf). The chosen rate and endpoint serial stay the same. The mixer remembers a successful container per slot locally. Only the packet check measures transfer sizes. It cannot verify the signal from a specific browser or the sound at the headphones.

A format save queued during drag and drop waits for all pending assignments to settle. If the device ID changes, the mixer can restore an active Chrome route selected during this session only if Windows still stores the previous ID for both roles. Polling does not retry assignments. A failed 24-bit selection attempts to restore the previous format. A failed startup verification leaves the saved preference intact and warns the user.

### Shared-mode format reconciliation

After a manual switch to 24-bit or 32-bit integer PCM or a return from either to PCM16, the mixer rechecks the selected virtual playback terminal if the Windows format conflicts and traffic cannot confirm the change. [IsFormatSupported](https://learn.microsoft.com/en-us/windows/win32/api/audioclient/nf-audioclient-iaudioclient-isformatsupported) queries the endpoint with a stereo extensible format. No exclusive stream is opened. The code checks both three- and four-byte containers for 24-bit precision. A positive capability result alone does not confirm the requested shared format.

The optional setter uses the [private IPolicyConfig ABI](https://github.com/fxsound2/fxsound-app/blob/main/audiopassthru/include/PolicyConfig.h) and verifies the selected format by reading the device property again. It runs only if the endpoint still belongs to the requested virtual slot and its previous format remains unchanged. Startup, rollback, physical devices and device defaults are excluded. Explicit virtual recording changes use a separate capture-direction check, restricted to Fadewire Mic and Stream. This interface is Windows-version dependent. The lastFormat report distinguishes an unsupported format from a policy failure and includes a numeric HRESULT when available.

The Windows format operation runs on a dedicated MTA thread. A runtime worker may already be initialized as STA by the audio backend. [CoInitializeEx](https://learn.microsoft.com/en-us/windows/win32/api/combaseapi/nf-combaseapi-coinitializeex) rejects switching models on such a thread with RPC_E_CHANGED_MODE (0x80010106). The format worker owns every COM interface it creates and releases them before leaving its apartment. Its caller joins it before committing a USB change or rolling back. Initialization failures and endpoint policy failures have separate error codes in the report.


### Integer PCM32

At 48 kHz, stereo PCM32 uses 384 bytes per millisecond. Its Windows descriptor requests the PCM subtype, 32 valid bits and a four-byte container. The sample size overlaps with float32 and padded PCM24. A conflicting Windows report with the same four-byte layout cannot be resolved by packet size alone. Fadewire uses the guarded shared-mode change and rechecks the endpoint. The mixer continues processing in float32, so a 32-bit integer cable does not provide a bit-exact round trip.

Format filtering starts with the USB packet budget. The local exclusions are keyed by slot, logical encoding and frequency, outside exported profiles. Only an explicit unsupported-format verdict after all candidate representations were rejected suppresses a pair. The session does not infer a blacklist from empty audio queues, an unavailable endpoint, a failed policy write or a timeout. Clearing the exclusions for one slot changes no audio settings.

### Recording endpoint formats

The slot and USB identity must match the requested direction. Only slots 5 and 6 qualify as recording devices. The playback assignment API still accepts render endpoints only. Recording devices are queried through eCapture and never opened for a silent render test. On explicit format changes with stale Windows properties, both virtual recording endpoints can reconcile PCM and IEEE float formats, including rate-only changes. When returning to PCM16 the normal extensible representation and the original PCM descriptor are both considered. A confirmed four-byte layout for PCM24 is remembered separately per terminal. The rollback path preserves other live bindings and never substitutes another physical input.

### Discord microphone timing

Each microphone tap, including the stream and optional WAV path, starts 480 frames above baseline. A drain adds another 480 frames, capped at 1440 extra frames. Program taps start at baseline and can grow after sustained playback. A gap of 100 ms without queued samples clears the learned reserve. Recording endpoints also discard history after a reader gap above 100 ms. Queue counters are shared by the producer and consumer. Overflow accounting for virtual recording devices requires a read in the last 100 ms. A full buffer while no client is reading is discarded on resume without incrementing the active drop counter.

The report includes session time, queue-level drops, short blocks, re-primes, peak sampled fill, and the extra reserve. The capture callback publishes its processing duration and the time between input callbacks. A callback is marked late when the gap exceeds the previous block length by more than the greater of that length or 5 ms. Over-budget processing is measured separately against the incoming block duration. Neither metric is a hardware discontinuity flag. The output timing excludes microphone DSP and transport. Optional noise reduction and echo cancellation run on the microphone input path.

### Speech endings and scheduling

A gate which has opened holds its gain through 180 ms below threshold before normal release. The denoiser holds only its secondary gain for 18 speech frames. Neither step adds an audio delay line or bypasses mute. The additional reserve is per tap and the drift target follows it. There is no replay of earlier speech.

USB and optional WAV output preserve an ideal sample clock across short delivery stalls. Recovery spaces newly scheduled transfers by at least half the normal period. A lag of 100 ms or more rebases the clock. The report includes micProcessing and per-port late_transfers and peak_late_us. The latter measure dispatch lateness relative to the scheduled deadline, not latency at the remote listener.
