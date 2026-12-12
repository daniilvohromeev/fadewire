<div align="center">
  <img src="docs/banner.svg" width="100%" alt="Fadewire" />
  <h3>One desk for your headphones and your stream.</h3>
  <p>Mix games, calls, music, auxiliary audio and your microphone locally on Windows.</p>
  <p>
    <a href="https://github.com/daniilvohromeev/fadewire/releases/tag/v0.1.0-alpha.1"><strong>Download for Windows x64</strong></a>
    &nbsp; · &nbsp; <a href="docs/START-RU.md">Инструкция на русском</a>
    &nbsp; · &nbsp; <a href="docs/ENGINE.md">Audio engine</a>
    &nbsp; · &nbsp; <a href="docs/ROADMAP.md">Roadmap</a>
  </p>
  <img src="docs/mixer.png" alt="Fadewire mixing console with six faders, game and chat balance and a ten-band parametric EQ" />
  <br/>
  <sub>Actual desktop interface with simulated devices and levels. The current UI is in Russian.</sub>
</div>

## Try it

**Private alpha · Windows 11 x64 · WebView2 Runtime.** The portable build is unsigned and cross-compiled. Playback and capture still need verification on a Windows machine. No driver installation, account, cloud audio service or automatic recording.

1. Extract the [portable ZIP](https://github.com/daniilvohromeev/fadewire/releases/download/v0.1.0-alpha.1/Fadewire-0.1.0-alpha.1-windows-x64.zip) and open **Fadewire.exe**. Start with low headphone volume.
2. Play audio in a game or call. Open **Приложения** to adjust the application's Windows volume directly. These changes persist outside Fadewire.
3. For processing, open **Маршруты**, choose a listening output, then select at least one source. Press **Запустить**. Click a channel name to edit its EQ or dynamics.
4. To send a different mix to OBS, select a separate playback endpoint under **Стрим**. Use the recording side of that virtual cable in OBS. Disable duplicate capture in OBS.

> **How routing works**
> App and Loop copy an existing signal. The original keeps playing. App sources start muted on the personal bus to avoid echoes. For fully processed headphone audio, first route the original to a separate endpoint, such as an existing virtual cable. Fadewire does not install its own virtual devices yet.

<details>
<summary><strong>See the routing panel</strong></summary>

![Channel sources, output destinations, backup and speech cleanup](docs/routing.png)

</details>

## What's inside

| Control | What it does |
| --- | --- |
| **Two mixes** | Independent faders, solo, mute, master and game/chat balance. Per-channel monitor output overrides and a separate broadcast output. |
| **Three source types** | Capture a physical input, a Windows playback endpoint or a specific application process tree. |
| **Tone** | Drag ten parametric bands per channel. Set frequency, gain and Q numerically or start from one of five presets. |
| **Dynamics** | Trim, gate, compression, adaptive leveling, pan, stereo width, headphone crossfeed and linked peak limiting. |
| **Speech** | Optional local RNNoise-derived suppression on 48 kHz sources. Converts speech to mono before processing. |
| **Workflow** | Local profiles, JSON import/export, seven configurable global actions, live peak meters, one backup monitor and a Windows session mixer. |

## Development

Use stable Rust with the MSVC toolchain, Visual Studio C++ Build Tools, a Windows SDK and WebView2. The frontend is embedded by Tauri. A normal build needs no JavaScript package manager.

```powershell
git clone git@github.com:daniilvohromeev/fadewire.git
cd fadewire
cargo run --locked
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
cargo build --release --locked
```

The result is `target/release/fadewire.exe`. Run the [Windows verification checklist](docs/ENGINE.md#windows-verification) with real devices before treating a build as stable.

| Project guide | Contents |
| --- | --- |
| [Audio engine](docs/ENGINE.md) | Signal flow, performance measurements and hardware tests |
| [Feature roadmap](docs/ROADMAP.md) | Coverage, known limitations and next milestones |
| [Design system](DESIGN.md) | Console layout, type, colors and interaction states |
| [Contributing](CONTRIBUTING.md) | Checks, browser fixtures and packaging |

Fadewire is an independent project. SteelSeries product names describe reference workflows only. No SteelSeries code, presets or artwork are included.
