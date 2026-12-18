using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace OllamaWebClient;

internal static class Program
{
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    private const int SwRestore = 9;

    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();

        // Single-Instance-Schutz: verhindert eine zweite Instanz auf einem anderen Port
        // (was sonst zu einer anderen localStorage-Origin führen würde).
        using var singleInstanceMutex = new Mutex(true, "Local\\OllamaWebClient_Desktop_SingleInstance", out var createdNew);
        if (!createdNew)
        {
            BringExistingInstanceToFront();
            return;
        }

        using var server = new LocalServer();
        try
        {
            server.Start();
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"Der interne Server konnte nicht gestartet werden:\n{ex.Message}",
                "Ollama Web Client",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            return;
        }

        using var mainForm = new MainForm(server);
        server.FolderPickerHandler = (initialPath, title) => mainForm.PickFolderOnUiThread(initialPath, title);

        Application.Run(mainForm);
    }

    private static void BringExistingInstanceToFront()
    {
        try
        {
            var current = Process.GetCurrentProcess();
            foreach (var proc in Process.GetProcessesByName(current.ProcessName))
            {
                if (proc.Id != current.Id && proc.MainWindowHandle != IntPtr.Zero)
                {
                    ShowWindowAsync(proc.MainWindowHandle, SwRestore);
                    SetForegroundWindow(proc.MainWindowHandle);
                    return;
                }
            }
        }
        catch
        {
            // ignorieren
        }
    }
}
