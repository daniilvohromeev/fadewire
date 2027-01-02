# Fadewire development plan

**Stable 0.13.5** is the baseline for Windows 11 x64. [Download stable](https://github.com/daniilvohromeev/fadewire/releases/tag/v0.13.5) to stay on the original mixer and soundboard. **0.14.3 alpha 54** adds live spectrum analysis and stereo master metering to the soundboard preview. Preview tags and signed manifests stay separate from the stable release.

## Soundboard milestones

| Stage | Work | Acceptance check |
| --- | --- | --- |
| First preview | One set of recipients in every layout, a single play button per library row, a private Shift preview, the Add menu, local Soundpad lists and [UwUpad links](SOUNDBOARD.md). | The three layouts keep seven playback routes. Opening or importing cannot broadcast a sound. Local files are selected by the user. Foreground and cold launch offer the same confirmation. |
| Next alpha | Test the UwUpad website button on Windows 11 with and without Soundpad installed. Cover the main site, v0 links, browser prompts, missing files and the codecs provided by WebView2. Refine the import report using these results. | Verify Chrome and Edge, refusal and retry, a single accepted import, no duplicate on repeat and no changes to another handler. Publish the exact compatibility matrix. |
| Library alpha | Give large libraries a quick way to reconnect missing clips by folder. Preview conflicts before merging. Add portable backup and restore for folders, favorites and local clips. | Round-trip a copy of the library, including duplicate names. A failed import must leave the previous collection usable. |
| Live controls alpha | Offer optional per-sound shortcuts and a small set of favorite pads in the existing overlay. Keep setup in Settings. | Keyboard and MIDI assignments must coexist without conflicts. Show the audience before playback, keep private preview accessible and preserve the foreground game’s focus. |
| Reliability alpha | Verify long calls, device replacement, sleep and resume, DPI changes and fullscreen behavior on Windows hardware. | Capture drop counters, CPU use and recovery times. Recheck accessibility, unsigned installer warnings and the update path before proposing a new stable build. |

Release each step as a GitHub **prerelease** with a new SemVer alpha tag. Scheduled dependency builds can consume an alpha number. A new stable version requires an explicit promotion. The [Windows checklist](ENGINE.md#windows-verification) remains open.

## Current capabilities

| Area | In the build | Remaining verification |
| --- | --- | --- |
| Setup | Offline NSIS, signed GitHub updates, driver registration checks | Elevation, Windows trust, USB hub restart, existing installations and rollback |
| Audio | One-way USB Audio devices, separate personal and stream levels, optional local WAV source | Native device enumeration, microphone clients, exclusivity, latency and long sessions |
| Console | Adaptive horizontal channel rows, Focus inspector, six paired palettes, independent program masters, side-by-side sends, fixed tile areas, profiles and window controls | Windows Snap, DPI, Narrator, WebView2 and fullscreen game visibility |
| Processing | Parametric EQ, dynamics, KEMAR spatial processing, noise suppression, echo filter, pads and voice test | Listening tests, headset delays and quality comparisons |
| Controls | Tray restore, optional sign-in launch, shortcut recording, MIDI CC and profile triggers | Physical controllers and application-specific Windows assignments |

## Cumulative milestones

- **0.9** Device-first settings, protected profile switching and recovery on failed changes.
- **0.10** Russian and English catalogs, system language, scale controls, reduced motion, channel navigation and localized installer.
- **0.11** Fader deltas, shared filter coefficients, efficient resampling and suspended hidden meters.
- **0.12** Local audio diagnostics, backup switching, disconnected microphone handling and virtual port repair.
- **0.13** Remembered app routes, microphone-driven ducking, stream monitoring and a fullscreen companion window.

[Automated evidence and measurements](VERIFICATION.md) cover the stable baseline and the preview.

## Known limits

Virtual devices share the USB/IP controller's available USB 2.0 ports. Each channel uses one, including Mic and optional Stream. The transport is stereo. Applications that open hardware directly bypass Fadewire. No latency or CPU advantage has been established on Windows. The app and outer installer still need release signing.
