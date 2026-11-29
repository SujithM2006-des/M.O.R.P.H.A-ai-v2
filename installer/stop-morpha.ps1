# Run by the setup (installer\jarvis.iss, PrepareToInstall) before it copies
# any file: stops a M.O.R.P.H.A. that is running from THIS install folder, so
# an update can replace its files. A running bridge holds files in
# node_modules open, and the setup's "npm ci" then failed half-way, leaving
# the app unable to start. Another copy on the same PC (a developer's, say)
# is left alone. Nothing is deleted here.

param([Parameter(Mandatory = $true)] [string]$App)

$ErrorActionPreference = 'SilentlyContinue'
$app = $App.TrimEnd('\')
if (-not (Test-Path (Join-Path $app 'bridge\server.mjs'))) { exit 0 }   # a first install: nothing runs yet
$here = '*' + [Management.Automation.WildcardPattern]::Escape($app) + '*'

# The listener, the popup and the voice helper run with full paths into the
# install folder. Only those, by name: the setup itself also has the folder
# in its command line.
Get-CimInstance Win32_Process |
  Where-Object {
    $_.ProcessId -ne $PID -and $_.Name -match '^(python|pythonw|powershell|pwsh)(\.exe)?$' -and
    $_.CommandLine -like $here -and $_.CommandLine -match 'wake_listener\.py|popup\.ps1|voice_server\.py|transcribe\.py'
  } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# The brain (bridge and interface server) and the M.O.R.P.H.A. window, only if
# the one running is THIS install: its /health says which folder it runs from.
$running = $null
try { $running = (Invoke-RestMethod -Uri 'http://127.0.0.1:8787/health' -TimeoutSec 3).app } catch {}
if ($running -and ($running.TrimEnd('\') -ieq $app)) {
  $owner = (Get-NetTCPConnection -LocalPort 8787 -State Listen | Select-Object -First 1).OwningProcess
  $node = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
  if ($node) {
    # From the top: the cmd that ran "npm start", the launcher, the bridge and the face.
    $top = $owner
    $p = $node
    for ($i = 0; $i -lt 6; $i++) {
      $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"
      if (-not $parent -or $parent.CommandLine -notmatch 'start\.mjs|npm(\.cmd)?"? start|npm-cli\.js"? start') { break }
      $top = $parent.ProcessId
      $p = $parent
    }
    & taskkill.exe /T /F /PID $top | Out-Null
  }
  Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
    Where-Object { $_.CommandLine -like '*face-profile*' -and $_.CommandLine -notlike '*--type=*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  # Until the port is free (the files are let go with it), at most 10 seconds.
  for ($i = 0; $i -lt 20 -and (Get-NetTCPConnection -LocalPort 8787 -State Listen); $i++) { Start-Sleep -Milliseconds 500 }
}
exit 0
