<div align="center">
  <img src="docs/banner.svg" width="100%" alt="Fadewire" />
  <h3>One desk for your headphones and your stream.</h3>
  <p>Mix games, calls, music, auxiliary audio and your microphone locally on Windows.</p>
  <p>
    <a href="https://github.com/daniilvohromeev/fadewire/releases/tag/v0.2.1-alpha.3"><strong>Download for Windows x64</strong></a>
    &nbsp; · &nbsp; <a href="docs/START-RU.md">Инструкция на русском</a>
    &nbsp; · &nbsp; <a href="docs/ENGINE.md">Audio engine</a>
    &nbsp; · &nbsp; <a href="docs/ROADMAP.md">Roadmap</a>
  </p>
  <img src="docs/mixer.png" alt="Fadewire mixing console with six faders, game and chat balance and a ten-band parametric EQ" />
  <br/>
  <sub>Actual desktop interface with simulated devices and levels. The current UI is in Russian.</sub>
</div>

## Window controls

The mixer header is the title bar. Drag an empty space or the wordmark, double-click to maximize or restore, and use the app mark or Alt+Space for the Windows system menu. The mixer adapts down to 480 × 400. Minimize keeps the window on the taskbar. The footer tray action hides it without interrupting the mix.

<details>
<summary>Side-by-side and narrow layouts</summary>

<img src="docs/snap-760.png" width="56%" alt="Mixer in a 760 pixel wide window"/> <img src="docs/snap-480.png" width="35%" alt="Six-channel mixer at 480 pixels with navigation on a second row"/>

</details>

## Try it

**Private alpha · Windows 11 x64 · WebView2 Runtime.** The [Windows installer](https://github.com/daniilvohromeev/fadewire/releases/download/v0.2.1-alpha.3/Fadewire-0.2.1-alpha.3-Setup-x64.exe) and portable build contain the same Fadewire executable. Both are unsigned and cross-compiled. Playback and capture still need verification on a Windows machine.

**FadewireBus lives inside the app.** The Rust device controls and the x64 WaveRT driver are built together. Device installation stays disabled in this alpha pending Microsoft signing. The mixer, process capture, session volume and local OBS stream work independently of driver installation.

1. Extract the [portable ZIP](https://github.com/daniilvohromeev/fadewire/releases/download/v0.2.1-alpha.3/Fadewire-0.2.1-alpha.3-windows-x64.zip) and open **Fadewire.exe**. Start with low headphone volume.
2. Play audio in a game or call. Open **Приложения** to adjust the application's Windows volume directly. These changes persist outside Fadewire.
3. For processing, open **Маршруты**, choose a listening output, then select at least one source. Press **Запустить**. Click a channel name to edit its EQ or dynamics.
4. For a separate OBS mix select **OBS · Fadewire** under **Стрим**. Paste the temporary loopback URL into an OBS Media Source with Local File disabled. Refresh it after reopening Fadewire. Disable duplicate capture in OBS.

> **How routing works**
> App and Loop copy an existing signal. The original keeps playing. App sources start muted on the personal bus to avoid echoes. For fully processed headphone audio, first route the original to a separate endpoint, such as an existing virtual cable. See [driver status](drivers/windows/README.md) for the integrated device package.

<details>
<summary><strong>See the routing panel</strong></summary>

![Channel sources, output destinations, backup and speech cleanup](docs/routing.png)

</details>

## What's inside

| Control | What it does |
| --- | --- |
| **Two mixes** | Compact 28 × 12 px handles, 47 px pointer lanes, independent mute and solo, linked levels and game/chat balance. |
| **Three source types** | Physical inputs, endpoint loopback or groups of up to eight application names per strip. Reconnect after process restart. |
| **Tone** | Ten bands with peaks, shelves and cut filters. Eight presets, including three for games. App-triggered profiles. |
| **Dynamics** | Trim, gate, compression, adaptive leveling, pan, stereo width, headphone crossfeed and linked peak limiting. |
| **Speech** | Local RNNoise-derived suppression, monitor echo cancellation, five-second mic checks and a dedicated processed mic output. |
| **Workflow** | Stable device IDs, ordered fallback, exclusions, Windows session routing, global shortcuts, tray menu and MIDI CC. |
| **Spatial** | MIT KEMAR binaural processing, virtual speaker angle, stereo, quad, 5.1 and 7.1 inputs. |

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
