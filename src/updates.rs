//! Public GitHub Releases. Only an authenticated version and digest can reach
//! the installer. No URL, executable path or command line comes from the UI.
use ring::signature::{ED25519, UnparsedPublicKey};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{Manager, State};

const CURRENT: &str = env!("CARGO_PKG_VERSION");
const REPO: &str = "daniilvohromeev/fadewire";
const LIMIT: u64 = 128 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}
#[derive(Deserialize)]
struct Asset {
    name: String,
    state: String,
}
#[derive(Clone, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Manifest {
    version: String,
    size: u64,
    sha256: String,
    signature: String,
}
impl Manifest {
    fn message(&self) -> String {
        format!(
            "fadewire.windows.x86_64\n{}\n{}\n{}\n",
            self.version, self.size, self.sha256
        )
    }
    fn authenticate(&self, version: &Version, key: &[u8]) -> Result<()> {
        if self.version != version.to_string()
            || !(1..=LIMIT).contains(&self.size)
            || self.sha256.len() != 64
            || !self.sha256.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err("fw.err_metadata".into());
        }
        let error = "fw.err_signature";
        let signature = hex::decode(&self.signature).map_err(|_| error)?;
        UnparsedPublicKey::new(&ED25519, key)
            .verify(self.message().as_bytes(), &signature)
            .map_err(|_| error.to_owned())
    }
    fn verify_bytes(&self, bytes: &[u8]) -> Result<()> {
        if self.size != bytes.len() as u64 || self.sha256 != hex::encode(Sha256::digest(bytes)) {
            return Err("fw.err_setup".into());
        }
        Ok(())
    }
}
fn public_key() -> Result<Vec<u8>> {
    hex::decode(include_str!("../assets/update-key.hex").trim()).map_err(|_| "fw.err_key".into())
}
fn filename(version: &Version) -> String {
    format!("Fadewire-{version}-Setup-x64.exe")
}
fn asset_url(version: &Version, name: &str) -> String {
    format!("https://github.com/{REPO}/releases/download/v{version}/{name}")
}
fn select(releases: &[Release], current: &Version, previews: bool) -> Option<Version> {
    releases
        .iter()
        .filter_map(|r| {
            let v = Version::parse(r.tag_name.strip_prefix('v')?).ok()?;
            if r.draft
                || (!previews && (r.prerelease || !v.pre.is_empty()))
                || !v.build.is_empty()
                || !v.cmp_precedence(current).is_gt()
            {
                return None;
            }
            let present = |name: &str| {
                r.assets
                    .iter()
                    .any(|a| a.name == name && a.state == "uploaded")
            };
            (present("update.json") && present(&filename(&v))).then_some(v)
        })
        .max()
}
fn fetch(url: &str, max: u64) -> Result<Vec<u8>> {
    let tls = ureq::tls::TlsConfig::builder()
        .provider(ureq::tls::TlsProvider::NativeTls)
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .build();
    let agent = ureq::Agent::config_builder()
        .tls_config(tls)
        .https_only(true)
        .max_redirects(4)
        .user_agent(concat!("Fadewire/", env!("CARGO_PKG_VERSION")))
        .timeout_connect(Some(Duration::from_secs(12)))
        .timeout_global(Some(Duration::from_secs(if max > 8_000_000 {
            240
        } else {
            30
        })))
        .build()
        .new_agent();
    let mut response = agent.get(url).call().map_err(|e| match e {
        ureq::Error::StatusCode(code) => format!("fw.err_githubHttp|{code}"),
        _ => "fw.err_network".to_owned(),
    })?;
    if response.status() != 200 {
        return Err("fw.err_response".into());
    }
    response
        .body_mut()
        .with_config()
        .limit(max + 1)
        .read_to_vec()
        .map_err(|_| "fw.err_readGithub".to_owned())
        .and_then(|b| {
            if b.len() as u64 <= max {
                Ok(b)
            } else {
                Err("fw.err_tooLarge".into())
            }
        })
}
fn discover(current: &Version, previews: bool) -> Result<Option<Manifest>> {
    // /latest excludes GitHub prereleases. Sort version numbers instead of trusting publication order.
    let bytes = fetch(
        &format!("https://api.github.com/repos/{REPO}/releases?per_page=100"),
        6 * 1024 * 1024,
    )?;
    let releases: Vec<Release> = serde_json::from_slice(&bytes).map_err(|_| "fw.err_versions")?;
    let Some(v) = select(&releases, current, previews) else {
        return Ok(None);
    };
    let bytes = fetch(&asset_url(&v, "update.json"), 4096)?;
    let m: Manifest = serde_json::from_slice(&bytes).map_err(|_| "fw.err_manifest")?;
    m.authenticate(&v, &public_key()?)?;
    Ok(Some(m))
}
fn download(manifest: &Manifest) -> Result<Vec<u8>> {
    let v = Version::parse(&manifest.version).map_err(|_| "fw.err_version")?;
    manifest.authenticate(&v, &public_key()?)?;
    let bytes = fetch(&asset_url(&v, &filename(&v)), manifest.size)?;
    manifest.verify_bytes(&bytes)?;
    Ok(bytes)
}

#[derive(Clone)]
struct Staged {
    manifest: Manifest,
    path: PathBuf,
}
impl Staged {
    fn verify(&self) -> Result<File> {
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            // Keep the verified file locked against writes/deletions until CreateProcess returns.
            options.share_mode(1);
        }
        let mut file = options.open(&self.path).map_err(|_| "fw.err_file")?;
        let mut bytes = Vec::new();
        (&mut file)
            .take(self.manifest.size + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "fw.err_verify")?;
        self.manifest.verify_bytes(&bytes)?;
        Ok(file)
    }
    fn write(dir: &Path, manifest: Manifest, bytes: &[u8]) -> Result<Self> {
        let error = |e: std::io::Error| format!("fw.err_saveUpdate|{e}");
        fs::create_dir_all(dir).map_err(error)?;
        let name = getrandom::u64().map_err(|_| "fw.err_temp")?;
        let path = dir.join(format!("Fadewire-{name:016x}.exe"));
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&path)
            .map_err(error)?;
        let result = file.write_all(bytes).and_then(|_| file.sync_all());
        drop(file);
        if let Err(e) = result {
            let _ = fs::remove_file(path);
            return Err(error(e));
        }
        Ok(Self { manifest, path })
    }
    fn install(&self, restart: bool) -> Result<()> {
        let _verified = self.verify()?;
        #[cfg(windows)]
        {
            let mut cmd = std::process::Command::new(&self.path);
            cmd.arg("/S")
                .arg("/FWUPDATE")
                .arg(format!("/WAITPID={}", std::process::id()));
            if restart {
                cmd.arg("/FWRESTART");
            }
            cmd.spawn().map_err(|e| format!("fw.err_openSetup|{e}"))?;
            Ok(())
        }
        #[cfg(not(windows))]
        {
            let _ = restart;
            Err("fw.err_installPlatform".into())
        }
    }
}
#[derive(Default)]
struct Inner {
    previews: bool,
    automatic: bool,
    revision: u64,
    available: Option<Manifest>,
    ready: Option<Staged>,
    installing: bool,
}
#[derive(Default)]
pub struct Updater(Mutex<Inner>);
impl Updater {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Inner>> {
        self.0.lock().map_err(|_| "fw.err_updates".into())
    }
}
#[derive(Serialize)]
pub struct Status {
    current: &'static str,
    version: Option<String>,
    ready: bool,
}
impl Inner {
    fn status(&self) -> Status {
        Status {
            current: CURRENT,
            version: self.available.as_ref().map(|m| m.version.clone()),
            ready: self.ready.is_some(),
        }
    }
    fn clear(&mut self) {
        if let Some(staged) = self.ready.take() {
            let _ = fs::remove_file(staged.path);
        }
        self.available = None;
    }
    fn configure(&mut self, previews: bool, automatic: bool) {
        self.revision = self.revision.wrapping_add(1);
        if previews != self.previews {
            self.clear();
        }
        self.previews = previews;
        self.automatic = automatic;
    }
}
fn cache(app: &tauri::AppHandle) -> Result<PathBuf> {
    app.path()
        .app_cache_dir()
        .map(|d| d.join("updates"))
        .map_err(|e| e.to_string())
}
pub fn cleanup(app: &tauri::AppHandle) {
    // Leftover setup files from a previous run are never trusted or executed.
    if let Ok(dir) = cache(app)
        && let Ok(files) = dir.read_dir()
    {
        for entry in files.flatten() {
            let name = entry.file_name();
            if name
                .to_str()
                .and_then(|s| s.strip_prefix("Fadewire-"))
                .and_then(|s| s.strip_suffix(".exe"))
                .is_some_and(|s| s.len() == 16 && s.bytes().all(|c| c.is_ascii_hexdigit()))
            {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}
#[tauri::command]
pub fn update_policy(state: State<'_, Updater>, previews: bool, automatic: bool) -> Result<Status> {
    let mut inner = state.lock()?;
    inner.configure(previews, automatic);
    Ok(inner.status())
}
#[tauri::command]
pub async fn check_update(state: State<'_, Updater>) -> Result<Status> {
    let (revision, previews) = {
        let s = state.lock()?;
        (s.revision, s.previews)
    };
    let m = tauri::async_runtime::spawn_blocking(move || {
        discover(&Version::parse(CURRENT).expect("Cargo version"), previews)
    })
    .await
    .map_err(|e| e.to_string())??;
    let mut s = state.lock()?;
    if s.revision != revision {
        return Err("fw.err_policyChanged".into());
    }
    if m.as_ref().map(|m| &m.sha256) != s.available.as_ref().map(|m| &m.sha256) {
        s.clear();
    }
    s.available = m;
    Ok(s.status())
}
#[tauri::command]
pub async fn download_update(app: tauri::AppHandle, state: State<'_, Updater>) -> Result<Status> {
    let (rev, manifest) = {
        let s = state.lock()?;
        if s.ready.is_some() {
            return Ok(s.status());
        }
        (s.revision, s.available.clone().ok_or("fw.err_check")?)
    };
    let dir = cache(&app)?;
    let staged = tauri::async_runtime::spawn_blocking(move || {
        let bytes = download(&manifest)?;
        Staged::write(&dir, manifest, &bytes)
    })
    .await
    .map_err(|e| e.to_string())??;
    let mut s = state.lock()?;
    if s.revision != rev
        || s.ready.is_some()
        || s.available
            .as_ref()
            .is_none_or(|m| m.sha256 != staged.manifest.sha256)
    {
        let _ = fs::remove_file(staged.path);
        return Ok(s.status());
    }
    s.ready = Some(staged);
    Ok(s.status())
}
fn install(app: &tauri::AppHandle, restart: bool) -> Result<()> {
    let state = app.state::<Updater>();
    let staged = {
        let mut s = state.lock()?;
        if s.installing {
            return Err("fw.err_updateBusy".into());
        }
        if !restart && !s.automatic {
            return Ok(());
        }
        let Some(staged) = s.ready.clone() else {
            return if restart {
                Err("fw.err_download".into())
            } else {
                Ok(())
            };
        };
        s.installing = true;
        staged
    };
    if let Err(e) = staged.install(restart) {
        let mut s = state.lock()?;
        s.installing = false;
        s.clear();
        return Err(e);
    }
    Ok(())
}
#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> Result<()> {
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || install(&worker, true))
        .await
        .map_err(|e| e.to_string())??;
    app.exit(0);
    Ok(())
}
pub fn exit(app: tauri::AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = install(&app, false) {
            eprintln!("Fadewire: {e}");
        }
        app.exit(0);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    fn release(s: &str, preview: bool) -> Release {
        let version = Version::parse(s).unwrap();
        Release {
            tag_name: format!("v{s}"),
            draft: false,
            prerelease: preview,
            assets: vec![
                Asset {
                    name: filename(&version),
                    state: "uploaded".into(),
                },
                Asset {
                    name: "update.json".into(),
                    state: "uploaded".into(),
                },
            ],
        }
    }
    #[test]
    fn release_channels_order_semver_and_ignore_unsigned_or_incomplete_uploads() {
        let mut draft = release("5.0.0", false);
        draft.draft = true;
        let mut missing = release("4.0.0", false);
        missing.assets.pop();
        let mut partial = release("3.0.0", false);
        partial.assets[0].state = "starter".into();
        let mut invalid = release("2.0.0", false);
        invalid.tag_name = "v../bad".into();
        let candidates = [
            draft,
            partial,
            missing,
            invalid,
            release("1.1.0-alpha.12", true),
            release("1.1.0-alpha.9", false),
            release("1.0.0", false),
        ];
        let old = Version::parse("1.0.0-beta.1").unwrap();
        assert_eq!(
            select(&candidates, &old, true).unwrap().to_string(),
            "1.1.0-alpha.12"
        );
        assert_eq!(
            select(&candidates, &old, false).unwrap().to_string(),
            "1.0.0"
        );
        assert!(
            select(
                &candidates,
                &Version::parse("1.1.0-alpha.12").unwrap(),
                true
            )
            .is_none()
        );
        assert!(select(&candidates, &Version::parse("2.0.0").unwrap(), true).is_none());
        assert!(select(&candidates, &Version::parse("1.0.0").unwrap(), false).is_none());
    }
    fn fixture() -> (Manifest, Vec<u8>, Vec<u8>) {
        let key = Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let bytes = b"test installer".to_vec();
        let mut manifest = Manifest {
            version: "1.0.0".into(),
            size: bytes.len() as u64,
            sha256: hex::encode(Sha256::digest(&bytes)),
            signature: String::new(),
        };
        manifest.signature = hex::encode(key.sign(manifest.message().as_bytes()).as_ref());
        (manifest, bytes, key.public_key().as_ref().to_vec())
    }
    #[test]
    fn verify_version_signature_and_content_independently() {
        let (m, data, pubkey) = fixture();
        let expected = Version::new(1, 0, 0);
        m.authenticate(&expected, &pubkey).unwrap();
        m.verify_bytes(&data).unwrap();
        assert!(m.verify_bytes(b"test installeX").is_err());
        assert!(m.verify_bytes(&data[..3]).is_err());
        assert!(m.authenticate(&expected, &public_key().unwrap()).is_err());
        assert!(m.authenticate(&Version::new(2, 0, 0), &pubkey).is_err());
        let mut fake = m.clone();
        fake.version = "2.0.0".into();
        assert!(fake.authenticate(&Version::new(2, 0, 0), &pubkey).is_err());
        let mut fake = m.clone();
        fake.size = LIMIT + 1;
        assert!(fake.authenticate(&expected, &pubkey).is_err());
        let mut fake = m.clone();
        fake.sha256 = "0".repeat(64);
        assert!(fake.authenticate(&expected, &pubkey).is_err());
    }
    #[test]
    fn staged_bytes_rechecked_and_channel_change_disarms() {
        let (m, data, _) = fixture();
        let dir = std::env::temp_dir().join(format!("fw-test-{}", getrandom::u64().unwrap()));
        let staged = Staged::write(&dir, m.clone(), &data).unwrap();
        drop(staged.verify().unwrap());
        fs::write(&staged.path, b"invalid").unwrap();
        assert!(staged.verify().is_err());
        let mut state = Inner {
            previews: true,
            automatic: true,
            available: Some(m),
            ready: Some(staged.clone()),
            ..Default::default()
        };
        state.configure(true, false);
        assert!(!state.automatic && state.ready.is_some());
        state.configure(false, false);
        assert!(state.available.is_none() && state.ready.is_none() && !staged.path.exists());
        fs::remove_dir(dir).unwrap();
    }
    #[test]
    fn stable_promotion_and_next_alpha_are_distinct() {
        let releases = [release("0.13.5", false), release("0.14.0-alpha.51", true)];
        let old = Version::parse("0.13.5-alpha.50").unwrap();
        let stable = Version::parse("0.13.5").unwrap();
        assert_eq!(select(&releases, &old, false), Some(stable.clone()));
        assert!(select(&releases, &stable, false).is_none());
        assert_eq!(
            select(&releases, &stable, true).unwrap().to_string(),
            "0.14.0-alpha.51"
        );
    }
    #[test]
    #[ignore = "explicit verification of the signed distribution directory"]
    fn packaged_installer() {
        let dir = PathBuf::from(std::env::var_os("FADEWIRE_DIST").unwrap());
        let manifest: Manifest =
            serde_json::from_slice(&fs::read(dir.join("update.json")).unwrap()).unwrap();
        let v = Version::parse(CURRENT).unwrap();
        manifest.authenticate(&v, &public_key().unwrap()).unwrap();
        let staged = Staged {
            manifest,
            path: dir.join(filename(&v)),
        };
        drop(staged.verify().unwrap());
    }
    #[test]
    #[ignore = "network smoke test, no execution of downloaded content"]
    fn public_github_release() {
        let prev = Version::parse("0.7.1-alpha.13").unwrap();
        let m = discover(&prev, true).unwrap().expect("signed release");
        let bytes = download(&m).unwrap();
        assert!(bytes.starts_with(b"MZ"));
        eprintln!(
            "Verified GitHub Windows setup {} ({} bytes)",
            m.version,
            bytes.len()
        );
    }
    #[test]
    #[ignore = "explicit network check from the current client"]
    fn check_current_release() {
        let m = discover(&Version::parse(CURRENT).unwrap(), true).unwrap();
        if let Some(m) = m {
            assert!(Version::parse(&m.version).unwrap() > Version::parse(CURRENT).unwrap());
        }
    }
}
