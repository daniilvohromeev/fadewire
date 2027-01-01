# Soundboard preview for Windows 11

Available in the 0.14 alpha line. The [stable mixer](https://github.com/daniilvohromeev/fadewire/releases/tag/v0.13.5) keeps the earlier soundboard. [Инструкция на русском](START-RU.md#саундпад).

## Play a clip

1. Open **Sounds**. Each new session starts with **Me** selected.
2. Select **Chat**, **Stream**, or both if others should hear the next sound. Turn off **Me** to send without monitoring. At least one destination stays selected.
3. Click the sound or press its number. Use **Shift** with a click or number to hear it privately once. **Listen to all** also stays local. Use headphones to prevent acoustic pickup from speakers.

Use the page numbers in Side panel or the page selector in Bottom. Page Up and Page Down work while the panel is active. Library scrolls as a single list. The sound menu retains single-clip actions. The star, folders, recent clips, search, preview queue and volume controls remain available. Try a private preview before using a new clip in a call.

![Library with a single set of recipients](pads-library.png)

## Bring a Soundpad list

In **Sounds**, select **Soundpad list** from **Add**. Select a local SPL file, or an M3U or M3U8 list of local files. Soundpad documents the [location of its working list](https://www.leppsoft.com/soundpad/en/help/faq/backup-and-restore/). Use a copy when experimenting.

Select the original audio files or their folder. A playlist supplies references. It does not contain the recordings. Fadewire matches filenames, uses relative folder information for ambiguous matches and reports missing items. Review the counts and select **Add**. The first personal category becomes the clip folder. Nested categories are flattened. Soundpad hotkeys, tags and custom ordering rules are not imported.

The reader supports modern Soundlist XML and legacy SoundFile entries. The maximum list size is 4 MiB with up to 10,000 entries. The reader skips network and remote media paths. Original files remain untouched. WebView2 must decode the format. Each sound can be up to 60 seconds and 32 MiB. A matching list path, file size and modification time identify a repeat import. The stored fingerprint omits the original path.

![Local list with one missing file](pads-import.png)

## Use the UwUpad website button

1. Install the preview. In **Sounds**, select **UwUpad** from **Add**, then **Choose in Windows**. In Default apps, find Fadewire and assign the **soundpad** link type. The installer registers Fadewire as a choice. Windows controls the default.
2. On [UwUpad](https://uwupad.me/), choose a sound you are entitled to use and click **Add to Soundpad**. Allow the browser to open the chosen app.
3. Check the source and name in Fadewire. Select **Download and add**. No sound is sent or played during import. If the link is already in the library, the app skips the duplicate.

Only one app can be the default for this scheme at a time. If you also use Soundpad, keep it as the default and paste a link in Fadewire instead, or switch back using Windows settings. Fadewire accepts the [Soundpad web import protocol](https://www.leppsoft.com/soundpad/en/help/manual/tutorial/web/) for HTTPS downloads on uwupad.me and its subdomains. Links from other sites are outside this preview.

A pasted public sound page uses the [UwUpad v0 download API](https://github.com/UwUpad/v0-docs#4-download--play-audio). For v0 links, the API requires a personal key from the [UwUpad dashboard](https://v0.uwupad.me/dashboard). Fadewire uses the key only for the initial request to v0.uwupad.me. It is not saved or sent to redirects. If the service refuses access, choose a file already downloaded in your browser.

## Verification status

Automated tests cover command arguments, a running instance, confirmation and cancellation, local list parsing, duplicate imports, rejected API requests and no audio sends. The network and user clicks are simulated. The Windows installation test checks the registered handler and cleanup without changing the existing Soundpad association.

A complete live browser check still requires a Windows desktop. Test cold launch and a second link while open, with and without Soundpad installed, using a short recording you own. Cancel once, import once, then try the same link again. Check that the library grew by one clip and both Chat and Stream remained silent. Verify the selected default in Windows after uninstall.
