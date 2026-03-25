// =============================================================
// Antigravity Client — real quota fetching from language server
// Mirrors logic from Henrik-3/AntigravityQuota & wusimpl/AntigravityQuotaWatcher
// =============================================================

'use strict';

const { exec }   = require('child_process');
const { promisify } = require('util');
const https      = require('https');
const os         = require('os');

const execAsync = promisify(exec);

// ── Process names per platform/arch ──────────────────────────
function getProcessName() {
  const plat = process.platform;
  const arch = process.arch;
  if (plat === 'win32')   return 'language_server_windows_x64.exe';
  if (plat === 'darwin')  return arch === 'arm64' ? 'language_server_macos_arm' : 'language_server_macos';
  /* linux */              return arch === 'arm64' ? 'language_server_linux_arm' : 'language_server_linux_x64';
}

// ── Detect Antigravity language server process ────────────────
async function detectProcess() {
  const processName = getProcessName();

  try {
    if (process.platform === 'win32') {
      return await _detectWindows(processName);
    } else {
      return await _detectUnix(processName);
    }
  } catch (e) {
    console.log(`[AntigravityClient] detectProcess error: ${e.message}`);
    return null;
  }
}

async function _detectUnix(processName) {
  // ps aux to find the language server process
  const { stdout } = await execAsync('ps aux');
  const lines = stdout.split('\n');

  for (const line of lines) {
    if (!line.includes(processName)) continue;

    // Must be an Antigravity process (check path or app_data_dir)
    const lower = line.toLowerCase();
    const isAntigravity =
      /--app_data_dir\s+antigravity\b/i.test(line) ||
      lower.includes('/antigravity/') ||
      lower.includes('\\antigravity\\');

    if (!isAntigravity) continue;

    // Extract PID (second field in ps aux)
    const parts   = line.trim().split(/\s+/);
    const pid      = parseInt(parts[1], 10);
    if (!pid || isNaN(pid)) continue;

    // Extract --csrf_token
    const tokenMatch = line.match(/--csrf_token[=\s]+([a-f0-9\-]+)/i);
    if (!tokenMatch) continue;
    const csrfToken = tokenMatch[1];

    // Extract --extension_server_port (optional, used for reference)
    const portMatch = line.match(/--extension_server_port[=\s]+(\d+)/);
    const extensionPort = portMatch ? parseInt(portMatch[1], 10) : 0;

    console.log(`[AntigravityClient] Found process PID=${pid} extensionPort=${extensionPort}`);
    return { pid, csrfToken, extensionPort };
  }

  return null;
}

async function _detectWindows(processName) {
  const cmd = `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"name='${processName}'\\" | Select-Object ProcessId,CommandLine | ConvertTo-Json"`;
  const { stdout } = await execAsync(cmd);
  if (!stdout.trim()) return null;

  let data = JSON.parse(stdout.trim());
  if (!Array.isArray(data)) data = [data];

  for (const item of data) {
    const cmdLine = item.CommandLine || '';
    const lower = cmdLine.toLowerCase();
    const isAntigravity =
      /--app_data_dir\s+antigravity\b/i.test(cmdLine) ||
      lower.includes('\\antigravity\\') ||
      lower.includes('/antigravity/');
    if (!isAntigravity) continue;

    const tokenMatch = cmdLine.match(/--csrf_token[=\s]+([a-f0-9\-]+)/i);
    if (!tokenMatch) continue;

    const portMatch = cmdLine.match(/--extension_server_port[=\s]+(\d+)/);
    return {
      pid:           item.ProcessId,
      csrfToken:     tokenMatch[1],
      extensionPort: portMatch ? parseInt(portMatch[1], 10) : 0,
    };
  }
  return null;
}

// ── Find listening ports for the given PID ────────────────────
async function getListeningPorts(pid) {
  try {
    if (process.platform === 'win32') {
      const cmd = `powershell -NoProfile -Command "Get-NetTCPConnection -OwningProcess ${pid} -State Listen | Select-Object -ExpandProperty LocalPort | ConvertTo-Json"`;
      const { stdout } = await execAsync(cmd);
      if (!stdout.trim()) return [];
      const data = JSON.parse(stdout.trim());
      if (Array.isArray(data)) return data.filter(Number.isInteger).sort((a, b) => a - b);
      if (typeof data === 'number') return [data];
      return [];
    } else {
      // lsof for macOS / Linux
      const { stdout } = await execAsync(`lsof -iTCP -sTCP:LISTEN -a -p ${pid} -n -P`);
      const ports = [];
      for (const line of stdout.split('\n')) {
        const m = line.match(/:(\d+)\s*\(LISTEN\)/);
        if (m) {
          const p = parseInt(m[1], 10);
          if (!ports.includes(p)) ports.push(p);
        }
      }
      return ports.sort((a, b) => a - b);
    }
  } catch (e) {
    console.log(`[AntigravityClient] getListeningPorts error: ${e.message}`);
    return [];
  }
}

// ── HTTP request helper (HTTPS, self-signed cert OK) ─────────
function httpsPost(port, csrfToken, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const options = {
      hostname:           '127.0.0.1',
      port,
      path:               '/exa.language_server_pb.LanguageServerService/GetUserStatus',
      method:             'POST',
      headers: {
        'Content-Type':             'application/json',
        'Content-Length':           Buffer.byteLength(data),
        'Connect-Protocol-Version': '1',
        'X-Codeium-Csrf-Token':     csrfToken,
      },
      rejectUnauthorized: false,
      timeout:            5000,
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try { resolve(JSON.parse(body)); }
        catch { reject(new Error('Invalid JSON response')); }
      });
    });
    req.on('error',   reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
    req.write(data);
    req.end();
  });
}

// ── Find the correct API port ─────────────────────────────────
async function findConnectPort(ports, csrfToken) {
  for (const port of ports) {
    try {
      await httpsPost(port, csrfToken, {
        metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' },
      });
      console.log(`[AntigravityClient] Working port found: ${port}`);
      return port;
    } catch (e) {
      // Try next port
    }
  }
  return null;
}

// ── Parse API response into our snapshot format ───────────────
function parseResponse(data) {
  const userStatus   = data.userStatus || {};
  const planStatus   = userStatus.planStatus || {};
  const available    = Number(planStatus.availablePromptCredits ?? -1);
  const monthly      = Number(planStatus.planInfo?.monthlyPromptCredits ?? 0);

  let promptCredits = null;
  if (monthly > 0 && available >= 0) {
    promptCredits = {
      available,
      monthly,
      usedPct:      Math.round(((monthly - available) / monthly) * 100),
      remainingPct: Math.round((available / monthly) * 100),
    };
  }

  const rawModels = userStatus.cascadeModelConfigData?.clientModelConfigs || [];
  const models = rawModels
    .filter((m) => m.quotaInfo)
    .map((m) => {
      const resetTime     = new Date(m.quotaInfo.resetTime);
      const now           = new Date();
      const msUntilReset  = resetTime.getTime() - now.getTime();
      const remainingFrac = m.quotaInfo.remainingFraction ?? 1;

      return {
        id:              m.modelOrAlias?.model || m.label || 'unknown',
        label:           m.label || m.modelOrAlias?.model || 'Unknown Model',
        remainingFrac,                           // 0.0 – 1.0
        remainingPct:    Math.round(remainingFrac * 100),  // 0 – 100
        usedPct:         Math.round((1 - remainingFrac) * 100),
        isExhausted:     remainingFrac === 0,
        resetTime,
        resetIn:         msUntilReset > 0 ? msUntilReset : 0,
        resetInFmt:      formatDuration(msUntilReset, resetTime),
      };
    });

  return {
    timestamp:     new Date(),
    promptCredits,
    models,
    source:        'live',
  };
}

function formatDuration(ms, resetTime) {
  if (ms <= 0) return 'Ready';
  const mins  = Math.ceil(ms / 60000);
  const hours = Math.floor(mins / 60);
  const rmins = mins % 60;
  if (hours > 0) return `${hours}h ${rmins}m`;
  return `${mins}m`;
}

// ── Public API ────────────────────────────────────────────────

/** Cached connection info so we don't detect the process on every poll */
let _connectionCache = null;
let _cacheExpireAt   = 0;
const CACHE_TTL_MS   = 5 * 60 * 1000; // re-detect every 5 minutes

/** Force a fresh process detection on next call */
function invalidateCache() {
  _connectionCache = null;
  _cacheExpireAt   = 0;
}

/**
 * Fetch live quota snapshot from the Antigravity language server.
 * Returns null if the process is not found or call fails.
 * @returns {Promise<object|null>}
 */
async function fetchLiveSnapshot() {
  try {
    // Use cached connection info if still valid
    let conn = null;
    if (_connectionCache && Date.now() < _cacheExpireAt) {
      conn = _connectionCache;
    } else {
      // (Re)detect process
      const procInfo = await detectProcess();
      if (!procInfo) {
        console.log('[AntigravityClient] Antigravity process not found');
        return null;
      }

      const ports = await getListeningPorts(procInfo.pid);
      if (!ports.length) {
        console.log('[AntigravityClient] No listening ports found');
        return null;
      }

      const connectPort = await findConnectPort(ports, procInfo.csrfToken);
      if (!connectPort) {
        console.log('[AntigravityClient] No responding port found');
        return null;
      }

      conn = { port: connectPort, csrfToken: procInfo.csrfToken };
      _connectionCache = conn;
      _cacheExpireAt   = Date.now() + CACHE_TTL_MS;
    }

    // Fetch quota
    const raw      = await httpsPost(conn.port, conn.csrfToken, {
      metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' },
    });
    const snapshot = parseResponse(raw);
    console.log(`[AntigravityClient] Fetched quota for ${snapshot.models.length} model(s)`);
    return snapshot;

  } catch (e) {
    // If we get an error referencing the cached connection, invalidate it so next
    // call re-detects the process (handles Antigravity restarts).
    _connectionCache = null;
    _cacheExpireAt   = 0;
    console.log(`[AntigravityClient] fetchLiveSnapshot error: ${e.message}`);
    return null;
  }
}

module.exports = { fetchLiveSnapshot, invalidateCache, detectProcess };
