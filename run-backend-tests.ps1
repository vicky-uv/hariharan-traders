#Requires -Version 5.1
<#
  Runs the backend pytest suite against an isolated Postgres database
  (hariharan_test) inside a one-off API container.

  The test database is created automatically if it does not exist.
  The development database is never touched.

  Usage (from the repo root):
      ./run-backend-tests.ps1
#>
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

$DbUser = if ($env:POSTGRES_USER) { $env:POSTGRES_USER } else { "hariharan" }
$TestDb = "hariharan_test"

Write-Host "==> Ensuring test database '$TestDb' exists" -ForegroundColor Cyan
$exists = (docker compose exec -T db psql -U $DbUser -d postgres -tAc `
    "SELECT 1 FROM pg_database WHERE datname='$TestDb'").Trim()
if ($LASTEXITCODE -ne 0) {
    throw "Could not reach the 'db' container. Start the stack first: docker compose up -d db"
}
if ($exists -ne "1") {
    docker compose exec -T db psql -U $DbUser -d postgres -c "CREATE DATABASE $TestDb;" | Out-Null
    Write-Host "    Created database $TestDb" -ForegroundColor Green
}

Write-Host "==> Running pytest in a one-off api container" -ForegroundColor Cyan
# Replace whatever database name is in DATABASE_URL with the test database.
docker compose run --rm api sh -c 'export DATABASE_URL=${DATABASE_URL%/*}/hariharan_test && pip install -q -r requirements-dev.txt && pytest'
exit $LASTEXITCODE
