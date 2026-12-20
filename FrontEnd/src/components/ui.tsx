import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Copy,
  Info,
  Loader2,
  RefreshCw,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";

import { describeError } from "../lib/api";
import {
  CLASSIFICATION_LABELS,
  DELIVERY_STATUS_LABELS,
  formatJson,
  isInFlight,
} from "../lib/format";
import type { AttemptClassification, DeliveryStatus } from "../lib/types";

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md";

export function buttonClass(
  variant: ButtonVariant = "secondary",
  size: ButtonSize = "md",
  extra = "",
): string {
  return `btn btn-${variant} btn-${size}${extra === "" ? "" : ` ${extra}`}`;
}

interface ButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: LucideIcon;
  children: ReactNode;
  type?: "button" | "submit";
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  icon: Icon,
  children,
  type = "button",
  onClick,
  disabled = false,
  className = "",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass(variant, size, className)}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? (
        <Loader2 size={15} className="spin" aria-hidden="true" />
      ) : Icon !== undefined ? (
        <Icon size={15} aria-hidden="true" />
      ) : null}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Page + panel shells                                                 */
/* ------------------------------------------------------------------ */

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header-text">
        <h1 className="page-title">{title}</h1>
        {description !== undefined && (
          <p className="page-desc">{description}</p>
        )}
      </div>
      {actions !== undefined && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
  flush = false,
  className = "",
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  const hasHeader = title !== undefined || actions !== undefined;
  return (
    <section className={`panel ${className}`.trim()}>
      {hasHeader && (
        <div className="panel-header">
          <div className="panel-header-text">
            {title !== undefined && <h2 className="panel-title">{title}</h2>}
            {description !== undefined && (
              <p className="panel-desc">{description}</p>
            )}
          </div>
          {actions !== undefined && <div className="panel-actions">{actions}</div>}
        </div>
      )}
      <div className={flush ? "panel-flush" : "panel-body"}>{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Alerts, badges, empty + loading states                              */
/* ------------------------------------------------------------------ */

export function ErrorBanner({
  error,
  title = "Something went wrong",
  onRetry,
  retryLabel = "Try again",
}: {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="error-banner" role="alert">
      <TriangleAlert size={18} aria-hidden="true" className="error-banner-icon" />
      <div className="error-banner-body">
        <p className="error-banner-title">{title}</p>
        <p className="error-banner-text">{describeError(error)}</p>
      </div>
      {onRetry !== undefined && (
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}

export function Callout({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "success" | "warning";
  title?: string;
  children: ReactNode;
}) {
  const Icon =
    tone === "success" ? CircleCheck : tone === "warning" ? TriangleAlert : Info;
  return (
    <div className={`callout callout-${tone}`} role={tone === "warning" ? "note" : "status"}>
      <Icon size={18} aria-hidden="true" className="callout-icon" />
      <div className="callout-body">
        {title !== undefined && <p className="callout-title">{title}</p>}
        <div className="callout-text">{children}</div>
      </div>
    </div>
  );
}

export function StatusBadge({ status }: { status: DeliveryStatus }) {
  const live = isInFlight(status);
  return (
    <span className={`status-badge status-${status}${live ? " is-live" : ""}`}>
      <span className="dot" aria-hidden="true" />
      {DELIVERY_STATUS_LABELS[status]}
    </span>
  );
}

export function ClassificationBadge({
  classification,
}: {
  classification: AttemptClassification;
}) {
  return (
    <span className={`status-badge class-${classification}`}>
      <span className="dot" aria-hidden="true" />
      {CLASSIFICATION_LABELS[classification]}
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon" aria-hidden="true">
        <Icon size={22} strokeWidth={1.8} />
      </span>
      <h3 className="empty-title">{title}</h3>
      <p className="empty-desc">{description}</p>
      {action !== undefined && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function Skeleton({
  className = "",
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return <div className={`skeleton ${className}`.trim()} style={style} aria-hidden="true" />;
}

export function TableSkeleton({
  rows = 4,
  columns = 4,
}: {
  rows?: number;
  columns?: number;
}) {
  return (
    <>
      {Array.from({ length: rows }, (_, rowIndex) => (
        <tr key={rowIndex} className="skeleton-row">
          {Array.from({ length: columns }, (_, columnIndex) => (
            <td key={columnIndex}>
              <Skeleton
                className="skeleton-line"
                style={{
                  width: `${48 + ((rowIndex * 11 + columnIndex * 17) % 38)}%`,
                }}
              />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Data helpers                                                        */
/* ------------------------------------------------------------------ */

async function writeClipboard(value: string): Promise<void> {
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard !== undefined &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

export function CopyButton({
  value,
  label = "Copy",
  compact = false,
}: {
  value: string;
  label?: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(timerRef.current);
    },
    [],
  );

  async function handleCopy() {
    try {
      await writeClipboard(value);
    } catch {
      // Keep the affordance honest: only report success when the write worked.
      return;
    }
    setCopied(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1600);
  }

  const Icon = copied ? Check : Copy;
  const text = copied ? "Copied" : label;

  return (
    <button
      type="button"
      className={compact ? "icon-btn" : "btn btn-ghost btn-sm"}
      onClick={() => void handleCopy()}
      aria-label={copied ? "Copied to clipboard" : label}
      title={copied ? "Copied" : label}
    >
      <Icon size={compact ? 14 : 15} aria-hidden="true" />
      {!compact && <span>{text}</span>}
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? "Copied to clipboard" : ""}
      </span>
    </button>
  );
}

export function Toggle({
  checked,
  onChange,
  disabled = false,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`toggle${checked ? " is-on" : ""}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-knob" aria-hidden="true" />
    </button>
  );
}

export function Pagination({
  limit,
  offset,
  total,
  onChange,
}: {
  limit: number;
  offset: number;
  total: number;
  onChange: (nextOffset: number) => void;
}) {
  if (total === 0) {
    return null;
  }
  const start = Math.min(offset + 1, total);
  const end = Math.min(offset + limit, total);

  return (
    <div className="pagination">
      <p className="pagination-info">
        Showing <span className="num">{start}</span>–<span className="num">{end}</span>{" "}
        of <span className="num">{total}</span>
      </p>
      <div className="pagination-actions">
        <Button
          variant="secondary"
          size="sm"
          icon={ChevronLeft}
          disabled={offset <= 0}
          onClick={() => onChange(Math.max(0, offset - limit))}
        >
          Previous
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={end >= total}
          onClick={() => onChange(offset + limit)}
        >
          Next
          <ChevronRight size={15} aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

export function JsonBlock({
  value,
  maxHeight,
}: {
  value: unknown;
  maxHeight?: number;
}) {
  const text = typeof value === "string" ? value : formatJson(value);
  return (
    <pre
      className="json-block"
      style={maxHeight !== undefined ? { maxHeight } : undefined}
      tabIndex={0}
    >
      {text}
    </pre>
  );
}

/* ------------------------------------------------------------------ */
/* Dialogs                                                             */
/* ------------------------------------------------------------------ */

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) {
      return;
    }
    if (open && !dialog.open && typeof dialog.showModal === "function") {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      {open && (
        <div className="dialog-inner">
          <div className="dialog-head">
            <h2 id={titleId} className="dialog-title">
              {title}
            </h2>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Close dialog"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          {description !== undefined && (
            <p className="dialog-desc">{description}</p>
          )}
          <div className="dialog-body">{children}</div>
        </div>
      )}
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  tone = "primary",
  loading = false,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: "primary" | "danger";
  loading?: boolean;
  error?: unknown;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title} description={description}>
      {error !== undefined && error !== null && (
        <ErrorBanner error={error} title="That action failed" />
      )}
      <div className="dialog-actions">
        <Button variant="secondary" onClick={onClose} disabled={loading}>
          Cancel
        </Button>
        <Button variant={tone} loading={loading} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

export function SecretDialog({
  open,
  title,
  description,
  secret,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  secret: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title} description={description}>
      <div className="secret-box">
        <code className="secret-value">{secret}</code>
        <CopyButton value={secret} label="Copy secret" compact />
      </div>
      <div className="dialog-actions dialog-actions-split">
        <p className="secret-warning">
          Copy this now. It is shown once and cannot be retrieved later.
        </p>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  );
}
