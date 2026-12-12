# Original capture endpoint mode

This workspace crate builds `fadewire_mic.dll`, a Windows 11 endpoint effect (EFX). It is designed to process the selected physical microphone for clients of its Windows audio graph. It does not create a virtual microphone. The FadewireBus cable and this component have independent signatures and deployment requirements.

**Status in 0.3.1-alpha.5** — the unsigned DLL is embedded for reproducibility. No compatible signed hardware extension has been supplied. The UI will not install the unsigned effect. Without a handshake the desktop refuses to start Original mode. There has been no Windows Audio Engine validation.

## Data path

- The audio engine calls the Rust COM class in [com.rs](com.rs). The class exposes `IAudioProcessingObject`, `IAudioProcessingObjectRT`, `IAudioProcessingObjectConfiguration` and `IAudioSystemEffects2`.
- Only a 48 kHz mono/stereo float engine graph enables the effect. Other negotiated float formats pass through. The desktop and the effect use the endpoint GUID as a control key. Initialization requires a local console user SID and a locked memory section. If either is unavailable, the endpoint stays unchanged.
- The [shared protocol](wire.rs) carries a bounded parameter snapshot, pad samples and a short-lived ownership token. Live microphone samples never enter this control section. The app supplies pad data at the physical capture clock and the effect applies the voice chain, mixes the pad and applies the microphone fader once. Desktop capture of that same endpoint bypasses the second processing stage.
- Stopping the desktop or losing its heartbeat restores pass-through. A software mute in Fadewire does **not** guarantee privacy when the effect is inactive or another app bypasses system effects. Use a hardware mute or mute within the voice client for that.
- Local echo cancellation is unavailable in Original mode. Latency and real-time compliance of the optional neural speech processor need Windows measurement before production use.

## Building the integrated package

`scripts/windows-release.ps1` builds the effect before the desktop and sets `FADEWIRE_APO_DIR`. A plain development build can omit the DLL and still connect to a previously installed effect. For a signed target, the hardware partner must supply the **exact** microphone hardware ID and capture topology reference string from the device INF. Do not bind a catch-all extension or replace an OEM effect.

From a Windows developer shell with an approved hardware target and compatible WDK, run these preparation steps. The variables refer to the hardware partner's values.

```powershell
cargo build -p fadewire-mic --locked --release --target x86_64-pc-windows-msvc
python drivers/windows/apo/package.py --hardware $HardwareId --topology $CaptureTopology --dll target/x86_64-pc-windows-msvc/release/fadewire_mic.dll --output target/apo-package
```

The generator creates a component INF, a hardware-specific extension INF and a DLL. Use InfVerif, Inf2Cat and the applicable Microsoft signing process for the matching target. Check for existing endpoint effects and compatibility in a dedicated Windows environment. Provide the signed set to `-SignedEffectDirectory`. The build verifies the DLL and both INF files against their catalogs. The app requests elevation only on explicit installation. Windows installs the packages from the driver store. The app does not directly edit the audio endpoint registry or modify Windows trust settings.

The design follows Microsoft's [APO architecture](https://learn.microsoft.com/windows-hardware/drivers/audio/audio-processing-object-architecture) and [componentized deployment guidance](https://learn.microsoft.com/en-us/windows-hardware/drivers/audio/implementing-audio-processing-objects). [Soundpad's device extension](https://www.leppsoft.com/soundpad/en/help/manual/complete/) was a workflow reference.

## Windows gate

Verify effect discovery and unloading, graph format negotiation, physical voice in two simultaneous capture clients, single application of gain and EQ, voice-only and pad-only recordings, automatic pass-through on exit, behavior during user switching and communication profile changes, and uninstall with restoration of the previous OEM chain. Validate the compiled COM class and the packaged hardware extension separately.
