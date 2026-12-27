# Verify a signed setup in a disposable install directory on a Windows runner.
param([Parameter(Mandatory)][string]$ReleaseDir, [Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = 'Stop'
$setup = Join-Path $ReleaseDir "Fadewire-$Version-Setup-x64.exe"
$dir = Join-Path $env:RUNNER_TEMP 'update-smoke'
New-Item -ItemType Directory -Path $dir | Out-Null
$exe = Join-Path $dir 'Fadewire.exe'
Set-Content -Path $exe -Value "old version"
$before = (Get-FileHash $exe).Hash
$old = Start-Process pwsh -ArgumentList '-NoProfile -Command Start-Sleep -Seconds 5' -PassThru -WindowStyle Hidden
$update = Start-Process $setup -ArgumentList "/S /FWUPDATE /WAITPID=$($old.Id) /D=$dir" -PassThru
if (!$update.WaitForExit(60000)) { throw 'Updater timeout' }
if ($update.ExitCode -ne 0 -or !$old.HasExited) { throw "Update failed ($($update.ExitCode))" }
if ((Get-FileHash $exe).Hash -eq $before) {throw 'Old executable still installed'}
$installed = (Get-Item $exe).VersionInfo.ProductName
if ($installed -ne 'Fadewire') {throw "Unexpected product $installed"}
if (!(Test-Path "$dir\Uninstall.exe")) { throw 'Missing uninstaller' }
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Fadewire'
if ((Get-ItemProperty $key).DisplayVersion -ne $version) { throw 'Installed version mismatch' }
foreach ($guide in @('START-EN.txt','START-RU.txt')) {
  if (!(Test-Path "$dir\$guide")) { throw "Missing $guide" }
}
Write-Host "Verified update to $version"
