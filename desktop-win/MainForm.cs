using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace OllamaWebClient;

internal sealed class MainForm : Form
{
    private readonly LocalServer _server;
    private readonly WebView2 _webView;

    public MainForm(LocalServer server)
    {
        _server = server;

        Text = "Ollama Web Client";
        Width = 1360;
        Height = 880;
        MinimumSize = new Size(820, 560);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(15, 23, 42);

        try
        {
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        }
        catch
        {
            // Fallback auf Standard-Icon
        }

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(15, 23, 42),
        };
        Controls.Add(_webView);

        Load += async (_, _) => await InitializeWebViewAsync();
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "OllamaWebClient",
                "WebView2");
            Directory.CreateDirectory(userDataFolder);

            var env = await CoreWebView2Environment.CreateAsync(userDataFolder: userDataFolder);
            await _webView.EnsureCoreWebView2Async(env);

            var settings = _webView.CoreWebView2.Settings;
            settings.AreDefaultContextMenusEnabled = true;
            settings.AreDevToolsEnabled = true;
            settings.IsStatusBarEnabled = false;

            // Externe Links (z. B. Dokumentation / GitHub) im Standard-Browser öffnen
            _webView.CoreWebView2.NewWindowRequested += (_, e) =>
            {
                if (!string.IsNullOrWhiteSpace(e.Uri) &&
                    !e.Uri.StartsWith(_server.BaseUrl, StringComparison.OrdinalIgnoreCase))
                {
                    e.Handled = true;
                    try
                    {
                        Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true });
                    }
                    catch
                    {
                        // ignorieren
                    }
                }
            };

            // Berechtigungen für Zwischenablage / Bildschirmaufnahme innerhalb der lokalen App erlauben
            _webView.CoreWebView2.PermissionRequested += (_, e) =>
            {
                if (e.Uri.StartsWith(_server.BaseUrl, StringComparison.OrdinalIgnoreCase) &&
                    (e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead ||
                     e.PermissionKind == CoreWebView2PermissionKind.Camera ||
                     e.PermissionKind == CoreWebView2PermissionKind.Microphone))
                {
                    e.State = CoreWebView2PermissionState.Allow;
                }
            };

            _webView.CoreWebView2.Navigate(_server.BaseUrl);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            MessageBox.Show(
                "Die Microsoft Edge WebView2 Runtime wurde nicht gefunden.\n" +
                "Bitte installiere die Evergreen WebView2 Runtime von Microsoft.",
                "Ollama Web Client",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            Close();
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"WebView2 konnte nicht initialisiert werden:\n{ex.Message}",
                "Ollama Web Client",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            Close();
        }
    }

    public (bool Cancelled, string SelectedPath) PickFolderOnUiThread(string initialPath, string title)
    {
        if (IsDisposed) return (true, string.Empty);

        if (InvokeRequired)
        {
            return Invoke(() => PickFolderOnUiThread(initialPath, title));
        }

        using var dialog = new FolderBrowserDialog
        {
            Description = string.IsNullOrWhiteSpace(title) ? "Workspace-Ordner auswählen" : title,
            UseDescriptionForTitle = true,
            ShowNewFolderButton = true,
        };

        if (!string.IsNullOrWhiteSpace(initialPath) && Directory.Exists(initialPath))
        {
            dialog.SelectedPath = Path.GetFullPath(initialPath);
        }

        var result = dialog.ShowDialog(this);
        if (result == DialogResult.OK && !string.IsNullOrWhiteSpace(dialog.SelectedPath))
        {
            return (false, dialog.SelectedPath);
        }

        return (true, string.Empty);
    }
}
