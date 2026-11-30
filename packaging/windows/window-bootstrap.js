// Packaged Electron entry: loads the hot-updated electron/main.js downloaded into
// %LOCALAPPDATA%\stzb-warroom\app\<version>\electron\main.js when it matches this package's
// runtime and is newer than the built-in copy; otherwise (or on any load error) falls back
// to the built-in ./main.js.
//
// This file is part of the runtime: it changes only with a whole new package.

const fs = require('fs');
const os = require('os');
const path = require('path');

const VERSION_RE = /^\d+(?:\.\d+)*$/;

function parseVersion(text) {
  const s = String(text || '');
  if (!VERSION_RE.test(s)) return null;
  return s.split('.').map((part) => Number(part));
}

function isNewer(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return false;
  const len = Math.max(va.length, vb.length);
  for (let i = 0; i < len; i += 1) {
    const da = va[i] || 0;
    const db = vb[i] || 0;
    if (da !== db) return da > db;
  }
  return false;
}

function resolveDownloadedMain(appDir = __dirname, env = process.env) {
  try {
    const configPath = path.resolve(appDir, '..', '..', '..', 'config.json');
    const built = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (!built || typeof built.runtime !== 'string' || !built.runtime) return null;
    const localBase = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const updatesDir = path.join(localBase, 'stzb-warroom', 'app');
    const current = JSON.parse(fs.readFileSync(path.join(updatesDir, 'current.json'), 'utf8'));
    if (!current || current.runtime !== built.runtime) return null;
    const ver = String(current.version || '');
    if (!VERSION_RE.test(ver) || !isNewer(ver, built.version)) return null;
    const candidate = path.join(updatesDir, ver, 'electron', 'main.js');
    if (fs.statSync(candidate).isFile()) return candidate;
  } catch {
    // Missing/unreadable config or update metadata: fall back to the built-in main.js.
  }
  return null;
}

function boot(appDir = __dirname, env = process.env, loader = require) {
  const downloaded = resolveDownloadedMain(appDir, env);
  if (downloaded) {
    try {
      return loader(downloaded);
    } catch (err) {
      console.error('window-bootstrap fallback:', err && err.message ? err.message : String(err));
    }
  }
  return loader(path.join(appDir, 'main.js'));
}

if (require.main === module) {
  boot();
} else {
  module.exports = { parseVersion, isNewer, resolveDownloadedMain, boot };
}
