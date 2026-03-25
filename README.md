# Auto-Retry for Antigravity IDE

Tự động phát hiện lỗi và retry trong Antigravity IDE mà không cần thao tác thủ công.

## Tính năng

- 🔄 **Tự động retry** khi phát hiện lỗi từ Antigravity IDE
- 🧠 **3 lớp phát hiện lỗi**: Diagnostics panel, Output channel, Error notifications
- ⚙️ **Cấu hình linh hoạt**: delay, max retries, cooldown, từ khóa lỗi
- 📊 **Status bar** hiển thị trạng thái và số lần retry
- ⌨️ **Phím tắt** `Ctrl+Shift+R` (Mac: `Cmd+Shift+R`) để retry thủ công

## Cài đặt

```
Extensions panel (Ctrl+Shift+X) → "..." → "Install from VSIX..."
→ chọn file auto-retry-antigravity-1.0.0.vsix
```

## Commands

| Command | Mô tả |
|---------|-------|
| `Auto-Retry: Bật tự động retry` | Bật extension |
| `Auto-Retry: Tắt tự động retry` | Tắt extension |
| `Auto-Retry: Retry ngay bây giờ` | Retry thủ công (`Ctrl+Shift+R`) |
| `Auto-Retry: Reset thống kê` | Reset bộ đếm retry |
| `Auto-Retry: Xem trạng thái & cài đặt` | Xem status chi tiết |

## Cài đặt nâng cao

Mở Settings (`Ctrl+,`) và tìm `autoRetry`:

| Cài đặt | Mặc định | Mô tả |
|---------|----------|-------|
| `autoRetry.enabled` | `true` | Bật/tắt |
| `autoRetry.delayMs` | `2000` | Delay trước khi retry (ms) |
| `autoRetry.maxRetries` | `5` | Số lần retry tối đa |
| `autoRetry.cooldownMs` | `30000` | Cooldown sau max retries (ms) |
| `autoRetry.retryCommand` | `""` | Command ID của Antigravity (để trống = tự tìm) |
| `autoRetry.errorKeywords` | `[...]` | Từ khóa phát hiện lỗi |

## Cài đặt command retry tùy chỉnh

Nếu biết command ID của Antigravity, vào Settings và điền vào `autoRetry.retryCommand`.
Mở Command Palette (`Ctrl+Shift+P`) → gõ tên lệnh → click chuột phải để copy ID.

## Build từ source

```bash
npm install
npm run package
```
