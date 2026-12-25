#!/bin/sh
# Знімки екранів макета: PAGE=mock2.html ./shoot.sh [id ...] (без аргументів — усі з mock.html)
CH="/c/Program Files/Google/Chrome/Application/chrome.exe"
D="C:/Users/dbmncqubee/Documents/ebox/ux-plan/borg-2026-12-18"
ALL="now-pc now-phone now-pay-pc a-pay-pc a-pay-phone a-cust-pc a-cust-phone b-doc-pc b-doc-phone b-print-pc b-print-phone b-cust-pc b-cust-phone c-debts-pc c-debts-phone c-limit-pc c-limit-phone"
for s in ${@:-$ALL}; do
  case $s in
    d8-after-pc|d8-disc-pc|d16-form-pc) W=1280,1300;;
    d8-after-phone|d8-disc-phone|d16-form-phone) W=375,1290;;
    d17-after-phone|d18-after-phone) W=375,900;;
    d19-ask-phone|d19-accept-phone) W=375,960;;
    d8-before-phone|d5-after-phone|d5-before-phone|d12-after-phone|d11-after-phone) W=375,1000;;
    *phone) W=375,812;;
    *) W=1280,800;;
  esac
  "$CH" --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files --force-device-scale-factor=1 --window-size=$W --screenshot="$D/shots/$s.png" "file:///$D/${PAGE:-mock.html}#$s" 2>/dev/null
done
