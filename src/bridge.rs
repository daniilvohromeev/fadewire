//! Optional OBS Media Source. Serve a live PCM WAV only on loopback with an
//! unguessable URL, outside the audio callbacks. Publish the actual bound port.
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        Arc, OnceLock,
        atomic::{AtomicBool, AtomicU16, Ordering::Relaxed},
    },
    thread,
    time::{Duration, Instant},
};

pub const ENDPOINT: &str = "OBS · Fadewire";
static KEY: OnceLock<String> = OnceLock::new();
// Keep the same URL on a normal restart of the graph. The OS chooses a
// new port if a previous port is occupied or excluded on this Windows host.
static PORT: AtomicU16 = AtomicU16::new(0);
fn bind(port: u16) -> std::io::Result<TcpListener> {
    match TcpListener::bind(("127.0.0.1", port)) {
        Err(e)
            if port != 0
                && matches!(
                    e.kind(),
                    std::io::ErrorKind::AddrInUse | std::io::ErrorKind::PermissionDenied
                ) =>
        {
            TcpListener::bind(("127.0.0.1", 0))
        }
        result => result,
    }
}

pub fn url() -> String {
    let port = PORT.load(Relaxed);
    if port == 0 {
        return String::new();
    }
    let key = KEY.get_or_init(|| {
        format!(
            "{:016x}{:016x}",
            getrandom::u64().expect("OS randomness"),
            getrandom::u64().expect("OS randomness")
        )
    });
    format!("http://127.0.0.1:{port}/{key}.wav")
}
pub fn wav(channels: u16, size: u32) -> Vec<u8> {
    let mut h = b"RIFF".to_vec();
    h.extend(size.saturating_add(36).to_le_bytes());
    h.extend(b"WAVEfmt ");
    h.extend(16u32.to_le_bytes());
    h.extend(1u16.to_le_bytes());
    h.extend(channels.to_le_bytes());
    h.extend(48000u32.to_le_bytes());
    h.extend((96000 * channels as u32).to_le_bytes());
    h.extend((channels * 2).to_le_bytes());
    h.extend(16u16.to_le_bytes());
    h.extend(b"data");
    h.extend(size.to_le_bytes());
    h
}
pub fn pcm(v: f32) -> i16 {
    (v.clamp(-1., 1.) * 32767.).round() as i16
}
pub struct Task {
    quit: Arc<AtomicBool>,
    handle: Option<thread::JoinHandle<()>>,
}
impl Task {
    pub fn spawn(run: impl FnOnce(Arc<AtomicBool>) + Send + 'static) -> Self {
        let quit = Arc::new(AtomicBool::new(false));
        let flag = quit.clone();
        let handle = thread::spawn(move || run(flag));
        Self {
            quit,
            handle: Some(handle),
        }
    }
}
impl Drop for Task {
    fn drop(&mut self) {
        self.quit.store(true, Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

fn accept(mut s: TcpStream, path: &str) -> std::io::Result<Option<TcpStream>> {
    // Some hosts inherit the listener mode on accepted connections. A request
    // header may arrive in several TCP packets, so use bounded blocking reads.
    s.set_nonblocking(false)?;
    s.set_nodelay(true)?;
    s.set_read_timeout(Some(Duration::from_millis(100)))?;
    s.set_write_timeout(Some(Duration::from_millis(30)))?;
    let mut buf = [0u8; 4096];
    let mut len = 0;
    while len < buf.len() {
        let n = s.read(&mut buf[len..])?;
        if n == 0 {
            break;
        }
        len += n;
        if buf[..len].windows(4).any(|x| x == b"\r\n\r\n") {
            break;
        }
    }
    let req = String::from_utf8_lossy(&buf[..len]);
    if !req.starts_with(&format!("GET {path} HTTP/1.")) {
        s.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")?;
        return Ok(None);
    }
    s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nCache-Control: no-store\r\nAccept-Ranges: none\r\nConnection: close\r\n\r\n")?;
    s.write_all(&wav(2, u32::MAX))?;
    Ok(Some(s))
}
pub fn listen(mut render: impl FnMut(&mut [f32]) + Send + 'static) -> Result<Task, String> {
    let listener = bind(PORT.load(Relaxed)).map_err(|e| format!("OBS — {e}"))?;
    PORT.store(
        listener.local_addr().map_err(|e| e.to_string())?.port(),
        Relaxed,
    );
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let path = format!("/{}", url().rsplit('/').next().unwrap());
    Ok(Task::spawn(move |quit| {
        let mut frames = [0f32; 960];
        let mut bytes = [0u8; 1920];
        let mut client = None::<TcpStream>;
        let mut next = Instant::now();
        while !quit.load(Relaxed) {
            if client.is_none()
                && let Ok((s, _)) = listener.accept()
            {
                client = accept(s, &path).ok().flatten();
            }
            render(&mut frames);
            if let Some(s) = client.as_mut() {
                for (p, v) in bytes.chunks_exact_mut(2).zip(frames) {
                    p.copy_from_slice(&pcm(v).to_le_bytes());
                }
                if s.write_all(&bytes).is_err() {
                    client = None;
                }
            }
            next += Duration::from_millis(10);
            thread::sleep(next.saturating_duration_since(Instant::now()));
            if next.elapsed() > Duration::from_millis(30) {
                next = Instant::now();
            }
        }
    }))
}
use std::sync::atomic::{AtomicI16, AtomicUsize};
const LENGTH: usize = 48000 * 5;
/// Allocated once. Only writes during explicit 5 s mic tests. No disk recording.
pub struct TestClip {
    data: Vec<AtomicI16>,
    cursor: AtomicUsize,
}
impl Default for TestClip {
    fn default() -> Self {
        Self {
            data: (0..LENGTH).map(|_| AtomicI16::new(0)).collect(),
            cursor: AtomicUsize::new(LENGTH + 1),
        }
    }
}
impl TestClip {
    pub fn begin(&self) {
        self.cursor.store(0, std::sync::atomic::Ordering::Release);
    }
    pub fn push(&self, x: f32) {
        let n = self.cursor.load(Relaxed);
        if n < LENGTH {
            self.data[n].store(pcm(x), Relaxed);
            self.cursor
                .store(n + 1, std::sync::atomic::Ordering::Release);
        }
    }
    pub fn take(&self) -> Option<Vec<u8>> {
        if self
            .cursor
            .compare_exchange(
                LENGTH,
                LENGTH + 1,
                std::sync::atomic::Ordering::AcqRel,
                Relaxed,
            )
            .is_err()
        {
            return None;
        }
        let mut wav = wav(1, LENGTH as u32 * 2);
        for x in &self.data {
            wav.extend(x.swap(0, Relaxed).to_le_bytes());
        }
        Some(wav)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn five_second_test_is_explicit_and_read_once() {
        let clip = TestClip::default();
        clip.push(1.);
        assert!(clip.take().is_none());
        clip.begin();
        for _ in 0..LENGTH {
            clip.push(0.5);
        }
        let wav = clip.take().unwrap();
        assert_eq!(wav.len(), 44 + LENGTH * 2);
        assert_eq!(&wav[44..46], &pcm(0.5).to_le_bytes());
        assert!(clip.take().is_none());
    }
    #[test]
    fn header_and_levels() {
        let h = wav(1, 96000);
        assert_eq!(h.len(), 44);
        assert_eq!(&h[40..], &96000u32.to_le_bytes());
        assert_eq!(pcm(3.), 32767);
    }
    #[test]
    fn occupied_port_gets_a_different_loopback_listener() {
        let held = bind(0).unwrap();
        let other = bind(held.local_addr().unwrap().port()).unwrap();
        assert_ne!(
            other.local_addr().unwrap().port(),
            held.local_addr().unwrap().port()
        );
        assert!(other.local_addr().unwrap().ip().is_loopback());
    }
    #[test]
    fn live_bridge_serves_interleaved_pcm() {
        let guard = listen(|samples| {
            for pair in samples.chunks_exact_mut(2) {
                pair.copy_from_slice(&[0.25, -0.5]);
            }
        })
        .unwrap();
        let address = url();
        let socket = address
            .strip_prefix("http://")
            .unwrap()
            .split('/')
            .next()
            .unwrap();
        let mut client = TcpStream::connect(socket).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        write!(
            client,
            "GET /{} HTTP/1.1\r\nHost: localhost\r\n\r\n",
            url().rsplit('/').next().unwrap()
        )
        .unwrap();
        let mut block = [0u8; 1024];
        client.read_exact(&mut block).unwrap();
        let index = block.windows(4).position(|v| v == b"data").unwrap() + 8;
        assert_eq!(&block[index..index + 2], &pcm(0.25).to_le_bytes());
        assert_eq!(&block[index + 2..index + 4], &pcm(-0.5).to_le_bytes());
        drop(guard);
    }
    #[test]
    fn only_authorized_client_reads_wav() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        for path in ["/wrong", "/right"] {
            let mut c = TcpStream::connect(l.local_addr().unwrap()).unwrap();
            write!(c, "GET {path} HTTP/1.1\r\n\r\n").unwrap();
            let ok = accept(l.accept().unwrap().0, "/right").unwrap().is_some();
            let mut bytes = vec![];
            c.read_to_end(&mut bytes).unwrap();
            assert_eq!(ok, path == "/right");
            assert_eq!(bytes.windows(4).any(|w| w == b"RIFF"), ok);
        }
    }
}
