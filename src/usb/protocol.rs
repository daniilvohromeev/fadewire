//! USB/IP 1.1.1 subset for local, full-speed audio only.
//! Wire layout and timing reference: Virtual Cables, BSD-2-Clause.
use super::{PID_BASE, Port, VID, capture, device::Device, format::Format};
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
    remainder: u32,
    playback_ms: u32,
    playback_frames: u32,
    samples: Vec<f32>,
    bytes: Vec<u8>,
}
const MAX_PACKETS: usize = 256;
impl Scratch {
    fn new(format: Format) -> Self {
        Self {
            remainder: 0,
            playback_ms: 0,
            playback_frames: 0,
            samples: vec![0.; MAX_PACKETS * format.packet() / format.encoding.bytes()],
            bytes: vec![0; MAX_PACKETS * format.packet()],
        }
    }
    // A full-speed packet spans one millisecond. Allow fractional frame
    // clocks (e.g. 44 / 45 frames) but never count empty or short packets.
    fn observe_playback(&mut self, port: &Port, bytes: usize) {
        let f = port.format;
        let frames = (bytes / f.frame()) as u32;
        let ms = self.playback_ms + 1;
        let total = self.playback_frames + frames;
        if !(f.rate / 1000..=f.rate.div_ceil(1000)).contains(&frames)
            || (total * 1000).abs_diff(ms * f.rate) >= 1000
        {
            self.playback_ms = 0;
            self.playback_frames = 0;
        } else if ms >= 8 {
            port.playback_verified.store(true, Release);
            self.playback_ms = 0;
            self.playback_frames = 0;
        } else {
            self.playback_ms = ms;
            self.playback_frames = total;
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
        if n > MAX_PACKETS
            || size > MAX_PACKETS * super::format::MAX_PACKET
            || word(&h, 12) > 1
            || word(&h, 16) > 1
        {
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
        let format = dev.format;
        let width = format.encoding.bytes();
        let mut total = 0usize;
        for packet in self.packets.chunks_exact_mut(16) {
            let offset = word(packet, 0) as usize;
            let len = word(packet, 4) as usize;
            if len > format.packet() || offset + len > limit || !len.is_multiple_of(format.frame())
            {
                return Err(bad());
            }
            let len = if incoming {
                len.min(format.capture_len(&mut scratch.remainder))
            } else {
                len
            };
            total += len;
            put(packet, 8, len as u32);
            put(packet, 12, 0);
        }
        if total > limit {
            return Err(bad());
        }
        if dev.active && !incoming && !port.playback_verified.load(Acquire) {
            for packet in self.packets.chunks_exact(16) {
                scratch.observe_playback(port, word(packet, 8) as usize);
            }
        }
        let samples = &mut scratch.samples[..total / width];
        if incoming {
            samples.fill(0.);
        }
        let gain = dev.gain();
        if dev.active {
            port.activity
                .dispatch(self.due.elapsed(), self.packets.len() / 16);
            if !incoming {
                let mut dst = samples.iter_mut();
                for packet in self.packets.chunks_exact(16) {
                    let offset = word(packet, 0) as usize;
                    for chunk in
                        self.bytes[offset..offset + word(packet, 4) as usize].chunks_exact(width)
                    {
                        *dst.next().ok_or_else(bad)? = format.encoding.decode(chunk) * gain;
                    }
                }
            }
            // Playback has already applied the Windows volume. Capture is
            // measured after rendering and before encoding for the reader.
            if !incoming {
                port.activity
                    .record(samples, if gain == 0. { 0. } else { 1. });
            }
            port.process(samples);
            if incoming {
                port.activity.record(samples, gain);
            }
        }
        if incoming {
            let out = &mut scratch.bytes[..total];
            for (dst, s) in out.chunks_exact_mut(width).zip(samples.iter()) {
                format.encoding.encode(*s * gain, dst);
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
    let mut dev = Device::new(port.slot, port.format);
    let mut writer = io::BufWriter::with_capacity(16384, stream);
    let mut pending = VecDeque::<Urb>::with_capacity(64);
    let mut cadence = super::timing::Cadence::default();
    let mut scratch = Scratch::new(port.format);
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
                        if job.header[40..42] == [0, 9] {
                            port.configured.store(job.header[42] == 1, Release);
                            port.playback_verified.store(false, Release);
                        }
                        if !dev.active {
                            scratch.playback_ms = 0;
                            scratch.playback_frames = 0;
                            scratch.remainder = 0;
                        }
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
        formatted_client(slot, Format::default(), callback)
    }
    fn formatted_client(
        slot: u32,
        format: Format,
        callback: impl FnMut(&mut [f32]) + Send + 'static,
    ) -> (TcpStream, std::thread::JoinHandle<io::Result<()>>) {
        let addr = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mut c = TcpStream::connect(addr.local_addr().unwrap()).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let p = Arc::new(Port::new(slot, format));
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
        transfer(slot, seq, bytes, 192)
    }
    fn transfer(slot: u32, seq: u32, bytes: &[u8], packet: u32) -> Vec<u8> {
        let mut h = vec![0u8; 48];
        put(&mut h, 0, 1);
        put(&mut h, 4, seq);
        put(&mut h, 8, 65536 + slot);
        put(&mut h, 12, capture(slot) as u32);
        put(&mut h, 16, 1);
        put(&mut h, 24, packet * 10);
        put(&mut h, 32, 10);
        put(&mut h, 36, 1);
        h.extend(bytes);
        for i in 0u32..10 {
            h.extend((i * packet).to_be_bytes());
            h.extend(packet.to_be_bytes());
            h.extend([0; 8]);
        }
        h
    }
    #[test]
    fn verify_pcm16_16khz_uses_only_valid_packets_on_this_connection() {
        let format = Format {
            rate: 16000,
            ..Format::default()
        };
        let port = Port::new(1, format);
        let mut scratch = Scratch::new(format);
        for n in [64, 64, 64, 64, 64, 0, 64, 64, 64, 64, 32] {
            scratch.observe_playback(&port, n);
        }
        assert!(!port.playback_verified.load(Acquire));
        for _ in 0..8 {
            scratch.observe_playback(&port, 64);
        }
        assert!(port.playback_verified.load(Acquire));
        assert!(!Port::new(1, format).playback_verified.load(Acquire));
    }
    #[test]
    fn playback_16khz_pcm16_delivers_160_stereo_frames_per_10ms() {
        let f = Format {
            rate: 16000,
            ..Format::default()
        };
        let played = Arc::new(Mutex::new(Vec::new()));
        let seen = played.clone();
        let (mut client, worker) =
            formatted_client(1, f, move |x| seen.lock().unwrap().extend_from_slice(x));
        let samples = [0, 64, 0, 192].repeat(160);
        client.write_all(&transfer(1, 5, &samples, 64)).unwrap();
        let mut response = [0; 208];
        client.read_exact(&mut response).unwrap();
        assert_eq!(word(&response, 24), 640);
        assert_eq!(*played.lock().unwrap(), [0.5, -0.5].repeat(160));
        drop(client);
        worker.join().unwrap().unwrap();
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
    fn capture_mic_and_stream_keep_signed_stereo_samples_across_formats() {
        use crate::usb::format::Encoding::*;
        for slot in [crate::usb::MIC, crate::usb::STREAM] {
            for encoding in [Pcm16, Pcm24, Pcm32, Pcm24In32, Pcm16] {
                let f = Format {
                    encoding,
                    rate: 48000,
                };
                let (mut client, worker) = formatted_client(slot, f, |x| {
                    for pair in x.chunks_exact_mut(2) {
                        pair.copy_from_slice(&[0.5, -0.25]);
                    }
                });
                client
                    .write_all(&transfer(slot, 5, &[], f.packet() as u32))
                    .unwrap();
                let mut reply = vec![0; 48 + 10 * f.packet() + 160];
                client.read_exact(&mut reply).unwrap();
                assert_eq!(word(&reply, 24) as usize, 10 * f.packet());
                for pair in reply[48..48 + 10 * f.packet()].chunks_exact(f.frame()) {
                    assert_eq!(encoding.decode(pair), 0.5);
                    assert_eq!(encoding.decode(&pair[encoding.bytes()..]), -0.25);
                }
                drop(client);
                worker.join().unwrap().unwrap();
            }
        }
    }
    #[test]
    fn game_pcm32_at_48khz_decodes_signed_integer_samples() {
        let f = Format {
            encoding: crate::usb::format::Encoding::Pcm32,
            rate: 48000,
        };
        let played = Arc::new(Mutex::new(Vec::new()));
        let output = played.clone();
        let (mut client, worker) =
            formatted_client(1, f, move |x| output.lock().unwrap().extend_from_slice(x));
        let samples = [
            0x40000000_i32.to_le_bytes(),
            (-0x20000000_i32).to_le_bytes(),
        ]
        .concat()
        .repeat(480);
        client.write_all(&transfer(1, 5, &samples, 384)).unwrap();
        let mut reply = [0; 208];
        client.read_exact(&mut reply).unwrap();
        assert_eq!(word(&reply, 24), 3840);
        assert_eq!(*played.lock().unwrap(), [0.5, -0.25].repeat(480));
        drop(client);
        worker.join().unwrap().unwrap();
    }
    #[test]
    fn game_24bit_roundtrips_low_bits_in_both_containers_on_fresh_connections() {
        use crate::usb::format::Encoding::{Pcm24, Pcm24In32};
        for encoding in [Pcm24, Pcm24In32, Pcm24] {
            let f = Format {
                encoding,
                rate: 48000,
            };
            let played = Arc::new(Mutex::new(Vec::new()));
            let output = played.clone();
            let (mut client, thread) =
                formatted_client(1, f, move |x| output.lock().unwrap().extend_from_slice(x));
            let (bytes, packet) = if encoding == Pcm24 {
                ([1, 0, 0, 255, 255, 255].repeat(480), 288)
            } else {
                ([0, 1, 0, 0, 0, 255, 255, 255].repeat(480), 384)
            };
            client.write_all(&transfer(1, 5, &bytes, packet)).unwrap();
            let mut reply = [0; 208];
            client.read_exact(&mut reply).unwrap();
            assert_eq!(word(&reply, 24), packet * 10);
            assert_eq!(
                *played.lock().unwrap(),
                [1. / 8388608., -1. / 8388608.].repeat(480)
            );
            drop(client);
            thread.join().unwrap().unwrap();
        }
    }
    #[test]
    fn simultaneous_formats_preserve_the_low_byte_and_fractional_capture_lengths() {
        use crate::usb::format::Encoding::*;
        let pcm24 = Format {
            encoding: Pcm24,
            rate: 48000,
        };
        let fractional = Format {
            encoding: Float32,
            rate: 44100,
        };
        let played = Arc::new(Mutex::new(Vec::new()));
        let seen = played.clone();
        let (mut game, g) =
            formatted_client(1, pcm24, move |x| seen.lock().unwrap().extend_from_slice(x));
        let (mut mic, m) = formatted_client(5, pcm24, |x| x.fill(-1. / 8388608.));
        let (mut stream, s) = formatted_client(6, fractional, |x| x.fill(0.125));
        game.write_all(&transfer(1, 5, &[1, 0, 0].repeat(960), 288))
            .unwrap();
        mic.write_all(&transfer(5, 5, &[], 288)).unwrap();
        stream.write_all(&transfer(6, 5, &[], 360)).unwrap();
        let mut reply = [0; 208];
        game.read_exact(&mut reply).unwrap();
        assert_eq!(*played.lock().unwrap(), vec![1. / 8388608.; 960]);
        let mut recorded = [0; 48 + 2880 + 160];
        mic.read_exact(&mut recorded).unwrap();
        assert_eq!(&recorded[48..48 + 2880], &[255; 2880]);
        let mut audio = [0; 48 + 441 * 8 + 160];
        stream.read_exact(&mut audio).unwrap();
        assert_eq!(word(&audio, 24), 441 * 8);
        assert!(
            audio[48..48 + 441 * 8]
                .chunks_exact(4)
                .all(|x| x == 0.125f32.to_le_bytes())
        );
        for i in 0..10 {
            assert_eq!(
                word(&audio, 48 + 441 * 8 + i * 16 + 8),
                if i == 9 { 360 } else { 352 }
            );
        }
        drop((game, mic, stream));
        for h in [g, m, s] {
            h.join().unwrap().unwrap();
        }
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
