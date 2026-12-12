use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn embedded_driver(out: &Path) {
    println!("cargo:rerun-if-env-changed=FADEWIRE_DRIVER_DIR");
    println!("cargo:rerun-if-env-changed=FADEWIRE_BUILD_WDK");
    println!("cargo:rerun-if-changed=drivers/windows/driver");
    println!("cargo:rerun-if-changed=drivers/windows/include");
    println!("cargo:rerun-if-changed=drivers/windows/build-driver.ps1");
    let mut package = env::var_os("FADEWIRE_DRIVER_DIR").map(PathBuf::from);
    if package.is_none() && cfg!(windows) && env::var_os("FADEWIRE_BUILD_WDK").is_some() {
        let dir = out.join("wdk");
        assert!(
            Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-File",
                    "drivers/windows/build-driver.ps1",
                    "-Output"
                ])
                .arg(&dir)
                .status()
                .expect("Windows PowerShell")
                .success()
        );
        package = Some(dir);
    }
    let signed = package
        .as_ref()
        .is_some_and(|p| p.join("fadewirebus.cat").is_file());
    for ext in ["inf", "sys", "cat"] {
        let name = format!("fadewirebus.{ext}");
        let dest = out.join(&name);
        if let Some(dir) = package.as_ref().filter(|_| signed || ext != "cat") {
            let source = dir.join(name);
            println!("cargo:rerun-if-changed={}", source.display());
            if signed && ext != "cat" {
                assert!(
                    Command::new("signtool.exe")
                        .args(["verify", "/kp", "/c"])
                        .arg(dir.join("fadewirebus.cat"))
                        .arg(&source)
                        .status()
                        .expect("WDK SignTool")
                        .success(),
                    "Driver catalog verification failed"
                );
            }
            fs::copy(&source, dest).expect("Fadewire driver package incomplete");
        } else {
            fs::write(dest, []).unwrap();
        }
    }
}
fn embedded_effect(out: &Path) {
    println!("cargo:rerun-if-env-changed=FADEWIRE_APO_DIR");
    let source = env::var_os("FADEWIRE_APO_DIR").map(PathBuf::from);
    let signed = source
        .as_ref()
        .is_some_and(|p| p.join("capture.cat").exists() || p.join("fadewire_mic.cat").exists());
    for name in [
        "fadewire_mic.dll",
        "fadewire_mic.inf",
        "fadewire_mic.cat",
        "capture.inf",
        "capture.cat",
    ] {
        let dest = out.join(name);
        if let Some(dir) = source.as_ref().filter(|_| signed || name.ends_with(".dll")) {
            let src = dir.join(name);
            println!("cargo:rerun-if-changed={}", src.display());
            if signed && !name.ends_with(".cat") {
                let cat = if name.starts_with("capture") {
                    "capture.cat"
                } else {
                    "fadewire_mic.cat"
                };
                assert!(
                    Command::new("signtool.exe")
                        .args(["verify", "/kp", "/c"])
                        .arg(dir.join(cat))
                        .arg(&src)
                        .status()
                        .expect("WDK SignTool")
                        .success(),
                    "Invalid capture package"
                );
            }
            fs::copy(src, dest).expect("Capture package incomplete");
        } else {
            fs::write(dest, []).unwrap();
        }
    }
}
fn main() {
    embedded_effect(&PathBuf::from(env::var_os("OUT_DIR").unwrap()));
    embedded_driver(&PathBuf::from(env::var_os("OUT_DIR").unwrap()));
    tauri_build::build()
}
