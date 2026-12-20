# Copia a extensao Lulu Revisao para o Premiere Pro. Nao precisa de Node nem npm.
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Src = Join-Path $ScriptDir "com.produtoralumos.lulu.cep"
$DestParent = Join-Path $env:APPDATA "Adobe\CEP\extensions"
$Dest = Join-Path $DestParent "com.produtoralumos.lulu.cep"

$manifest = Join-Path $Src "CSXS\manifest.xml"
$panel = Join-Path $Src "client\index.html"
$hostJsx = Join-Path $Src "host\index.jsx"
if (-not (Test-Path $manifest) -or -not (Test-Path $panel) -or -not (Test-Path $hostJsx)) {
  Write-Host "Nao encontrei a extensao compilada ao lado deste script."
  Write-Host "Descompacte o zip inteiro e rode o script de dentro da pasta Lulu-Premiere-CEP-v{{VERSAO}}."
  exit 1
}

Write-Host "Ativando PlayerDebugMode = 1 para CSXS 11 e 12 (Premiere 24, 25 e 26)..."
foreach ($version in @("11", "12")) {
  $key = "HKCU:\Software\Adobe\CSXS.$version"
  if (-not (Test-Path $key)) {
    New-Item -Path $key -Force | Out-Null
  }
  New-ItemProperty -Path $key -Name PlayerDebugMode -Value "1" -PropertyType String -Force | Out-Null
}

New-Item -ItemType Directory -Force -Path $DestParent | Out-Null
if (Test-Path $Dest) {
  Remove-Item -Recurse -Force $Dest
}
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
Copy-Item -Path (Join-Path $Src "*") -Destination $Dest -Recurse -Force
Copy-Item -Path (Join-Path $Src ".debug") -Destination (Join-Path $Dest ".debug") -Force

Write-Host ""
Write-Host "Extensao instalada em:"
Write-Host $Dest
Write-Host ""
Write-Host "Feche o Premiere Pro se ele estiver aberto e abra de novo."
Write-Host "O painel fica em: Janela > Extensoes > Lulu Revisao"
Write-Host ""
