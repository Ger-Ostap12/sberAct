# Единая проверка перед коммитом и перед сборкой: один запуск, один код возврата.
# Ступени по возрастанию цены — отказ виден раньше, чем доходит до golden.
#
#   .\scripts\check.ps1             ruff, быстрые тесты, инструменты (~6 минут)
#   .\scripts\check.ps1 -Full       плюс golden и ожидания (~20 минут)
#   .\scripts\check.ps1 -Everything плюс весь pytest и node-тесты (~50 минут)
#
# Имена переменных латиницей намеренно: Windows PowerShell 5.1 читает .ps1 без
# BOM как ANSI, и кириллица в идентификаторах ломает разбор файла.

[CmdletBinding()]
param(
    [switch]$Full,
    [switch]$Everything
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'python-backend'
$python = Join-Path $backend 'venv\Scripts\python.exe'
$ruff = Join-Path $backend 'venv\Scripts\ruff.exe'

if (-not (Test-Path $python)) {
    Write-Host "Нет venv бэкенда: $python" -ForegroundColor Red
    exit 2
}

$results = [System.Collections.Generic.List[object]]::new()

function Invoke-Step {
    param([string]$Name, [scriptblock]$Action, [switch]$Optional)

    Write-Host ''
    Write-Host "== $Name" -ForegroundColor Cyan
    $watch = [Diagnostics.Stopwatch]::StartNew()
    & $Action
    $code = $LASTEXITCODE
    $watch.Stop()
    $state = if ($code -eq 0) { 'ok' } elseif ($Optional) { 'пропущен' } else { 'ОТКАЗ' }
    $results.Add([pscustomobject]@{
        Шаг = $Name; Состояние = $state; Код = $code
        Секунд = [int]$watch.Elapsed.TotalSeconds
    })
    if ($code -ne 0 -and -not $Optional) {
        Write-Host "  отказ, код $code" -ForegroundColor Red
    }
}

Push-Location $backend
try {
    # Гейт — тот же фатальный набор, что в CI (windows.yml): синтаксис и
    # необъявленные имена. Полный аудит показывается рядом справочно: его
    # 23 замечания известны и разбираются в блоке 8, красным он быть не должен.
    Invoke-Step 'ruff (фатальное)' { & $ruff check app/ --select E9,F63,F7,F82 }
    Invoke-Step 'ruff (полный аудит)' { & $ruff check app/ --statistics } -Optional
    Invoke-Step 'pytest -m fast' { & $python -u -m pytest -m fast -q }

    if ($Full -or $Everything) {
        Invoke-Step 'pytest -m golden' { & $python -u -m pytest -m golden -q }
        Invoke-Step 'ожидания' { & $python -u tests/expected/check_expectations.py }
    }
    if ($Everything) {
        Invoke-Step 'pytest целиком' { & $python -u -m pytest -q }
    }

    Invoke-Step 'аномалии актов' { & $python -u tools/act_anomalies.py }
    Invoke-Step 'инварианты разбора' { & $python -u tools/parse_invariants.py }
    Invoke-Step 'размеры и сложность' { & $python -u tools/code_metrics.py --no-ruff }

    # Появится в блоке 5 вместе с правилами границ; до тех пор шага просто нет.
    $importLinter = Join-Path $backend 'venv\Scripts\lint-imports.exe'
    if ((Test-Path $importLinter) -and (Test-Path (Join-Path $backend '.importlinter'))) {
        Invoke-Step 'границы слоёв' { & $importLinter }
    }
}
finally {
    Pop-Location
}

if ($Everything) {
    Push-Location $root
    try {
        # Jest сюда не включён: две давние красных по таймауту
        # (DocumentAnalysis.dduAwards и partialAwards) делали бы проверку
        # всегда красной. Фронт проверяется отдельно, пока они не починены.
        Invoke-Step 'node: апдейтер' { & npm run --silent test:updater }
        Invoke-Step 'node: диагностика' { & npm run --silent test:diagnostics }
    }
    finally {
        Pop-Location
    }
}

Write-Host ''
$results | Format-Table -AutoSize
$failed = @($results | Where-Object { $_.Состояние -eq 'ОТКАЗ' })
if ($failed.Count -gt 0) {
    Write-Host ("Отказов: {0} ({1})" -f $failed.Count, ($failed.Шаг -join ', ')) -ForegroundColor Red
    exit 1
}
Write-Host 'Все проверки пройдены' -ForegroundColor Green
exit 0
