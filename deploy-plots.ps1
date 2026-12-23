# Builds this working tree and copies it, set to read-only, into a
# Plots checkout, which serves it at /scxml-editor/ and embeds it in the machine
# System Info page. For local testing of unreleased viewer changes only: Plots
# release builds download the released scxml-editor-<tag>.zip pinned in its
# scxml-viewer.json (see .github/workflows/release.yml), and public/scxml-editor/
# is git-ignored there. Don't commit this output.
param(
    [string]$PlotsPath = "C:\Users\Saurabh Abhyankar\Work\Plots"
)

if (-not (Test-Path (Join-Path $PlotsPath "nuxt.config.ts"))) {
    Write-Error "Not a Plots checkout: $PlotsPath"
    exit 1
}
$dest = Join-Path $PlotsPath "public\scxml-editor"

if (Test-Path "out") {
    Remove-Item -Recurse -Force "out"
}

# Plots serves it under /scxml-editor, not at its site root (next.config.ts basePath).
$env:SCXML_EDITOR_BASE_PATH = "/scxml-editor"
try {
    npm run build
    $buildExitCode = $LASTEXITCODE
} finally {
    # Don't leave it set in a dot-sourced session: `npm run dev` would move to /scxml-editor.
    Remove-Item Env:SCXML_EDITOR_BASE_PATH -ErrorAction SilentlyContinue
}
if ($buildExitCode -ne 0) { exit $buildExitCode }

if (Test-Path $dest) {
    Remove-Item -Recurse -Force $dest
}
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item -Recurse -Force "out\*" "$dest\"

# The build is the normal editor; this file makes it the viewer (src/lib/runtime-config.ts).
# Plots' scripts/fetch-scxml-viewer.mjs writes the same for a released build.
# ASCII: Windows PowerShell's -Encoding utf8 would add a BOM.
Set-Content -Path (Join-Path $dest "config.json") -Value '{ "readOnly": true }' -Encoding ascii

Write-Host "Deployed read-only viewer to $dest"
