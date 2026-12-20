# Instala a extensao CEP em modo debug no Premiere Pro (Windows).
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PkgDir = Resolve-Path (Join-Path $ScriptDir "..")
$Root = Resolve-Path (Join-Path $PkgDir "..\..")
$Dist = Join-Path $PkgDir "dist"
$DestParent = Join-Path $env:APPDATA "Adobe\CEP\extensions"
$Dest = Join-Path $DestParent "com.lumos.lulu.review"

Write-Host "Habilitando PlayerDebugMode para CSXS 11 e 12..."
foreach ($version in @("11", "12")) {
  $key = "HKCU:\Software\Adobe\CSXS.$version"
  if (-not (Test-Path $key)) {
    New-Item -Path $key -Force | Out-Null
  }
  New-ItemProperty -Path $key -Name PlayerDebugMode -Value "1" -PropertyType String -Force | Out-Null
}

$manifest = Join-Path $Dist "CSXS\manifest.xml"
if (-not (Test-Path $manifest)) {
  Write-Host "Gerando o build..."
  Push-Location $Root
  try {
    npm run build
  } finally {
    Pop-Location
  }
}

New-Item -ItemType Directory -Force -Path $DestParent | Out-Null
if (Test-Path $Dest) {
  Remove-Item -Recurse -Force $Dest
}

$linked = $false
try {
  New-Item -ItemType SymbolicLink -Path $Dest -Target $Dist | Out-Null
  $linked = $true
} catch {
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  Copy-Item -Path (Join-Path $Dist "*") -Destination $Dest -Recurse -Force
}

if ($linked) {
  Write-Host "Extensao ligada em:"
} else {
  Write-Host "Symlink indisponivel. Extensao copiada em:"
}
Write-Host $Dest
Write-Host "Feche e abra o Premiere Pro. O painel fica em Janela > Extensoes > Lulu Revisao."
