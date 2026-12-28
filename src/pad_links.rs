//! Soundpad web import. Launch arguments only queue an offer. The webview
//! asks before any request, and audio is decoded by the existing pad importer.
use percent_encoding::percent_decode_str;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::VecDeque, sync::Mutex, time::Duration};
use tauri::{State, Url, ipc::Response};

const PREFIX: &str = "soundpad://sound/url/";
const API: &str = "v0.uwupad.me";
const MAX_LINK: usize = 4096;
const MAX_FILE: u64 = 32 * 1024 * 1024;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Default)]
pub struct Inbox(Mutex<VecDeque<String>>);

impl Inbox {
    pub fn accept(&self, mut args: impl Iterator<Item = String>) -> bool {
        args.next(); // executable
        if args.next().as_deref() != Some("--soundpad") {
            return false;
        }
        let Some(link) = args.next() else {
            return false;
        };
        if args.next().is_some() || !has_prefix(&link) || link.len() > MAX_LINK {
            return false;
        }
        let mut queue = self.0.lock().unwrap();
        if queue.len() >= 12 || queue.contains(&link) {
            return false;
        }
        queue.push_back(link);
        true
    }
}
#[tauri::command]
pub fn take_pad_links(inbox: State<'_, Inbox>) -> Vec<String> {
    inbox.0.lock().unwrap().drain(..).collect()
}
#[tauri::command]
pub fn pad_link_settings() -> std::result::Result<(), String> {
    crate::open_audio_settings("ms-settings:defaultapps?registeredAppUser=Fadewire")
}

fn has_prefix(link: &str) -> bool {
    link.get(..PREFIX.len())
        .is_some_and(|s| s.eq_ignore_ascii_case(PREFIX))
}
fn decode(s: &str) -> Result<String> {
    percent_decode_str(s)
        .decode_utf8()
        .map(|x| x.into_owned())
        .map_err(|_| "link")
}
fn numeric(s: &str) -> bool {
    !s.is_empty() && s.len() <= 18 && s.bytes().all(|b| b.is_ascii_digit())
}
fn clean_name(value: &str) -> Option<String> {
    let s = value.trim();
    if s.is_empty()
        || s.starts_with('.')
        || s.len() > 512
        || s.contains(['/', '\\', ':', '"', '|', '*', '?', '<', '>'])
        || s.chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
    {
        None
    } else {
        Some(s.to_string())
    }
}
fn audio_name(value: &str) -> Option<String> {
    let name = clean_name(value)?;
    let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "wav"
            | "mp3"
            | "aac"
            | "m4a"
            | "flac"
            | "ogg"
            | "opus"
            | "weba"
            | "webm"
            | "oga"
            | "wma"
            | "aif"
            | "aiff"
    )
    .then_some(name)
}
fn disposition(header: &str) -> Option<String> {
    let mut simple = None;
    for field in header.split(';').skip(1) {
        let Some((key, value)) = field.trim().split_once('=') else {
            continue;
        };
        let value = value.trim().trim_matches('"');
        if key.eq_ignore_ascii_case("filename*") {
            if let Some((encoding, rest)) = value.split_once('\'')
                && encoding.eq_ignore_ascii_case("utf-8")
                && let Some((_, data)) = rest.split_once('\'')
                && let Ok(decoded) = decode(data)
                && let Some(name) = audio_name(&decoded)
            {
                return Some(name);
            }
        } else if key.eq_ignore_ascii_case("filename") {
            simple = audio_name(value);
        }
    }
    simple
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    host: String,
    name: String,
    key: String,
    requires_key: bool,
    #[serde(skip)]
    url: Url,
}

fn trusted_host(url: &Url) -> Result<&str> {
    let host = url.host_str().ok_or("link")?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !(host == "uwupad.me" || host.ends_with(".uwupad.me"))
    {
        return Err("link");
    }
    Ok(host)
}
fn parse(link: &str) -> Result<Offer> {
    let link = link.trim();
    if link.is_empty() || link.len() > MAX_LINK {
        return Err("link");
    }
    let inner = if has_prefix(link) {
        &link[PREFIX.len()..]
    } else {
        link
    };
    let address = if inner.starts_with("https%3A") || inner.starts_with("https%3a") {
        decode(inner)?
    } else {
        inner.to_owned()
    };
    if address.contains(['\\', '"']) || address.chars().any(char::is_control) {
        return Err("link");
    }
    let mut url = Url::parse(&address).map_err(|_| "link")?;
    let host = trusted_host(&url)?;
    let segments = url.path().trim_matches('/').split('/').collect::<Vec<_>>();
    // A copied public page is HTML. Resolve its numeric ID via the documented API.
    if let ["sound", id] = segments.as_slice()
        && numeric(id)
    {
        url = Url::parse(&format!("https://{API}/api/v1/download/{id}")).map_err(|_| "link")?;
    } else if host == API && !url.path().starts_with("/api/v1/download/") {
        return Err("link");
    }
    let host = trusted_host(&url)?.to_string();
    let pieces: Vec<_> = url.path().trim_matches('/').split('/').collect();
    let id = pieces
        .windows(2)
        .find(|p| p[0] == "download" && numeric(p[1]))
        .map(|p| p[1]);
    let requires_key = host == API;
    if requires_key && (id.is_none() || !(4..=5).contains(&pieces.len()) || url.query().is_some()) {
        return Err("link");
    }
    let file = decode(pieces.last().copied().unwrap_or_default())?;
    if !file.is_empty() && clean_name(&file).is_none() {
        return Err("link");
    }
    if id.is_none() && audio_name(&file).is_none() && !pieces.contains(&"download") {
        return Err("link");
    }
    let name = audio_name(&file).unwrap_or_else(|| format!("UwUpad {}", id.unwrap_or("")));
    let key = if let Some(id) = id {
        format!("uwupad:{id}")
    } else {
        format!(
            "uwupad:{}",
            hex::encode(Sha256::digest(url.as_str().as_bytes()))
        )
    };
    Ok(Offer {
        host,
        name,
        key,
        requires_key,
        url,
    })
}

#[tauri::command]
pub fn describe_pad_link(link: String) -> Result<Offer> {
    parse(&link)
}

fn allowed_key(offer: &Offer, key: &str) -> Result<()> {
    if offer.requires_key
        && (key.is_empty() || key.len() > 512 || !key.bytes().all(|c| c.is_ascii_graphic()))
    {
        return Err("key");
    }
    if !offer.requires_key && !key.is_empty() {
        return Err("link");
    }
    Ok(())
}

// The IPC payload is a UTF-8 filename prefixed with its little-endian u16
// byte length, followed by unmodified audio. No temporary file or URL is saved.
fn pack(name: &str, bytes: Vec<u8>) -> Result<Vec<u8>> {
    if bytes.is_empty() || bytes.len() as u64 > MAX_FILE {
        return Err("size");
    }
    let mut data = Vec::with_capacity(bytes.len() + name.len() + 2);
    data.extend_from_slice(&(name.len() as u16).to_le_bytes());
    data.extend_from_slice(name.as_bytes());
    data.extend(bytes);
    Ok(data)
}
fn download(offer: Offer, key: String) -> Result<Vec<u8>> {
    allowed_key(&offer, &key)?;
    let tls = ureq::tls::TlsConfig::builder()
        .provider(ureq::tls::TlsProvider::NativeTls)
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .build();
    let agent = ureq::Agent::config_builder()
        .tls_config(tls)
        .https_only(true)
        .max_redirects(0)
        .timeout_connect(Some(Duration::from_secs(8)))
        .timeout_global(Some(Duration::from_secs(25)))
        .user_agent(concat!("Fadewire/", env!("CARGO_PKG_VERSION")))
        .build()
        .new_agent();
    let mut url = offer.url;
    for hop in 0..=3 {
        let host = trusted_host(&url)?;
        let mut request = agent.get(url.as_str());
        // Never forward the key to a redirect, including same-origin ones.
        if offer.requires_key && hop == 0 && host == API {
            request = request.header("X-API-Key", key.as_str());
        }
        let mut response = request.call().map_err(|err| match err {
            ureq::Error::StatusCode(401 | 403) => "denied",
            ureq::Error::StatusCode(404 | 410) => "missing",
            _ => "network",
        })?;
        let headers = response.headers();
        let header = |s: &str| headers.get(s).and_then(|v| v.to_str().ok());
        if response.status().is_redirection() {
            url = url
                .join(header("location").ok_or("link")?)
                .map_err(|_| "link")?;
            continue;
        }
        if response.status() != 200 {
            return Err("network");
        }
        if header("content-length")
            .and_then(|v| v.parse::<u64>().ok())
            .is_some_and(|v| v > MAX_FILE)
        {
            return Err("size");
        }
        let mime = header("content-type")
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if !mime.starts_with("audio/")
            && !matches!(
                mime.as_str(),
                "" | "application/octet-stream" | "application/ogg" | "video/webm"
            )
        {
            return Err("format");
        }
        let filename = header("content-disposition")
            .and_then(disposition)
            .or_else(|| audio_name(&offer.name))
            .unwrap_or(offer.name);
        let bytes = response
            .body_mut()
            .with_config()
            .limit(MAX_FILE + 1)
            .read_to_vec()
            .map_err(|err| match err {
                ureq::Error::BodyExceedsLimit(_) => "size",
                _ => "network",
            })?;
        return pack(&filename, bytes);
    }
    Err("network")
}
#[tauri::command]
pub async fn fetch_pad_link(link: String, api_key: String) -> Result<Response> {
    let offer = parse(&link)?;
    tauri::async_runtime::spawn_blocking(move || download(offer, api_key))
        .await
        .map_err(|_| "network")?
        .map(Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    const URI: &str =
        "soundpad://sound/url/https://v0.uwupad.me/api/v1/download/198/%D0%94%D0%B0.ogg";
    #[test]
    fn exact_launch_command_and_bounded_queue() {
        let q = Inbox::default();
        let args = |s: &str| {
            ["Fadewire.exe", "--soundpad", s]
                .map(String::from)
                .into_iter()
        };
        assert!(!q.accept(args("https://uwupad.me/other")));
        assert!(!q.accept(args(URI).chain(["--autostart".into()])));
        assert!(q.accept(args(URI)));
        assert!(!q.accept(args(URI)));
        for i in 0..20 {
            q.accept(args(&format!("{URI}?{i}")));
        }
        assert_eq!(q.0.lock().unwrap().len(), 12);
    }
    #[test]
    fn uwupad_page_and_protocol_share_identity() {
        let offer = parse(URI).unwrap();
        assert_eq!(offer.name, "Да.ogg");
        assert_eq!(
            offer.key,
            parse("https://ru.uwupad.me/sound/198").unwrap().key
        );
        assert!(offer.requires_key);
        assert!(allowed_key(&offer, "").is_err());
        assert!(allowed_key(&offer, "test-key").is_ok());
        assert!(allowed_key(&offer, "bad\nkey").is_err());
        let public =
            parse("soundpad://sound/url/https%3A%2F%2Fuwupad.me%2Fdownload%2F198%2Ftest.wav")
                .unwrap();
        assert!(!public.requires_key);
        assert!(allowed_key(&public, "test-key").is_err());
        assert_eq!(public.key, offer.key);
        assert!(!serde_json::to_string(&offer).unwrap().contains("https:"));
    }
    #[test]
    fn untrusted_sources_are_rejected() {
        for value in [
            "file:///tmp/clip.wav",
            "http://uwupad.me/a.wav",
            "https://127.0.0.1/a.wav",
            "https://uwupad.me.example/a.wav",
            "https://uwupad.me@other.test/a.wav",
            "https://other@uwupad.me/a.wav",
            "https://uwupad.me:4000/a.wav",
            "https://v0.uwupad.me/api/v1/download/5/f.wav?x=3",
            "https://v0.uwupad.me/api/v1/sounds",
            "https://uwupad.me/download/1/%2e%2e%2fother.wav",
            "soundpad://sound/url/javascript:foo",
            "soundpad://play/42",
        ] {
            assert!(parse(value).is_err(), "{value}");
        }
    }
    #[test]
    fn name_and_ipc_framing() {
        let name =
            disposition("attachment; filename=a.wav; filename*=UTF-8''%D0%94%D0%B0.wav").unwrap();
        assert_eq!(&name, "Да.wav");
        assert!(disposition("attachment; filename=\"../bad.wav\"").is_none());
        let data = pack(&name, vec![4, 7]).unwrap();
        assert_eq!(
            usize::from(u16::from_le_bytes([data[0], data[1]])),
            name.len()
        );
        assert_eq!(&data[2 + name.len()..], &[4, 7]);
        assert!(pack("a.wav", vec![]).is_err());
    }
}
