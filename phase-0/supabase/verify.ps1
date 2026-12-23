$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$cache = Join-Path $workspace '.local'
$bin = Join-Path $cache 'supabase-pg/node_modules/@embedded-postgres/windows-x64/native/bin'
$initdb = Join-Path $bin 'initdb.exe'
$pgCtl = Join-Path $bin 'pg_ctl.exe'
$testFile = Join-Path $PSScriptRoot 'inference.test.mjs'

if (!(Test-Path -LiteralPath $initdb) -or !(Test-Path -LiteralPath $pgCtl)) {
    throw 'Install the local test packages listed in docs/phase-0-handoff.md first.'
}

$cluster = New-Item -ItemType Directory -Path (Join-Path $cache ('phase0-pg-' + [guid]::NewGuid().ToString('N')))
$data = Join-Path $cluster.FullName 'data'
$log = Join-Path $cluster.FullName 'postgres.log'
$socket = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
$socket.Start()
$port = $socket.LocalEndpoint.Port
$socket.Stop()

# This cluster stores only test fixtures and listens on loopback.
& $initdb -D $data -U phase0_owner -A trust --encoding UTF8 --no-locale
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$previousPort = $env:TRAVEL_PHASE0_PG_PORT
$started = $false
$status = 1
try {
    & $pgCtl -D $data -l $log -o "-h 127.0.0.1 -p $port" -w -t 15 start
    if ($LASTEXITCODE -ne 0) { throw "Local PostgreSQL failed to start. See $log" }
    $started = $true
    $env:TRAVEL_PHASE0_PG_PORT = [string]$port
    node --test $testFile
    $status = $LASTEXITCODE
} finally {
    $env:TRAVEL_PHASE0_PG_PORT = $previousPort
    if ($started) {
        & $pgCtl -D $data -m fast -w -t 15 stop
        if ($LASTEXITCODE -ne 0) { $status = $LASTEXITCODE }
    }
}
exit $status
