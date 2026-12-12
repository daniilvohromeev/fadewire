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

**Creative North Star: "The mixing desk"**

Fadewire keeps levels aligned so players can compare channels at a glance. The readouts use high-contrast ink on one continuous work surface.

Each source has a color, an icon and a name. The editor repeats these cues so the operator can tell which source a change will affect.

**Key Characteristics:**

- Equal-width strips with aligned scales
- Separate monitor and stream selections
- A shared editor in the selected channel color

## Colors

The gear opens the theme selector. Dark is the initial theme. Light uses a cool gray canvas, white work surfaces and dark navy text. Keep the structure, spacing and input hit targets identical across themes. The global theme preference lives outside the profile.

[Theme tokens](ui/theme.css) define canvas, panel, controls, captions, notices, scales, graph and signal colors. Each stored palette ID resolves to an accent appropriate for its background. The active stream switch uses mint in the dark theme and deeper teal in the light theme.

**The Channel Color Rule.** Carry game violet, chat mint, media amber, AUX blue or microphone coral from the source icon through the fader, meter and EQ curve.

Master uses lavender or violet. Red signals overload, errors and stop or delete actions. Use fine dividers to separate adjacent controls and quieter ink for units and device names.

## Typography

Segoe UI Variable falls back to Segoe UI and the platform sans serif. Section headings lead settings pages. Channel names sit above smaller source labels. The wordmark is a separate SVG.

**The Readout Rule.** Use tabular figures and keep the percent sign smaller and quieter than the value.

## Layout

The master uses a narrower column. Every program strip uses the same fixed width within each breakpoint. Center the desk, and scroll the bank horizontally on overflow. Keep the 112 px application section fixed with internal scrolling. The bank and editor grow vertically in a 1.55 to 1 ratio. Side margins follow `clamp(18px, 2.7vw, 54px)`.

At widths up to 1040px, tighten the toolbar and narrow the parameter column from 240px to 210px. At heights up to 760px, compress settings rows. At 755px and below, shorten the header and faders, reduce readouts to 25px and keep the two starting strips visible.

## Elevation & Depth

**The Flat Panel Rule.** Separate fixed panels with tone and borders. Use inset shadow for the fader track and cast shadows for movable handles and temporary notices.

## Shapes

Round the outside of each panel and keep internal dividers straight. Repeat the smaller control radius across buttons and fields. Circular EQ handles have an extended pointer target.

## Components

- **Settings** open from the gear beside the profile selector. Keep inputs and outputs visible and group advanced controls in disclosures.
- **Buttons and fields** share a 34px minimum height by default. Primary actions use dark text on lavender or white text on violet. Plain tabs recede until selected. Keyboard focus draws a 2px accent outline with a 3px gap.
- **Channel strips** show selection with a top line and a tinted background. Mute desaturates the fader and dims its value. Solo fills the pressed button with channel color.
- **EQ and switches** use the local accent for the active band and enabled switch. Bypassing EQ dims the graph. Reduced motion disables transitions.

## Do's and Don'ts

- Do pair source colors with names and icons.
- Do keep the monitor and stream controls visible together.
- Don't wrap a long device name across rows. Truncate it with an ellipsis.
- Don't add a separate shadow or rounded frame around each strip.

## Compact channel controls

Use a 28 × 12 px thumb with a thin center mark on a 5 px track. Keep the 47 px pointer lane and keyboard range controls. The chain button links level changes across buses. Mute and solo stay independent. Keep solo controls on program strips only. Keep the EQ type selector close to the frequency and gain controls. Use settings disclosures for spatial setup, microphone tests and device priority.

## Window frame

Keep the brand, settings gear, profile selector and three caption buttons in the same fixed header. The 60 px header compresses to 52 px in short windows. Keep at least 24 px of dedicated drag space. The logo opens the Windows system menu and the wordmark remains draggable. Use neutral 16 px line icons for minimize, maximize, restore and close. Reserve red for hovering and pressing close. The muted divider separates these system commands from profile editing.

The caption stays on one row at all supported widths. Keep Game and Mic visible down to a 480 px window, with the EQ parameters below the curve. Only the workspace scrolls. A profile editor makes the mixer controls inert and leaves the window controls active.

## Configurable mixer

Start with Game and Mic. Place the master on the left. Stream mode adds a second fader to every strip including the master. The left lane controls personal audio and the right lane controls broadcast audio. Show its percentage above the rail. Reserve the area beneath it for a muted list of applications outside the mix. Keep their drag and keyboard actions available. Each application appears once across the bank. Each master scales only program levels on its own bus. Microphone levels stay independent. Color, icon and label belong to each strip. A second row of smaller tiles identifies programs assigned to that strip. Preserve the visual distinction between per-program tile colors and the selected strip's color. A tile must work with a mouse drag or keyboard selection. Preview the destination immediately. Show a dashed edge while Windows confirms the move and restore the last confirmed assignment on failure.

For more channels keep the touch targets intact and scroll the bank horizontally. The sound panel replaces the EQ panel temporarily and leaves the mixer visible. Show the structural loading placeholders before starting device discovery.
