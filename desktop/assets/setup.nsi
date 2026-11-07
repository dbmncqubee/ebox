; Інсталятор EBox — заставка. Сам інсталятор (вікна в стилі сайту) — це EBox.exe --ebox-setup (src/setup/setup.js),
; а цей файл лише розпаковує програму в тимчасову папку, показуючи маленьке вікно з прогресом, і запускає її.
;
;   EBox-Setup-<версія>.exe                     встановлення (вікно інсталятора)
;   EBox-Setup-<версія>.exe --ebox-update ...   оновлення з програми (див. src/updater.js)
;   EBox-Setup-<версія>.exe --updated /S ...    оновлення від старих версій (electron-updater, до 1.0.9)
;
; Збирає electron-builder (nsis.script у package.json): він передає ${APP_64} (архів програми 7z), ${VERSION},
; ${APP_GUID}, ${MUI_ICON} і підключає плагіни (nsis7z, StdUtils). Усі параметри командного рядка передаються далі.

Unicode true
ManifestDPIAware true
RequestExecutionLevel admin
XPStyle on
SilentInstall normal
ShowInstDetails nevershow
AutoCloseWindow true
CRCCheck on
Name "${PRODUCT_NAME}"
Caption "${PRODUCT_NAME}"
BrandingText " "
!ifdef MUI_ICON
  Icon "${MUI_ICON}"
!endif

!include LogicLib.nsh
!include WinMessages.nsh
!include FileFunc.nsh
!include x64.nsh

Page instfiles "" HideInnerPage

Var dpi
Var dark
Var update
Var params
Var ready
Var hTrack
Var hFill
Var hFillL
Var hFillR
Var capW
Var capS
Var barX
Var barY
Var barW
Var barH
Var hPct
Var hSub
Var fTitle
Var fText
Var fSmall
Var hBg

!define TEXT_L 0x0F0F11
!define TEXT_D 0xFFFFFF
!define MUTED_L 0x71717A
!define MUTED_D 0xA1A1AA

; логічні пікселі (96 dpi) → пікселі екрана
!macro PX OUT V
  IntOp ${OUT} ${V} * $dpi
  IntOp ${OUT} ${OUT} / 96
!macroend

; підпис: текст, x, y, ширина, висота, шрифт, колір тексту, стиль → handle у $0
!macro LABEL TEXT X Y W H FONT COLOR_L COLOR_D STYLE
  !insertmacro PX $R1 ${X}
  !insertmacro PX $R2 ${Y}
  !insertmacro PX $R3 ${W}
  !insertmacro PX $R4 ${H}
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "${TEXT}", i ${STYLE}, i R1, i R2, i R3, i R4, p $HWNDPARENT, p 0, p 0, p 0) p .r0'
  SendMessage $0 ${WM_SETFONT} ${FONT} 1
  ${If} $dark == 1
    SetCtlColors $0 ${COLOR_D} 0x18181B
  ${Else}
    SetCtlColors $0 ${COLOR_L} 0xFFFFFF
  ${EndIf}
!macroend

Function .onInit
  ; старий оновлювач запускає з /S — заставку все одно показуємо
  SetSilent normal
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "EBox працює лише на 64-бітній Windows 10 / 11."
    Abort
  ${EndIf}
  ${GetParameters} $params
  StrCpy $update 0
  ClearErrors
  ${GetOptions} $params "--ebox-update" $0
  ${IfNot} ${Errors}
    StrCpy $update 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $params "--updated" $0
  ${IfNot} ${Errors}
    StrCpy $update 1
  ${EndIf}
  ; тема Windows: темна чи світла
  StrCpy $dark 0
  ClearErrors
  ReadRegDWORD $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" "AppsUseLightTheme"
  ${IfNot} ${Errors}
  ${AndIf} $0 == 0
    StrCpy $dark 1
  ${EndIf}
  InitPluginsDir
  ; логотип і кінці смужки прогресу (BMP під кожен масштаб екрана й тему — scripts/splash-assets.mjs)
  SetOutPath $PLUGINSDIR
  File "${BUILD_RESOURCES_DIR}\splash\*.bmp"
FunctionEnd

; згладжений кінець смужки (BMP-півколо) у точці X → handle у OUT
!macro CAP OUT FILE X
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x5400020E, i ${X}, i $barY, i $capW, i $barH, p $HWNDPARENT, p 0, p 0, p 0) p .r0'
  System::Call 'user32::LoadImageW(p 0, w "${FILE}", i 0, i 0, i 0, i 0x10) p .r9'
  SendMessage $0 0x172 0 $9
  StrCpy ${OUT} $0
!macroend

; Вікно-заставка: без рамки Windows, 440 × 150, по центру екрана, кольори й шрифт — як у програми
Function .onGUIInit
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r0'
  ${If} $0 < 96
    System::Call 'user32::GetDC(p 0) p .r1'
    System::Call 'gdi32::GetDeviceCaps(p r1, i 90) i .r0'
    System::Call 'user32::ReleaseDC(p 0, p r1)'
  ${EndIf}
  ${If} $0 < 96
    StrCpy $0 96
  ${EndIf}
  StrCpy $dpi $0

  ; усе стандартне (кнопки, підписи, рамки) ховаємо
  StrCpy $1 0
  loop:
    FindWindow $1 "" "" $HWNDPARENT $1
    StrCmp $1 0 +4
    ShowWindow $1 ${SW_HIDE}
    System::Call 'user32::SetWindowPos(p r1, p 0, i 0, i 0, i 0, i 0, i 0x0014)'
    Goto loop

  ; рамка: WS_POPUP | WS_VISIBLE | WS_CLIPCHILDREN | WS_BORDER
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i 0x92800000)'
  !insertmacro PX $2 440
  !insertmacro PX $3 150
  System::Call 'user32::GetSystemMetrics(i 0) i .r4'
  System::Call 'user32::GetSystemMetrics(i 1) i .r5'
  IntOp $4 $4 - $2
  IntOp $4 $4 / 2
  IntOp $5 $5 - $3
  IntOp $5 $5 / 2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r4, i r5, i r2, i r3, i 0x0024)'
  ; Windows 11: заокруглені кути й тонка рамка в колір теми
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4)'
  ${If} $dark == 1
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 34, *i 0x002A2727, i 4)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
  ${Else}
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 34, *i 0x00E7E4E4, i 4)'
  ${EndIf}

  ; фон вікна — окрема панель під усіма підписами (сам діалог NSIS свій фон малює по-своєму)
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x54000000, i 0, i 0, i r2, i r3, p $HWNDPARENT, p 0, p 0, p 0) p .r0'
  ${If} $dark == 1
    SetCtlColors $0 ${TEXT_D} 0x18181B
  ${Else}
    SetCtlColors $0 ${TEXT_L} 0xFFFFFF
  ${EndIf}
  StrCpy $hBg $0

  CreateFont $fTitle "Segoe UI Semibold" 12 600
  CreateFont $fText "Segoe UI" 9 400
  CreateFont $fSmall "Segoe UI" 8 400

  ; логотип: BMP під масштаб екрана (48 px при 100 %)
  IntOp $6 $dpi + 12
  IntOp $6 $6 / 24
  IntOp $6 $6 * 12
  ${If} $6 < 48
    StrCpy $6 48
  ${ElseIf} $6 > 120
    StrCpy $6 120
  ${EndIf}
  StrCpy $7 "light"
  ${If} $dark == 1
    StrCpy $7 "dark"
  ${EndIf}
  !insertmacro PX $R1 28
  !insertmacro PX $R2 26
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x5400020E, i R1, i R2, i r6, i r6, p $HWNDPARENT, p 0, p 0, p 0) p .r8'
  System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\logo-$6-$7.bmp", i 0, i 0, i 0, i 0x10) p .r9'
  SendMessage $8 0x172 0 $9

  ${If} $update == 1
    !insertmacro LABEL "Оновлення EBox" 92 28 320 24 $fTitle ${TEXT_L} ${TEXT_D} 0x54000000
  ${Else}
    !insertmacro LABEL "Встановлення EBox" 92 28 320 24 $fTitle ${TEXT_L} ${TEXT_D} 0x54000000
  ${EndIf}
  !insertmacro LABEL "Готуємо файли інсталятора…" 92 54 250 20 $fText ${MUTED_L} ${MUTED_D} 0x54000000
  StrCpy $hSub $0
  !insertmacro LABEL "" 342 54 70 20 $fText ${MUTED_L} ${MUTED_D} 0x54000002
  StrCpy $hPct $0
  !insertmacro LABEL "Версія ${VERSION}" 28 118 250 18 $fSmall ${MUTED_L} ${MUTED_D} 0x54000000
  !insertmacro LABEL "ebox.org.ua" 262 118 150 18 $fSmall ${MUTED_L} ${MUTED_D} 0x54000002

  ; смужка прогресу — заокруглена, як у програмі: кінці — згладжені BMP-півкола (регіони Windows не згладжуються),
  ; середина — заливка кольором. Висота = логотип / 6 (8 px при 100 %), під неї й намальовані півкола.
  IntOp $barH $6 / 6
  IntOp $capW $barH / 2
  !insertmacro PX $barX 28
  !insertmacro PX $barY 95
  !insertmacro PX $barW 384
  StrCpy $capS "$PLUGINSDIR\cap-$barH-$7"
  ; доріжка: лівий кінець, середина, правий кінець
  !insertmacro CAP $hTrack "$capS-tl.bmp" $barX
  IntOp $1 $barX + $capW
  IntOp $2 $barW - $barH
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x54000000, i r1, i $barY, i r2, i $barH, p $HWNDPARENT, p 0, p 0, p 0) p .r0'
  ${If} $dark == 1
    SetCtlColors $0 0xFFFFFF 0x27272A
  ${Else}
    SetCtlColors $0 0x0F0F11 0xE4E4E7
  ${EndIf}
  IntOp $1 $barX + $barW
  IntOp $1 $1 - $capW
  !insertmacro CAP $0 "$capS-tr.bmp" $1
  ; заповнення (зелене, як кнопки програми): кінці й середина — над доріжкою, до першого відсотка сховані
  !insertmacro CAP $hFillL "$capS-fl.bmp" $barX
  IntOp $1 $barX + $capW
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x54000000, i r1, i $barY, i 0, i $barH, p $HWNDPARENT, p 0, p 0, p 0) p .r0'
  StrCpy $hFill $0
  SetCtlColors $hFill 0xFFFFFF 0x7AB72B
  !insertmacro CAP $hFillR "$capS-fr.bmp" $barX
  ShowWindow $hFillL ${SW_HIDE}
  ShowWindow $hFillR ${SW_HIDE}
  System::Call 'user32::SetWindowPos(p $hFillL, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
  System::Call 'user32::SetWindowPos(p $hFill, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
  System::Call 'user32::SetWindowPos(p $hFillR, p 0, i 0, i 0, i 0, i 0, i 0x0013)'
  ; панель фону — під усім іншим
  System::Call 'user32::SetWindowPos(p $hBg, p 1, i 0, i 0, i 0, i 0, i 0x0013)'
FunctionEnd

; сторінка NSIS зі списком дій — не потрібна, лишаємо тільки наше вікно
Function HideInnerPage
  FindWindow $0 "#32770" "" $HWNDPARENT
  ShowWindow $0 ${SW_HIDE}
  System::Call 'user32::SetWindowPos(p r0, p 1, i 0, i 0, i 0, i 0, i 0x0010)'
  GetDlgItem $0 $HWNDPARENT 1
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
FunctionEnd

; заповнення смужки: $R7 — проміле (0…1000)
Function SetBar
  ${If} $R7 <= 0
    ShowWindow $hFillL ${SW_HIDE}
    ShowWindow $hFillR ${SW_HIDE}
    Return
  ${EndIf}
  IntOp $R5 $barW * $R7
  IntOp $R5 $R5 / 1000
  ${If} $R5 < $barH
    StrCpy $R5 $barH
  ${EndIf}
  ; середина — між півколами; правий кінець — у кінці заповнення
  IntOp $R4 $R5 - $barH
  IntOp $R3 $barX + $capW
  System::Call 'user32::SetWindowPos(p $hFill, p 0, i R3, i $barY, i R4, i $barH, i 0x0014)'
  IntOp $R3 $barX + $R5
  IntOp $R3 $R3 - $capW
  System::Call 'user32::SetWindowPos(p $hFillR, p 0, i R3, i $barY, i 0, i 0, i 0x0015)'
  ShowWindow $hFillL ${SW_SHOW}
  ShowWindow $hFillR ${SW_SHOW}
FunctionEnd

; прогрес розпакування від nsis7z: розпаковано / усього (байти)
Function OnExtract
  Pop $R8
  Pop $R9
  ${If} $R9 > 0
    System::Int64Op $R8 * 1000
    Pop $R7
    System::Int64Op $R7 / $R9
    Pop $R7
    Call SetBar
    IntOp $R6 $R7 / 10
    SendMessage $hPct ${WM_SETTEXT} 0 "STR:$R6%"
  ${EndIf}
FunctionEnd

Section
  SetDetailsPrint none
  ; архів програми (вже стиснутий 7z) — копіюємо як є
  SetCompress off
  File /oname=$PLUGINSDIR\app.7z "${APP_64}"
  SetCompress auto
  SendMessage $hSub ${WM_SETTEXT} 0 "STR:Розпаковуємо програму…"
  CreateDirectory "$PLUGINSDIR\app"
  SetOutPath "$PLUGINSDIR\app"
  GetFunctionAddress $R0 OnExtract
  Nsis7z::ExtractWithCallback "$PLUGINSDIR\app.7z" $R0
  Delete "$PLUGINSDIR\app.7z"
  SetOutPath "$PLUGINSDIR"
  StrCpy $R7 1000
  Call SetBar
  SendMessage $hPct ${WM_SETTEXT} 0 "STR:100%"
  SendMessage $hSub ${WM_SETTEXT} 0 "STR:Запускаємо інсталятор…"

  ; EBox.exe --ebox-setup …: щойно його вікно на екрані, він створює файл ready — тоді ховаємо заставку
  StrCpy $R1 '"$PLUGINSDIR\app\${PRODUCT_FILENAME}.exe" --ebox-setup --ebox-guid=${APP_GUID} "--ebox-ready=$PLUGINSDIR\ready" $params'
  System::Call '*(i 68, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, i 0, &i2 0, &i2 0, i 0, i 0, i 0, i 0) p .r1'
  System::Call '*(i 0, i 0, i 0, i 0) p .r2'
  System::Call 'kernel32::CreateProcessW(p 0, w R1, p 0, p 0, i 0, i 0, p 0, w "$PLUGINSDIR\app", p r1, p r2) i .r0'
  ${If} $0 == 0
    System::Free $1
    System::Free $2
    MessageBox MB_ICONSTOP "Не вдалося запустити інсталятор EBox. Перезавантажте комп'ютер і спробуйте ще раз."
    SetErrorLevel 2
    Return
  ${EndIf}
  System::Call '*$2(p .r3, p .r4, i .r5, i .r5)'
  System::Call 'kernel32::CloseHandle(p r4)'
  StrCpy $ready 0
  wait:
    System::Call 'kernel32::WaitForSingleObject(p r3, i 100) i .r5'
    StrCmp $5 0 exited
    StrCmp $ready 1 wait
    IfFileExists "$PLUGINSDIR\ready" 0 wait
    HideWindow
    StrCpy $ready 1
    Goto wait
  exited:
  System::Call 'kernel32::GetExitCodeProcess(p r3, *i .r6)'
  System::Call 'kernel32::CloseHandle(p r3)'
  System::Free $1
  System::Free $2
  HideWindow
  ${If} $ready == 0
  ${AndIf} $6 != 0
    MessageBox MB_ICONSTOP "Інсталятор EBox закрився з помилкою (код $6). Журнал: %TEMP%\ebox-setup.log"
  ${EndIf}
  SetErrorLevel $6
  ; програма вже не працює — тимчасові файли можна прибрати
  SetOutPath "$TEMP"
  RMDir /r "$PLUGINSDIR\app"
SectionEnd
