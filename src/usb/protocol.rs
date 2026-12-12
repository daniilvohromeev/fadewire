//! USB/IP 1.1.1 subset for local, full-speed audio only.
//! Wire layout and timing reference: Virtual Cables, BSD-2-Clause.
use super::{
    PID_BASE, Port, VID, capture,
    device::{Device, PACKET},
};
use std::{
    collections::VecDeque,
    io::{self, Read, Write},
    net::{Shutdown, TcpStream},
    sync::{
        Arc,
        atomic::Ordering::{Acquire, Release},
        mpsc,
    },
    time::{Duration, Instant},
};
fn bad() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "Invalid USB audio request")
}
fn word(buf: &[u8], i: usize) -> u32 {
    u32::from_be_bytes(buf[i..i + 4].try_into().unwrap())
}
fn put(buf: &mut [u8], i: usize, x: u32) {
    buf[i..i + 4].copy_from_slice(&x.to_be_bytes())
}
fn request(s: &mut TcpStream, token: &str, slot: u32) -> io::Result<()> {
    let mut header = [0; 40];
    s.read_exact(&mut header)?;
    if word(&header, 0) != 0x01118003
        || word(&header, 4) != 0
        || header[8..].split(|b| *b == 0).next() != Some(token.as_bytes())
    {
        return Err(bad());
    }
    let mut reply = [0u8; 320];
    put(&mut reply, 0, 0x01110003);
    let path = format!("/sys/devices/fadewire/{slot}");
    reply[8..8 + path.len()].copy_from_slice(path.as_bytes());
    reply[264..264 + token.len()].copy_from_slice(token.as_bytes());
    put(&mut reply, 296, 1);
    put(&mut reply, 300, slot);
    put(&mut reply, 304, 2);
    reply[308..310].copy_from_slice(&VID.to_be_bytes());
    reply[310..312].copy_from_slice(&(PID_BASE + slot as u16).to_be_bytes());
    reply[312..314].copy_from_slice(&0x0100u16.to_be_bytes());
    reply[317..].copy_from_slice(&[1, 1, 2]);
    s.write_all(&reply)
}
// One scratch area per endpoint. No PCM allocation on the deadline path.
struct Scratch {
    samples: Vec<f32>,
    bytes: Vec<u8>,
}
const MAX_PACKETS: usize = 256;
impl Scratch {
    fn new() -> Self {
        Self {
            samples: vec![0.; MAX_PACKETS * PACKET / 2],
            bytes: vec![0; MAX_PACKETS * PACKET],
        }
    }
}
struct Urb {
    header: [u8; 48],
    bytes: Vec<u8>,
    packets: Vec<u8>,
    due: Instant,
}
impl Urb {
    fn read(r: &mut impl Read) -> io::Result<Self> {
        let mut h = [0; 48];
        r.read_exact(&mut h)?;
        if !matches!(word(&h, 0), 1 | 2) {
            return Err(bad());
        }
        let mut u = Self {
            header: h,
            bytes: vec![],
            packets: vec![],
            due: Instant::now(),
        };
        if word(&h, 0) == 2 {
            return Ok(u);
        }
        let n = match word(&h, 32) {
            u32::MAX => 0,
            n => n as usize,
        };
        let size = word(&h, 24) as usize;
        if n > MAX_PACKETS || size > 65536 || word(&h, 12) > 1 || word(&h, 16) > 1 {
            return Err(bad());
        }
        if word(&h, 12) == 0 {
            u.bytes.resize(size, 0);
            r.read_exact(&mut u.bytes)?;
        }
        u.packets.resize(n * 16, 0);
        r.read_exact(&mut u.packets)?;
        Ok(u)
    }
    fn seq(&self) -> u32 {
        word(&self.header, 4)
    }
    fn reply(&self, w: &mut impl Write, status: i32, len: usize, payload: &[u8]) -> io::Result<()> {
        let mut response = [0u8; 48];
        put(&mut response, 0, word(&self.header, 0) + 2);
        put(&mut response, 4, self.seq());
        put(&mut response, 20, status as u32);
        if word(&self.header, 0) == 1 {
            put(&mut response, 24, len as u32);
            if self.packets.is_empty() {
                put(&mut response, 32, u32::MAX);
            } else {
                put(&mut response, 28, word(&self.header, 28));
                put(&mut response, 32, (self.packets.len() / 16) as u32);
            }
        }
        w.write_all(&response)?;
        w.write_all(payload)?;
        w.write_all(&self.packets)?;
        w.flush()
    }
    fn complete(
        mut self,
        w: &mut impl Write,
        dev: &Device,
        port: &Port,
        scratch: &mut Scratch,
    ) -> io::Result<()> {
        let incoming = capture(port.slot);
        if (word(&self.header, 12) == 1) != incoming || self.packets.is_empty() {
            return self.reply(w, -32, 0, &[]);
        }
        let limit = word(&self.header, 24) as usize;
        let mut total = 0usize;
        for packet in self.packets.chunks_exact_mut(16) {
            let offset = word(packet, 0) as usize;
            let len = word(packet, 4) as usize;
            if len > PACKET || offset + len > limit || !len.is_multiple_of(4) {
                return Err(bad());
            }
            total += len;
            put(packet, 8, len as u32);
            put(packet, 12, 0);
        }
        if total > limit {
            return Err(bad());
        }
        let samples = &mut scratch.samples[..total / 2];
        if incoming {
            samples.fill(0.);
        }
        let gain = dev.gain();
        if dev.active {
            if !incoming {
                let mut dst = samples.iter_mut();
                for packet in self.packets.chunks_exact(16) {
                    let offset = word(packet, 0) as usize;
                    for chunk in
                        self.bytes[offset..offset + word(packet, 4) as usize].chunks_exact(2)
                    {
                        *dst.next().ok_or_else(bad)? =
                            i16::from_le_bytes([chunk[0], chunk[1]]) as f32 * gain / 32768.;
                    }
                }
            }
            port.process(samples);
        }
        if incoming {
            let out = &mut scratch.bytes[..total];
            for (dst, s) in out.chunks_exact_mut(2).zip(samples.iter()) {
                dst.copy_from_slice(&crate::bridge::pcm(*s * gain).to_le_bytes());
            }
            self.reply(w, 0, total, out)
        } else {
            self.reply(w, 0, total, &[])
        }
    }
}
pub(super) fn serve(mut stream: TcpStream, token: &str, port: Arc<Port>) -> io::Result<()> {
    stream.set_nonblocking(false)?;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    stream.set_write_timeout(Some(Duration::from_secs(2)))?;
    request(&mut stream, token, port.slot)?;
    stream.set_read_timeout(None)?;
    let shutdown = stream.try_clone()?;
    {
        let mut socket = port.socket.lock().map_err(|_| bad())?;
        if port.closed.load(Acquire) {
            return Err(bad());
        }
        *socket = Some(stream.try_clone()?);
        port.online.store(true, Release);
    }
    let (tx, rx) = mpsc::sync_channel(64);
    let mut reader = stream.try_clone()?;
    let task = std::thread::spawn(move || {
        while let Ok(job) = Urb::read(&mut reader) {
            if tx.send(job).is_err() {
                break;
            }
        }
    });
    let mut dev = Device::new(port.slot);
    let mut writer = io::BufWriter::with_capacity(16384, stream);
    let mut pending = VecDeque::<Urb>::with_capacity(64);
    let mut cadence = super::timing::Cadence::default();
    let mut scratch = Scratch::new();
    #[cfg(windows)]
    let mut scheduling = None;
    let result = (|| -> io::Result<()> {
        while port.online.load(Acquire) {
            if pending.front().is_some_and(|job| job.due <= Instant::now()) {
                pending
                    .pop_front()
                    .unwrap()
                    .complete(&mut writer, &dev, &port, &mut scratch)?;
                continue;
            }
            let wait = pending
                .front()
                .map(|u| u.due.saturating_duration_since(Instant::now()))
                .unwrap_or(Duration::from_millis(250));
            let mut job = match rx.recv_timeout(wait) {
                Ok(job) => job,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    #[cfg(windows)]
                    if pending.is_empty() {
                        scheduling.take();
                    }
                    continue;
                }
                Err(_) => break,
            };
            if word(&job.header, 0) == 2 {
                let target = word(&job.header, 20);
                let found = pending.iter().position(|u| u.seq() == target);
                if let Some(i) = found {
                    pending.remove(i);
                    if i == pending.len() {
                        cadence.truncate(pending.back().map(|u| u.due));
                    }
                }
                job.reply(&mut writer, if found.is_some() { -104 } else { 0 }, 0, &[])?;
            } else if word(&job.header, 16) == 0 {
                match dev.control(&job.header[40..], &job.bytes) {
                    Ok(mut data) => {
                        data.truncate(word(&job.header, 24) as usize);
                        let actual = if word(&job.header, 12) == 0 {
                            job.bytes.len()
                        } else {
                            data.len()
                        };
                        job.reply(&mut writer, 0, actual, &data)?;
                    }
                    Err(code) => job.reply(&mut writer, code, 0, &[])?,
                }
            } else {
                if pending.len() >= 64 {
                    return Err(bad());
                }
                job.due = cadence.reserve(Instant::now(), job.packets.len() / 16);
                #[cfg(windows)]
                scheduling.get_or_insert_with(super::timing::AudioScheduling::enter);
                pending.push_back(job);
            }
        }
        Ok(())
    })();
    port.online.store(false, Release);
    let _ = shutdown.shutdown(Shutdown::Both);
    drop(rx);
    let _ = task.join();
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, sync::Mutex};
    fn client(
        slot: u32,
        callback: impl FnMut(&mut [f32]) + Send + 'static,
    ) -> (TcpStream, std::thread::JoinHandle<io::Result<()>>) {
        let addr = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mut c = TcpStream::connect(addr.local_addr().unwrap()).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let p = Arc::new(Port::new(slot));
        *p.callback.lock().unwrap() = Some(Box::new(callback));
        let handle = std::thread::spawn(move || serve(addr.accept()?.0, "fixture", p));
        let mut h = [0; 40];
        put(&mut h, 0, 0x01118003);
        h[8..15].copy_from_slice(b"fixture");
        c.write_all(&h).unwrap();
        let mut reply = [0; 320];
        c.read_exact(&mut reply).unwrap();
        assert_eq!(word(&reply, 0), 0x01110003);
        assert_eq!(word(&reply, 300), slot);
        assert_eq!(reply[319], 2);
        for (i, (kind, req, value, idx, len)) in [
            (0x80, 6, 0x0100, 0, 18),
            (0x80, 6, 0x0200, 0, 110),
            (0, 9, 1, 0, 0),
            (1, 11, 1, 1, 0),
        ]
        .into_iter()
        .enumerate()
        {
            let mut msg = [0u8; 48];
            put(&mut msg, 0, 1);
            put(&mut msg, 4, i as u32 + 1);
            put(&mut msg, 24, len);
            put(&mut msg, 32, u32::MAX);
            put(&mut msg, 12, u32::from(kind == 0x80));
            msg[40..].copy_from_slice(&[
                kind,
                req,
                value as u8,
                (value >> 8) as u8,
                idx,
                0,
                len as u8,
                0,
            ]);
            c.write_all(&msg).unwrap();
            let mut head = [0; 48];
            c.read_exact(&mut head).unwrap();
            assert_eq!(word(&head, 20), 0);
            let mut data = vec![0; word(&head, 24) as usize];
            c.read_exact(&mut data).unwrap();
            if len == 18 {
                assert_eq!(
                    u16::from_le_bytes([data[10], data[11]]),
                    PID_BASE + slot as u16
                );
            }
            if len > 18 {
                assert_eq!(data.len(), data[2] as usize);
            }
        }
        (c, handle)
    }
    fn audio_frame(slot: u32, seq: u32, bytes: &[u8]) -> Vec<u8> {
        let mut h = vec![0u8; 48];
        put(&mut h, 0, 1);
        put(&mut h, 4, seq);
        put(&mut h, 8, 65536 + slot);
        put(&mut h, 12, capture(slot) as u32);
        put(&mut h, 16, 1);
        put(&mut h, 24, 1920);
        put(&mut h, 32, 10);
        put(&mut h, 36, 1);
        h.extend(bytes);
        for i in 0u32..10 {
            h.extend((i * 192).to_be_bytes());
            h.extend(192u32.to_be_bytes());
            h.extend([0; 8]);
        }
        h
    }
    #[test]
    fn local_usb_playback_and_microphone_are_separate() {
        let played = Arc::new(Mutex::new(Vec::new()));
        let seen = played.clone();
        let (mut game, g) = client(1, move |x| seen.lock().unwrap().extend_from_slice(x));
        let (mut mic, m) = client(5, |x| x.fill(-0.25));
        let data = [0u8, 64].repeat(960);
        let start = Instant::now();
        for i in 5..9 {
            game.write_all(&audio_frame(1, i, &data)).unwrap();
            mic.write_all(&audio_frame(5, i, &[])).unwrap();
        }
        for seq in 5..9 {
            let mut playback = [0; 208];
            game.read_exact(&mut playback).unwrap();
            assert_eq!(word(&playback, 4), seq);
            assert_eq!(word(&playback, 24), 1920);
            let mut recording = [0; 2128];
            mic.read_exact(&mut recording).unwrap();
            assert_eq!(word(&recording, 4), seq);
            assert!(
                recording[48..1968]
                    .chunks_exact(2)
                    .all(|s| i16::from_le_bytes([s[0], s[1]]) == -8192)
            );
        }
        assert!(start.elapsed() >= Duration::from_millis(25));
        assert_eq!(*played.lock().unwrap(), vec![0.5; 3840]);
        drop(game);
        drop(mic);
        g.join().unwrap().unwrap();
        m.join().unwrap().unwrap();
    }
    #[test]
    fn usb_capture_does_not_repeat_previous_pcm_during_silence() {
        let mut first = true;
        let (mut mic, worker) = client(5, move |x| {
            if first {
                for s in x.chunks_exact_mut(2) {
                    s.copy_from_slice(&[0.5, -0.5]);
                }
                first = false;
            }
        });
        for seq in 5..=6 {
            mic.write_all(&audio_frame(5, seq, &[])).unwrap();
            let mut response = [0u8; 2128];
            mic.read_exact(&mut response).unwrap();
            let expected = if seq == 5 { [0, 64, 0, 192] } else { [0; 4] };
            assert!(response[48..1968].chunks_exact(4).all(|s| s == expected));
        }
        drop(mic);
        worker.join().unwrap().unwrap();
    }
    #[test]
    fn rejects_unknown_import_and_bounds_requests() {
        let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mut stream = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        let mut h = [0; 40];
        put(&mut h, 0, 0x01118003);
        stream.write_all(&h).unwrap();
        assert!(request(&mut l.accept().unwrap().0, "expected", 1).is_err());
        let mut malformed = [0; 48];
        put(&mut malformed, 0, 1);
        put(&mut malformed, 24, u32::MAX);
        assert!(Urb::read(&mut &malformed[..]).is_err());
    }
}
