// Вхід програми: EBox.exe --ebox-setup / --ebox-uninstall — інсталятор (src/setup/), інакше — сама програма (main.js).
const SETUP = process.argv.some((a) => a === "--ebox-setup" || a === "--ebox-uninstall");
if (SETUP) (await import("./setup/setup.js")).runSetup();
else await import("./main.js");
