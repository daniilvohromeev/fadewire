<div align="center">
  <img src="docs/banner.svg" width="100%" alt="Fadewire" />
  <h3>One desk for your headphones and your stream.</h3>
  <p>Mix games, calls, music, auxiliary audio and your microphone locally on Windows.</p>
  <p>
    <a href="https://github.com/daniilvohromeev/fadewire/releases/tag/v0.3.1-alpha.5"><strong>Download for Windows x64</strong></a>
    &nbsp; · &nbsp; <a href="docs/START-RU.md">Инструкция на русском</a>
    &nbsp; · &nbsp; <a href="docs/ENGINE.md">Audio engine</a>
    &nbsp; · &nbsp; <a href="docs/ROADMAP.md">Roadmap</a>
  </p>
  <img src="docs/mixer.png" alt="Fadewire mixing console with application tiles, the master slider and a ten-band parametric EQ" />
  <br/>
  <sub>Actual desktop interface with simulated devices and levels. The current UI is in Russian.</sub>
</div>

## Start with Game and Mic

Add a mix when you need one. Choose a color, icon and name, then send it to any combination of physical outputs. The master is a single gain control. Windows sessions appear as draggable tiles under their current virtual endpoints. A click opens the keyboard-accessible destination picker.

<details>
<summary>Default layout and sound panel</summary>

![Two starting channels with simulated sessions](docs/default.png)
![Sound panel with four built-in sounds and one imported clip](docs/pads.png)

</details>

## Window controls

The mixer header is the title bar. Drag an empty space or the wordmark, double-click to maximize or restore, and use the app mark or Alt+Space for the Windows system menu. The mixer adapts down to 480 × 400. Minimize keeps the window on the taskbar. The footer tray action hides it without interrupting the mix.

<details>
<summary>Side-by-side and narrow layouts</summary>

<img src="docs/snap-760.png" width="56%" alt="Mixer in a 760 pixel wide window"/> <img src="docs/snap-480.png" width="35%" alt="Compact mixer at 480 pixels with navigation on a second row"/>

</details>

## Try it

**Private alpha · Windows 11 x64 · WebView2 Runtime.** The [Windows installer](https://github.com/daniilvohromeev/fadewire/releases/download/v0.3.1-alpha.5/Fadewire-0.3.1-alpha.5-Setup-x64.exe) and portable build contain the same Fadewire executable. Both are unsigned and cross-compiled. Playback and capture still need verification on a Windows machine.

**System components are embedded, unsigned and inactive in this build.** The Windows x64 executable contains FadewireBus and the Rust capture effect. Virtual endpoint installation needs a Microsoft-signed package. The [original microphone effect](drivers/windows/apo/README.md) additionally requires an extension for the target hardware. The mixer, process capture, session volume and local OBS stream work independently of driver installation.

1. Extract the [portable ZIP](https://github.com/daniilvohromeev/fadewire/releases/download/v0.3.1-alpha.5/Fadewire-0.3.1-alpha.5-windows-x64.zip) and open **Fadewire.exe**. Start with low headphone volume.
2. Play audio in a game or call. Open **Приложения** to adjust the application's Windows volume directly. These changes persist outside Fadewire.
3. For processing, open **Маршруты**, choose a listening output, choose a physical microphone or add a process under **Захват программ без драйвера**. Press **Запустить**. Click a channel name to edit its EQ or dynamics.
4. For a separate OBS mix select **OBS · Fadewire** under **Стрим**. Paste the temporary loopback URL into an OBS Media Source with Local File disabled. Refresh it after reopening Fadewire. Disable duplicate capture in OBS.

> **Two routing paths**
> With the signed bus installed, pick Fadewire Game as the Windows default. Drag an app tile to change its Windows destination. Without the bus, moving an explicitly captured copy only changes its Fadewire destination. Windows still plays the original. The copy starts muted in the personal mix to prevent echoes.

<details>
<summary><strong>See the routing panel</strong></summary>

![Channel sources, output destinations, backup and speech cleanup](docs/routing.png)

</details>

## What's inside

| Control | What it does |
| --- | --- |
| **Two mixes** | Compact 28 × 12 px handles, 47 px pointer lanes, independent mute and solo, linked levels and game/chat balance. |
| **Routing** | Dynamic virtual device slots, multiple hardware sinks per strip, automatic session discovery and explicit application copies. |
| **Tone** | Ten bands with peaks, shelves and cut filters. Eight presets, including three for games. App-triggered profiles. |
| **Dynamics** | Trim, gate, compression, adaptive leveling, pan, stereo width, headphone crossfeed and linked peak limiting. |
| **Speech** | Local RNNoise-derived suppression, echo cancellation, five-second tests, virtual mic output and optional endpoint processing. |
| **Sounds** | Four built-in cues and local file import. The pad is added after voice processing and follows microphone mute. |
| **Workflow** | Stable device IDs, ordered fallback, exclusions, Windows session routing, global shortcuts, tray menu and MIDI CC. |
| **Spatial** | MIT KEMAR binaural DSP and virtual speaker angle. FadewireBus currently transports stereo PCM. |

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

The result is `target/release/fadewire.exe`. To build the installer with the driver payload, run `scripts/windows-release.ps1` with the WDK and SDK installed. See [FadewireBus build and verification](drivers/windows/README.md). Run the [Windows verification checklist](docs/ENGINE.md#windows-verification) with real devices before treating a build as stable.

| Project guide | Contents |
| --- | --- |
| [Audio engine](docs/ENGINE.md) | Signal flow, performance measurements and hardware tests |
| [Feature roadmap](docs/ROADMAP.md) | Coverage, known limitations and next milestones |
| [Design system](DESIGN.md) | Console layout, type, colors and interaction states |
| [Contributing](CONTRIBUTING.md) | Checks, browser fixtures and packaging |

Fadewire is an independent project. SteelSeries product names describe reference workflows only. No SteelSeries code, presets or artwork are included.


## Credits

The integrated virtual bus adapts [Cableloom](https://github.com/n3dypop/cableloom) under the [MIT license](drivers/windows/LICENSE). Spatial processing uses [KEMAR measurements](https://sound.media.mit.edu/resources/KEMAR.html) by Bill Gardner and Keith Martin, MIT Media Laboratory, 1994. See [data attribution](assets/NOTICE.txt).
