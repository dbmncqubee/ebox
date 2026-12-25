#!/bin/sh
# Знімки дошок віджетів: ./shoot.sh [now tier1 A B C compare]
CH="/c/Program Files/Google/Chrome/Application/chrome.exe"
D="C:/Users/dbmncqubee/Documents/ebox/ux-plan/widgets-2026-12-18"
for s in ${@:-now tier1 A B C compare}; do
  "$CH" --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files --force-device-scale-factor=1 --window-size=1640,1040 --screenshot="$D/shots/$s.png" "file:///$D/mock.html#$s" < /dev/null 2>/dev/null
done
