# Read only the installation in the disposable runner's temporary directory.
param([Parameter(Mandatory=$true)][string]$InstallDir, [switch]$Stop)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $InstallDir 'dust-wave-installer.exe'
$node = Join-Path $InstallDir 'dwi-node.exe'
function Same-File([string]$Actual, [string]$Expected) {
  if ([string]::IsNullOrWhiteSpace($Actual)) { return $false }
  if ($Actual.StartsWith('\\?\')) { $Actual = $Actual.Substring(4) }
  return [IO.Path]::GetFullPath($Actual) -eq [IO.Path]::GetFullPath($Expected)
}
$apps = @(Get-CimInstance Win32_Process -Filter "Name='dust-wave-installer.exe'" | Where-Object { Same-File $_.ExecutablePath $exe })
$children = @(Get-CimInstance Win32_Process -Filter "Name='dwi-node.exe'" | Where-Object {
  $_.ParentProcessId -in $apps.ProcessId -and (Same-File $_.ExecutablePath $node) -and $_.CommandLine -like '*native-launch.mjs*'
})
if ($Stop) {
  foreach ($app in $apps) { Stop-Process -Id $app.ProcessId -Force -ErrorAction SilentlyContinue }
  return
}
$ports = @()
if ($children.Count -gt 0) {
  $ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object {
    $_.OwningProcess -in $children.ProcessId -and $_.LocalAddress -eq '127.0.0.1'
  } | Select-Object -ExpandProperty LocalPort)
}
$registration = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Dust Wave Installer' -ErrorAction SilentlyContinue
$files = [ordered]@{}
foreach ($relative in @('dust-wave-installer.exe','gh.exe','dwi-node.exe','runtime\package.json','runtime\src\native-launch.mjs')) {
  $item = Get-Item -LiteralPath (Join-Path $InstallDir $relative) -ErrorAction SilentlyContinue
  $files[$relative] = if ($item) { $item.Length } else { 0 }
}
$exeVersion = if (Test-Path $exe) { (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion }
[ordered]@{
  registeredVersion = $registration.DisplayVersion
  registeredHere = ([string]$registration.InstallLocation).Trim('"') -eq $InstallDir
  exeVersion = $exeVersion
  files = $files
  desktopPids = @($apps | ForEach-Object { $_.ProcessId })
  sidecarPids = @($children | ForEach-Object { $_.ProcessId })
  ports = $ports
} | ConvertTo-Json -Compress
