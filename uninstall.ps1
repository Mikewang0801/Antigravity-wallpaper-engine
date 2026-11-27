$ErrorActionPreference = 'Stop'
$PluginDir = Join-Path $env:USERPROFILE '.gemini\config\plugins\antigravity-wallpaper-engine'
if (Test-Path -LiteralPath $PluginDir) {
    Remove-Item -LiteralPath $PluginDir -Recurse -Force
    Write-Host 'Uninstalled Antigravity Wallpaper Engine (other plugins and chat history preserved).'
} else {
    Write-Host 'Antigravity Wallpaper Engine is not installed.'
}
