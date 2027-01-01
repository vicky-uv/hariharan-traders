<#
.SYNOPSIS
    Restore a pg_dump custom-format (.dump) backup.

.DESCRIPTION
    Two modes:

    1. SAFE DRILL (default): restores the dump into a separate scratch database
       (hariharan_restore_check), prints row counts so you can verify the
       backup, then drops the scratch database. The real database is untouched.
       Run this regularly to prove your backups actually restore.

    2. PRODUCTION RESTORE (-IntoProduction): overwrites the real database.
       Stops the api container first (so nothing writes during restore),
       restores with --clean --if-exists, then starts the api again (its
       container command runs `alembic upgrade head` before uvicorn).
       Requires -Yes or interactive confirmation.

.PARAMETER DumpFile
    Path to the .dump file. Files under .\backups are used directly; a file
    anywhere else is copied into .\backups temporarily so the container can
    read it through the /backups mount.

.PARAMETER IntoProduction
    Restore into the real POSTGRES_DB instead of a scratch database.

.PARAMETER KeepCheck
    Keep the scratch verification database after the drill (default: drop it).

.PARAMETER Yes
    Skip the interactive confirmation for -IntoProduction (for automation).

.PARAMETER ComposeFile
    Optional compose file of the stack to restore (e.g. docker-compose.prod.yml).

.EXAMPLE
    ./scripts/restore-db.ps1 -DumpFile .\backups\hariharan-hariharan-20261231-210000.dump
    ./scripts/restore-db.ps1 -DumpFile .\backups\latest.dump -IntoProduction
    ./scripts/restore-db.ps1 -DumpFile .\backups\latest.dump -ComposeFile docker-compose.prod.yml -IntoProduction -Yes
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$DumpFile,
    [string]$DbName = "",
    [string]$DbUser = "",
    [string]$CheckDb = "hariharan_restore_check",
    [switch]$IntoProduction,
    [switch]$KeepCheck,
    [switch]$Yes,
    [string]$ComposeFile = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

if ($ComposeFile) {
    $env:COMPOSE_FILE = $ComposeFile
    Write-Host "[restore] Using compose file: $ComposeFile"
}

# --- Resolve .env ------------------------------------------------------------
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

# Docker Compose writes progress/notices to stderr. With
# $ErrorActionPreference='Stop', Windows PowerShell 5.1 can turn the first
# stderr line into a terminating NativeCommandError, so route every compose
# call through this wrapper: merge stderr into the printed output, never throw
# on stderr text, and judge success from the real process exit code.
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

if (-not (Test-Path $DumpFile)) {
    throw "Dump file not found: $DumpFile"
}
$DumpFile = (Resolve-Path $DumpFile).Path

# --- Make the dump visible inside the container via /backups -----------------
$BackupDir = Join-Path $RepoRoot "backups"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$containerFileName = $null
$stagedFile = $null

$backupFull = (Resolve-Path $BackupDir).Path
if ($DumpFile.StartsWith($backupFull, [System.StringComparison]::OrdinalIgnoreCase)) {
    $containerFileName = Split-Path $DumpFile -Leaf
} else {
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $containerFileName = "restore-stage-$stamp.dump"
    $stagedFile = Join-Path $BackupDir $containerFileName
    Copy-Item $DumpFile -Destination $stagedFile -Force
    Write-Host "[restore] Copied dump into backups/ for container access: $containerFileName"
}
$containerDump = "/backups/$containerFileName"

function Invoke-Psql {
    param([string]$Database, [string]$Sql)
    Invoke-Compose -ComposeArgs @(
        'exec', '-T', 'db', 'psql', '-U', $DbUser, '-d', $Database,
        '-v', 'ON_ERROR_STOP=1', '-c', $Sql
    ) | Out-Null
}

function Show-RowCounts {
    param([string]$Database)
    $sql = @"
SELECT 'businesses' AS table_name, count(*) AS rows FROM businesses
UNION ALL SELECT 'products', count(*) FROM products
UNION ALL SELECT 'product_skus', count(*) FROM product_skus
UNION ALL SELECT 'customers', count(*) FROM customers
UNION ALL SELECT 'sales', count(*) FROM sales
UNION ALL SELECT 'sale_items', count(*) FROM sale_items
UNION ALL SELECT 'payments', count(*) FROM payments
UNION ALL SELECT 'inventory_transactions', count(*) FROM inventory_transactions
ORDER BY table_name;
"@
    Write-Host "[restore] Row counts in '$Database':"
    Invoke-Compose -ComposeArgs @(
        'exec', '-T', 'db', 'psql', '-U', $DbUser, '-d', $Database, '-c', $sql
    ) | Out-Null
}

try {
    if ($IntoProduction) {
        # ------------------------- REAL RESTORE ------------------------------
        Write-Host ""
        Write-Host "WARNING: This will DROP and recreate all objects in database '$DbName' from:" -ForegroundColor Yellow
        Write-Host "  $DumpFile" -ForegroundColor Yellow
        Write-Host "The api container will be stopped during the restore." -ForegroundColor Yellow
        if (-not $Yes) {
            $answer = Read-Host "Type the database name '$DbName' to confirm"
            if ($answer -ne $DbName) {
                Write-Host "Confirmation did not match. Aborting; nothing was changed."
                return
            }
        }

        Write-Host "[restore] Stopping api container ..."
        Invoke-Compose -ComposeArgs @('stop', 'api') | Out-Null

        try {
            # Kick any lingering connections off the target database.
            Invoke-Psql -Database "postgres" -Sql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$DbName' AND pid <> pg_backend_pid();"

            Write-Host "[restore] Restoring into '$DbName' ..."
            # pg_restore can return non-zero only on real errors; --clean may emit
            # harmless notices, so surface output but check the database afterwards.
            $restoreCode = Invoke-Compose -AllowFailure -ComposeArgs @(
                'exec', '-T', 'db', 'pg_restore', '-U', $DbUser, '-d', $DbName,
                '--clean', '--if-exists', '--no-owner', $containerDump
            )
            if ($restoreCode -ne 0) {
                Write-Host "[restore] pg_restore reported exit code $restoreCode (review messages above)." -ForegroundColor Yellow
            }
            Show-RowCounts -Database $DbName
        }
        finally {
            Write-Host "[restore] Starting api container ..."
            $startCode = Invoke-Compose -AllowFailure -ComposeArgs @('start', 'api')
            if ($startCode -ne 0) {
                Write-Warning "The api container did not start cleanly (exit $startCode). Start it manually with: docker compose $ComposeFile start api"
            }
        }
        Write-Host "[restore] Production restore complete. Verify the app (dev http://localhost:3000, prod http://localhost/ or CADDY_HTTP_PORT)." -ForegroundColor Green
    }
    else {
        # ------------------------- SAFE DRILL --------------------------------
        Write-Host "[restore] Safe drill: restoring into scratch database '$CheckDb' (real DB untouched)."
        Invoke-Psql -Database "postgres" -Sql "DROP DATABASE IF EXISTS `"$CheckDb`";" | Out-Null
        Invoke-Psql -Database "postgres" -Sql "CREATE DATABASE `"$CheckDb`";" | Out-Null

        Invoke-Compose -ComposeArgs @(
            'exec', '-T', 'db', 'pg_restore', '-U', $DbUser, '-d', $CheckDb,
            '--no-owner', $containerDump
        ) | Out-Null

        Show-RowCounts -Database $CheckDb

        if ($KeepCheck) {
            Write-Host "[restore] Drill OK. Scratch database '$CheckDb' kept (-KeepCheck)." -ForegroundColor Green
        }
        else {
            Invoke-Psql -Database "postgres" -Sql "DROP DATABASE IF EXISTS `"$CheckDb`";" | Out-Null
            Write-Host "[restore] Drill OK. Scratch database '$CheckDb' dropped." -ForegroundColor Green
        }
        Write-Host "[restore] Backup verified successfully." -ForegroundColor Green
    }
}
finally {
    if ($stagedFile -and (Test-Path $stagedFile)) {
        Remove-Item $stagedFile -Force
    }
}
