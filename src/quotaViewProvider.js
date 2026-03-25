// =============================================================
// Quota View Provider — sidebar WebviewView (Activity Bar)
// =============================================================

'use strict';

const vscode = require('vscode');
const quota  = require('./quotaTracker');

class QuotaViewProvider {
  static VIEW_ID = 'autoRetry.quotaView';

  /** @type {vscode.WebviewView | null} */
  _view = null;

  /** @param {vscode.ExtensionContext} context */
  constructor(context) {
    this._context = context;
  }

  /**
   * Called by VS Code when the view first becomes visible.
   * @param {vscode.WebviewView} webviewView
   */
  resolveWebviewView(webviewView) {
    this._view = webviewView;

    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this._getHtml();

    // Handle messages from the webview
    webviewView.webview.onDidReceiveMessage(async (msg) => {
      switch (msg.type) {
        case 'refresh':
          this.fetchAndRefresh();
          break;
        case 'reconnect':
          vscode.window.showInformationMessage('🔄 Đang kết nối lại Antigravity…');
          quota.reconnect(() => this.refresh());
          break;
        case 'openPanel':
          vscode.commands.executeCommand('autoRetry.showQuota');
          break;
      }
    }, undefined, this._context.subscriptions);

    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) this.refresh();
    });

    this.refresh();
  }

  /** Trigger a live fetch then push data to webview */
  async fetchAndRefresh() {
    if (this._view) {
      this._view.webview.postMessage({ type: 'loading' });
    }
    await quota.fetchLive();
    this.refresh();
  }

  /** Push latest snapshot to the sidebar view */
  refresh() {
    if (!this._view) return;
    const snap = quota.getSnapshot();
    this._view.webview.postMessage({ type: 'data', payload: snap });
  }

  _getHtml() {
    return /* html */`<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  body {
    font-family: var(--vscode-font-family, 'Segoe UI', sans-serif);
    font-size: var(--vscode-font-size, 13px);
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background, #1e1e1e);
    padding: 8px;
  }

  /* ── Header ── */
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, #333);
  }
  .header-title {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--vscode-sideBarSectionHeader-foreground, #ccc);
  }
  .btn-icon {
    background: none;
    border: none;
    cursor: pointer;
    color: var(--vscode-icon-foreground, #aaa);
    padding: 3px 5px;
    border-radius: 4px;
    font-size: 14px;
    line-height: 1;
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .btn-icon:hover { background: var(--vscode-toolbar-hoverBackground, rgba(255,255,255,0.1)); }
  .header-actions { display: flex; gap: 4px; }

  /* ── Source badge ── */
  .source-row {
    font-size: 10px;
    color: var(--vscode-descriptionForeground, #888);
    margin-bottom: 8px;
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .dot-live   { width: 6px; height: 6px; border-radius: 50%; background: #34d399; flex-shrink: 0; }
  .dot-cached { width: 6px; height: 6px; border-radius: 50%; background: #f59e0b; flex-shrink: 0; }
  .dot-empty  { width: 6px; height: 6px; border-radius: 50%; background: #94a3b8; flex-shrink: 0; }

  /* ── Prompt Credits card ── */
  .credits-card {
    background: var(--vscode-editor-inactiveSelectionBackground, rgba(255,255,255,0.04));
    border-radius: 6px;
    padding: 8px 10px;
    margin-bottom: 10px;
  }
  .credits-title {
    font-size: 10px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--vscode-descriptionForeground, #888);
    margin-bottom: 5px;
  }
  .credits-nums {
    font-size: 18px;
    font-weight: 700;
    color: var(--vscode-foreground);
    line-height: 1.1;
  }
  .credits-sub { font-size: 10px; color: var(--vscode-descriptionForeground, #888); margin-top: 2px; }

  /* ── Model rows ── */
  .model-row {
    margin-bottom: 10px;
    background: var(--vscode-editor-inactiveSelectionBackground, rgba(255,255,255,0.04));
    border-radius: 6px;
    padding: 8px 10px;
  }
  .model-name {
    font-size: 11px;
    font-weight: 600;
    margin-bottom: 6px;
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .model-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }

  /* ── Progress bar ── */
  .pbar-wrap { margin-bottom: 4px; }
  .pbar-top {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    margin-bottom: 3px;
    color: var(--vscode-descriptionForeground, #aaa);
  }
  .pbar-nums { color: var(--vscode-foreground); font-weight: 600; }
  .track {
    height: 5px;
    background: var(--vscode-progressBar-background, #333);
    border-radius: 99px;
    overflow: hidden;
  }
  .fill {
    height: 100%;
    border-radius: 99px;
    transition: width 0.4s ease;
  }

  /* Reset time */
  .reset-time {
    font-size: 9px;
    color: var(--vscode-descriptionForeground, #666);
    margin-top: 4px;
    text-align: right;
  }

  /* ── Status badges ── */
  .badge {
    display: inline-block;
    font-size: 9px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 99px;
    margin-left: auto;
  }
  .badge-ok   { background: rgba(52,211,153,0.2); color: #34d399; }
  .badge-warn { background: rgba(245,158,11,0.2); color: #f59e0b; }
  .badge-crit { background: rgba(248,81,73,0.2);  color: #f85149; }

  /* ── Empty / loading ── */
  .empty, .loading {
    text-align: center;
    color: var(--vscode-descriptionForeground, #888);
    padding: 20px 0;
    font-size: 11px;
    line-height: 1.6;
  }
  .loading { color: #60a5fa; }

  /* ── Footer ── */
  .footer {
    margin-top: 10px;
    font-size: 10px;
    color: var(--vscode-descriptionForeground, #888);
    text-align: center;
  }
  .open-link {
    color: var(--vscode-textLink-foreground, #4F8EF7);
    cursor: pointer;
    text-decoration: underline;
    background: none;
    border: none;
    font-size: 10px;
    padding: 0;
  }
  .open-link:hover { opacity: 0.8; }
</style>
</head>
<body>

<!-- HEADER -->
<div class="header">
  <span class="header-title">📊 Quota Usage</span>
  <div class="header-actions">
    <button class="btn-icon" onclick="doReconnect()" title="Kết nối lại Antigravity">⚡</button>
    <button class="btn-icon" onclick="doRefresh()" title="Làm mới">⟳</button>
  </div>
</div>

<!-- SOURCE -->
<div class="source-row" id="sourceRow">
  <span class="dot-empty" id="sourceDot"></span>
  <span id="sourceLabel">Đang tải…</span>
</div>

<!-- PROMPT CREDITS -->
<div id="credits"></div>

<!-- MODELS -->
<div id="models"><div class="loading">⏳ Đang kết nối Antigravity…</div></div>

<!-- FOOTER -->
<div class="footer">
  <button class="open-link" onclick="openPanel()">Mở panel đầy đủ →</button>
</div>

<script>
const vscode = acquireVsCodeApi();

function doRefresh()   { vscode.postMessage({ type: 'refresh' }); }
function doReconnect() { vscode.postMessage({ type: 'reconnect' }); }
function openPanel()   { vscode.postMessage({ type: 'openPanel' }); }

// colour ramp by model label
const HEX_PALETTE = [
  '#4F8EF7', '#34D399', '#A78BFA', '#F59E0B', '#F97316', '#EC4899', 
  '#14B8A6', '#06B6D4', '#8B5CF6', '#D946EF', '#F43F5E', '#10B981', 
  '#3B82F6', '#6366F1', '#EAB308', '#84CC16', '#22C55E', '#0EA5E9'
];
let assignedColors = {};
let colorIndex = 0;

function colorForModel(id, label) {
  const modelId = id || label || 'unknown';
  if (!assignedColors[modelId]) {
    assignedColors[modelId] = HEX_PALETTE[colorIndex % HEX_PALETTE.length];
    colorIndex++;
  }
  return assignedColors[modelId];
}

function badgeCls(usedPct) {
  if (usedPct >= 85) return 'badge-crit';
  if (usedPct >= 55) return 'badge-warn';
  return 'badge-ok';
}

function fmtNum(n) {
  if (n == null) return '—';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function render(data) {
  // Source indicator
  const dot   = document.getElementById('sourceDot');
  const label = document.getElementById('sourceLabel');
  const src   = data.source || 'empty';
  dot.className = src === 'live' ? 'dot-live' : src === 'cached' ? 'dot-cached' : 'dot-empty';
  if (src === 'live') {
    label.textContent = 'Live — từ Antigravity' + (data.lastFetchAt ? ' · ' + new Date(data.lastFetchAt).toLocaleTimeString() : '');
  } else if (src === 'cached') {
    label.textContent = 'Cached' + (data.lastFetchAt ? ' · ' + new Date(data.lastFetchAt).toLocaleTimeString() : '');
  } else {
    label.textContent = 'Chưa kết nối được Antigravity';
  }

  // Prompt credits
  const credEl = document.getElementById('credits');
  const pc = data.promptCredits;
  if (pc && pc.monthly > 0) {
    credEl.innerHTML = \`
      <div class="credits-card">
        <div class="credits-title">Prompt Credits</div>
        <div class="credits-nums">\${fmtNum(pc.available)} <span style="font-size:12px;font-weight:400;opacity:.6">/ \${fmtNum(pc.monthly)}</span></div>
        <div class="credits-sub">Đã dùng \${pc.usedPct}% · Còn \${pc.remainingPct}%</div>
        <div class="pbar-wrap" style="margin-top:6px">
          <div class="track">
            <div class="fill" style="width:\${pc.remainingPct}%;background:#60A5FA"></div>
          </div>
        </div>
      </div>
    \`;
  } else {
    credEl.innerHTML = '';
  }

  // Models
  const modelsEl = document.getElementById('models');
  const models   = data.models || [];

  if (!models.length) {
    if (src === 'empty') {
      modelsEl.innerHTML = \`
        <div class="empty">
          Không tìm thấy Antigravity process.<br>
          Hãy chắc chắn Antigravity IDE đang chạy.<br><br>
          <button class="open-link" onclick="doReconnect()">⚡ Thử kết nối lại</button>
        </div>\`;
    } else {
      modelsEl.innerHTML = '<div class="empty">Không có dữ liệu model.</div>';
    }
    return;
  }

  modelsEl.innerHTML = models.map(m => {
    const color   = colorForModel(m.id || '', m.label || '');
    const usedPct = m.usedPct ?? (100 - (m.remainingPct ?? 100));
    const remPct  = m.remainingPct ?? (100 - usedPct);
    const isEx    = m.isExhausted;

    return \`
      <div class="model-row">
        <div class="model-name">
          <span class="model-dot" style="background:\${isEx ? '#f85149' : color}"></span>
          \${m.label}
          <span class="badge \${badgeCls(usedPct)}">\${isEx ? '🚫 hết' : remPct + '% còn'}</span>
        </div>
        <div class="pbar-wrap">
          <div class="pbar-top">
            <span>Còn lại</span>
            <span class="pbar-nums">\${remPct}%</span>
          </div>
          <div class="track">
            <div class="fill" style="width:\${remPct}%;background:\${isEx ? '#f85149' : color}"></div>
          </div>
        </div>
        \${m.resetInFmt ? \`<div class="reset-time">🔄 Reset sau: \${m.resetInFmt}</div>\` : ''}
      </div>
    \`;
  }).join('');
}

function showLoading() {
  document.getElementById('models').innerHTML = '<div class="loading">⏳ Đang tải…</div>';
  const label = document.getElementById('sourceLabel');
  label.textContent = 'Đang kết nối…';
}

window.addEventListener('message', (e) => {
  if (e.data.type === 'data')    render(e.data.payload);
  if (e.data.type === 'loading') showLoading();
});

doRefresh();
</script>
</body>
</html>`;
  }
}

module.exports = { QuotaViewProvider };
