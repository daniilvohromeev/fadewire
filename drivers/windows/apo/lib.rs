//! Fadewire capture endpoint effect for a Windows 11 hardware-specific extension.
#![allow(dead_code)]
#[path = "../../../src/dsp.rs"]
mod dsp;
#[path = "../../../src/voice.rs"]
mod voice;
mod driver {
    pub const MAX_SLOT: u32 = 9999;
}
#[cfg(windows)]
mod com;
mod wire;
