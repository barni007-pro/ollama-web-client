using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace OllamaWebClient;

internal sealed class LocalServer : IDisposable
{
    // Eigener fester Port für die Desktop-App (kollidiert nicht mit node server.mjs auf 4173),
    // damit die WebView2-Origin (und damit localStorage) bei jedem Neustart garantiert identisch bleibt.
    private const int DefaultPort = 4179;
    private const int MaxBodyBytes = 2 * 1024 * 1024;
    private const int MinTimeoutMs = 100;
    private const int MaxTimeoutMs = 600_000;
    private const int DefaultTimeoutMs = 15_000;

    private static readonly string PythonBootstrap = string.Join("\n", new[]
    {
        "import json, sys",
        "_payload = json.loads(sys.stdin.read() or \"{}\")",
        "args = _payload.get(\"args\")",
        "if not isinstance(args, dict): args = {}",
        "tool_name = str(_payload.get(\"name\") or \"\")",
        "sys.argv = [\"tool.py\", json.dumps({\"name\": tool_name, \"arguments\": args}, ensure_ascii=False)]",
        "_code = str(_payload.get(\"script\") or \"\")",
        "_globals = {\"__name__\": \"__main__\", \"__file__\": \"tool.py\", \"args\": args, \"tool_name\": tool_name}",
        "exec(compile(_code, \"<tool>\", \"exec\"), _globals)",
    });

    private static readonly Dictionary<string, string> MimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8",
        [".js"] = "application/javascript; charset=utf-8",
        [".mjs"] = "application/javascript; charset=utf-8",
        [".css"] = "text/css; charset=utf-8",
        [".json"] = "application/json; charset=utf-8",
        [".webmanifest"] = "application/manifest+json; charset=utf-8",
        [".svg"] = "image/svg+xml",
        [".png"] = "image/png",
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".webp"] = "image/webp",
        [".ico"] = "image/x-icon",
        [".woff"] = "font/woff",
        [".woff2"] = "font/woff2",
        [".ttf"] = "font/ttf",
        [".bcmap"] = "application/octet-stream",
        [".pfb"] = "application/octet-stream",
    };

    private static readonly HashSet<string> StrippedRequestHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "host",
        "origin",
        "referer",
        "x-ollama-target",
        "x-tool-target",
        "x-proxy-authorization",
        "connection",
        "keep-alive",
        "transfer-encoding",
        "upgrade",
        "cookie",
        "content-length",
        "content-type",
    };

    private static readonly HashSet<string> StrippedResponseHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "transfer-encoding",
        "connection",
        "keep-alive",
        "upgrade",
    };

    private readonly CancellationTokenSource _cts = new();
    private readonly HttpClient _httpClient;
    private readonly ConcurrentDictionary<string, HttpClient> _authHttpClients = new(StringComparer.Ordinal);
    private readonly Dictionary<string, byte[]>? _embeddedFiles;
    private readonly string? _diskDistDir;
    private HttpListener? _listener;
    private Task? _listenTask;

    public int Port { get; private set; }
    public string BaseUrl => $"http://127.0.0.1:{Port}";
    public Func<string, string, (bool Cancelled, string SelectedPath)>? FolderPickerHandler { get; set; }

    public LocalServer()
    {
        var handler = new SocketsHttpHandler
        {
            UseProxy = true,
            DefaultProxyCredentials = CredentialCache.DefaultCredentials,
            AutomaticDecompression = DecompressionMethods.None,
            PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        };
        _httpClient = new HttpClient(handler)
        {
            Timeout = Timeout.InfiniteTimeSpan,
        };

        _embeddedFiles = LoadEmbeddedDist();
        if (_embeddedFiles is null)
        {
            _diskDistDir = FindDiskDistDir();
        }
    }

    public void Start()
    {
        for (var candidate = DefaultPort; candidate < DefaultPort + 20; candidate++)
        {
            var listener = new HttpListener();
            listener.Prefixes.Add($"http://127.0.0.1:{candidate}/");
            try
            {
                listener.Start();
                _listener = listener;
                Port = candidate;
                break;
            }
            catch (HttpListenerException)
            {
                listener.Close();
            }
        }

        if (_listener is null)
        {
            throw new InvalidOperationException($"Kein freier lokaler Port ab {DefaultPort} verfügbar.");
        }

        _listenTask = Task.Run(() => ListenLoopAsync(_cts.Token));
    }

    private async Task ListenLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && _listener is { IsListening: true })
        {
            HttpListenerContext ctx;
            try
            {
                ctx = await _listener.GetContextAsync().WaitAsync(ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (HttpListenerException)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }

            _ = Task.Run(() => HandleContextAsync(ctx, ct), ct);
        }
    }

    private async Task HandleContextAsync(HttpListenerContext ctx, CancellationToken ct)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        var rawUrl = req.RawUrl ?? "/";
        var urlPath = rawUrl.Split('?')[0];

        try
        {
            if (urlPath == "/__health")
            {
                res.StatusCode = 200;
                res.ContentType = "text/plain; charset=utf-8";
                res.Headers["Cache-Control"] = "no-store";
                res.Headers["X-Auto-Shutdown"] = "0";
                var bytes = Encoding.UTF8.GetBytes("ok");
                res.ContentLength64 = bytes.Length;
                await res.OutputStream.WriteAsync(bytes, ct);
                res.Close();
                return;
            }

            if (urlPath == "/__session")
            {
                res.StatusCode = 204;
                res.Headers["Cache-Control"] = "no-store";
                res.Close();
                return;
            }

            if (urlPath == "/api/tools/python")
            {
                await HandlePythonToolAsync(req, res, ct);
                return;
            }

            if (urlPath == "/api/tools/pick-folder")
            {
                await HandlePickFolderAsync(req, res, ct);
                return;
            }

            if (urlPath == "/api/tools/proxy")
            {
                await HandleToolProxyAsync(req, res, ct);
                return;
            }

            if (urlPath == "/ollama-proxy" || urlPath.StartsWith("/ollama-proxy/", StringComparison.Ordinal))
            {
                var stripped = rawUrl.Length > "/ollama-proxy".Length
                    ? rawUrl["/ollama-proxy".Length..]
                    : "/";
                await HandleOllamaProxyAsync(req, res, stripped, ct);
                return;
            }

            if (urlPath == "/ollama" || urlPath.StartsWith("/ollama/", StringComparison.Ordinal))
            {
                var stripped = rawUrl.Length > "/ollama".Length
                    ? rawUrl["/ollama".Length..]
                    : "/";
                await ProxyDirectAsync(req, res, new Uri("http://127.0.0.1:11434"), stripped, addProxyHeader: false, ct);
                return;
            }

            await ServeStaticAsync(urlPath, res, ct);
        }
        catch (OperationCanceledException)
        {
            SafeClose(res);
        }
        catch (Exception ex)
        {
            try
            {
                await SendJsonAsync(res, 500, new { ok = false, error = ex.Message }, ct: CancellationToken.None);
            }
            catch
            {
                SafeClose(res);
            }
        }
    }

    private async Task HandleOllamaProxyAsync(HttpListenerRequest req, HttpListenerResponse res, string strippedPath, CancellationToken ct)
    {
        var rawTarget = req.Headers["X-Ollama-Target"];
        if (string.IsNullOrWhiteSpace(rawTarget))
        {
            await SendProxyErrorAsync(res, 400, "Header \"X-Ollama-Target\" fehlt.", ct);
            return;
        }

        if (!Uri.TryCreate(rawTarget.Trim(), UriKind.Absolute, out var targetBase) ||
            (targetBase.Scheme != Uri.UriSchemeHttp && targetBase.Scheme != Uri.UriSchemeHttps))
        {
            await SendProxyErrorAsync(res, 400, "Ungültige Ziel-URL in \"X-Ollama-Target\".", ct);
            return;
        }

        var normalizedSubPath = strippedPath.StartsWith('/') ? strippedPath : "/" + strippedPath;
        if (!normalizedSubPath.StartsWith("/api/", StringComparison.Ordinal) &&
            !normalizedSubPath.StartsWith("/v1/", StringComparison.Ordinal))
        {
            await SendProxyErrorAsync(res, 403, "Nur Ollama-API-Pfade (/api/... oder /v1/...) sind über den Proxy erlaubt.", ct);
            return;
        }

        await ProxyDirectAsync(req, res, targetBase, normalizedSubPath, addProxyHeader: true, ct);
    }

    private async Task HandleToolProxyAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var origin = req.Headers["Origin"];
        if (!string.IsNullOrWhiteSpace(origin))
        {
            if (!Uri.TryCreate(origin.Trim(), UriKind.Absolute, out var originUri) ||
                (!originUri.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase) &&
                 !originUri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase)) ||
                originUri.Port != Port)
            {
                res.Headers["x-tool-proxy"] = "1";
                await SendJsonAsync(res, 403, new { error = "Cross-Origin-Zugriff auf /api/tools/proxy ist nicht erlaubt." }, ct: ct);
                return;
            }
        }

        var rawTarget = req.Headers["X-Tool-Target"];
        if (string.IsNullOrWhiteSpace(rawTarget))
        {
            rawTarget = req.QueryString["url"];
        }

        if (string.IsNullOrWhiteSpace(rawTarget))
        {
            res.Headers["x-tool-proxy"] = "1";
            await SendJsonAsync(res, 400, new { error = "Ziel-URL fehlt (Header \"X-Tool-Target\" oder Query \"url\")." }, ct: ct);
            return;
        }

        if (!Uri.TryCreate(rawTarget.Trim(), UriKind.Absolute, out var targetUri) ||
            (targetUri.Scheme != Uri.UriSchemeHttp && targetUri.Scheme != Uri.UriSchemeHttps))
        {
            res.Headers["x-tool-proxy"] = "1";
            await SendJsonAsync(res, 400, new { error = "Ungültige Ziel-URL für Tool-Proxy." }, ct: ct);
            return;
        }

        if (targetUri.AbsolutePath.Equals("/api/tools/proxy", StringComparison.Ordinal))
        {
            res.Headers["x-tool-proxy"] = "1";
            await SendJsonAsync(res, 400, new { error = "Rekursiver Proxy-Aufruf ist nicht erlaubt." }, ct: ct);
            return;
        }

        using var upstreamReq = new HttpRequestMessage(new HttpMethod(req.HttpMethod), targetUri);

        if (req.HasEntityBody)
        {
            using var ms = new MemoryStream();
            var buffer = new byte[8192];
            var total = 0;
            while (true)
            {
                var read = await req.InputStream.ReadAsync(buffer, ct);
                if (read <= 0) break;
                total += read;
                if (total > MaxBodyBytes)
                {
                    res.Headers["x-tool-proxy"] = "1";
                    await SendJsonAsync(res, 413, new { error = "Request-Body zu groß (max. 2 MB)." }, ct: ct);
                    return;
                }
                ms.Write(buffer, 0, read);
            }
            var content = new ByteArrayContent(ms.ToArray());
            if (!string.IsNullOrWhiteSpace(req.ContentType) &&
                MediaTypeHeaderValue.TryParse(req.ContentType, out var mediaType))
            {
                content.Headers.ContentType = mediaType;
            }
            upstreamReq.Content = content;
        }

        foreach (string? key in req.Headers.AllKeys)
        {
            if (string.IsNullOrEmpty(key)) continue;
            if (StrippedRequestHeaders.Contains(key) || key.StartsWith("sec-", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var val = req.Headers[key];
            if (val is not null)
            {
                upstreamReq.Headers.TryAddWithoutValidation(key, val);
            }
        }

        HttpResponseMessage upstreamRes;
        try
        {
            upstreamRes = await _httpClient.SendAsync(upstreamReq, HttpCompletionOption.ResponseHeadersRead, ct);
        }
        catch (HttpRequestException ex)
        {
            res.Headers["x-tool-proxy"] = "1";
            var rawMsg = ex.InnerException?.Message ?? ex.Message;
            await SendJsonAsync(res, 502, new { error = $"Zielserver nicht erreichbar: {SanitizeErrorMessage(rawMsg)}" }, ct: ct);
            return;
        }

        using (upstreamRes)
        {
            res.StatusCode = (int)upstreamRes.StatusCode;
            res.Headers["x-tool-proxy"] = "1";

            foreach (var header in upstreamRes.Headers)
            {
                if (StrippedResponseHeaders.Contains(header.Key) ||
                    header.Key.Equals("set-cookie", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                try { res.Headers[header.Key] = string.Join(", ", header.Value); } catch { }
            }

            foreach (var header in upstreamRes.Content.Headers)
            {
                if (StrippedResponseHeaders.Contains(header.Key)) continue;
                if (header.Key.Equals("Content-Type", StringComparison.OrdinalIgnoreCase))
                {
                    res.ContentType = string.Join(", ", header.Value);
                    continue;
                }
                if (header.Key.Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                try { res.Headers[header.Key] = string.Join(", ", header.Value); } catch { }
            }

            await using var stream = await upstreamRes.Content.ReadAsStreamAsync(ct);
            await stream.CopyToAsync(res.OutputStream, ct);
            res.Close();
        }
    }

    private async Task ProxyDirectAsync(
        HttpListenerRequest req,
        HttpListenerResponse res,
        Uri targetBase,
        string subPath,
        bool addProxyHeader,
        CancellationToken ct)
    {
        var basePath = targetBase.AbsolutePath.TrimEnd('/');
        var targetUri = new Uri($"{targetBase.Scheme}://{targetBase.Authority}{basePath}{subPath}");

        using var upstreamReq = new HttpRequestMessage(new HttpMethod(req.HttpMethod), targetUri);

        if (req.HasEntityBody)
        {
            using var ms = new MemoryStream();
            await req.InputStream.CopyToAsync(ms, ct);
            var content = new ByteArrayContent(ms.ToArray());
            if (!string.IsNullOrWhiteSpace(req.ContentType) &&
                MediaTypeHeaderValue.TryParse(req.ContentType, out var mediaType))
            {
                content.Headers.ContentType = mediaType;
            }
            upstreamReq.Content = content;
        }

        foreach (string? key in req.Headers.AllKeys)
        {
            if (string.IsNullOrEmpty(key)) continue;
            if (StrippedRequestHeaders.Contains(key) || key.StartsWith("sec-", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var val = req.Headers[key];
            if (val is not null)
            {
                upstreamReq.Headers.TryAddWithoutValidation(key, val);
            }
        }

        var proxyAuth = req.Headers["X-Proxy-Authorization"]?.Trim();
        var client = GetHttpClientForProxyAuth(proxyAuth);
        if (!string.IsNullOrWhiteSpace(proxyAuth) && ReferenceEquals(client, _httpClient))
        {
            // Fallback für Nicht-Basic-Auth-Header
            upstreamReq.Headers.TryAddWithoutValidation("Proxy-Authorization", proxyAuth);
        }

        HttpResponseMessage upstreamRes;
        try
        {
            upstreamRes = await client.SendAsync(upstreamReq, HttpCompletionOption.ResponseHeadersRead, ct);
        }
        catch (HttpRequestException ex)
        {
            if (addProxyHeader && IsProxyAuthRequiredException(ex))
            {
                await SendProxyAuthRequiredAsync(res, targetUri, ct);
                return;
            }

            var rawMsg = ex.InnerException?.Message ?? ex.Message;
            var msg = $"Ollama-Zielserver nicht erreichbar: {SanitizeErrorMessage(rawMsg)}";
            if (addProxyHeader)
            {
                await SendProxyErrorAsync(res, 502, msg, ct);
            }
            else
            {
                await SendJsonAsync(res, 502, new { error = msg }, ct: ct);
            }
            return;
        }

        using (upstreamRes)
        {
            if ((int)upstreamRes.StatusCode == 407 && addProxyHeader)
            {
                await SendProxyAuthRequiredAsync(res, targetUri, ct);
                return;
            }

            res.StatusCode = (int)upstreamRes.StatusCode;
            if (addProxyHeader)
            {
                res.Headers["x-ollama-proxy"] = "1";
            }

            foreach (var header in upstreamRes.Headers)
            {
                if (StrippedResponseHeaders.Contains(header.Key)) continue;
                try { res.Headers[header.Key] = string.Join(", ", header.Value); } catch { }
            }

            foreach (var header in upstreamRes.Content.Headers)
            {
                if (StrippedResponseHeaders.Contains(header.Key)) continue;
                if (header.Key.Equals("Content-Type", StringComparison.OrdinalIgnoreCase))
                {
                    res.ContentType = string.Join(", ", header.Value);
                    continue;
                }
                if (header.Key.Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
                {
                    continue; // Streaming-Chunked-Transfer erlauben
                }
                try { res.Headers[header.Key] = string.Join(", ", header.Value); } catch { }
            }

            res.SendChunked = true;

            await using var upstreamStream = await upstreamRes.Content.ReadAsStreamAsync(ct);
            var buffer = new byte[8192];
            while (true)
            {
                var read = await upstreamStream.ReadAsync(buffer, ct);
                if (read <= 0) break;
                await res.OutputStream.WriteAsync(buffer.AsMemory(0, read), ct);
                await res.OutputStream.FlushAsync(ct);
            }

            res.Close();
        }
    }

    private async Task HandlePythonToolAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        if (req.HttpMethod == "OPTIONS")
        {
            res.StatusCode = 204;
            res.Close();
            return;
        }

        if (req.HttpMethod == "GET")
        {
            res.Headers["Cache-Control"] = "no-store";
            var (pythonAvailable, pythonVersion, pythonCommand, error) = await ProbeLocalPythonAsync(ct);
            await SendJsonAsync(
                res,
                200,
                new
                {
                    ok = true,
                    runner = "desktop-win",
                    pythonAvailable,
                    pythonVersion,
                    pythonCommand,
                    error,
                },
                ct: ct);
            return;
        }

        if (req.HttpMethod != "POST")
        {
            await SendJsonAsync(res, 405, new { ok = false, error = "Nur GET oder POST erlaubt." }, ct: ct);
            return;
        }

        JsonDocument? doc;
        try
        {
            doc = await ReadJsonBodyAsync(req, ct);
        }
        catch (Exception ex)
        {
            await SendJsonAsync(res, 400, new { ok = false, error = ex.Message }, ct: ct);
            return;
        }

        using (doc)
        {
            var root = doc.RootElement;
            var script = root.TryGetProperty("script", out var sEl) && sEl.ValueKind == JsonValueKind.String
                ? sEl.GetString() ?? ""
                : "";
            if (string.IsNullOrWhiteSpace(script))
            {
                await SendJsonAsync(res, 400, new { ok = false, error = "Python-Code darf nicht leer sein." }, ct: ct);
                return;
            }

            var name = root.TryGetProperty("name", out var nEl) && nEl.ValueKind == JsonValueKind.String
                ? nEl.GetString() ?? ""
                : "";
            var workspaceRoot = root.TryGetProperty("workspaceRoot", out var wEl) && wEl.ValueKind == JsonValueKind.String
                ? wEl.GetString() ?? ""
                : "";

            var timeoutMs = DefaultTimeoutMs;
            if (root.TryGetProperty("timeoutMs", out var tEl) && tEl.TryGetInt32(out var parsedTimeout))
            {
                timeoutMs = Math.Clamp(parsedTimeout, MinTimeoutMs, MaxTimeoutMs);
            }

            object? argsObj = null;
            if (root.TryGetProperty("args", out var aEl) && aEl.ValueKind == JsonValueKind.Object)
            {
                argsObj = JsonSerializer.Deserialize<Dictionary<string, object?>>(aEl.GetRawText());
            }

            var payloadJson = JsonSerializer.Serialize(new
            {
                script,
                args = argsObj ?? new Dictionary<string, object?>(),
                name,
            });

            var (ok, output, error, timedOut) = await RunLocalPythonAsync(payloadJson, timeoutMs, workspaceRoot, ct);
            if (ok)
            {
                await SendJsonAsync(res, 200, new { ok = true, result = output }, ct: ct);
            }
            else
            {
                await SendJsonAsync(res, timedOut ? 408 : 500, new { ok = false, error }, ct: ct);
            }
        }
    }

    private static readonly object PythonCacheLock = new();
    private static (string EnvBin, string FileName, string[] PrefixArgs)? _cachedPythonCandidate;

    private static string GetConfiguredPythonBin()
    {
        return (Environment.GetEnvironmentVariable("PYTHON_BIN") ?? "").Trim();
    }

    private static List<(string FileName, string[] PrefixArgs)> GetPythonCandidates()
    {
        var candidates = new List<(string FileName, string[] PrefixArgs)>();
        var envPython = GetConfiguredPythonBin();
        if (!string.IsNullOrWhiteSpace(envPython))
        {
            candidates.Add((envPython, Array.Empty<string>()));
        }
        else
        {
            candidates.Add(("python", Array.Empty<string>()));
            candidates.Add(("py", new[] { "-3" }));
            candidates.Add(("python3", Array.Empty<string>()));
        }
        return candidates;
    }

    private static (string FileName, string[] PrefixArgs)? GetCachedPythonCandidate()
    {
        var envBin = GetConfiguredPythonBin();
        lock (PythonCacheLock)
        {
            if (_cachedPythonCandidate is { } cached &&
                string.Equals(cached.EnvBin, envBin, StringComparison.Ordinal))
            {
                return (cached.FileName, cached.PrefixArgs.ToArray());
            }
            return null;
        }
    }

    private static void SetCachedPythonCandidate(string fileName, string[] prefixArgs)
    {
        var envBin = GetConfiguredPythonBin();
        lock (PythonCacheLock)
        {
            _cachedPythonCandidate = (envBin, fileName, prefixArgs.ToArray());
        }
    }

    private static void ClearCachedPythonCandidate()
    {
        lock (PythonCacheLock)
        {
            _cachedPythonCandidate = null;
        }
    }

    private static bool IsSameCandidate(
        (string FileName, string[] PrefixArgs) a,
        (string FileName, string[] PrefixArgs) b)
    {
        return string.Equals(a.FileName, b.FileName, StringComparison.Ordinal) &&
               a.PrefixArgs.SequenceEqual(b.PrefixArgs, StringComparer.Ordinal);
    }

    private static List<(string FileName, string[] PrefixArgs)> GetOrderedExecutionCandidates(
        (string FileName, string[] PrefixArgs)? preferred)
    {
        var defaults = GetPythonCandidates();
        if (preferred is not { } pref) return defaults;

        var ordered = new List<(string FileName, string[] PrefixArgs)> { pref };
        foreach (var candidate in defaults)
        {
            if (!IsSameCandidate(candidate, pref))
            {
                ordered.Add(candidate);
            }
        }
        return ordered;
    }

    private static bool IsWindowsStorePythonStub(int exitCode, string stdout, string stderr)
    {
        if (exitCode != 9009) return false;
        var combined = $"{stderr}\n{stdout}";
        if (string.IsNullOrWhiteSpace(combined)) return true;
        return Regex.IsMatch(
            combined,
            @"microsoft store|windowsapps|app execution alias|app-ausf",
            RegexOptions.IgnoreCase);
    }

    private static async Task<(bool PythonAvailable, string PythonVersion, string PythonCommand, string Error)> ProbeLocalPythonAsync(
        CancellationToken ct)
    {
        foreach (var (fileName, prefixArgs) in GetPythonCandidates())
        {
            var psi = new ProcessStartInfo
            {
                FileName = fileName,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };

            foreach (var arg in prefixArgs) psi.ArgumentList.Add(arg);
            psi.ArgumentList.Add("--version");

            psi.Environment["PYTHONIOENCODING"] = "utf-8";
            psi.Environment["PYTHONUTF8"] = "1";

            Process? proc;
            try
            {
                proc = Process.Start(psi);
            }
            catch (System.ComponentModel.Win32Exception)
            {
                continue;
            }

            if (proc is null) continue;

            using (proc)
            {
                using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                linkedCts.CancelAfter(3000);

                var stdoutTask = proc.StandardOutput.ReadToEndAsync();
                var stderrTask = proc.StandardError.ReadToEndAsync();

                try
                {
                    await proc.WaitForExitAsync(linkedCts.Token);
                }
                catch (OperationCanceledException)
                {
                    try { proc.Kill(entireProcessTree: true); } catch { }
                    continue;
                }

                var stdout = (await stdoutTask).Trim();
                var stderr = (await stderrTask).Trim();
                var combined = !string.IsNullOrEmpty(stdout) ? stdout : stderr;
                var firstLine = combined.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.Trim() ?? "";

                if (proc.ExitCode == 0 && !string.IsNullOrEmpty(firstLine) &&
                    Regex.IsMatch(firstLine, @"^Python\s+\d", RegexOptions.IgnoreCase))
                {
                    SetCachedPythonCandidate(fileName, prefixArgs);
                    var commandLabel = prefixArgs.Length > 0
                        ? $"{fileName} {string.Join(" ", prefixArgs)}"
                        : fileName;
                    return (true, firstLine, commandLabel, "");
                }
            }
        }

        if (!ct.IsCancellationRequested)
        {
            ClearCachedPythonCandidate();
        }
        return (false, "", "", "Kein Python-Interpreter gefunden (python / py / python3). Bitte Python installieren oder PYTHON_BIN setzen.");
    }

    private static async Task<(bool Ok, string Output, string Error, bool TimedOut)> RunLocalPythonAsync(
        string payloadJson,
        int timeoutMs,
        string workspaceRoot,
        CancellationToken ct)
    {
        var preferred = GetCachedPythonCandidate();
        if (preferred is null)
        {
            var probe = await ProbeLocalPythonAsync(ct);
            if (ct.IsCancellationRequested)
            {
                return (false, "", "Python-Ausführung abgebrochen.", false);
            }
            if (!probe.PythonAvailable)
            {
                return (false, "", probe.Error, false);
            }
            preferred = GetCachedPythonCandidate();
        }

        var candidates = GetOrderedExecutionCandidates(preferred);

        string? validWorkspace = null;
        if (!string.IsNullOrWhiteSpace(workspaceRoot))
        {
            try
            {
                var full = Path.GetFullPath(workspaceRoot.Trim());
                if (Directory.Exists(full)) validWorkspace = full;
            }
            catch
            {
                // ignorieren
            }
        }

        for (var i = 0; i < candidates.Count; i++)
        {
            var (fileName, prefixArgs) = candidates[i];
            var psi = new ProcessStartInfo
            {
                FileName = fileName,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                StandardInputEncoding = new UTF8Encoding(false),
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };

            foreach (var arg in prefixArgs) psi.ArgumentList.Add(arg);
            psi.ArgumentList.Add("-u");
            psi.ArgumentList.Add("-c");
            psi.ArgumentList.Add(PythonBootstrap);

            psi.Environment["PYTHONIOENCODING"] = "utf-8";
            psi.Environment["PYTHONUTF8"] = "1";
            if (!string.IsNullOrEmpty(validWorkspace))
            {
                psi.WorkingDirectory = validWorkspace;
                psi.Environment["CODING_WORKSPACE_ROOT"] = validWorkspace;
            }

            Process? proc;
            try
            {
                proc = Process.Start(psi);
            }
            catch (System.ComponentModel.Win32Exception)
            {
                ClearCachedPythonCandidate();
                continue; // Nächsten Kandidaten probieren
            }

            if (proc is null)
            {
                ClearCachedPythonCandidate();
                continue;
            }

            using (proc)
            {
                using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                linkedCts.CancelAfter(timeoutMs);

                var stdoutTask = proc.StandardOutput.ReadToEndAsync();
                var stderrTask = proc.StandardError.ReadToEndAsync();

                try
                {
                    await proc.StandardInput.WriteAsync(payloadJson);
                    proc.StandardInput.Close();
                }
                catch
                {
                    // Prozess evtl. schon beendet
                }

                try
                {
                    await proc.WaitForExitAsync(linkedCts.Token);
                }
                catch (OperationCanceledException)
                {
                    try { proc.Kill(entireProcessTree: true); } catch { }
                    if (ct.IsCancellationRequested)
                    {
                        return (false, "", "Python-Ausführung abgebrochen.", false);
                    }
                    return (false, "", $"Timeout: Python-Tool-Ausführung nach {timeoutMs} ms abgebrochen.", true);
                }

                var stdout = (await stdoutTask).Trim();
                var stderr = (await stderrTask).Trim();

                if (proc.ExitCode != 0)
                {
                    if (IsWindowsStorePythonStub(proc.ExitCode, stdout, stderr))
                    {
                        ClearCachedPythonCandidate();
                        continue; // Windows-Store-Alias überspringen und nächsten Kandidaten probieren
                    }

                    var detail = !string.IsNullOrEmpty(stderr)
                        ? stderr
                        : (!string.IsNullOrEmpty(stdout) ? stdout : $"Python beendet mit Exit-Code {proc.ExitCode}");
                    return (false, "", detail, false);
                }

                if (i > 0)
                {
                    SetCachedPythonCandidate(fileName, prefixArgs);
                }

                return (true, stdout, "", false);
            }
        }

        return (false, "", "Kein Python-Interpreter gefunden (python / py / python3). Bitte Python installieren oder PYTHON_BIN setzen.", false);
    }

    private async Task HandlePickFolderAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        if (req.HttpMethod == "OPTIONS")
        {
            res.StatusCode = 204;
            res.Close();
            return;
        }

        if (req.HttpMethod != "POST")
        {
            await SendJsonAsync(res, 405, new { ok = false, error = "Nur POST erlaubt." }, ct: ct);
            return;
        }

        var initialPath = "";
        var title = "Workspace-Ordner auswählen";
        try
        {
            using var doc = await ReadJsonBodyAsync(req, ct);
            if (doc.RootElement.TryGetProperty("initialPath", out var pEl) && pEl.ValueKind == JsonValueKind.String)
                initialPath = pEl.GetString() ?? "";
            if (doc.RootElement.TryGetProperty("title", out var tEl) && tEl.ValueKind == JsonValueKind.String)
                title = tEl.GetString() ?? title;
        }
        catch
        {
            // leeren Body tolerieren
        }

        if (FolderPickerHandler is null)
        {
            await SendJsonAsync(res, 500, new { ok = false, error = "Ordner-Dialog nicht verfügbar." }, ct: ct);
            return;
        }

        var (cancelled, path) = FolderPickerHandler(initialPath, title);
        await SendJsonAsync(res, 200, new { ok = true, cancelled, path }, ct: ct);
    }

    private async Task ServeStaticAsync(string urlPath, HttpListenerResponse res, CancellationToken ct)
    {
        var decoded = Uri.UnescapeDataString(urlPath);
        var relPath = decoded == "/" ? "index.html" : decoded.TrimStart('/');

        byte[]? data = null;
        string servedRelPath = relPath;

        if (_embeddedFiles is not null)
        {
            if (!_embeddedFiles.TryGetValue(relPath, out data))
            {
                _embeddedFiles.TryGetValue("index.html", out data);
                servedRelPath = "index.html";
            }
        }
        else if (_diskDistDir is not null)
        {
            var candidate = Path.GetFullPath(Path.Combine(_diskDistDir, relPath));
            if (candidate.StartsWith(_diskDistDir, StringComparison.OrdinalIgnoreCase) && File.Exists(candidate))
            {
                data = await File.ReadAllBytesAsync(candidate, ct);
            }
            else
            {
                var idx = Path.Combine(_diskDistDir, "index.html");
                if (File.Exists(idx))
                {
                    data = await File.ReadAllBytesAsync(idx, ct);
                    servedRelPath = "index.html";
                }
            }
        }

        if (data is null)
        {
            res.StatusCode = 503;
            res.ContentType = "text/plain; charset=utf-8";
            var msg = Encoding.UTF8.GetBytes("dist/index.html fehlt. Bitte zuerst build-desktop.ps1 ausführen.");
            res.ContentLength64 = msg.Length;
            await res.OutputStream.WriteAsync(msg, ct);
            res.Close();
            return;
        }

        var ext = Path.GetExtension(servedRelPath);
        res.StatusCode = 200;
        res.ContentType = MimeTypes.TryGetValue(ext, out var mime) ? mime : "application/octet-stream";
        if (servedRelPath.StartsWith("assets/", StringComparison.OrdinalIgnoreCase))
        {
            res.Headers["Cache-Control"] = "public, max-age=2592000, immutable";
        }
        else if (ext.Equals(".html", StringComparison.OrdinalIgnoreCase) || servedRelPath.Equals("sw.js", StringComparison.OrdinalIgnoreCase))
        {
            res.Headers["Cache-Control"] = "no-cache";
        }

        res.ContentLength64 = data.Length;
        await res.OutputStream.WriteAsync(data, ct);
        res.Close();
    }

    private static Dictionary<string, byte[]>? LoadEmbeddedDist()
    {
        var asm = Assembly.GetExecutingAssembly();
        using var stream = asm.GetManifestResourceStream("OllamaWebClient.dist.zip");
        if (stream is null) return null;

        var files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        using var archive = new ZipArchive(stream, ZipArchiveMode.Read);
        foreach (var entry in archive.Entries)
        {
            if (string.IsNullOrEmpty(entry.Name)) continue; // Verzeichniseintrag
            var key = entry.FullName.Replace('\\', '/').TrimStart('/');
            using var entryStream = entry.Open();
            using var ms = new MemoryStream();
            entryStream.CopyTo(ms);
            files[key] = ms.ToArray();
        }
        return files;
    }

    private static string? FindDiskDistDir()
    {
        var dir = AppContext.BaseDirectory;
        for (var i = 0; i < 6 && !string.IsNullOrEmpty(dir); i++)
        {
            var candidate = Path.Combine(dir, "dist");
            if (File.Exists(Path.Combine(candidate, "index.html")))
            {
                return Path.GetFullPath(candidate);
            }
            dir = Directory.GetParent(dir)?.FullName;
        }
        return null;
    }

    private static async Task<JsonDocument> ReadJsonBodyAsync(HttpListenerRequest req, CancellationToken ct)
    {
        using var ms = new MemoryStream();
        var buffer = new byte[8192];
        var total = 0;
        while (true)
        {
            var read = await req.InputStream.ReadAsync(buffer, ct);
            if (read <= 0) break;
            total += read;
            if (total > MaxBodyBytes)
            {
                throw new InvalidOperationException("Request-Body zu groß (max. 2 MB).");
            }
            ms.Write(buffer, 0, read);
        }

        var raw = Encoding.UTF8.GetString(ms.ToArray());
        return JsonDocument.Parse(string.IsNullOrWhiteSpace(raw) ? "{}" : raw);
    }

    private HttpClient GetHttpClientForProxyAuth(string? proxyAuth)
    {
        if (string.IsNullOrWhiteSpace(proxyAuth)) return _httpClient;
        if (!TryParseBasicAuth(proxyAuth, out var user, out var pass)) return _httpClient;

        return _authHttpClients.GetOrAdd(proxyAuth, _ =>
        {
            var credentials = new NetworkCredential(user, pass);
            var handler = new SocketsHttpHandler
            {
                UseProxy = true,
                Proxy = new CredentialOverrideWebProxy(HttpClient.DefaultProxy, credentials),
                DefaultProxyCredentials = credentials,
                AutomaticDecompression = DecompressionMethods.None,
                PooledConnectionLifetime = TimeSpan.FromMinutes(5),
            };
            return new HttpClient(handler)
            {
                Timeout = Timeout.InfiniteTimeSpan,
            };
        });
    }

    private static bool TryParseBasicAuth(string headerValue, out string user, out string pass)
    {
        user = "";
        pass = "";
        const string prefix = "Basic ";
        if (!headerValue.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;

        try
        {
            var decoded = Encoding.UTF8.GetString(Convert.FromBase64String(headerValue[prefix.Length..].Trim()));
            var sep = decoded.IndexOf(':');
            if (sep < 0) return false;
            user = decoded[..sep];
            pass = decoded[(sep + 1)..];
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static bool IsProxyAuthRequiredException(HttpRequestException ex)
    {
        if (ex.StatusCode == HttpStatusCode.ProxyAuthenticationRequired) return true;
        if (ex.InnerException is HttpRequestException inner &&
            inner.StatusCode == HttpStatusCode.ProxyAuthenticationRequired)
        {
            return true;
        }

        var msg = ex.InnerException?.Message ?? ex.Message;
        return msg.Contains("status code '407'", StringComparison.OrdinalIgnoreCase)
            || msg.Contains(" 407", StringComparison.OrdinalIgnoreCase);
    }

    private static (string Host, string User) GetProxyInfoForTarget(Uri targetUri)
    {
        try
        {
            Uri? proxyUri = null;
            if (!HttpClient.DefaultProxy.IsBypassed(targetUri))
            {
                proxyUri = HttpClient.DefaultProxy.GetProxy(targetUri);
            }

            if (proxyUri is null || proxyUri == targetUri)
            {
                var rawEnv = targetUri.Scheme == Uri.UriSchemeHttps
                    ? (Environment.GetEnvironmentVariable("HTTPS_PROXY")
                       ?? Environment.GetEnvironmentVariable("https_proxy")
                       ?? Environment.GetEnvironmentVariable("HTTP_PROXY")
                       ?? Environment.GetEnvironmentVariable("http_proxy"))
                    : (Environment.GetEnvironmentVariable("HTTP_PROXY")
                       ?? Environment.GetEnvironmentVariable("http_proxy"));
                if (!string.IsNullOrWhiteSpace(rawEnv) && Uri.TryCreate(rawEnv.Trim(), UriKind.Absolute, out var envUri))
                {
                    proxyUri = envUri;
                }
            }

            if (proxyUri is null || proxyUri == targetUri) return ("", "");

            var host = proxyUri.IsDefaultPort ? proxyUri.Host : $"{proxyUri.Host}:{proxyUri.Port}";
            var user = "";
            if (!string.IsNullOrEmpty(proxyUri.UserInfo))
            {
                var colonIdx = proxyUri.UserInfo.IndexOf(':');
                var rawUser = colonIdx >= 0 ? proxyUri.UserInfo[..colonIdx] : proxyUri.UserInfo;
                user = Uri.UnescapeDataString(rawUser);
            }
            return (host, user);
        }
        catch
        {
            return ("", "");
        }
    }

    private static Task SendProxyAuthRequiredAsync(HttpListenerResponse res, Uri targetUri, CancellationToken ct)
    {
        var (proxyHost, proxyUser) = GetProxyInfoForTarget(targetUri);
        res.Headers["x-ollama-proxy-auth-required"] = "1";
        if (!string.IsNullOrEmpty(proxyHost))
        {
            res.Headers["x-ollama-proxy-host"] = proxyHost;
        }
        if (!string.IsNullOrEmpty(proxyUser))
        {
            res.Headers["x-ollama-proxy-user"] = proxyUser;
        }
        return SendProxyErrorAsync(res, 502, "Proxy-Authentifizierung erforderlich (HTTP 407).", ct);
    }

    private static string SanitizeErrorMessage(string message)
    {
        return Regex.Replace(
            message,
            @"(https?://)([^/\s@]+)@",
            "$1***@",
            RegexOptions.IgnoreCase);
    }

    private sealed class CredentialOverrideWebProxy : IWebProxy
    {
        private readonly IWebProxy _inner;
        public ICredentials? Credentials { get; set; }

        public CredentialOverrideWebProxy(IWebProxy inner, ICredentials credentials)
        {
            _inner = inner;
            Credentials = credentials;
        }

        public Uri? GetProxy(Uri destination)
        {
            var proxy = _inner.GetProxy(destination);
            if (proxy is null || string.IsNullOrEmpty(proxy.UserInfo))
            {
                return proxy;
            }

            // Eingebettete (ggf. veraltete) Zugangsdaten aus der Proxy-URL entfernen,
            // damit SocketsHttpHandler garantiert die neu eingegebenen Credentials nutzt.
            var builder = new UriBuilder(proxy)
            {
                UserName = string.Empty,
                Password = string.Empty,
            };
            return builder.Uri;
        }

        public bool IsBypassed(Uri host) => _inner.IsBypassed(host);
    }

    private static Task SendProxyErrorAsync(HttpListenerResponse res, int statusCode, string message, CancellationToken ct)
    {
        res.Headers["x-ollama-proxy"] = "1";
        return SendJsonAsync(res, statusCode, new { error = message }, ct);
    }

    private static async Task SendJsonAsync(HttpListenerResponse res, int statusCode, object payload, CancellationToken ct)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(payload);
        res.StatusCode = statusCode;
        res.ContentType = "application/json; charset=utf-8";
        res.ContentLength64 = bytes.Length;
        await res.OutputStream.WriteAsync(bytes, ct);
        res.Close();
    }

    private static void SafeClose(HttpListenerResponse res)
    {
        try { res.Abort(); } catch { }
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _listener?.Stop(); } catch { }
        try { _listener?.Close(); } catch { }
        _httpClient.Dispose();
        foreach (var client in _authHttpClients.Values)
        {
            try { client.Dispose(); } catch { }
        }
        _authHttpClients.Clear();
        _cts.Dispose();
    }
}
