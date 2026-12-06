// Hệ thống design token và thành phần dùng chung cho Ví NovaPay (/login, /) và Dashboard (/dashboard).
// Được nhúng trực tiếp vào chuỗi HTML lúc nạp module Worker — không phát sinh request HTTP phụ.

export const DESIGN_SYSTEM_CSS = `
:root {
  /* Font hệ thống hỗ trợ đầy đủ tiếng Việt, không phụ thuộc CDN ngoài */
  --font-sans: 'Inter', 'Be Vietnam Pro', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  /* Thang cỡ chữ chuẩn (12 / 14 / 16 / 20 / 24 / 32) */
  --fs-12: 12px;
  --fs-14: 14px;
  --fs-16: 16px;
  --fs-20: 20px;
  --fs-24: 24px;
  --fs-32: 32px;

  /* Lưới khoảng cách 4 px */
  --sp-1: 4px;
  --sp-2: 8px;
  --sp-3: 12px;
  --sp-4: 16px;
  --sp-5: 20px;
  --sp-6: 24px;
  --sp-8: 32px;

  /* Bo góc (8 / 12 / 16) */
  --r-8: 8px;
  --r-12: 12px;
  --r-16: 16px;
  --r-pill: 999px;

  /* Bóng đổ 2 mức */
  --shadow-1: 0 1px 3px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.05);
  --shadow-2: 0 12px 32px rgba(15, 23, 42, 0.14), 0 4px 12px rgba(15, 23, 42, 0.08);

  /* Thời gian chuyển động (150 / 250 ms) */
  --dur-fast: 150ms;
  --dur-base: 250ms;
  --ease: cubic-bezier(0.2, 0.8, 0.2, 1);

  /* Bảng màu mặc định (Light — Ví NovaPay, đạt WCAG AA >= 4.5:1) */
  --primary: #1d4ed8;
  --primary-hover: #1e40af;
  --primary-active: #1e3a8a;
  --primary-soft: #eff6ff;
  --primary-ink: #1e40af;

  --surface-0: #f1f5f9;
  --surface-1: #ffffff;
  --surface-2: #f8fafc;
  --surface-3: #e2e8f0;

  --text-1: #0f172a;
  --text-2: #334155;
  --text-3: #475569;

  --border-1: #e2e8f0;
  --border-2: #cbd5e1;

  --success: #047857;
  --success-soft: #ecfdf5;
  --warning: #b45309;
  --warning-soft: #fffbeb;
  --danger: #be123c;
  --danger-soft: #fff1f2;
  --info: #0369a1;
  --info-soft: #f0f9ff;

  /* Màu cố định cho 3 tầng xử lý + ML */
  --tier-edge: #0891b2;
  --tier-stream: #2563eb;
  --tier-batch: #d97706;
  --tier-ml: #7c3aed;
}

[data-theme="dark"] {
  --primary: #38bdf8;
  --primary-hover: #7dd3fc;
  --primary-active: #0ea5e9;
  --primary-soft: rgba(56, 189, 248, 0.14);
  --primary-ink: #7dd3fc;

  --surface-0: #060b16;
  --surface-1: #0c1424;
  --surface-2: #121d33;
  --surface-3: #1a2845;

  --text-1: #f1f5f9;
  --text-2: #cbd5e1;
  --text-3: #94a3b8;

  --border-1: #1e2d4a;
  --border-2: #2d4268;

  --success: #34d399;
  --success-soft: rgba(52, 211, 153, 0.14);
  --warning: #fbbf24;
  --warning-soft: rgba(251, 191, 36, 0.14);
  --danger: #fb7185;
  --danger-soft: rgba(251, 113, 133, 0.14);
  --info: #38bdf8;
  --info-soft: rgba(56, 189, 248, 0.14);

  --tier-edge: #22d3ee;
  --tier-stream: #60a5fa;
  --tier-batch: #f59e0b;
  --tier-ml: #c084fc;

  --shadow-1: 0 2px 8px rgba(2, 6, 18, 0.36);
  --shadow-2: 0 16px 40px rgba(2, 6, 18, 0.62);
}

*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--surface-0);
  color: var(--text-1);
  font-family: var(--font-sans);
  font-size: var(--fs-14);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}

.num { font-variant-numeric: tabular-nums; }
.mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* Focus chuẩn truy cập bàn phím */
:where(button, a, input, select, textarea, summary, [tabindex]):focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}

/* SVG icon đồng nhất */
.ic {
  width: 18px;
  height: 18px;
  flex: none;
  display: inline-block;
  vertical-align: middle;
}
.ic-sm { width: 15px; height: 15px; }
.ic-lg { width: 22px; height: 22px; }

/* Card */
.ds-card {
  background: var(--surface-1);
  border: 1px solid var(--border-1);
  border-radius: var(--r-16);
  padding: var(--sp-4);
  box-shadow: var(--shadow-1);
}

/* Button dùng lại (primary / secondary / ghost / danger / icon) */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  min-height: 44px;
  padding: 0 var(--sp-4);
  border-radius: var(--r-12);
  border: 1px solid transparent;
  font-family: var(--font-sans);
  font-size: var(--fs-14);
  font-weight: 600;
  line-height: 1.2;
  cursor: pointer;
  text-decoration: none;
  transition: background var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease), transform var(--dur-fast) var(--ease), opacity var(--dur-fast) var(--ease);
}
.btn:active:not(:disabled) { transform: scale(0.985); }
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn-block { width: 100%; }

.btn-primary {
  background: var(--primary);
  color: #ffffff;
}
[data-theme="dark"] .btn-primary { color: #06101e; }
.btn-primary:hover:not(:disabled) { background: var(--primary-hover); }
.btn-primary:active:not(:disabled) { background: var(--primary-active); }

.btn-secondary {
  background: var(--surface-2);
  border-color: var(--border-2);
  color: var(--text-1);
}
.btn-secondary:hover:not(:disabled) { background: var(--surface-3); border-color: var(--primary); }

.btn-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--text-2);
}
.btn-ghost:hover:not(:disabled) { background: var(--surface-2); color: var(--text-1); }

.btn-danger {
  background: var(--danger);
  color: #ffffff;
}
.btn-danger:hover:not(:disabled) { filter: brightness(0.92); }

.btn-icon {
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border-radius: var(--r-12);
}

.btn.is-loading { position: relative; pointer-events: none; }
.btn .spinner {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid currentColor;
  border-right-color: transparent;
  animation: ds-spin 700ms linear infinite;
  display: inline-block;
}
@keyframes ds-spin { to { transform: rotate(360deg); } }

/* Input & Form controls */
.field { display: flex; flex-direction: column; gap: var(--sp-1); }
.field-label {
  font-size: var(--fs-12);
  font-weight: 600;
  color: var(--text-2);
  display: block;
}
.input, .select {
  width: 100%;
  min-height: 44px;
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--r-12);
  border: 1.5px solid var(--border-2);
  background: var(--surface-1);
  color: var(--text-1);
  font-family: var(--font-sans);
  font-size: var(--fs-14);
  transition: border-color var(--dur-fast) var(--ease), background var(--dur-fast) var(--ease);
}
.input::placeholder { color: var(--text-3); }
.input:focus, .select:focus { border-color: var(--primary); outline: none; }
.input.input-err { border-color: var(--danger); }
.field-error {
  font-size: var(--fs-12);
  color: var(--danger);
  min-height: 16px;
  font-weight: 500;
}

/* Badge trạng thái & tầng */
.badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: var(--r-8);
  font-size: var(--fs-12);
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
}
.badge-success { background: var(--success-soft); color: var(--success); border: 1px solid color-mix(in srgb, var(--success) 30%, transparent); }
.badge-warning { background: var(--warning-soft); color: var(--warning); border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent); }
.badge-danger  { background: var(--danger-soft);  color: var(--danger);  border: 1px solid color-mix(in srgb, var(--danger) 30%, transparent); }
.badge-info    { background: var(--info-soft);    color: var(--info);    border: 1px solid color-mix(in srgb, var(--info) 30%, transparent); }
.badge-neutral { background: var(--surface-2);    color: var(--text-2);  border: 1px solid var(--border-2); }

.badge-edge   { background: color-mix(in srgb, var(--tier-edge) 16%, transparent);   color: var(--tier-edge);   border: 1px solid color-mix(in srgb, var(--tier-edge) 38%, transparent); }
.badge-stream { background: color-mix(in srgb, var(--tier-stream) 16%, transparent); color: var(--tier-stream); border: 1px solid color-mix(in srgb, var(--tier-stream) 38%, transparent); }
.badge-batch  { background: color-mix(in srgb, var(--tier-batch) 16%, transparent);  color: var(--tier-batch);  border: 1px solid color-mix(in srgb, var(--tier-batch) 38%, transparent); }
.badge-ml     { background: color-mix(in srgb, var(--tier-ml) 16%, transparent);     color: var(--tier-ml);     border: 1px solid color-mix(in srgb, var(--tier-ml) 38%, transparent); }

/* Skeleton loading */
.skel {
  display: inline-block;
  width: 100%;
  height: 1em;
  border-radius: var(--r-8);
  background: linear-gradient(90deg, var(--surface-2) 25%, var(--surface-3) 50%, var(--surface-2) 75%);
  background-size: 200% 100%;
  animation: ds-shimmer 1.5s linear infinite;
}
@keyframes ds-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }

/* Empty state */
.empty-state {
  text-align: center;
  padding: var(--sp-6) var(--sp-4);
  border: 1px dashed var(--border-2);
  border-radius: var(--r-12);
  color: var(--text-3);
  font-size: var(--fs-14);
}
.empty-state strong { display: block; color: var(--text-2); margin-bottom: var(--sp-1); }

/* Toast */
.toast-stack {
  position: fixed;
  top: var(--sp-4);
  left: 50%;
  transform: translateX(-50%);
  z-index: 100;
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  width: min(360px, calc(100% - 32px));
  pointer-events: none;
}
.toast {
  background: var(--text-1);
  color: var(--surface-1);
  padding: var(--sp-3) var(--sp-4);
  border-radius: var(--r-12);
  font-size: var(--fs-14);
  font-weight: 500;
  box-shadow: var(--shadow-2);
  pointer-events: auto;
  animation: ds-toast-in var(--dur-base) var(--ease);
}
[data-theme="dark"] .toast {
  background: var(--surface-3);
  color: var(--text-1);
  border: 1px solid var(--border-2);
}
@keyframes ds-toast-in {
  from { opacity: 0; transform: translateY(-8px); }
  to   { opacity: 1; transform: translateY(0); }
}

/* Modal / Bottom sheet */
.sheet-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.56);
  display: none;
  align-items: flex-end;
  justify-content: center;
  z-index: 80;
  padding: var(--sp-3);
}
.sheet-backdrop.open { display: flex; }
.sheet {
  width: 100%;
  max-width: 400px;
  max-height: 92vh;
  overflow-y: auto;
  background: var(--surface-1);
  color: var(--text-1);
  border: 1px solid var(--border-1);
  border-radius: var(--r-16);
  padding: var(--sp-5);
  box-shadow: var(--shadow-2);
  animation: ds-sheet-up var(--dur-base) var(--ease);
}
@keyframes ds-sheet-up {
  from { opacity: 0; transform: translateY(16px); }
  to   { opacity: 1; transform: translateY(0); }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
  }
}
`;

export function injectDesignSystem(html) {
  return html.replace("/*__DESIGN_SYSTEM__*/", DESIGN_SYSTEM_CSS);
}
