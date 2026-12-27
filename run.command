#!/bin/zsh
# Двойной клик: собирает приложение и открывает его.
cd "$(dirname "$0")" || exit 1
source ~/.zshrc >/dev/null 2>&1
[ -f ~/.cargo/env ] && source ~/.cargo/env

for tool in cargo npm; do
  command -v $tool >/dev/null || { echo "Не найден $tool. Установите Rust (rustup.rs) и Node.js (nodejs.org)."; read -k1; exit 1; }
done

npm install || { read -k1; exit 1; }
npm run tauri -- build --bundles app || { read -k1; exit 1; }
# иначе macOS просто покажет уже открытую старую версию
while pgrep -x dirizher >/dev/null; do
  echo "Старая версия ещё открыта. Закройте её (Cmd+Q) и нажмите любую клавишу."
  read -k1
done
open target/release/bundle/macos/Dirizher.app
