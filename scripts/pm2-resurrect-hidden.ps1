$ErrorActionPreference = "Stop"

$env:PM2_HOME = "C:\Users\bryan\.pm2"
$pm2 = "C:\Users\bryan\AppData\Roaming\npm\pm2.cmd"

if (-not (Test-Path $pm2)) {
    throw "PM2 executable not found at $pm2"
}

& $pm2 resurrect | Out-Null
