# Fadewire for Windows 11 x64

## Install or update

This preview includes the live EQ spectrum, stereo peak meters and soundboard. Save work and finish transfers to USB devices before the first installation. The setup includes USB/IP for Windows 0.9.8.1. Installing that component requires elevation and may briefly disconnect USB devices. Reboot after the first installation. The driver catalogs carry Microsoft signatures. Fadewire and its outer setup do not yet have Windows Authenticode signatures.

In Settings, open Updates under App to check GitHub, choose stable or preview releases and set when to install. New alpha installations track previews by default. A saved channel choice takes priority. Switching to Stable only never downgrades the installed version. The update mode and interval are preserved. Fadewire verifies the Ed25519 signature, version, byte count and hash. Close hides the mixer in the tray. Choose Exit in the tray to install a pending automatic update. Automatic updates leave the shared driver alone.

## Start mixing

1. Launch Fadewire. Audio starts automatically with your last profile. Choose Audio in Settings to select your headphones, physical microphone and optional backup output. Apply resumes a live mixer after a brief interruption. An explicit stop stays in effect.
2. To route unassigned apps through Game, select Fadewire Game as the Windows playback default. Leave your game on the system default or select Fadewire Game inside it. Look for an active signal in Game. Move its fader to zero to check for duplicate monitoring.
3. Add a mix and move Discord to Chat. If an app overrides Windows routing, select the Fadewire playback device in the app. Gray tiles under Master play outside the mixer. Drop a tile directly on its destination. Alt plus an arrow key moves a focused tile. No confirmation dialog is needed.
4. Choose Fadewire Mic as the recording device for chat. The two master faders scale programs only. The footer microphone switch cuts both voice feeds. Use headphones for test recordings and echo cancellation.

## Overlay

Open Overlay under Appearance in Settings and select Show. Pick Panel, Console or Bar, a scale, a corner and background transparency. Mini keeps only the essential controls. Scroll or drag numbers vertically in the Mini bar. Drag the logo to move the window. Assign Show / hide overlay under Shortcuts. Automatic display is off by default. Choose all fullscreen apps or list executable names. Closing the overlay suppresses automatic reopening for that fullscreen session. The shortcut can still reopen it.

Adjust a level by clicking or dragging its slider, or scroll over a channel. No game needs to be running. Levels, sends, mute and ducking can also be set while the engine is stopped. Stream monitoring requires active audio and stream mode.

The controls are clickable inside the window. Use a borderless window if exclusive fullscreen hides the overlay. Games that capture the cursor may require opening an in-game menu. Me and Live select the faders. The top channel button controls personal playback or mic to chat. The antenna sends that channel to the audience independently of the selected fader bank. A colored antenna means enabled. An outlined muted antenna means the send is enabled but suppressed. Hover for details. Masters exclude the microphone.

### Fullscreen games

If the overlay is only visible after Alt+Tab, invoke its shortcut during a match. In Appearance, check Overlay for the last fullscreen application. Game properties opens the Windows properties dialog for that executable when available. Under Compatibility, check whether “Disable fullscreen optimizations” is selected. If so, try clearing it, apply and restart the game. Fadewire does not change Windows compatibility settings itself.

For League of Legends, selecting LeagueClientUx.exe for automatic display also matches the game process League of Legends.exe. Check compatibility on the actual match executable under Game. True exclusive presentation can bypass desktop windows. Use borderless mode if the game still hides the panel.

## Audio controls

The App assignments section in Audio settings remembers successful moves per profile on this PC. Fadewire attempts to restore each active executable once when it appears or when switching profiles. An explicit unrelated Windows route takes precedence. Forget removes the rule without changing the current Windows output. Rules are excluded from profile exports.

Under Auto ducking in Audio settings, select program channels and mixes, threshold, reduction and release. A processed mic signal over the threshold lowers the selected audio. There is a 240 ms hold before release. Global mic mute disables the trigger. Soundboard clips do not trigger it.

With Stream running, choose Monitor stream in the footer, overlay or Stream settings. Use headphones to avoid feedback. At least one channel must use the main output. The main output plays a local copy of the audience mix, including the mic and pads if sent. Other personal outputs go quiet. This does not include downstream OBS filters or sources. Click again to return to personal playback. Restarting audio resets monitoring.

## Reading the meters and EQ

Choose a channel name to open its inspector. The 44 bars show frequency content after processing and before the personal and broadcast faders. The line and ten handles show the combined response of the filters. The dB labels apply to the curve. Closing the inspector or hiding the window pauses spectrum analysis.

Each send shows left and right peaks after its fader. The small peak mark stays up briefly as the level falls. The two master meters show program sums before the microphone and pads are added. When a mix uses several physical destinations, each side displays the highest peak across those outputs.

Choose reduced motion in Appearance to skip spatial transitions and sample the meters less often. The Windows reduced motion preference also applies.

## Master output

Choose the device under Master to send all personal playback channels to one output. This replaces individual and additional output assignments in the current profile. The microphone, stream destination, levels, effects and Windows default stay unchanged. Audio may pause briefly during the switch.

When several outputs are in use, Master shows the number of devices. Open its menu to see which channels use each one. Violet highlights mark separate or additional outputs. Select a device on a channel to set a new override.

## Channel device menu

Open the device menu on a channel or in the EQ panel. Selecting one output takes effect immediately. Follow master clears the override. To listen on several devices, choose Multiple outputs, select devices and press Apply. Escape discards pending selections. The microphone menu lists physical inputs and Off. Use the footer mute button to silence the microphone without changing its device. Switching devices may briefly interrupt audio.

## Channels and streaming

Click a channel name to edit EQ and processing. The format line below the hardware selector opens the virtual device settings. Each virtual endpoint keeps its own format across profiles. Start with 24-bit PCM at 48 kHz for a higher-resolution cable without rate conversion. The default is 16-bit at 48 kHz. DSP runs at 48 kHz float32. Some applications must reopen their device after a format change.

Enable Stream, click the broadcast icon for each channel to send, then add Fadewire Stream as a single audio input in OBS. Disable duplicate desktop and microphone capture. The top fader in each compact row controls the personal mix or mic to chat. The lower fader controls the audience feed. The chain links individual movements. Solo affects programs only. Use the Stream tab in Settings for the stream format, chat balance and optional local OBS URL. Keep the URL private.

## Soundboard

In Appearance settings, expand Soundboard to select Side panel, Library or Bottom. Open Sounds with the mixer running. Every layout starts with local playback selected. Combine Me, Chat and Stream to choose who hears the next clip. Me uses the main output. Chat uses Fadewire Mic. Stream uses Fadewire Stream and the active OBS link. Sending requires an enabled microphone with the relevant send and fader up. Use headphones to prevent acoustic pickup from speakers.

Shift-click or use Shift with a number key for a private preview without changing recipients. Listen to all plays the selection locally. Right-click a sound for one-off actions. Use Folders or the Library sidebar to create a folder. Drag a clip to a folder, or use its menu. Escape cancels a drag. Deleting a folder keeps its clips.

Use Add to import audio files, lists or UwUpad sounds. Each clip must be 60 seconds or less and at most 32 MiB. For a Soundpad list, choose an SPL, M3U or M3U8 file and then select the original files or their folder. Review matches before adding. To use the website button, select UwUpad from Add, then Choose in Windows. Assign the soundpad protocol to Fadewire. Confirm each download. The v0 API requires a personal UwUpad key, used once. Alternatively, select a file downloaded in the browser. Import never starts playback.

Deleting an imported clip removes the local copy in Fadewire and leaves the original file alone. Use Restore built-in sounds in the Soundboard section of Appearance settings to recover the shipped collection. Use the page selector or Page Up and Page Down to change pages. Number keys trigger visible pads, slash focuses search and Escape stops playback while the panel is open.

## App volume

In Appearance settings, expand App volume and select Tiles, Rows or On click. Scroll over an app in two-percentage-point steps and drag its name to move it. Use the percentage on a tile or the speaker button in a row to mute. In On click mode, open a tile for its slider and mute button. Escape dismisses the popover.

This controls the app's Windows sessions on the displayed virtual endpoint before the personal and audience faders. Apps outside the mix and unidentified sessions have no volume controls. The layout preference is independent of audio profiles.

## Profiles and preferences

The profile menu switches mixes. The pencil opens the editor. Copy a profile before experimenting. Delete requires confirmation. You can set an automatic profile for an active app. A muted microphone stays muted across switches.

Use Appearance settings for language, zoom, reduced motion, channel rows and palettes. The mixer follows the system language by default, using English when Russian is unavailable. Use Shortcuts to search commands, assign key combinations or configure MIDI. App controls login and updates.

## Recovery

If Windows rejects an audio format at startup with 0x88890008, Fadewire retries once using the same microphone or output and its Windows mix format. Leave the virtual channel formats unchanged. Health shows when this retry worked. If it fails, note the device name and error code.

Health shows the active output, routes, apps outside the mixer, process memory, CPU time and buffer counters. It also keeps a short in-memory event history. Copy report excludes endpoint names, application names, private URLs and event text. CPU measures the native process with 100% per core. Buffer depth excludes hardware and Windows latency.

If playback fails, confirm that Windows still lists the expected devices. Select Reconnect in Health. Only missing virtual ports are reattached. A configured backup takes over when available. The original output is preferred when reconnected. Fadewire does not choose another microphone if yours goes away. Use Stay stopped to cancel automatic recovery. When leaving Fadewire, select physical playback in Windows if you need audio after the mixer exits.


## Chrome and the stream path

Route Chrome to Fadewire Game for playback. Fadewire Stream is a recording input for OBS. Click the indicator beside Stream to see Game input, the personal post-fader signal, the audience send and the Stream capture signal. Turn on Game on stream only when you want the audience to hear that channel. No capture client means Windows has not requested Stream packets in the last 1.5 seconds.

The Windows icon marks the system default. Drag Chrome from Chat or Master to Game with audio running. Windows receives a direct assignment to Fadewire Game. Health shows the chosen channel and live outputs. A failed transfer attempts to restore the previous preference. Use the footer arrow or Ctrl+Z within 75 seconds to undo the last change.

Changing the format of an attached channel briefly disconnects that device. A progress indicator shows the intended format and elapsed time. Fadewire keeps the remaining mixer running and attempts to restore the previous format if verification fails. When Windows reports a conflicting format, Fadewire can verify packets on the new playback connection using a short silent stream. If the property is missing, it checks USB configuration and the active Windows endpoint. The Health report records the last format change under lastFormat. Check Health for differences between the USB and Windows endpoint formats.

When Discord has a live Chat session and a separate notification output, Fadewire favors Chat unless you selected another active route. Health lists simultaneous outputs. The last move line shows which stage failed. Before making another move, use Copy report to get the lastMove section. It contains port numbers, a shared-mode probe and signal flags. Port 0 is outside the mixer, 1 is Game, 2 is Chat, and 3 is Media.

An idle 24-bit channel can be confirmed by its Windows device format. If the property is missing, Fadewire checks USB configuration and the active endpoint. If Windows retains an older format after a manual selection of PCM24 or PCM32 or a return from either format to PCM16, the app may apply the supported shared-mode format to that virtual output only. The driver may reject specific combinations. Maximum rates shown are 96 kHz at 24/32 bits and 192 kHz at 8/16 bits. Fadewire may try another USB container with the same 24 significant bits and sample rate. The working layout is remembered locally. If neither format works during a live switch, the mixer attempts to restore the previous format. A pending app move completes before the format switch. Health reports the last check under playback24.

PCM32 requests 32 valid integer bits. A 24-bit signal in a 32-bit container and a floating-point stream are separate formats. If the driver rejects PCM32, the mixer attempts to restore the previous format.

Only combinations explicitly rejected by the driver are hidden, per channel, encoding and sample rate. Timeouts and COM errors leave the choices available. If every rate is rejected, the encoding disappears. Use Show hidden in the channel settings to reset the local list after a driver change. This does not disconnect the channel.

### Mic and Stream

The microphone channel changes the virtual Fadewire Mic recording endpoint used by Discord. The Stream tab in Settings controls the Fadewire Stream recording endpoint for OBS. Physical input settings and the optional 16-bit / 48 kHz WAV link are independent. If a client holds the old device after a change, select the recording device again.

In Health, open Channels and outputs. Compare the Microphone row for Fadewire Mic before and after a gap. Drops are frames, while short blocks and restarts are events. Late input callbacks and slow processing are separate counters. The microphone starts with 10 ms extra buffering for calls and streaming. After a drain each affected sustained source can increase its reserve in 10 ms steps, up to 30 ms above the baseline. This can add latency. The reserve returns to its starting value after a long pause. Late Fadewire Mic transfers count USB dispatches delayed by at least the duration of a transfer.

When enabled, the gate stays open for 180 ms after speech falls below its threshold. The noise reducer also holds its secondary gain through short speech detection gaps. Background noise may remain audible briefly after speech. Mute is immediate. Compare a local voice test and a call if word endings still disappear. See [Discord input sensitivity](https://support.discord.com/hc/en-us/articles/211376518-Voice-Input-Modes-101-Push-to-Talk-Voice-Activated).
