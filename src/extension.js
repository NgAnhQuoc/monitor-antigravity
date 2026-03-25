// =============================================================
// Auto-Retry for Antigravity IDE — VS Code Extension
// Entry: src/extension.js
// =============================================================

'use strict';

const vscode      = require('vscode');
const quota       = require('./quotaTracker');
const quotaPanel  = require('./quotaPanel');
const { QuotaViewProvider } = require('./quotaViewProvider');

// ── Known Antigravity retry-like commands to attempt ─────────
const ANTIGRAVITY_RETRY_COMMANDS = [
  // Antigravity / AIPair specific
  'antigravity.action.chat.retry',
  'antigravity.chat.retry',
  'antigravity.retry',
  'antigravity.retryLastAction',
  'antigravity.sendMessage',
  'antigravity.regenerate',
  'aipair.action.chat.retry',
  'aipair.chat.retry',
  'aipair.retry',
  'aipair.regenerate',
  // Generic VS Code chat / AI
  'workbench.action.chat.retry',
  'chat.action.retry',
  'github.copilot.generate',
  'github.copilot.chat.retry',
];

// ── Keywords chỉ ra lỗi quota / rate-limit của Antigravity ───
const QUOTA_KEYWORDS = [
  'quota', 'rate limit', 'rate-limit', 'ratelimit',
  'too many requests', '429', 'resource exhausted',
  'limit exceeded', 'hết quota', 'vượt giới hạn',
];

// ── Parse model ID từ thông báo lỗi nếu có ──────────────────
function parseModelFromMessage(text) {
  if (typeof text !== 'string') return null;
  const patterns = [
    /model[:\s]+([\w.-]+)/i,
    /(gemini[-\w.]+)/i,
    /(claude[-\w.]+)/i,
    /(gpt-[\w.-]+)/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

// ── State ─────────────────────────────────────────────────────
let statusBarItem;
let pinnedModelStatusBarItems = {};
let retryCount    = 0;
let inCooldown    = false;
let retryTimeout  = null;
let outputWatcher = null;
let diagnosticsWatcher = null;
let _context;
/** @type {QuotaViewProvider | null} */
let sidebarProvider = null;

// ── Config helpers ────────────────────────────────────────────
function cfg() {
  return vscode.workspace.getConfiguration('autoRetry');
}
function isEnabled()    { return cfg().get('enabled', true); }
function delayMs()      { return cfg().get('delayMs', 2000); }
function maxRetries()   { return cfg().get('maxRetries', 5); }
function cooldownMs()   { return cfg().get('cooldownMs', 30000); }
function errorKeywords(){ return cfg().get('errorKeywords', []); }
function retryCmd()     { return cfg().get('retryCommand', ''); }

// ── Icons for Models ──────────────────────────────────────────
const EMOJI_PALETTE = ['🔵', '🟢', '🟣', '🟡', '🟠', '🔴', '🩵', '🩷', '🩶', '🟤', '⚫', '⚪', '🟦', '🟩', '🟪', '🟧', '🟥', '🟨'];
let assignedEmojis = {};
let emojiIndex = 0;

function iconForModel(id, label) {
  const modelId = id || label || 'unknown';
  if (!assignedEmojis[modelId]) {
    assignedEmojis[modelId] = EMOJI_PALETTE[emojiIndex % EMOJI_PALETTE.length];
    emojiIndex++;
  }
  return assignedEmojis[modelId];
}

// ── Status bar ────────────────────────────────────────────────
function updateStatusBar() {
  if (!statusBarItem) return;

  if (!isEnabled()) {
    statusBarItem.text        = '$(circle-slash) Auto-Retry: OFF';
    statusBarItem.tooltip     = 'Auto-Retry đang TẮT. Click để bật.';
    statusBarItem.color       = new vscode.ThemeColor('statusBarItem.warningForeground');
    statusBarItem.command     = 'autoRetry.enable';
  } else if (inCooldown) {
    statusBarItem.text        = `$(watch) Auto-Retry: Cooldown`;
    statusBarItem.tooltip     = `Đang cooldown sau ${retryCount} lần retry.`;
    statusBarItem.color       = new vscode.ThemeColor('statusBarItem.warningForeground');
    statusBarItem.command     = 'autoRetry.showStatus';
  } else {
    const countLabel = retryCount > 0 ? ` (${retryCount})` : '';
    // Show total requests used across all models in status bar
    const snap = quota.getSnapshot();
    const totalUsed = (snap.models || []).reduce((s, m) => s + (m.usedRequests || 0), 0);
    const quotaLabel = totalUsed > 0 ? ` | $(graph) ${totalUsed} req` : '';
    statusBarItem.text        = `$(sync) Auto-Retry: ON${countLabel}${quotaLabel}`;
    statusBarItem.tooltip     = [
      `Auto-Retry đang bật.`,
      `Đã retry: ${retryCount} lần.`,
      `Tổng requests đã dùng: ${totalUsed}`,
      `Cmd+Shift+R để retry thủ công.`,
      `Click để xem trạng thái & quota.`,
    ].join('\n');
    statusBarItem.color       = undefined;
    statusBarItem.command     = 'autoRetry.showStatus';
  }

  // Update pinned models status bar
  const pinnedIds = quota.getPinnedModelIds();
  const snap = quota.getSnapshot();

  // Hide/dispose unpinned items
  for (const id in pinnedModelStatusBarItems) {
    if (!pinnedIds.includes(id) || !isEnabled()) {
      pinnedModelStatusBarItems[id].hide();
      pinnedModelStatusBarItems[id].dispose();
      delete pinnedModelStatusBarItems[id];
    }
  }

  if (isEnabled()) {
    let priority = 99;
    for (const pinnedId of pinnedIds) {
      if (!pinnedModelStatusBarItems[pinnedId]) {
        pinnedModelStatusBarItems[pinnedId] = vscode.window.createStatusBarItem(
          vscode.StatusBarAlignment.Right,
          priority--
        );
        pinnedModelStatusBarItems[pinnedId].command = 'autoRetry.showQuota';
        if (_context) _context.subscriptions.push(pinnedModelStatusBarItems[pinnedId]);
      }

      const m = (snap.models || []).find(mdl => mdl.id === pinnedId);
      if (m) {
        const remPct = m.remainingPct ?? (100 - (m.usedPct ?? 0));
        const icon = iconForModel(pinnedId, m.label);
        pinnedModelStatusBarItems[pinnedId].text = `${icon} ${m.label} còn ${remPct}%`;
        pinnedModelStatusBarItems[pinnedId].tooltip = `Quota còn lại: ${remPct}%\nClick để mở Dashboard`;
        pinnedModelStatusBarItems[pinnedId].show();
      } else {
        pinnedModelStatusBarItems[pinnedId].text = `$(graph) ${pinnedId} (N/A)`;
        pinnedModelStatusBarItems[pinnedId].tooltip = `Không có dữ liệu cho model này`;
        pinnedModelStatusBarItems[pinnedId].show();
      }
    }
  }
}

// ── Find & execute retry command ──────────────────────────────
async function findAndRunRetryCommand() {
  // Ensure some panel or editor is focused so commands don't fail silently
  try { await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup'); } catch (_) {}
  try { await vscode.commands.executeCommand('workbench.action.chat.focus'); } catch (_) {}

  // 1. User-specified command
  const userCmd = retryCmd().trim();
  if (userCmd) {
    try {
      await vscode.commands.executeCommand(userCmd);
      return true;
    } catch (e) { log(`User custom cmd failed: ${e.message}`); }
  }

  // 2. Try well-known Antigravity / AI commands
  const allCmds = await vscode.commands.getCommands(true);
  const allSet  = new Set(allCmds);

  for (const cmd of ANTIGRAVITY_RETRY_COMMANDS) {
    if (allSet.has(cmd)) {
      try {
        await vscode.commands.executeCommand(cmd);
        log(`Executed command: ${cmd}`);
        return true;
      } catch (e) { log(`Failed cmd ${cmd}: ${e}`); }
    }
  }

  // 3. Fuzzy search for any "retry" / "regenerate" command
  const retryLike = allCmds.filter((c) =>
    /retry|regenerate|tryAgain/i.test(c) && !/test|debug|git/i.test(c)
  );

  // prioritize AI-related ones
  retryLike.sort((a, b) => {
    const isA = /ai|antigravity|copilot|chat/i.test(a);
    const isB = /ai|antigravity|copilot|chat/i.test(b);
    return isA === isB ? 0 : isA ? -1 : 1;
  });

  for (const cmd of retryLike) {
    try {
      await vscode.commands.executeCommand(cmd);
      log(`Fuzzy-matched retry command: ${cmd}`);
      return true;
    } catch (_) { /* try next */ }
  }

  return false;
}

// ── Core retry logic ──────────────────────────────────────────
function scheduleRetry(reason) {
  if (!isEnabled() || inCooldown || retryTimeout) return;

  log(`Error detected (${reason}) — scheduling retry in ${delayMs()}ms. Will retry automatically...`);

  retryTimeout = setTimeout(async () => {
    retryTimeout = null;
    await doRetry();
  }, delayMs());
}

async function doRetry() {
  if (!isEnabled()) return;

  if (inCooldown) {
    log('In cooldown — skip');
    return;
  }

  if (retryCount >= maxRetries()) {
    log(`Max retries (${maxRetries()}) reached — entering cooldown for ${cooldownMs()}ms`);
    inCooldown = true;
    updateStatusBar();

    vscode.window.showWarningMessage(
      `⚠ Auto-Retry: đã retry ${retryCount} lần, đang cooldown ${cooldownMs() / 1000}s...`,
      'Reset'
    ).then((pick) => {
      if (pick === 'Reset') resetStats();
    });

    setTimeout(() => {
      inCooldown   = false;
      retryCount   = 0;
      updateStatusBar();
      log('Cooldown ended — counter reset');
    }, cooldownMs());
    return;
  }

  const success = await findAndRunRetryCommand();

  if (success) {
    retryCount++;
    updateStatusBar();
    log(`Retry #${retryCount} executed`);

    // Fetch live quota after each retry so the sidebar reflects the new usage
    quota.fetchLive().then(() => {
      updateStatusBar();
      if (sidebarProvider) sidebarProvider.refresh();
    }).catch(() => {});

    vscode.window.setStatusBarMessage(
      `$(sync~spin) Auto-Retry: thực hiện retry lần #${retryCount}...`,
      3000
    );
  } else {
    // No command found — show notification with manual option
    const pick = await vscode.window.showErrorMessage(
      `Auto-Retry: không tìm thấy lệnh retry của Antigravity. Bạn có thể:\n• Cài đặt retryCommand thủ công\n• Dùng Ctrl+Shift+R để retry`,
      'Mở cài đặt',
      'Xem commands',
      'Bỏ qua'
    );
    if (pick === 'Mở cài đặt') {
      vscode.commands.executeCommand(
        'workbench.action.openSettings',
        'autoRetry'
      );
    } else if (pick === 'Xem commands') {
      // Liệt kê các command retry-like đang có để user chọn
      const allCmds = await vscode.commands.getCommands(true);
      const retryLike = allCmds.filter(c =>
        /retry|regenerate|tryAgain|antigravity|aipair/i.test(c) && !/test|debug|git/i.test(c)
      ).slice(0, 30);
      const chosen = await vscode.window.showQuickPick(retryLike, {
        placeHolder: 'Chọn command để dùng làm retry command',
      });
      if (chosen) {
        await cfg().update('retryCommand', chosen, vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(`✅ Đã lưu retry command: ${chosen}`);
      }
    }
  }
}

// ── Error detection: Diagnostics ──────────────────────────────
function startDiagnosticsWatcher() {
  if (diagnosticsWatcher) {
    diagnosticsWatcher.dispose();
    diagnosticsWatcher = null;
  }
  if (!cfg().get('watchDiagnostics', true)) return;

  diagnosticsWatcher = vscode.languages.onDidChangeDiagnostics((e) => {
    if (!isEnabled()) return;
    for (const uri of e.uris) {
      const diags = vscode.languages.getDiagnostics(uri);
      const hasError = diags.some(
        (d) =>
          d.severity === vscode.DiagnosticSeverity.Error &&
          containsKeyword(d.message)
      );
      if (hasError) {
        scheduleRetry('diagnostics');
        break;
      }
    }
  });

  _context.subscriptions.push(diagnosticsWatcher);
}

// ── Error detection: Output Channel ──────────────────────────
// VS Code doesn't expose a public API to read output channels,
// so we intercept via the appendLine override on known channels.
function patchOutputChannel() {
  if (!cfg().get('watchOutputChannel', true)) return;

  // Hook into any channel named with Antigravity / AI keywords
  const origCreate = vscode.window.createOutputChannel.bind(vscode.window);
  vscode.window.createOutputChannel = function (name, ...args) {
    const channel = origCreate(name, ...args);
    if (/antigravity|aipair|ai assistant|copilot/i.test(name)) {
      const origAppend    = channel.append.bind(channel);
      const origAppendLine = channel.appendLine.bind(channel);

      channel.append = (value) => {
        origAppend(value);
        if (isEnabled() && containsKeyword(value)) {
          scheduleRetry(`output-channel:${name}`);
        }
      };
      channel.appendLine = (value) => {
        origAppendLine(value);
        if (isEnabled() && containsKeyword(value)) {
          scheduleRetry(`output-channel:${name}`);
        }
      };
    }
    return channel;
  };
}

// ── Error detection: Notification intercept ───────────────────
function watchNotifications() {
  // Intercept showErrorMessage / showWarningMessage so we can
  // detect error strings shown to the user by Antigravity.
  const origError = vscode.window.showErrorMessage.bind(vscode.window);
  vscode.window.showErrorMessage = function (message, ...rest) {
    if (isEnabled() && containsKeyword(message)) {
      // Nếu là lỗi quota/rate-limit, track vào quota
      if (isQuotaError(message)) {
        const modelId = parseModelFromMessage(message) || 'antigravity';
        quota.trackRequest(modelId, 0).catch(() => {});
        log(`Quota error detected for model: ${modelId}`);
      }
      // Delay slightly so the notification appears first
      setTimeout(() => scheduleRetry('showErrorMessage'), 300);
    }
    return origError(message, ...rest);
  };

  const origWarning = vscode.window.showWarningMessage.bind(vscode.window);
  vscode.window.showWarningMessage = function (message, ...rest) {
    if (isEnabled() && containsKeyword(message)) {
      if (isQuotaError(message)) {
        const modelId = parseModelFromMessage(message) || 'antigravity';
        quota.trackRequest(modelId, 0).catch(() => {});
      }
      setTimeout(() => scheduleRetry('showWarningMessage'), 300);
    }
    return origWarning(message, ...rest);
  };
}

// ── Helpers ───────────────────────────────────────────────────
function containsKeyword(text) {
  if (typeof text !== 'string') return false;
  const lower = text.toLowerCase();
  return errorKeywords().some((kw) => lower.includes(kw.toLowerCase()));
}

function isQuotaError(text) {
  if (typeof text !== 'string') return false;
  const lower = text.toLowerCase();
  return QUOTA_KEYWORDS.some((kw) => lower.includes(kw));
}

function log(msg) {
  console.log(`[Auto-Retry] ${msg}`);
}

function resetStats() {
  retryCount  = 0;
  inCooldown  = false;
  if (retryTimeout) { clearTimeout(retryTimeout); retryTimeout = null; }
  updateStatusBar();
  vscode.window.showInformationMessage('Auto-Retry: đã reset thống kê ✓');
}

// ── Commands ──────────────────────────────────────────────────
function registerCommands(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('autoRetry.enable', async () => {
      await cfg().update('enabled', true, vscode.ConfigurationTarget.Global);
      updateStatusBar();
      startDiagnosticsWatcher();
      vscode.window.showInformationMessage('Auto-Retry: đã BẬT ✓');
    }),

    vscode.commands.registerCommand('autoRetry.disable', async () => {
      await cfg().update('enabled', false, vscode.ConfigurationTarget.Global);
      if (retryTimeout) { clearTimeout(retryTimeout); retryTimeout = null; }
      updateStatusBar();
      vscode.window.showInformationMessage('Auto-Retry: đã TẮT');
    }),

    vscode.commands.registerCommand('autoRetry.triggerNow', async () => {
      log('Manual retry triggered');
      retryTimeout = null; // cancel pending if any
      await doRetry();
    }),

    vscode.commands.registerCommand('autoRetry.resetStats', resetStats),

    vscode.commands.registerCommand('autoRetry.showQuota', () => {
      quotaPanel.show(_context);
    }),

    vscode.commands.registerCommand('autoRetry.reconnect', async () => {
      vscode.window.showInformationMessage('🔄 Đang kết nối lại Antigravity…');
      quota.reconnect(() => {
        updateStatusBar();
        if (sidebarProvider) sidebarProvider.refresh();
      });
    }),

    vscode.commands.registerCommand('autoRetry.showStatus', async () => {
      const retryCmd   = cfg().get('retryCommand', '') || '(tự động tìm)';
      const detail = [
        `• Trạng thái    : ${isEnabled() ? '✅ BẬT' : '❌ TẮT'}`,
        `• Số lần retry  : ${retryCount}`,
        `• Cooldown      : ${inCooldown ? '⚠ Đang cooldown' : 'Không'}`,
        `• Delay         : ${delayMs()}ms`,
        `• Max retries   : ${maxRetries()}`,
        `• Retry command : ${retryCmd}`,
      ].join('\n');

      const pick = await vscode.window.showInformationMessage(
        `Auto-Retry Status\n${detail}`,
        { modal: true },
        'Mở cài đặt',
        'Reset Stats',
        isEnabled() ? 'Tắt' : 'Bật'
      );

      if (pick === 'Mở cài đặt') {
        vscode.commands.executeCommand('workbench.action.openSettings', 'autoRetry');
      } else if (pick === 'Reset Stats') {
        resetStats();
      } else if (pick === 'Tắt') {
        vscode.commands.executeCommand('autoRetry.disable');
      } else if (pick === 'Bật') {
        vscode.commands.executeCommand('autoRetry.enable');
      }
    })
  );
}

// ── Activate ──────────────────────────────────────────────────
function activate(context) {
  _context = context;
  quota.init(context);
  log('Extension activated');

  // Status bar
  statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  context.subscriptions.push(statusBarItem);
  statusBarItem.show();



  quota.onPinnedModelChange(() => updateStatusBar());
  updateStatusBar();

  // Register commands
  registerCommands(context);

  // Register sidebar quota view provider
  sidebarProvider = new QuotaViewProvider(context);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      QuotaViewProvider.VIEW_ID,
      sidebarProvider,
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );

  // Start live quota polling — updates sidebar every 2 minutes
  quota.startPolling(() => {
    updateStatusBar();
    if (sidebarProvider) sidebarProvider.refresh();
  });

  // Start watchers
  startDiagnosticsWatcher();
  patchOutputChannel();
  watchNotifications();

  // Re-apply settings on config change
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('autoRetry')) {
        updateStatusBar();
        startDiagnosticsWatcher();
      }
    })
  );

  log('All watchers started');
}

// ── Deactivate ────────────────────────────────────────────────
function deactivate() {
  if (retryTimeout) clearTimeout(retryTimeout);
  if (diagnosticsWatcher) diagnosticsWatcher.dispose();
  quota.stopPolling();
  log('Extension deactivated');
}

module.exports = { activate, deactivate };
