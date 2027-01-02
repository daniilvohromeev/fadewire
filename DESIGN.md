---
name: Fadewire
description: A desktop mixing console in light and dark themes with independent monitor and stream levels.
colors:
  caption-close: "#c43d51"
  caption-close-pressed: "#a92339"
  caption-hover: "#30323f"
  brand: "#bba5ff"
  game: "#b99aff"
  chat: "#64dfbd"
  media: "#ffbb6f"
  aux: "#75baff"
  mic: "#ff899f"
  master: "#cab9ff"
  red: "#ff8e99"
  bg: "#101116"
  panel: "#191b22"
  raised: "#252731"
  line: "#30323e"
  text: "#f2f2f8"
  quiet: "#aaadbe"
  action-ink: "#191429"
  danger-fill: "#3a232f"
typography:
  readout:
    fontFamily: "Segoe UI Variable, Segoe UI, -apple-system, system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 580
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  heading:
    fontSize: "21px"
    fontWeight: 610
    letterSpacing: "-0.02em"
  channel:
    fontSize: "17px"
    fontWeight: 630
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Segoe UI Variable, Segoe UI, -apple-system, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.35
  source:
    fontSize: "12px"
    fontWeight: 550
rounded:
  caption: "7px"
  fader: "3px"
  control: "8px"
  group: "10px"
  panel: "15px"
spacing:
  control: "8px"
  row: "10px"
  compact: "12px"
  section: "16px"
components:
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.action-ink}"
    rounded: "{rounded.control}"
    padding: "0 12px"
  button-default:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "0 12px"
  button-danger:
    backgroundColor: "{colors.danger-fill}"
    textColor: "{colors.red}"
    rounded: "{rounded.control}"
    padding: "0 12px"
  button-plain:
    textColor: "{colors.quiet}"
    rounded: "{rounded.control}"
    padding: "0 8px"
  field:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    typography: "{typography.body}"
    padding: "0 12px"
  navigation:
    textColor: "{colors.quiet}"
    padding: "0 8px"
  page:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    padding: "24px 28px"
  fader-thumb:
    width: "28px"
    height: "12px"
    rounded: "{rounded.fader}"
  toggle:
    width: "34px"
    height: "20px"
    rounded: "20px"
    padding: "3px"
---

# Fadewire design system

## Overview

Align scales and levels so players can compare channels at a glance. Keep each strip on one continuous work surface.

Each source has a color, an icon and a name. The editor repeats these cues so the operator can tell which source a change will affect.

## Colors

The gear opens Settings. Appearance shows the theme and palettes together. The front matter records the Classic fallback colors. Use the Cobalt tokens in [palettes.css](ui/palettes.css) for the default preview. Dark Cobalt is the fresh-install default. Six palettes each provide a light and a dark appearance. Store the mode and palette choices independently of audio profiles. Keep the structure, spacing and input hit targets identical across themes. The global theme preference lives outside the profile.

[Theme tokens](ui/theme.css) define canvas, panel, controls, captions, notices, scales, graph and signal colors. Each stored palette ID resolves to an accent appropriate for its background. The [Focus palettes](ui/palettes.css) assign those roles to Cobalt, Copper, Cherry, Graphite & Lime and Mint. Classic keeps the original colors.

Carry each selected channel color from the source icon through the fader, meter and EQ curve.

Master has its own palette token. Red signals overload, errors and stop or delete actions. Use fine dividers to separate adjacent controls and quieter ink for units and device names.

## Typography

Segoe UI Variable falls back to Segoe UI and the platform sans serif. Section headings lead settings pages. Channel names sit above smaller source labels. The wordmark is a separate SVG.

Use tabular figures and keep the percent sign smaller and quieter than the value.

## Layout

Use vertical strips at 1150 px or wider when height exceeds 610 px. Start at 138 px for the master and 214 px for program strips. Allocate half the remaining horizontal space to the bank with a 330 px growth cap. The 127 px application section scrolls independently of faders. The outer padding is 1.2vw clamped to 6–18 px.

In smaller windows, keep a fixed vertical master on the left and place the channel name, device, application tiles and horizontal faders on each row. Pin the column headings above the scrollable list. Stack the personal lane above the stream lane in every row. Show only icons on channel send buttons in both layouts. Put the mix name in the accessible label and the action in the tooltip. Keep the master captions for orientation. Keep the installed version at the right edge of the footer. Preserve control identity, keyboard access and volume when resizing.

The 330 px Focus inspector and 7 px gap slide in from the right. Open in 350 ms with a decelerating curve and close in 215 ms. Switching channels updates content in place. In the compact layout, overlay the bank with a dismissible scrim. Only the effect list scrolls within the channel inspector. Keep the header, EQ and band inputs visible. Loading uses the same bank and saved channel structure with inert controls.

## Elevation & Depth

Separate fixed panels with tone and borders. Use inset shadow for the fader track and cast shadows for movable handles and temporary notices.

## Shapes

Round the outside of each panel and keep internal dividers straight. Repeat the smaller control radius across buttons and fields. Circular EQ handles have an extended pointer target.

## Components

- **Settings** open from the gear beside the profile selector. Keep inputs and outputs visible and group advanced controls in disclosures.
- **Buttons and fields** share a 34px minimum height by default. Primary actions use the current palette’s brand and foreground colors. Plain tabs recede until selected. Keyboard focus draws a 2px accent outline with a 3px gap.
- **Channel strips** show selection with a top line and a tinted background. Mute desaturates the fader and dims its value. Solo fills the pressed button with channel color.
- **EQ and switches** use the local accent for the active band and enabled switch. Bypassing EQ dims the graph. Reduced motion disables transitions.

## Meter and spectrum motion

Keep both stereo bars beside their existing fader. Use the channel accent for the measured signal and hold a short peak mark for 255 ms. Master bars use the master color. Horizontal rows carry the same signal and peak semantics. Change the painted transform without animating the lane dimensions.

Use the existing graph area for the 44 frequency bars. Keep the grid, curve and all ten handles visible above them. When a preset changes, interpolate the current response and keep each handle on its curve. Pointer input and numeric fields take effect immediately. With reduced motion, keep the readings and show the final selection directly. Maintain an opaque surface during the transition between the channel inspector and the soundboard.

## Interaction and spacing

- Use separate labelled columns for applications, channels and Windows outputs. Use plain language in transfer notices. Use page numbers or a page picker in the soundboard. Avoid directional characters and horizontal navigation arrows. Preserve user-entered names and keyboard navigation.
- Keep personal and stream controls visible together. Reserve shadows for movable controls and temporary layers.
- Truncate a long device name with an ellipsis. Keep the full name in the tooltip and accessible label. Preserve punctuation supplied by the user or Windows.
- Separate bit depth, sample rate and counters with typographic spacing. Keep units adjacent to their numbers. Use a single status label. Reserve markers for controls, such as draggable EQ points, or real signal data.
- Use the same picker in the profile bar, settings and EQ. Keep native select behavior on older WebViews.
- Show a current layout name in the collapsed row. Reveal previews on expansion. Keep the selected state, keyboard focus and radio semantics distinct.
- Keep the three standard strips visible beside the 418 px soundboard. This layout can shrink the master to 128 px and the other strips to 184 px. In rows, switch to a full-width application tile below 201 px of available width.

## Compact channel controls

Use a 24 × 11 px thumb with a thin center mark on a 3 px track. Keep the 47 px pointer lane and keyboard range controls. The chain button links level changes across buses. Mute and solo stay independent. Keep solo controls on program strips only. Keep the EQ type selector close to the frequency and gain controls. Use settings disclosures for spatial setup, microphone tests and device priority.

## Window frame

Use a themed profile picker with 13 px text, a checkmark for the selected item and wrapping for long names in the open list. Ellipsize the closed value. Show each connected cable’s bit depth and sample rate below its hardware selector and link them to the channel settings.

Keep the brand, settings gear, profile selector and three caption buttons in the same fixed header. The header is 40 px tall, or 36 px in windows up to 610 px tall. The ribbon follows the active palette and is 24 px square in a 26 px button and the wordmark is 78 px wide, reduced to 68 px in narrow windows. Keep at least 24 px of dedicated drag space. The logo opens the Windows system menu and the wordmark remains draggable. Use neutral 14 px line icons on 32–34 px wide, 28 px tall buttons for minimize, maximize, restore and close. Reserve red for hovering and pressing close. The muted divider separates these system commands from profile editing.

The caption stays on one row at all supported widths. Keep Game and Mic visible down to a 480 px window, with the EQ parameters below the curve. The workspace and inspector scroll independently. A profile editor makes the mixer controls inert and leaves the window controls active.

## Configurable mixer

Start with Game and Mic. Place the master on the left. Stream mode adds a second fader to every strip including the master. The left lane controls personal audio and the right lane controls broadcast audio. Show its percentage above the rail. Reserve the area beneath it for a muted list of applications outside the mix. Keep their drag and keyboard actions available. Each application appears once across the bank. Each master scales only program levels on its own bus. Microphone levels stay independent. Color, icon and label belong to each strip. A second row of smaller tiles identifies programs assigned to that strip. Preserve the visual distinction between per-program tile colors and the selected strip's color. A tile must work with a mouse drag or keyboard selection. Preview the destination immediately. Show a dashed edge while Windows confirms the move and restore the last confirmed assignment on failure.

For more channels keep the touch targets intact and scroll the bank horizontally. The sound panel replaces the EQ panel temporarily and leaves the mixer visible. Show the structural loading placeholders before starting device discovery.

## Preferences and recovery

Start Settings on Audio. Group streaming, shortcuts, appearance, application and health controls in separate keyboard-accessible tabs. Keep navigation fixed above the scrollable section. Pin pending device changes to the bottom. Keep editing and profile confirmation independent of translated labels. The mixer can use horizontal rows at any width. The narrow layout always uses them. Offer a jump to the last or first channel when strips are entirely outside the viewport.

Use the system language by default with English fallback. The language and appearance choices are machine-local and separate from profile data. Preserve custom labels and Windows endpoint names. Support reduced motion in addition to the system preference. Do not animate meter dimensions between successive samples.
