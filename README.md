<div align="center">
  <img src="docs/banner.svg" width="100%" alt="Fadewire" />
  <p>Mix games, voice chat, music and your microphone separately for your headphones and your stream on Windows.</p>
  <p>
    <a href="https://github.com/daniilvohromeev/fadewire/releases/tag/v0.13.5"><strong>Stable 0.13.5 for Windows x64</strong></a>
    &nbsp;&nbsp;&nbsp; <a href="docs/START-RU.md">Инструкция на русском</a>
    &nbsp;&nbsp;&nbsp; <a href="docs/ENGINE.md">Audio engine</a>
    &nbsp;&nbsp;&nbsp; <a href="docs/ROADMAP.md">Roadmap</a>
  </p>
  <img src="docs/mixer.png" alt="Fadewire mixing console with application tiles, paired stereo meters and a live spectrum behind a ten-band parametric EQ" />
  <br/>
  <sub>Actual desktop interface with simulated devices and levels. The interface supports English and Russian.</sub>
</div>

## Live meters and EQ preview

[Try 0.14.3-alpha.54 for Windows x64](https://github.com/daniilvohromeev/fadewire/releases/tag/v0.14.3-alpha.54). Choose a channel name to see its live spectrum under the ten-band EQ curve. The bars show the signal after processing and before either fader. The curve shows what the filters do. Adjust a band or switch channels to compare them.

Each send and master has a stereo meter. The short mark holds a recent peak while the level falls. The existing reduced motion setting also covers channel, EQ, device menu and soundboard transitions.

## Soundboard

Each session starts with local playback selected. Pick who hears the next sound once, then use a pad or number key. Shift-click to preview a single clip privately. Select a page by number or use Page Up and Page Down.

![Soundboard in the mixer with one set of destination controls](docs/pads.png)

Select **Add** in **Sounds** to import audio, match a Soundpad list to your files or accept a UwUpad link. [Setup and compatibility](docs/SOUNDBOARD.md) covers the optional Windows association, permissions and supported formats. [Development plan](docs/ROADMAP.md) tracks the next alpha milestones.

## Mixer controls

**Appearance** in Settings puts all six palettes next to the theme switch. Expand a layout to compare its previews. **Health** in Settings shows the input, virtual channel and output for each signal. [See the interface audit](docs/DESIGN-AUDIT.md).

![Appearance settings with the six paired palettes](docs/appearance.png)

## While playing

- **Overlay** in Appearance settings opens a clickable panel, console or bar above a game. Select Mini, 85%, 100% or 125%, adjust transparency and choose a corner. Assign a shortcut and optionally show it for selected fullscreen executables. The panel follows the foreground game without requesting activation. If it only appears after Alt+Tab, check **Compatibility** in the game’s properties for the game executable. [Windows fullscreen optimizations](https://devblogs.microsoft.com/directx/demystifying-full-screen-optimizations/) can allow desktop overlays. True exclusive presentation may still require borderless mode.
- **Audio** in Settings manages remembered app assignments per local profile and microphone-driven ducking by channel and mix.
- **Monitor stream** replaces personal playback with a local copy of the audience mix on the main output. Use headphones to avoid feedback. The broadcast is unaffected.

![Fadewire mini console with independent audience sends](docs/overlay.png)

- Open **Sounds** for favorites, folders, recent clips and search. Drag clips into folders or use their menu to remove any sound, including built-ins. Pick one of three soundboard layouts in **Appearance** in Settings. Preview locally or send to chat and stream with or without monitoring.

- Expand **App volume** in Appearance settings to compare Tiles, Rows and On click. Scroll over a managed app to adjust its Windows session by two percentage points. This changes both mixes before their channel faders.

- Switch profiles and devices while playing. Fadewire keeps microphone mute and attempts rollback when a change fails.
- Open **Audio** in Settings for your main output, microphone and backup. **Appearance** controls language, scale, motion, channel rows and paired palettes. Search commands under **Shortcuts**.
- Open **Health** to inspect the signal path, queue counters and CPU usage or reconnect missing virtual devices. The copied report omits device and application names.

[English guide](docs/START-EN.md) &nbsp;&nbsp; [Руководство](docs/START-RU.md) &nbsp;&nbsp; [Verification and performance](docs/VERIFICATION.md)

![Audio health with simulated devices and counters](docs/health.png)

## Start with Game and Mic

1. Choose **Mix** to add a channel, then pick its name, color and icon. A Windows glyph marks the system default.
2. Drag an app from **Вне микса** under the master onto a channel. Gray tiles use their Windows volume and play outside the mixer. You can leave Windows on your physical speakers. A drop requests the selected output even if it is already the default.
3. Pick one or more devices in the channel menu. Choosing a device under **Master** replaces individual assignments for all personal channels in this profile. When outputs differ, the menu lists the channels on each device.
4. Adjust the master to scale program levels together. Pull it to zero and back to restore the balance. The microphone stays independent.

A dashed edge means Windows is still confirming an assignment. Press **Esc** to cancel a drag, **Alt** and an arrow key to move a focused tile, or **Ctrl+Z** to undo a recent move.

## Focus channel panel

Click a strip name to open the inspector on the right. Only the effects list scrolls. The EQ curve and band controls stay visible. Adjust noise suppression, spatial amount and speaker angle without restarting playback. Close with the same name, the panel close button or Escape.

## Virtual channel formats

Click the format below a channel’s device or choose **Настройки канала** from the channel menu. Set bit depth and sample rate separately for each virtual device. For the audience output, use **Fadewire Stream format** on the Stream tab while streaming is enabled. Changing an attached port briefly interrupts that channel. The other channels keep their streams. All profiles share that device setting.

The default remains 16-bit stereo at 48 kHz. Try **24-bit PCM at 48 kHz** for a higher-resolution cable without rate conversion. The USB implementation offers PCM8/16 up to 192 kHz and PCM24/32 or float32 up to 96 kHz. DSP runs at 48 kHz in float32. Actual Windows acceptance of each format still needs hardware testing. See [supported combinations and recovery](docs/START-RU.md#формат-виртуальных-каналов).

![Format selection in channel settings](docs/channel-format.png)

## Compact mixer

Below 1150 px wide or at 610 px tall and below, the bank switches to rows. The master stays on the left. Each row places the personal fader above the audience fader whenever streaming is on. The inspector overlays the mixer. Loading placeholders follow the saved profile and window size.

![Compact channel rows with simulated audio sessions](docs/rows.png)

## Shortcut recording

Go to **Shortcuts** in Settings and click **Assign**. Press a combination or a function key. Escape cancels capture, and Delete clears a binding. MIDI settings have their own apply action.

## Light and dark themes

In Appearance settings, choose **Light** or **Dark**. Choose Cobalt, Copper, Cherry, Graphite & Lime, Mint or Classic. The two themes share a palette by default. Turn off **Use one palette for both themes** to save a separate palette for each theme. Changes take effect during playback and persist locally across profiles and restarts. The ribbon icon follows the palette in the title bar, tray and running window. The installer, executable and static shortcuts keep the purple Classic mark.

<details>
<summary>Light console and settings</summary>

![Personal and broadcast levels in light mode with simulated sessions](docs/light.png)
![Device preferences in light mode](docs/settings-light.png)

</details>

## Stream on one screen

Enable **Stream** to attach the virtual **Fadewire Stream** capture device. Each strip gets a second fader, meter and send. Solo applies to programs only. The microphone stays independent of solo in both mixes. The headphones icon controls the personal mix. The broadcast icon sends audio to the audience. The microphone icon feeds **Fadewire Mic**. Hover over an icon to see its action and destination. Both microphone faders remain independent of both masters, including at zero. The footer mic switch cuts both voice feeds.

New stream configurations start with sends off. Add only the channels the audience should hear. Existing configurations retain their selections. The chain links individual fader moves. The two masters stay independent.

<details>
<summary>Default layout and sound panel</summary>

![Two starting channels with simulated sessions](docs/default.png)
![Sound library with shared playback destinations](docs/pads-library.png)

</details>

### Check game audio on stream

Drag Chrome to **Game**. Fadewire requests the selected virtual playback endpoint directly. In **Health**, compare the assigned channel and the current Windows output in the application table. The last move lists each attempt separately.

OBS records **Fadewire Stream** using Audio Input Capture. Open the stream indicator to check each stage, including the personal and audience faders. The capture input appears under Windows recording devices. A browser can keep its old live stream after Windows saves a new preference. The mixer checks audio sessions and offers Undo for recent changes.

![Game to Stream diagnostics with simulated meter values](docs/stream-check.png)

## Window controls

Open the profile selector in the title bar to switch mixes. The checkmark indicates the current profile. The pencil opens the profile editor. The mixer header is the title bar. Drag an empty space or the wordmark, double-click to maximize or restore, and use the app mark or Alt+Space for the Windows system menu. The mixer adapts down to 480 × 400. Minimize keeps the window on the taskbar. Close or Alt+F4 hides the window in the tray and keeps the mix running. Left-click the icon or launch Fadewire again to restore the window. Right-click and select **Exit** to exit.

**Start with Windows** on the App tab in Settings is off by default. Choose **In tray** to launch in the tray at sign-in or **In tray with audio** to also start the last mix, including the selected microphone and enabled broadcast feeds. This per-user setting stays separate from profile imports.

<details>
<summary>Side-by-side and narrow layouts</summary>

<img src="docs/snap-760.png" width="56%" alt="Mixer in a 760 pixel wide window"/> <img src="docs/snap-480.png" width="35%" alt="Compact mixer at 480 pixels with a scrolling channel bank"/>

</details>


## Install on Windows 11 x64

[Download the offline setup](https://github.com/daniilvohromeev/fadewire/releases/download/v0.13.5/Fadewire-0.13.5-Setup-x64.exe) &nbsp;&nbsp; [Инструкция на русском](docs/START-RU.md)

> **Windows 11 x64.** The app and outer installer lack Windows Authenticode signatures. Hardware playback, latency and system trust still need verification on a Windows PC. The embedded [USB/IP for Windows v0.9.8.1](https://github.com/vadimgrn/usbip-win2/releases/tag/v.0.9.8.1) contains Microsoft-signed driver catalogs.

1. Save your work, pause USB transfers and calls, and create a restore point as [recommended upstream](https://github.com/vadimgrn/usbip-win2#install-usbip). Setup installs the bundled USB/IP components with an elevation prompt if needed. USB hubs restart during installation. Reboot after first installation. WebView2 is required.
2. Launch Fadewire. It connects the virtual channels and starts audio with the last profile, preserving microphone mute and broadcast sends. Check **Звук включён** at the bottom left and the installed version at the bottom right. To change devices, open **Audio** in Settings, select the new device and press **Apply**.
3. Choose **Fadewire Game** in the game or set it as the Windows output for apps using the default. Apps that play directly to hardware bypass Fadewire. Windows defaults stay under your control.
4. Add a Chat mix for Discord and choose **Fadewire Mic** as its recording device. Turn on **Stream**, enable the broadcast icon for each desired channel and select **Fadewire Stream** as an audio input in OBS. Capture the mix once.

<details>
<summary>Devices, voice processing, shortcuts and MIDI</summary>

![Settings opened from the gear in the title bar](docs/settings.png)

</details>

## Updates from GitHub Releases

Versions older than **0.8.0-alpha.14** require one manual upgrade. Open **Updates** on the App tab in Settings to change the channel, cadence and install mode. New stable installations use the stable channel, and alpha installers track previews by default. An explicit channel choice persists. Fadewire checks public [GitHub Releases](https://github.com/daniilvohromeev/fadewire/releases) daily and installs a verified download when you explicitly choose **Exit** from the tray. To try alpha builds, select **Stable and preview**. On the first stable upgrade, opt in again if you previously used previews. Closing the window keeps the mixer running. You can also choose notifications only or manual checks.

The client sends no audio, device list, access token or profile to GitHub. It uses standard HTTPS requests for the public release list and assets. GitHub receives the request IP and Fadewire version. A pinned Ed25519 key authenticates the installer version, size and digest. See [update verification and release signing](docs/UPDATES.md).

## Audio continuity in alpha 9

The playback, microphone and stream queues now absorb delayed blocks and fade at real interruptions. See the [synthetic regression and latency trade-off](docs/ENGINE.md#audio-continuity) for the comparison with alpha 8.

## How audio travels

| Source | Inside Fadewire | Destination |
| --- | --- | --- |
| Game, chat, browser | A separate virtual playback device for each mix | Selected physical outputs and optional broadcast |
| Physical microphone | Voice processing and sound pads | Fadewire Mic and optional broadcast |
| Broadcast faders | Independent levels, mute, solo and limiter | Fadewire Stream and optional local OBS source |

Playback devices only receive audio. There is no process capture or automatic copy of a program playing directly to headphones. With the engine stopped, virtual playback is silent. Quit to release the virtual devices. The shared USB/IP installation survives app removal.

## Build

Use stable Rust, MSVC C++ build tools, Windows SDK, WebView2, Python 3 and NSIS 3 with ExecShellWait support. Run from Developer PowerShell.

```powershell
./scripts/windows-release.ps1
```

The script tests the mixer, downloads and verifies the pinned upstream installer, builds the Windows executable and checks the compressed setup. The installation artifact is `target/dist/Fadewire-0.14.3-alpha.54-Setup-x64.exe`. Build inputs stay in the staging directory.

| Project guide | Contents |
| --- | --- |
| [Audio engine](docs/ENGINE.md) | Signal flow, USB protocol and hardware tests |
| [Feature roadmap](docs/ROADMAP.md) | Coverage, known limitations and next milestones |
| [Design system](DESIGN.md) | Console layout, type, colors and interaction states |
| [Contributing](CONTRIBUTING.md) | Checks, browser fixtures and packaging |

Fadewire is an independent project. SteelSeries product names describe reference workflows only. No SteelSeries code, presets or artwork are included.


## Credits

Virtual devices use [usbip-win2](https://github.com/vadimgrn/usbip-win2) under its [BSD license](licenses/usbip-win2.txt) and the Windows USB Audio class driver. The Rust USB audio implementation references [Virtual Cables](https://github.com/tarekwasfy01/Virtual-Cables) under its [BSD license](licenses/virtual-cables.txt). Spatial processing uses [KEMAR measurements](https://sound.media.mit.edu/resources/KEMAR.html) by Bill Gardner and Keith Martin, MIT Media Laboratory, 1994. See [data attribution](assets/NOTICE.txt).
