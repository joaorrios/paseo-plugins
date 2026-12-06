#!/bin/zsh
set -euo pipefail

taskInstallerRoot=${0:A:h}
taskPluginSource="$taskInstallerRoot/smooth-chat"
taskPaseoHome=${PASEO_HOME:-$HOME/.paseo}
taskPluginParent="$taskPaseoHome/local-extensions"
taskPluginDestination="$taskPluginParent/smooth-chat"
taskPluginBackup="$taskPluginParent/smooth-chat-backup-$(date +%Y%m%d%H%M%S)-$$"
taskPaseoCli="/Applications/Paseo.app/Contents/Resources/bin/paseo"

if [[ ! -x "$taskPaseoCli" ]]; then
  taskPaseoCli="$HOME/Applications/Paseo.app/Contents/Resources/bin/paseo"
fi
if [[ ! -x "$taskPaseoCli" ]]; then
  print -u2 'Instale o Paseo oficial em Aplicativos antes de continuar.'
  exit 1
fi
if [[ ! -f "$taskPluginSource/paseo-plugin.json" ]] ||
   [[ "$(/usr/bin/plutil -extract id raw -o - "$taskPluginSource/paseo-plugin.json" 2>/dev/null)" != smooth-chat ]]; then
  print -u2 'Mantenha este instalador ao lado da pasta smooth-chat.'
  exit 1
fi
taskPluginAction=install
if taskConfigured=$(PASEO_HOME="$taskPaseoHome" "$taskPaseoCli" plugin ls smooth-chat --json 2>/dev/null); then
  taskConfiguredPath=$(print -r -- "$taskConfigured" | /usr/bin/plutil -extract 0.path raw -o - -)
  if [[ "$taskConfiguredPath" != "$taskPluginDestination" ]]; then
    print -u2 'Este ID já está instalado em outra pasta. A instalação existente foi preservada.'
    exit 1
  fi
  taskPluginAction=reload
fi

if [[ -e "$taskPluginDestination" ]]; then
  if [[ ! -f "$taskPluginDestination/paseo-plugin.json" ]] ||
     [[ "$(/usr/bin/plutil -extract id raw -o - "$taskPluginDestination/paseo-plugin.json" 2>/dev/null)" != smooth-chat ]]; then
    print -u2 'A pasta de destino já existe e não é uma instalação deste complemento.'
    exit 1
  fi
fi
mkdir -p "$taskPluginParent"
taskPluginStaging=$(mktemp -d "$taskPluginParent/.smooth-chat-install.XXXXXX")
trap '[[ ! -d "$taskPluginStaging" ]] || /bin/rm -r "$taskPluginStaging"' EXIT
/usr/bin/ditto "$taskPluginSource" "$taskPluginStaging"
if [[ -e "$taskPluginDestination" ]]; then
  mv "$taskPluginDestination" "$taskPluginBackup"
fi
mv "$taskPluginStaging" "$taskPluginDestination"

if [[ "$taskPluginAction" == reload ]]; then
  taskPluginArgument=smooth-chat
else
  taskPluginArgument="$taskPluginDestination"
fi
# Smooth Chat was Chat Plus (ID session-comments). Both must never run together, so the old one
# is turned off first; its data stays, and the new plugin copies it on start.
taskLegacyDisabled=0
if PASEO_HOME="$taskPaseoHome" "$taskPaseoCli" plugin ls session-comments --json 2>/dev/null | grep -q '"enabled": *true'; then
  PASEO_HOME="$taskPaseoHome" "$taskPaseoCli" plugin disable session-comments >/dev/null && taskLegacyDisabled=1
fi
if ! PASEO_HOME="$taskPaseoHome" "$taskPaseoCli" plugin "$taskPluginAction" "$taskPluginArgument"; then
  if [[ "$taskLegacyDisabled" == 1 ]]; then
    PASEO_HOME="$taskPaseoHome" "$taskPaseoCli" plugin enable session-comments >/dev/null || true
  fi
  mv "$taskPluginDestination" "$taskPluginParent/.smooth-chat-failed-$$"
  if [[ -d "$taskPluginBackup" ]]; then
    mv "$taskPluginBackup" "$taskPluginDestination"
  fi
  print -u2 'Não foi possível ativar o complemento. Abra o Paseo e execute o instalador novamente.'
  exit 1
fi
print 'Complemento instalado. O Paseo oficial continua recebendo suas atualizações normalmente.'
print 'Se os plugins estiverem desligados, ative-os nas configurações de Plugins do Paseo.'
print 'Se estiver atualizando o complemento, recarregue a janela do Paseo.'
if [[ "$taskLegacyDisabled" == 1 ]]; then
  print 'Chat Plus (session-comments) foi desligado; recarregue a janela do Paseo para o Smooth Chat assumir.'
fi
