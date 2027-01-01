# Signed updates for Windows x64

The first client with update support is `0.8.0-alpha.14`. Older installations require one manual upgrade. The updater runs entirely in the desktop app. No server, personal access token or GitHub login is needed.

## Release selection

The stable release starts on the stable channel. Earlier builds recorded preview mode even when the user had never chosen it. On the first upgrade to 0.13.5, the app keeps the existing schedule and installation mode and defaults to stable. Users who want alphas can select **Stable and preview** under Updates on the App tab in Settings. This explicit choice is saved.

The Rust client requests the [100 most recent public releases](https://docs.github.com/en/rest/releases/releases#list-releases) from `daniilvohromeev/fadewire`. It ignores drafts, invalid tags, older versions and releases missing a finished installer or `update.json`. The stable channel excludes both GitHub prereleases and SemVer prerelease tags. The preview channel also receives stable releases. Switching channels never downgrades an installation. The app chooses the highest eligible SemVer, regardless of publication order.

Manual mode makes no background requests. Notification mode checks for a signed update. Automatic mode also downloads it and stages installation on explicit tray exit. A failed background check retries after an hour. Closing the window, closing to tray and changing audio profiles do not trigger installation. Choosing to install immediately exits the app and requests a restart. A pending silent update only replaces the application files. Driver changes require a manual installation.

## Trust model

The app generates URLs from the repository, target and validated version. It fetches over HTTPS and caps metadata, manifest and installer sizes. The JSON manifest carries the version, exact byte length, lowercase SHA-256 digest and hex Ed25519 signature. The signed message is ASCII with LF after every line, including the last.

```text
fadewire.windows.x86_64
<version>
<size>
<sha256>
```

The updater verifies the signature with [the pinned public key](../assets/update-key.hex), checks the downloaded bytes, then checks the staged file again under a Windows read lock before launching it. Files abandoned in the cache are never executed on startup. A missing or invalid signature cannot authorize an install. Ed25519 protects in-app updates. Windows publisher signing is a separate step. For a first installation, obtain the key from a trusted checkout.

## Preparing an update

1. Set the same SemVer including any prerelease suffix in `Cargo.toml`, `Cargo.lock` and `tauri.conf.json`. Update download links and release notes.
2. On the trusted build machine, build and optionally Authenticode-sign the binaries, then sign the final installer. Supply the path to the existing offline key through `FADEWIRE_SIGNING_KEY` or `-UpdateKey`. Keep it outside the checkout. OpenSSL 3 and Python 3 are required.
3. Verify with a clean copy of the public key. Publish the exact three files below under the matching `v<version>` tag. Upload to a draft first, then publish. Mark alphas and betas as prereleases. Never modify a published signed setup. Issue a new version instead.

```powershell
./scripts/windows-release.ps1 -UpdateKey $env:FADEWIRE_SIGNING_KEY
python -B scripts/verify_release.py target/dist
```

- `Fadewire-<version>-Setup-x64.exe`
- `update.json`
- `SHA256SUMS`

For an existing final build use `python scripts/sign_update.py target/dist --key PATH_TO_OFFLINE_KEY`. The signing tool rejects a key that does not match the pinned public key. A CI build without the private key is for manual testing. Never put the key in this repository or release assets. Back up the key offline. To rotate it, publish a transition build signed with the old key and containing the new public key. Losing the existing key requires a manual upgrade.

## Checks

```sh
cargo test --locked updates::tests
FADEWIRE_DIST=target/dist cargo test --locked updates::tests::packaged_installer -- --ignored
cargo test --locked updates::tests::check_current_release -- --ignored
cargo test --locked updates::tests::public_github_release -- --ignored
```

The last test requests a real signed release as a simulated older client and verifies the download without executing it. The release workflow tests the updater's NSIS mode in a disposable Windows runner. Native audio and physical USB device tests remain separate.

## Scheduled dependency releases

[Dependency updates and signed release](../.github/workflows/dependency-release.yml) runs on Monday at 03:17 UTC and can also be started in the Actions tab. Cargo resolves compatible versions within the manifest requirements, including transitively locked crates. Exact pins and the Rust toolchain remain in effect. The workflow runs Rust tests, Clippy, JavaScript checks, translations and simulated browser tests. If the lockfile changes, it increments the patch and alpha counter, builds the offline installer and verifies the actual installation on Windows before publishing.

The signing job has its own fresh runner and uses the `dependency-release` environment secret `FADEWIRE_UPDATE_KEY`. The environment only permits deployment from the main branch. The signing job receives the tested installer and lockfile, validates the candidate and runs the existing signing script. It does not execute the installer or compile dependencies. The release job receives the signature and public key, then pushes the tested files and matching tag atomically before creating the signed prerelease. It checks the files uploaded to the draft before publishing. The next run can resume an unpublished automated version after a failed upload.

An unchanged lockfile runs tests without producing a new version. If a check fails or main moves during the build, the candidate is not published. Review the failing workflow before running it again. Incompatible crate majors, the Rust compiler, action version pins and the bundled USB/IP driver are separate maintenance decisions.
