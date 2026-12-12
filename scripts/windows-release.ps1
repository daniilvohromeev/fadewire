# Build the single offline installer from a Developer PowerShell.
param([string]$CertificateThumbprint, [string]$UpdateKey = $env:FADEWIRE_SIGNING_KEY)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
function Invoke-VerifiedCommand([string]$File, [string[]]$Arguments) {
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$File failed with $LASTEXITCODE" }
}
$dist = Join-Path (Get-Location) 'target\dist'
New-Item -ItemType Directory -Force $dist | Out-Null
Invoke-VerifiedCommand 'cargo' @('test','--locked')
Invoke-VerifiedCommand 'cargo' @('build','--release','--locked','--target','x86_64-pc-windows-msvc')
Copy-Item 'target\x86_64-pc-windows-msvc\release\fadewire.exe' "$dist\Fadewire.exe"
Copy-Item 'docs\START-RU.md' "$dist\START-RU.txt"
Copy-Item 'docs\START-EN.md' "$dist\START-EN.txt"
$env:PYTHONIOENCODING = 'utf-8'
Invoke-VerifiedCommand 'python' @('scripts/notices.py',"$dist\THIRD-PARTY-NOTICES.txt")
Invoke-VerifiedCommand 'python' @('scripts/usbip_package.py',$dist)
$package = Join-Path $dist 'USBip-0.9.8.1-x64.exe'
if ((Get-AuthenticodeSignature -FilePath $package).Status -ne 'Valid') {throw 'USB/IP installer signature is not valid'}
function Sign-Fadewire([string]$Path) {
    if ($CertificateThumbprint) {
        Invoke-VerifiedCommand 'signtool.exe' @('sign','/sha1',$CertificateThumbprint,'/fd','SHA256','/tr','http://timestamp.digicert.com','/td','SHA256',$Path)
        Invoke-VerifiedCommand 'signtool.exe' @('verify','/pa',$Path)
    }
}
Sign-Fadewire "$dist\Fadewire.exe"
$version = (Get-Content 'tauri.conf.json' -Raw | ConvertFrom-Json).version
Invoke-VerifiedCommand 'makensis.exe' @('/INPUTCHARSET','UTF8',"/DDIST=$dist","/DVERSION=$version",'packaging\windows.nsi')
$setup = Join-Path $dist "Fadewire-$version-Setup-x64.exe"
Invoke-VerifiedCommand 'python' @('scripts/verify_setup.py',$dist)
Sign-Fadewire $setup
if ($UpdateKey) {
    Invoke-VerifiedCommand 'python' @('scripts/sign_update.py',$dist,'--key',$UpdateKey)
} else {
    Write-Warning 'No update key. This build is for manual testing only.'
}
Get-FileHash -Algorithm SHA256 $setup
