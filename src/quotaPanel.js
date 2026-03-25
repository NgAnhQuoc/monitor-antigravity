// =============================================================
// Quota Panel — WebviewPanel with rich, beautiful UI
// =============================================================

'use strict';

const vscode = require('vscode');
const quota  = require('./quotaTracker');

let _panel = null;

/** Open or reveal the quota panel */
function show(context) {
  if (_panel) {
    _panel.reveal(vscode.ViewColumn.One);
    refresh();
    return;
  }

  _panel = vscode.window.createWebviewPanel(
    'autoRetryQuota',
    '📊 Quota Usage Tracker',
    vscode.ViewColumn.One,
    {
      enableScripts:        true,
      retainContextWhenHidden: true,
    }
  );

  _panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'images', 'icon.png');
  _panel.webview.html = getHtml();

  // Handle messages from the webview
  _panel.webview.onDidReceiveMessage(async (msg) => {
    switch (msg.type) {
      case 'refresh':
        await quota.fetchLive();
        refresh();
        break;
      case 'reconnect':
        vscode.window.showInformationMessage('🔄 Đang kết nối lại Antigravity…');
        quota.reconnect(() => refresh());
        break;
      case 'togglePinModel':
        await quota.togglePinnedModelId(msg.payload);
        const isPinned = quota.getPinnedModelIds().includes(msg.payload);
        vscode.window.showInformationMessage(isPinned ? '📌 Đã ghim model.' : '❌ Đã bỏ ghim model.');
        refresh();
        break;
    }
  }, undefined, context.subscriptions);

  _panel.onDidDispose(() => {
    _panel = null;
  }, null, context.subscriptions);

  refresh();
}

/** Push latest data to the webview */
function refresh() {
  if (!_panel) return;
  const snap = quota.getSnapshot();
  snap.pinnedModels = quota.getPinnedModelIds();
  _panel.webview.postMessage({ type: 'data', payload: snap });
}

/** Build static HTML shell — data is injected via postMessage */
function getHtml() {
  const fs = require('fs');
  const path = require('path');
  return fs.readFileSync(path.join(__dirname, 'quotaPanel.html'), 'utf8');
}

module.exports = { show, refresh };
