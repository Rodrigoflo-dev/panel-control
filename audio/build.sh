#!/bin/sh
# Compila el ayudante de audio (requiere las Command Line Tools de Xcode).
# Se instala en el disco de la Mac: si vive en un disco externo, macOS lo
# bloquea al arrancar (el ayudante es "responsable de sí mismo" para el permiso).
set -e
cd "$(dirname "$0")"
DEST="$HOME/Library/Application Support/panel-control"
mkdir -p "$DEST"
swiftc -O -swift-version 5 panel-audio.swift -o "$DEST/panel-audio" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist
# Requisito fijo: el permiso de audio de macOS sobrevive a cada compilación.
codesign -s - -f --identifier local.panel-control.audio \
  -r='designated => identifier "local.panel-control.audio"' "$DEST/panel-audio"
echo "Listo: $DEST/panel-audio"
