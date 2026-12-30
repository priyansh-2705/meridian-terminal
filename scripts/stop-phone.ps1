# Stop only this workspace's paired production frontend and backend.
$ErrorActionPreference = 'Stop'
function Get-MeridianListener([int]$port) {
    $rows = @(Get-NetTCPConnection -State Listen -ErrorAction Stop |
        Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -eq $port })
    if ($rows.Count -gt 1) { throw "Ambiguous listener on $port" }
    if ($rows.Count) { return $rows[0].OwningProcess }
}
$webId = Get-MeridianListener 3002
$apiId = Get-MeridianListener 8002
if (!$webId -and !$apiId) { Write-Host 'Meridian is already stopped.'; exit 0 }
if (!$webId -or !$apiId) { throw 'Only one port is occupied. No process was stopped.' }
$all = @{}
Get-CimInstance Win32_Process | ForEach-Object { $all[[int]$_.ProcessId] = $_ }
$web = $all[[int]$webId]
$api = $all[[int]$apiId]
$launcher = $all[[int]$web.ParentProcessId]
$venv = $all[[int]$api.ParentProcessId]
$expected = (Resolve-Path (Join-Path $PSScriptRoot '..\.venv\Scripts\python.exe')).Path
if ($api.ExecutablePath -eq $expected) { $venv = $api }
if ($launcher.Name -ne 'node.exe' -or
    $launcher.CommandLine -notmatch 'scripts[\\/]start\.mjs\b.*--production\b.*--tailscale\b.*--meridian-ports\b' -or
    $web.Name -ne 'node.exe' -or $web.CommandLine -notmatch 'next start .* -p 3002$' -or
    $venv.ExecutablePath -ne $expected -or $venv.ParentProcessId -ne $launcher.ProcessId -or
    $api.Name -ne 'python.exe' -or $api.CommandLine -notmatch 'uvicorn backend\.api:app --host 127\.0\.0\.1 --port 8002$') {
    throw 'The listeners do not match this Meridian project. No process was stopped.'
}
$worker = Get-Process -Id $apiId
if ([Math]::Abs(($worker.StartTime - $api.CreationDate).TotalSeconds) -gt 1) { throw 'Backend process changed.' }
# The existing supervisor closes the web server and relay when the API exits.
Stop-Process -InputObject $worker -ErrorAction Stop
Wait-Process -Id $launcher.ProcessId -Timeout 12 -ErrorAction SilentlyContinue
if ((Get-MeridianListener 3002) -or (Get-MeridianListener 8002)) {
    throw 'Shutdown incomplete. No replacement instance started.'
}
Write-Host 'Meridian stopped.'
