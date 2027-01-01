<#
.SYNOPSIS
    Register a Windows Scheduled Task that runs the DB backup daily.

.DESCRIPTION
    Creates task "HariharanTraders-DB-Backup" which runs
    scripts\backup-db.ps1 every day at -Time (default 21:00) as the current
    user. The task runs whether the user is logged in or not only if Windows
    has stored credentials; by default it runs in the current interactive
    session context (sufficient for a shop PC that stays logged in).

    Docker Desktop must be running at the scheduled time; -StartWhenAvailable
    makes Windows run a missed backup as soon as possible afterwards.

.PARAMETER Time
    Daily run time in 24-hour HH:MM format (default 21:00).

.PARAMETER Keep
    Number of dumps to retain (passed through to backup-db.ps1, default 14).

.PARAMETER OffsiteDir
    Optional folder to copy each dump to (e.g. a synced cloud-drive folder).

.PARAMETER ComposeFile
    Compose file the backup should target. Use docker-compose.prod.yml for the
    production/shop stack (default: dev docker-compose.yml discovery).

.EXAMPLE
    ./scripts/install-backup-task.ps1
    ./scripts/install-backup-task.ps1 -Time "22:30" -OffsiteDir "$env:USERPROFILE\OneDrive\HariharanBackups"
    ./scripts/install-backup-task.ps1 -ComposeFile docker-compose.prod.yml -OffsiteDir "$env:USERPROFILE\OneDrive\HariharanBackups"

    # Remove the task:
    Unregister-ScheduledTask -TaskName "HariharanTraders-DB-Backup" -Confirm:$false
#>
[CmdletBinding()]
param(
    [string]$Time = "21:00",
    [int]$Keep = 14,
    [string]$OffsiteDir = "",
    [string]$ComposeFile = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackupScript = Join-Path $PSScriptRoot "backup-db.ps1"

if (-not (Test-Path $BackupScript)) {
    throw "backup-db.ps1 not found next to this script: $BackupScript"
}

$argument = "-NoProfile -ExecutionPolicy Bypass -File `"$BackupScript`" -Keep $Keep"
if ($ComposeFile) {
    $argument += " -ComposeFile `"$ComposeFile`""
}
if ($OffsiteDir) {
    $argument += " -OffsiteDir `"$OffsiteDir`""
}

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $argument -WorkingDirectory $RepoRoot
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -DontStopOnIdleEnd `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) `
    -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 10)

Register-ScheduledTask `
    -TaskName "HariharanTraders-DB-Backup" `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Description "Daily PostgreSQL backup for Hariharan Traders (scripts/backup-db.ps1)." `
    -Force | Out-Null

Write-Host "[task] Scheduled task 'HariharanTraders-DB-Backup' registered for daily run at $Time." -ForegroundColor Green
Write-Host "[task] Command: powershell.exe $argument"
Write-Host "[task] Test it now:  Start-ScheduledTask -TaskName 'HariharanTraders-DB-Backup'"
Write-Host "[task] Remove it:    Unregister-ScheduledTask -TaskName 'HariharanTraders-DB-Backup' -Confirm:`$false"
