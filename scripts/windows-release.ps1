# Run from a Visual Studio Developer PowerShell with WDK, Python, NSIS and Rust.
param([string]$SignedDriverDirectory, [string]$SignedEffectDirectory, [string]$CertificateThumbprint)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
function Invoke-VerifiedCommand([string]$File, [string[]]$Arguments) {
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$File failed with $LASTEXITCODE" }
}
$dist = Join-Path (Get-Location) 'target\dist'
New-Item -ItemType Directory -Force $dist | Out-Null
if ($SignedDriverDirectory) {
    $env:FADEWIRE_DRIVER_DIR = (Resolve-Path $SignedDriverDirectory).Path
} else {
    $env:FADEWIRE_DRIVER_DIR = $null
    $env:FADEWIRE_BUILD_WDK = '1'
}
if ($SignedEffectDirectory) {
    $env:FADEWIRE_APO_DIR = (Resolve-Path $SignedEffectDirectory).Path
} else {
    Invoke-VerifiedCommand 'cargo' @('build','--release','--locked','-p','fadewire-mic','--target','x86_64-pc-windows-msvc')
    $env:FADEWIRE_APO_DIR = (Resolve-Path 'target\x86_64-pc-windows-msvc\release').Path
}
Invoke-VerifiedCommand 'cargo' @('test','--workspace','--locked')
Invoke-VerifiedCommand 'cargo' @('build','--release','--locked','--target','x86_64-pc-windows-msvc')
Copy-Item 'target\x86_64-pc-windows-msvc\release\fadewire.exe' "$dist\Fadewire.exe"
Copy-Item 'docs\START-RU.md' "$dist\START-RU.txt"
$env:PYTHONIOENCODING = 'utf-8'
Invoke-VerifiedCommand 'python' @('scripts/notices.py',"$dist\THIRD-PARTY-NOTICES.txt")
function Sign-Fadewire([string]$Path) {
    if ($CertificateThumbprint) {
        Invoke-VerifiedCommand 'signtool.exe' @('sign','/sha1',$CertificateThumbprint,'/fd','SHA256','/tr','http://timestamp.digicert.com','/td','SHA256',$Path)
        Invoke-VerifiedCommand 'signtool.exe' @('verify','/pa',$Path)
    }
}
Sign-Fadewire "$dist\Fadewire.exe"
Invoke-VerifiedCommand 'makensis.exe' @("/DDIST=$dist",'packaging\windows.nsi')
$setup = Join-Path $dist 'Fadewire-0.3.1-alpha.5-Setup-x64.exe'
Invoke-VerifiedCommand 'python' @('scripts/verify_setup.py',$dist)
Sign-Fadewire $setup
Get-FileHash -Algorithm SHA256 $setup
