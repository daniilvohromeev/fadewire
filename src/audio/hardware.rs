//! Prepare an endpoint before allocating the mixer queues. If WASAPI rejects
//! the reconstructed CPAL descriptor, keep the same device and use its full
//! shared-mode descriptor. Only the successful stream gets a mixer callback.
use super::{Response, err, find};
use cpal::traits::{DeviceTrait, StreamTrait};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering::Relaxed},
    mpsc::{self, SyncSender},
};
#[cfg(windows)]
mod wasapi;

type Source = Box<dyn FnMut(&[f32]) + Send>;
type Render = Box<dyn FnMut(&mut [f32]) + Send>;
pub(super) enum Callback {
    Input(Source),
    Output(Render),
}

enum Driver {
    Cpal(cpal::Stream),
    #[cfg(windows)]
    Shared(wasapi::Worker),
}
pub(super) struct Hardware {
    pub rate: u32,
    pub channels: u16,
    label: String,
    capture: bool,
    // Drop the sender before the worker so an aborted graph can't leave
    // an unopened stream waiting for a callback while its owner joins it.
    send: Option<SyncSender<Callback>>,
    driver: Driver,
}
#[cfg(any(windows, test))]
fn format_error(message: &str) -> bool {
    message.starts_with("fw.err_floatRequired|")
        || message.eq_ignore_ascii_case("fw.err_micFormat")
        || message.to_ascii_lowercase().contains("0x88890008")
}
fn stream_error(e: cpal::BuildStreamError) -> String {
    match e {
        cpal::BuildStreamError::StreamConfigNotSupported => "fw.err_streamFormat".into(),
        other => err(other),
    }
}
#[cfg(any(windows, test))]
fn negotiate<T>(primary: Response<T>, retry: impl FnOnce() -> Response<T>) -> Response<T> {
    match primary {
        Err(e) if format_error(&e) || e == "fw.err_streamFormat" => retry(),
        result => result,
    }
}
fn failure(capture: bool, label: &str, reason: &str) -> String {
    let key = if capture {
        "err_startInput"
    } else {
        "err_startOutput"
    };
    format!(
        "fw.{key}|{}|{}",
        label.replace('|', " "),
        reason.replace('|', " ")
    )
}

impl Hardware {
    pub fn open(id: &str, capture: bool, label: &str, failed: Arc<AtomicBool>) -> Response<Self> {
        let primary = Self::cpal(id, capture, label, failed.clone());
        #[cfg(windows)]
        let result = negotiate(primary, || {
            let (send, recv) = mpsc::sync_channel(1);
            let (worker, rate, channels) = wasapi::prepare(id, capture, recv, failed)?;
            Ok(Self {
                rate,
                channels,
                label: label.to_owned(),
                capture,
                send: Some(send),
                driver: Driver::Shared(worker),
            })
        });
        #[cfg(not(windows))]
        let result = primary;
        result.map_err(|reason| {
            if reason.starts_with("fw.") {
                reason
            } else {
                failure(capture, label, &reason)
            }
        })
    }

    fn cpal(id: &str, capture: bool, label: &str, failed: Arc<AtomicBool>) -> Response<Self> {
        let (device, config) = find(id, capture)?;
        if capture && !matches!(config.channels, 1 | 2 | 4 | 6 | 8) {
            return Err("fw.err_micFormat".into());
        }
        let (send, recv) = mpsc::sync_channel(1);
        let mut callback = None;
        let error = move |_| failed.store(true, Relaxed);
        // CPAL moves its closure into the stream even on a failed build.
        // Transfer the DSP processor once, before the first live block.
        let stream = if capture {
            device.build_input_stream(
                &config,
                move |data: &[f32], _| {
                    if callback.is_none() {
                        callback = recv.try_recv().ok();
                    }
                    if let Some(Callback::Input(feed)) = &mut callback {
                        feed(data);
                    }
                },
                error,
                None,
            )
        } else {
            device.build_output_stream(
                &config,
                move |data: &mut [f32], _| {
                    if callback.is_none() {
                        callback = recv.try_recv().ok();
                    }
                    if let Some(Callback::Output(render)) = &mut callback {
                        render(data);
                    } else {
                        data.fill(0.);
                    }
                },
                error,
                None,
            )
        }
        .map_err(stream_error)?;
        Ok(Self {
            rate: config.sample_rate,
            channels: config.channels,
            label: label.to_owned(),
            capture,
            send: Some(send),
            driver: Driver::Cpal(stream),
        })
    }
    pub fn bind(&mut self, cb: Callback) -> Response<()> {
        if self.capture != matches!(cb, Callback::Input(_)) {
            return Err("fw.err_streamFormat".into());
        }
        self.send
            .take()
            .ok_or("fw.err_streamFormat")?
            .send(cb)
            .map_err(|_| "fw.err_streamFormat".to_string())
    }
    pub fn play(&mut self) -> Response<()> {
        if self.send.is_some() {
            return Err("fw.err_streamFormat".into());
        }
        match &mut self.driver {
            Driver::Cpal(stream) => stream.play().map_err(err),
            #[cfg(windows)]
            Driver::Shared(worker) => worker.start(),
        }
        .map_err(|e| failure(self.capture, &self.label, &e))
    }
    pub fn exact(&self) -> bool {
        match self.driver {
            Driver::Cpal(_) => false,
            #[cfg(windows)]
            Driver::Shared(_) => true,
        }
    }
}

#[cfg(any(windows, test))]
fn encoding(info: crate::endpoints::wave::DeviceFormat) -> Option<crate::usb::Encoding> {
    use crate::usb::Encoding::*;
    if info.rate == 0 || info.channels == 0 {
        return None;
    }
    match (info.float, info.container, info.bits) {
        (true, 32, 32) => Some(Float32),
        (false, 8, 8) => Some(Pcm8),
        (false, 16, 16) => Some(Pcm16),
        (false, 24, 24) => Some(Pcm24),
        (false, 32, 24) => Some(Pcm24In32),
        (false, 32, 32) => Some(Pcm32),
        _ => None,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejected_wasapi_format_retries_once_on_the_same_endpoint() {
        let error = cpal::BuildStreamError::BackendSpecific {
            err: cpal::BackendSpecificError {
                description: "0x88890008".into(),
            },
        };
        let rejected = stream_error(error);
        assert!(rejected.contains("0x88890008"));
        let mut retries = 0;
        let value = negotiate(Err(rejected), || {
            retries += 1;
            Ok((48000, 6))
        })
        .unwrap();
        assert_eq!(value, (48000, 6));
        assert_eq!(retries, 1);
        assert_eq!(
            negotiate(
                Err(stream_error(
                    cpal::BuildStreamError::StreamConfigNotSupported
                )),
                || Ok(1)
            ),
            Ok(1)
        );
        assert_eq!(
            negotiate(Err("fw.err_floatRequired|x".into()), || Ok(2)),
            Ok(2)
        );
        assert_eq!(
            negotiate::<()>(Err("WASAPI 0x88890008".into()), || Err(
                "still rejected".into()
            ))
            .unwrap_err(),
            "still rejected"
        );
    }
    #[test]
    fn exact_format_handles_float_surround_and_interleaved_integer_pcm() {
        use crate::endpoints::wave::DeviceFormat;
        let mut info = DeviceFormat {
            rate: 48000,
            channels: 6,
            float: true,
            bits: 32,
            container: 32,
        };
        assert_eq!(encoding(info), Some(crate::usb::Encoding::Float32));
        info.float = false;
        info.channels = 2;
        for (bits, container) in [(8, 8), (16, 16), (24, 24), (24, 32), (32, 32)] {
            info.bits = bits;
            info.container = container;
            let enc = encoding(info).unwrap();
            let mut frame = vec![0; 2 * enc.bytes()];
            let (left, right) = frame.split_at_mut(enc.bytes());
            enc.encode(-0.5, left);
            enc.encode(0.25, right);
            assert_eq!((enc.decode(left), enc.decode(right)), (-0.5, 0.25));
        }
        info.bits = 20;
        assert!(encoding(info).is_none());
        info.bits = 32;
        info.channels = 0;
        assert!(encoding(info).is_none());
    }
    #[test]
    fn unavailable_or_working_devices_are_not_retried() {
        assert_eq!(negotiate(Ok(7), || panic!("duplicate stream")), Ok(7));
        for error in [
            "fw.err_unavailable",
            "denied 0x80070005",
            "device removed 0x88890004",
        ] {
            assert_eq!(
                negotiate::<()>(Err(error.into()), || panic!("wrong retry")).unwrap_err(),
                error
            );
        }
        assert_eq!(
            failure(true, "Head|set", "0x88890008"),
            "fw.err_startInput|Head set|0x88890008"
        );
        assert_eq!(
            failure(false, "USB", "0x88890008"),
            "fw.err_startOutput|USB|0x88890008"
        );
    }
}
