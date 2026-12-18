using System.Windows.Forms;

namespace OllamaWebClient;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();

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
}
