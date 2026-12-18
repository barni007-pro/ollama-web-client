using System.Diagnostics;
using System.Drawing;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace OllamaWebClient;

internal sealed class MainForm : Form
{
    private readonly LocalServer _server;
    private readonly WebView2 _webView;
    private readonly string _appDataDir;
    private readonly string _windowStateFile;
    private bool _allowClose;

    public MainForm(LocalServer server)
    {
        _server = server;
        _appDataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "OllamaWebClient");
        _windowStateFile = Path.Combine(_appDataDir, "window.json");

        Text = "Ollama Web Client";
        Width = 1360;
        Height = 880;
        MinimumSize = new Size(820, 560);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(15, 23, 42);
        RestoreWindowState();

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
        FormClosing += OnFormClosingAsync;
    }

    private async void OnFormClosingAsync(object? sender, FormClosingEventArgs e)
    {
        SaveWindowState();

        if (_allowClose || _webView.CoreWebView2 is null)
        {
            return;
        }

        // WebView2 sauber entladen, damit Chromium localStorage zuverlässig auf die Platte schreibt
        e.Cancel = true;
        _allowClose = true;
        try
        {
            _webView.CoreWebView2.Navigate("about:blank");
            await Task.Delay(250);
            _webView.Dispose();
        }
        catch
        {
            // ignorieren
        }
        Close();
    }

    private void RestoreWindowState()
    {
        try
        {
            if (!File.Exists(_windowStateFile)) return;
            using var doc = JsonDocument.Parse(File.ReadAllText(_windowStateFile));
            var root = doc.RootElement;
            if (root.TryGetProperty("width", out var w) && root.TryGetProperty("height", out var h))
            {
                var width = Math.Clamp(w.GetInt32(), MinimumSize.Width, 3840);
                var height = Math.Clamp(h.GetInt32(), MinimumSize.Height, 2160);
                Width = width;
                Height = height;
            }
            if (root.TryGetProperty("maximized", out var max) && max.GetBoolean())
            {
                WindowState = FormWindowState.Maximized;
            }
        }
        catch
        {
            // Standardgröße behalten
        }
    }

    private void SaveWindowState()
    {
        try
        {
            Directory.CreateDirectory(_appDataDir);
            var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            var json = JsonSerializer.Serialize(new
            {
                width = bounds.Width,
                height = bounds.Height,
                maximized = WindowState == FormWindowState.Maximized,
            });
            File.WriteAllText(_windowStateFile, json);
        }
        catch
        {
            // ignorieren
        }
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var userDataFolder = Path.Combine(_appDataDir, "WebView2");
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
