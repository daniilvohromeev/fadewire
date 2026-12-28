# Verify a signed setup in a disposable install directory on a Windows runner.
param([Parameter(Mandatory)][string]$ReleaseDir, [Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = 'Stop'

# Read only. The runner may have no existing Soundpad registration, in which
# case creating the shared scheme or a UserChoice is also a test failure.
function Get-ExternalSoundpadRegistration {
  $paths = @(
    'HKCU:\Software\Classes\soundpad',
    'HKLM:\Software\Classes\soundpad',
    'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\soundpad\UserChoice'
  )
  $snapshot = foreach ($path in $paths) {
    if (!(Test-Path -LiteralPath $path)) { continue }
    $entries = @(Get-Item -LiteralPath $path) + @(Get-ChildItem -LiteralPath $path -Recurse)
    foreach ($entry in $entries) {
      $entry.Name
      foreach ($name in ($entry.GetValueNames() | Sort-Object)) {
        "$name=$($entry.GetValue($name))"
      }
    }
  }
  return $snapshot -join "`n"
}

$external = Get-ExternalSoundpadRegistration
$registered = 'HKCU:\Software\RegisteredApplications'
$capabilities = 'Software\Fadewire\Capabilities'
$progId = 'Fadewire.Soundpad'
$class = "HKCU:\Software\Classes\$progId"
$setup = Join-Path $ReleaseDir "Fadewire-$Version-Setup-x64.exe"
$dir = Join-Path $env:RUNNER_TEMP 'update smoke'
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
if ((Get-ItemPropertyValue $registered -Name Fadewire) -cne $capabilities) {
  throw 'Missing Fadewire registration in Default Apps'
}
if ((Get-ItemPropertyValue "HKCU:\$capabilities\URLAssociations" -Name soundpad) -cne $progId) {
  throw 'Unexpected Soundpad ProgID'
}
if ((Get-Item $class).GetValueNames() -cnotcontains 'URL Protocol') {
  throw 'Missing URL Protocol marker'
}
$expected = '"{0}" --soundpad "%1"' -f $exe
if ((Get-Item "$class\shell\open\command").GetValue('') -cne $expected) {
  throw 'Incorrect protocol command or quoting'
}
if ((Get-ExternalSoundpadRegistration) -cne $external) {
  throw 'Update changed the shared Soundpad association or UserChoice'
}
Write-Host "Verified update to $version and optional Soundpad handling"

# A copy outside INSTDIR with NSIS _?= runs synchronously and lets the
# uninstaller delete its installed copy without launching a second process.
$uninstaller = Join-Path $env:RUNNER_TEMP 'remove-fadewire.exe'
Copy-Item "$dir\Uninstall.exe" $uninstaller
$remove = Start-Process $uninstaller -ArgumentList "/S _?=$dir" -PassThru
if (!$remove.WaitForExit(60000)) { throw 'Uninstaller timeout' }
if ($remove.ExitCode -ne 0 -or (Test-Path $exe)) { throw 'Uninstall failed' }
if ((Test-Path $class) -or (Test-Path "HKCU:\$capabilities") -or
    ((Get-Item $registered).GetValueNames() -contains 'Fadewire')) {
  throw 'Uninstall left the Fadewire protocol registration behind'
}
if ((Get-ExternalSoundpadRegistration) -cne $external) {
  throw 'Uninstall changed the shared Soundpad association or UserChoice'
}
Write-Host 'Verified protocol cleanup'
