<#
.SYNOPSIS
    Create a compressed PostgreSQL backup of the Hariharan Traders database.

.DESCRIPTION
    Runs pg_dump *inside* the db container (custom compressed format, -Fc) and
    writes the dump to the host .\backups folder, which is bind-mounted to
    /backups in the db container. Safe to run while the app is running:
    pg_dump takes a consistent snapshot and does not block normal use.

    Old dumps beyond -Keep are deleted automatically. Optionally copies the new
    dump to an offsite folder (e.g. a OneDrive / Google Drive / USB path).

    Connection details (POSTGRES_USER / POSTGRES_DB) are read from .env when
    present; the password is not needed because pg_dump connects over the
    container's local Unix socket.

.PARAMETER Keep
    Number of most recent dumps to retain (default 14).

.PARAMETER OffsiteDir
    Optional folder to copy the new dump to after a successful backup. Old
    dumps in that folder beyond -Keep are also pruned.

.PARAMETER ComposeFile
    Optional compose file to use (e.g. docker-compose.prod.yml for the
    production stack). Defaults to docker compose's normal discovery
    (docker-compose.yml).

.EXAMPLE
    ./scripts/backup-db.ps1
    ./scripts/backup-db.ps1 -Keep 30 -OffsiteDir "$env:USERPROFILE\OneDrive\HariharanBackups"
    ./scripts/backup-db.ps1 -ComposeFile docker-compose.prod.yml -OffsiteDir D:\USB\ht-backups
#>
[CmdletBinding()]
param(
    [string]$DbName = "",
    [string]$DbUser = "",
    [int]$Keep = 14,
    [string]$OffsiteDir = "",
    [string]$ComposeFile = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

# Point every `docker compose` call in this process at the chosen stack.
if ($ComposeFile) {
    $env:COMPOSE_FILE = $ComposeFile
    Write-Host "[backup] Using compose file: $ComposeFile"
}

# Compose writes progress to stderr; under $ErrorActionPreference='Stop'
# PowerShell 5.1 can treat that as a terminating NativeCommandError. Merge
# stderr and judge success from the real exit code.
function Invoke-Compose {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$ComposeArgs,
        [switch]$AllowFailure
    )
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $exitCode = 0
    try {
        & docker compose @ComposeArgs 2>&1 | ForEach-Object { Write-Host "$_" }
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousEap
    }
    if ($exitCode -ne 0 -and -not $AllowFailure) {
        throw "docker compose $($ComposeArgs -join ' ') failed (exit code $exitCode)."
    }
    return $exitCode
}

# --- Resolve database / user from .env if not passed explicitly -------------
$envFile = Join-Path $RepoRoot ".env"
if (Test-Path $envFile) {
    foreach ($line in Get-Content $envFile) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
            $key = $Matches[1]
            $val = $Matches[2].Trim('"').Trim("'")
            switch ($key) {
                "POSTGRES_DB"   { if (-not $DbName) { $DbName = $val } }
                "POSTGRES_USER" { if (-not $DbUser) { $DbUser = $val } }
            }
        }
    }
}
if (-not $DbName) { $DbName = "hariharan" }
if (-not $DbUser) { $DbUser = "hariharan" }

$BackupDir = Join-Path $RepoRoot "backups"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$fileName = "hariharan-$DbName-$stamp.dump"
$containerPath = "/backups/$fileName"
$hostPath = Join-Path $BackupDir $fileName

Write-Host "[backup] Dumping database '$DbName' (user '$DbUser') ..."
$dumpExit = Invoke-Compose -AllowFailure -ComposeArgs @(
    'exec', '-T', 'db', 'pg_dump', '-U', $DbUser, '-d', $DbName,
    '-Fc', '--no-owner', '-f', $containerPath
)
if ($dumpExit -ne 0) {
    throw "pg_dump failed with exit code $dumpExit. Is the db container running? (docker compose ps)"
}

if (-not (Test-Path $hostPath)) {
    throw "Backup finished but the dump file is missing on the host: $hostPath"
}
$sizeBytes = (Get-Item $hostPath).Length
if ($sizeBytes -le 0) {
    throw "Backup file is empty: $hostPath"
}
$sizeKb = [math]::Round($sizeBytes / 1KB, 1)
Write-Host "[backup] OK: $hostPath ($sizeKb KB)"

# --- Retention: keep the newest -Keep dumps for this database ---------------
$allDumps = Get-ChildItem -Path $BackupDir -Filter "hariharan-$DbName-*.dump" -File |
    Sort-Object LastWriteTime -Descending
$oldDumps = $allDumps | Select-Object -Skip $Keep
foreach ($old in $oldDumps) {
    Remove-Item $old.FullName -Force
    Write-Host "[backup] Removed old backup: $($old.Name)"
}

# --- Optional offsite copy ---------------------------------------------------
if ($OffsiteDir) {
    New-Item -ItemType Directory -Force -Path $OffsiteDir | Out-Null
    Copy-Item $hostPath -Destination $OffsiteDir -Force
    Write-Host "[backup] Offsite copy: $(Join-Path $OffsiteDir $fileName)"

    # Apply the same retention to the offsite folder so a synced cloud drive
    # or USB disk does not accumulate dumps forever.
    $offsiteDumps = Get-ChildItem -Path $OffsiteDir -Filter "hariharan-$DbName-*.dump" -File |
        Sort-Object LastWriteTime -Descending
    $oldOffsite = $offsiteDumps | Select-Object -Skip $Keep
    foreach ($old in $oldOffsite) {
        Remove-Item $old.FullName -Force
        Write-Host "[backup] Removed old offsite backup: $($old.Name)"
    }
}

$remaining = @(Get-ChildItem -Path $BackupDir -Filter "*.dump" -File).Count
Write-Host "[backup] Done. $remaining dump(s) currently in $BackupDir"
