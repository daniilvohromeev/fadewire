//! Shared-mode device format selected by Windows. The engine's GetMixFormat
//! is commonly float32 even on a 16-bit endpoint, so it is not comparable.
#[derive(Clone, Copy, Debug, serde::Serialize, PartialEq)]
pub struct DeviceFormat {
    pub rate: u32,
    pub channels: u16,
    pub bits: u16,
    pub container: u16,
    pub float: bool,
}

impl DeviceFormat {
    pub fn matches(self, format: crate::usb::Format) -> bool {
        self.rate == format.rate
            && self.channels == 2
            && self.bits == u16::from(format.encoding.precision())
            && self.float == (format.encoding.tag() == 3)
    }
    #[cfg(any(windows, test))]
    // Parse bytes instead of casting a possibly unaligned property blob.
    pub fn parse(b: &[u8]) -> Option<Self> {
        let word = |at: usize| Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?));
        let channels = word(2)?;
        let rate = u32::from_le_bytes(b.get(4..8)?.try_into().ok()?);
        let container = word(14)?;
        let mut bits = container;
        let mut tag = word(0)?;
        if tag == 0xfffe {
            let extended = word(16)? as usize;
            if extended < 22
                || b.len() < 18 + extended
                || b.get(26..40)? != [0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]
            {
                return None;
            }
            tag = word(24)?;
            bits = word(18)?;
            if bits == 0 {
                bits = container;
            }
        }
        if !matches!(tag, 1 | 3)
            || rate == 0
            || channels == 0
            || !matches!(container, 8 | 16 | 24 | 32 | 64)
            || bits > container
            || word(12)? != channels.checked_mul(container / 8)?
        {
            return None;
        }
        Some(Self {
            rate,
            channels,
            bits,
            container,
            float: tag == 3,
        })
    }
}

#[cfg(windows)]
pub(super) fn read(dev: &windows::Win32::Media::Audio::IMMDevice) -> Option<DeviceFormat> {
    use windows::Win32::{
        Media::Audio::PKEY_AudioEngine_DeviceFormat,
        System::{
            Com::{STGM_READ, StructuredStorage::PropVariantClear},
            Variant::VT_BLOB,
        },
    };
    // SAFETY: the property store owns its COM interface. GetValue transfers
    // a PROPVARIANT. Read only a typed, bounded BLOB and clear it after parsing.
    unsafe {
        let store = dev.OpenPropertyStore(STGM_READ).ok()?;
        let mut value = store.GetValue(&PKEY_AudioEngine_DeviceFormat).ok()?;
        let body = &value.Anonymous.Anonymous;
        let parsed = if body.vt == VT_BLOB {
            let blob = body.Anonymous.blob;
            if !blob.pBlobData.is_null() && (16..=65553).contains(&blob.cbSize) {
                DeviceFormat::parse(std::slice::from_raw_parts(
                    blob.pBlobData,
                    blob.cbSize as usize,
                ))
            } else {
                None
            }
        } else {
            None
        };
        let _ = PropVariantClear(&mut value);
        parsed
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_pcm_valid_bits_from_container_and_engine_float() {
        let pcm = [1, 0, 2, 0, 128, 187, 0, 0, 0, 238, 2, 0, 4, 0, 16, 0];
        let f = DeviceFormat::parse(&pcm).unwrap();
        assert_eq!((f.rate, f.channels, f.bits, f.float), (48000, 2, 16, false));
        let mut ext = [
            254, 255, 2, 0, 68, 172, 0, 0, 32, 98, 5, 0, 8, 0, 32, 0, 22, 0, 24, 0, 3, 0, 0, 0, 1,
            0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113,
        ];
        let f = DeviceFormat::parse(&ext).unwrap();
        assert_eq!(
            (f.rate, f.container, f.bits, f.float),
            (44100, 32, 24, false)
        );
        ext[18] = 32;
        ext[24] = 3;
        assert!(DeviceFormat::parse(&ext).unwrap().float);
        for n in 0..ext.len() {
            assert!(DeviceFormat::parse(&ext[..n]).is_none());
        }
        ext[18] = 33;
        assert!(DeviceFormat::parse(&ext).is_none());
        ext[18] = 32;
        ext[39] = 0;
        assert!(DeviceFormat::parse(&ext).is_none());
    }
}
