param(
    [switch]$Shortcut,
    [string]$Exe,
    [string]$Proxy,
    [string]$Steam,
    [string[]]$Library
)

$ErrorActionPreference = 'Stop'
$RepoDir = $PSScriptRoot
$PluginId = 'antigravity-wallpaper-engine'
$PluginDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\$PluginId"
$SidecarDir = Join-Path $PluginDir 'sidecars\wallpaper'

function Test-Node22($Bin) {
    if (-not $Bin -or -not (Test-Path -LiteralPath $Bin)) { return $false }
    try {
        $ver = & $Bin -p "Number(process.versions.node.split('.')[0]) >= 22" 2>$null
        return ($ver -eq 'true')
    } catch {
        return $false
    }
}

$NodeBin = $null
$cmdNode = Get-Command node.exe -ErrorAction SilentlyContinue
if ($cmdNode -and (Test-Node22 $cmdNode.Source)) {
    $NodeBin = $cmdNode.Source
}
if (-not $NodeBin) {
    $agyNode = Join-Path $env:APPDATA 'Antigravity\bin\agy-node.exe'
    if (Test-Node22 $agyNode) { $NodeBin = $agyNode }
}
if (-not $NodeBin) {
    throw 'Node.js >= 22 not found. Please install Node.js 22+ or start Antigravity first.'
}

New-Item -ItemType Directory -Path $PluginDir -Force | Out-Null
New-Item -ItemType Directory -Path $SidecarDir -Force | Out-Null

foreach ($item in @('src', 'public', 'scripts', 'test', 'imgs', 'plugin.json', 'package.json', 'README.md', 'LICENSE', '.nvmrc')) {
    $srcPath = Join-Path $RepoDir $item
    if (Test-Path -LiteralPath $srcPath) {
        $dstPath = Join-Path $PluginDir $item
        if (Test-Path -LiteralPath $dstPath) { Remove-Item -LiteralPath $dstPath -Recurse -Force }
        Copy-Item -LiteralPath $srcPath -Destination $dstPath -Recurse -Force
    }
}

$cliPath = Join-Path $PluginDir 'src\cli.js'
$sidecarObj = @{
    command = $NodeBin
    args = @($cliPath)
    restart_policy = 'always'
    display_name = 'Antigravity Wallpaper Engine'
    description = 'Background Wallpaper Engine Video/Web/Scene & custom wallpaper service.'
    has_web_ui = $false
    agent_permissions = @{ allows_user_interactions = $false }
}
$sidecarObj | ConvertTo-Json -Depth 5 | Set-Content -Path (Join-Path $SidecarDir 'sidecar.json') -Encoding UTF8

Write-Host "Installed Antigravity Wallpaper Engine to: $PluginDir"

if ($Shortcut) {
    $shortcutScript = Join-Path $RepoDir 'scripts\create-shortcut.ps1'
    $params = @{}
    if ($Exe) { $params.Exe = $Exe }
    if ($Proxy) { $params.Proxy = $Proxy }
    if ($Steam) { $params.Steam = $Steam }
    if ($Library) { $params.Library = $Library }
    & $shortcutScript @params
}

Write-Host 'Please restart Antigravity (or launch via shortcut with remote debugging enabled) to apply.'
