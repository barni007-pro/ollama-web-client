import { defineConfig } from 'vite';
import { readFileSync, cpSync, existsSync, statSync, createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handlePythonToolRequest, handleFolderPickerRequest } from './pythonRunner.mjs';
import { handleOllamaProxyRequest, handleToolProxyRequest } from './ollamaProxy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'));

// Stellt pdfjs-dist CMaps & Standard-Fonts sowohl im Dev-Server als auch im Build bereit
function pdfjsAssetsPlugin() {
  const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  const assetDirs = ['cmaps', 'standard_fonts'];

  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const urlPath = (req.url || '/').split('?')[0];
        const relPath = decodeURIComponent(urlPath).replace(/^\/+/, '');
        const [topDir] = relPath.split('/');
        if (!assetDirs.includes(topDir)) return next();

        const candidate = path.resolve(pdfjsRoot, relPath);
        if (!candidate.startsWith(pdfjsRoot)) return next();

        if (existsSync(candidate) && statSync(candidate).isFile()) {
          res.setHeader('Content-Type', 'application/octet-stream');
          createReadStream(candidate).pipe(res);
          return;
        }
        next();
      });
    },
    writeBundle(options) {
      const outDir = options.dir
        ? path.resolve(options.dir)
        : path.resolve(__dirname, 'dist');
      for (const dir of assetDirs) {
        const src = path.join(pdfjsRoot, dir);
        const dest = path.join(outDir, 'pdfjs', dir);
        if (existsSync(src)) {
          cpSync(src, dest, { recursive: true });
        }
      }
    },
  };
}

function pythonToolRunnerPlugin() {
  return {
    name: 'python-tool-runner',
    configureServer(server) {
      if (server.httpServer) server.httpServer.requestTimeout = 0;
      server.middlewares.use('/api/tools/python', (req, res) => {
        handlePythonToolRequest(req, res);
      });
      server.middlewares.use('/api/tools/pick-folder', (req, res) => {
        handleFolderPickerRequest(req, res);
      });
      server.middlewares.use('/api/tools/proxy', (req, res) => {
        handleToolProxyRequest(req, res);
      });
    },
    configurePreviewServer(server) {
      if (server.httpServer) server.httpServer.requestTimeout = 0;
      server.middlewares.use('/api/tools/python', (req, res) => {
        handlePythonToolRequest(req, res);
      });
      server.middlewares.use('/api/tools/pick-folder', (req, res) => {
        handleFolderPickerRequest(req, res);
      });
      server.middlewares.use('/api/tools/proxy', (req, res) => {
        handleToolProxyRequest(req, res);
      });
    },
  };
}

function ollamaProxyPlugin() {
  return {
    name: 'ollama-remote-proxy',
    configureServer(server) {
      server.middlewares.use('/ollama-proxy', (req, res) => {
        handleOllamaProxyRequest(req, res, req.url || '/');
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use('/ollama-proxy', (req, res) => {
        handleOllamaProxyRequest(req, res, req.url || '/');
      });
    },
  };
}

export default defineConfig({
  plugins: [pdfjsAssetsPlugin(), pythonToolRunnerPlugin(), ollamaProxyPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5173,
    proxy: {
      // Leitet /ollama an den lokalen Ollama-Server weiter (verhindert CORS-Probleme)
      '/ollama': {
        target: 'http://127.0.0.1:11434',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ollama/, ''),
      },
    },
  },
});