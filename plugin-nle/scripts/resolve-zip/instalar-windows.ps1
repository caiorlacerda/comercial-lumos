# Instala o plugin Lulu Revisao no DaVinci Resolve Studio (Windows). Nao precisa de Node nem npm.
# A pasta de plugins do Resolve e do sistema (ProgramData): precisa do PowerShell como administrador.
param([switch]$Elevado)
$ErrorActionPreference = "Stop"

$Id = "com.produtoralumos.lulu.resolve"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Src = Join-Path $ScriptDir $Id
$ResolveDir = Join-Path $env:PROGRAMDATA "Blackmagic Design\DaVinci Resolve\Support"
$PluginsDir = Join-Path $ResolveDir "Workflow Integration Plugins"
$Dest = Join-Path $PluginsDir $Id
$NodeSample = Join-Path $ResolveDir "Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node"

function Pausar {
  if ($Elevado) { Read-Host "Pressione Enter para fechar" | Out-Null }
}

foreach ($arquivo in @("manifest.xml", "main.js", "preload.js", "client\index.html")) {
  if (-not (Test-Path (Join-Path $Src $arquivo))) {
    Write-Host "Nao encontrei o plugin compilado ao lado deste script (faltou $arquivo)."
    Write-Host "Descompacte o zip inteiro e rode o script de dentro da pasta Lulu-DaVinci-Resolve-v{{VERSAO}}."
    Pausar
    exit 1
  }
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  if ($Elevado) {
    Write-Host "Nao consegui obter permissao de administrador."
    Write-Host "Abra o PowerShell como administrador (botao direito > Executar como administrador) e rode:"
    Write-Host "  powershell -ExecutionPolicy Bypass -File .\instalar-windows.ps1"
    Pausar
    exit 1
  }
  Write-Host "A pasta de plugins do DaVinci Resolve e do sistema. O Windows vai pedir permissao de administrador."
  try {
    Start-Process -FilePath "powershell.exe" -Verb RunAs -Wait -ArgumentList @(
      "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$($MyInvocation.MyCommand.Path)`"", "-Elevado"
    )
  } catch {
    Write-Host ""
    Write-Host "A permissao foi recusada. Abra o PowerShell como administrador (botao direito > Executar como administrador),"
    Write-Host "entre na pasta descompactada e rode:"
    Write-Host "  powershell -ExecutionPolicy Bypass -File .\instalar-windows.ps1"
    exit 1
  }
  exit 0
}

if (-not (Test-Path $ResolveDir)) {
  Write-Host "Aviso: nao encontrei o DaVinci Resolve em:"
  Write-Host "  $ResolveDir"
  Write-Host "Vou instalar mesmo assim, mas confira se o DaVinci Resolve Studio esta instalado neste computador."
  Write-Host ""
}

New-Item -ItemType Directory -Force -Path $PluginsDir | Out-Null
if (Test-Path $Dest) {
  Remove-Item -Recurse -Force $Dest
}
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
Copy-Item -Path (Join-Path $Src "*") -Destination $Dest -Recurse -Force
if (Test-Path $NodeSample) {
  Copy-Item -Path $NodeSample -Destination (Join-Path $Dest "WorkflowIntegration.node") -Force
}

Write-Host ""
Write-Host "Plugin instalado em:"
Write-Host $Dest
Write-Host ""
if (Test-Path (Join-Path $Dest "WorkflowIntegration.node")) {
  Write-Host "Modulo da Blackmagic (WorkflowIntegration.node) copiado da pasta Developer do Resolve."
} else {
  Write-Host "Aviso: nao encontrei o WorkflowIntegration.node da Blackmagic neste computador:"
  Write-Host "  $NodeSample"
  Write-Host "O plugin so funciona no DaVinci Resolve Studio (versao paga). Confira se voce instalou o Studio,"
  Write-Host "baixado do site da Blackmagic, e se a pasta Developer veio com ele. Sem o modulo, o painel abre,"
  Write-Host "mas mostra que nao conseguiu conectar ao DaVinci Resolve."
}
Write-Host ""
Write-Host "Feche o DaVinci Resolve Studio e abra de novo."
Write-Host "O painel fica em: Workspace > Workflow Integrations > Lulu Revisao"
Write-Host ""
Pausar
