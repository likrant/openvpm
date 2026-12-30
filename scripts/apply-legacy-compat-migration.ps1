param(
    [string]$DatabaseHost = 'postgresql-pgvector-shared.postgres.database.azure.com',
    [int]$DatabasePort = 5432,
    [string]$DatabaseName = 'openvpm',
    [string]$DatabaseUser = 'postgres'
)

# One-time bridge for Azure databases that used the earlier fork migration numbers.
# This script never drops data and refuses databases without the expected legacy history.
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$migrationDir = Join-Path $repoRoot 'packages/db/drizzle'
$runnerSql = Join-Path $repoRoot 'scripts/apply-legacy-compat-migration.sql'

if (-not (Test-Path -LiteralPath (Join-Path $migrationDir '0130_reconcile_legacy_fork_history.sql'))) {
    throw 'Compatibility migration file is missing.'
}

$securePassword = Read-Host 'PostgreSQL password' -AsSecureString
$plainPassword = [System.Net.NetworkCredential]::new('', $securePassword).Password

try {
    $env:PGPASSWORD = $plainPassword
    docker run --rm -i `
        -e PGPASSWORD `
        -e PGSSLMODE=require `
        --mount "type=bind,source=$migrationDir,target=/migration,readonly" `
        --mount "type=bind,source=$(Split-Path -Parent $runnerSql),target=/runner,readonly" `
        --entrypoint psql `
        postgres:16-alpine `
        --host=$DatabaseHost `
        --port=$DatabasePort `
        --username=$DatabaseUser `
        --dbname=$DatabaseName `
        --set=ON_ERROR_STOP=1 `
        --file=/runner/apply-legacy-compat-migration.sql

    if ($LASTEXITCODE -ne 0) {
        throw "Compatibility migration failed with exit code $LASTEXITCODE"
    }

    Write-Host 'Compatibility migration applied and registered.'
    Write-Host 'No data was dropped. Azure was changed only if this script was pointed at Azure.'
}
finally {
    $env:PGPASSWORD = $null
    $plainPassword = $null
    $securePassword = $null
}
