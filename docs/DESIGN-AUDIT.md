# Fadewire interface review

Reviewed the [alpha 49 console](https://github.com/daniilvohromeev/fadewire/tree/v0.13.4-alpha.49/ui) against **0.13.5-alpha.50**. The captures use simulated Windows audio devices, app sessions and levels. The review covers the mixer, EQ, device settings, appearance, diagnostics, soundboard and compact views in English and Russian.

## Changes

| Area | Finding in alpha 49 | Change and evidence |
| --- | --- | --- |
| [Mixer](mixer.png) | Status lights repeated the adjacent label. A separate routing label shortened the device name. | The label carries the audio state. A split symbol identifies an independent route. The accessible name and tooltip include its destination. Bit depth and rate occupy separate spans. |
| [EQ](snap-480.png) | The three selectors differed from the profile and device menus. | Preset, band and filter use the same keyboard-accessible select styling, with native fallback. |
| [Audio settings](settings.png) | Expanded row spacing pushed the device tools into the footer even with all groups closed. | The Windows default lines up with the device values. Disclosures share a chevron and 40 px collapsed row. The tools fit above Apply at 1200 × 812. |
| [Appearance](appearance.png) | Six preview tiles competed with theme controls and pushed the palettes below the fold. | All six palettes are visible at 1200 × 812. Each layout row shows its current choice and expands to reveal interactive previews. Selection and keyboard focus are distinct. |
| [Health](health.png) | Repeated DSP rates and long arrow chains obscured the output for each source. | Each channel has labelled input and output rows. The DSP rate is shown once. The copied report still omits device and application names. |
| [Soundboard](pads.png) | A partial channel appeared beside the open panel. At 1200 × 812 the bottom pad row also lost its lower edge. | Three standard channels fit from 1150 px. Wider banks keep the master in view, snap to whole channels and provide a jump to the opposite end. The nine default pads fit above the player at 1200 × 812. |
| [Compact rows](rows.png) | A 99 px minimum width left slivers of the next app visible on narrow rows. | Below 201 px of available width, the active tile spans the list. Other apps remain reachable by scrolling and keyboard. |

The editor keeps functional meter segments, EQ points and draggable handles. User labels, Windows endpoint identifiers, saved OBS routes and audio processing are unchanged. The [design guide](../DESIGN.md) records these constraints.

## Follow-up on routing and pages

The [application table](routes.png) keeps the requested channel and actual Windows output in separate columns, even when they disagree. The [stream check](stream-check.png) groups its readings under a localized heading. Direct page selection in the soundboard keeps the active clip playing. Reset and Undo have text labels. These examples use simulated sessions in the 0.14 preview.

## Verification

The [console suite](../tests/console.cjs) checks format spacing, the footer clearance, narrow tile width, drawer bounds, keyboard behavior and 240 contrast pairs per theme across six palettes. Minimum measured text contrast was 5.72 to 1 in dark mode and 4.60 to 1 in light mode. Measurements apply to the sampled controls only.

[Layout](../tests/layout.cjs) checks both languages at four simulated display densities, starting at 480 × 400. [Preferences](../tests/preferences.cjs), [app volume](../tests/app-volume.cjs) and [soundboard](../tests/soundboard.cjs) exercise the new disclosures and verify their selected values. The soundboard test checks both ends of a four-channel bank. [Recovery](../tests/recovery.cjs) checks the signal path and the redacted report.

Physical Windows audio hardware, WebView2 with native text scaling, Narrator and fullscreen game behavior still need a Windows desktop. See the [verification checklist](VERIFICATION.md).
