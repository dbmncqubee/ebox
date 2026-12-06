// «Видалити EBox.exe» — програма видалення в папці EBox (власник 2026-12-06: «а почему ярлык а не именно программа удаления?»).
// Маленький запускач: відкриває вікно видалення EBox у стилі програми (EBox.exe --uninstall, electron/setup.html) і виходить.
// Збирається вбудованим у Windows компілятором C# (scripts/make-uninstaller.cjs) під час npm run dist:win.
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Видалити EBox")]
[assembly: System.Reflection.AssemblyProduct("EBox")]
[assembly: System.Reflection.AssemblyCompany("EBox")]
[assembly: System.Reflection.AssemblyDescription("Видалити EBox")]

static class Uninstall
{
    [STAThread]
    static int Main()
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string exe = Path.Combine(dir, "EBox.exe");
        if (!File.Exists(exe))
        {
            MessageBox.Show("Програми EBox у цій папці вже немає.", "Видалити EBox", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 1;
        }
        var info = new ProcessStartInfo(exe, "--uninstall") { WorkingDirectory = dir, UseShellExecute = false };
        Process.Start(info);
        return 0;
    }
}
