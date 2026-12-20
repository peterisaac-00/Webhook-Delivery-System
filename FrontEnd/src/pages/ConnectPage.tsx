import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Activity, Eye, EyeOff, KeyRound } from "lucide-react";

import { useAuth } from "../auth/AuthContext";
import { Button, ErrorBanner } from "../components/ui";
import { ApiError, apiTargetLabel, describeError } from "../lib/api";

interface LocationState {
  from?: { pathname?: string; search?: string; hash?: string };
}

function friendlyConnectError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "That API key was not accepted. Check the key and try again.";
    }
    if (error.status === 403) {
      return "That credential cannot open user routes. Paste a user API key (whk_...), not the bootstrap key.";
    }
  }
  return describeError(error);
}

export function ConnectPage() {
  const { isAuthenticated, connect } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = (location.state as LocationState | null)?.from;
  const destination = from?.pathname
    ? `${from.pathname}${from.search ?? ""}${from.hash ?? ""}`
    : "/";

  if (isAuthenticated) {
    return <Navigate to={destination} replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (apiKey.trim() === "") {
      setError("Enter your user API key.");
      return;
    }

    setSubmitting(true);
    try {
      await connect(apiKey);
      navigate(destination, { replace: true });
    } catch (caught) {
      setError(friendlyConnectError(caught));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="connect-page">
      <div className="connect-card">
        <div className="connect-brand">
          <span className="brand-mark" aria-hidden="true">
            <Activity size={19} strokeWidth={2.2} />
          </span>
          <span className="brand-text">
            <span className="connect-brand-name">Webhook Delivery</span>
            <span className="connect-brand-sub">Console</span>
          </span>
        </div>

        <h1 className="connect-title">Connect to your workspace</h1>
        <p className="connect-desc">
          Paste a user API key to manage endpoints, send events, and inspect
          deliveries. Create keys on the backend with{" "}
          <code className="inline-code">npm run provision</code>.
        </p>

        {error !== null && (
          <div className="connect-error" id="connect-error">
            <ErrorBanner error={new Error(error)} title="Could not connect" />
          </div>
        )}

        <form className="connect-form" onSubmit={(event) => void handleSubmit(event)} noValidate>
          <div className="field">
            <label className="field-label" htmlFor="connect-api-key">
              User API key
            </label>
            <div className="input-with-icon">
              <KeyRound size={16} aria-hidden="true" className="input-icon" />
              <input
                id="connect-api-key"
                className="input input-has-icon input-has-action"
                type={showKey ? "text" : "password"}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="whk_..."
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                aria-invalid={error !== null || undefined}
                aria-describedby={
                  error !== null
                    ? "connect-api-key-hint connect-error"
                    : "connect-api-key-hint"
                }
              />
              <button
                type="button"
                className="input-action"
                onClick={() => setShowKey((visible) => !visible)}
                aria-label={showKey ? "Hide API key" : "Show API key"}
                title={showKey ? "Hide API key" : "Show API key"}
              >
                {showKey ? (
                  <EyeOff size={16} aria-hidden="true" />
                ) : (
                  <Eye size={16} aria-hidden="true" />
                )}
              </button>
            </div>
            <p className="field-hint" id="connect-api-key-hint">
              Kept in this tab&apos;s session only and sent as{" "}
              <code className="inline-code">Authorization: Bearer</code>.
            </p>
          </div>

          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            className="btn-block"
          >
            {submitting ? "Checking key…" : "Connect"}
          </Button>
        </form>

        <div className="connect-foot">
          <p>
            API target: <span className="mono">{apiTargetLabel()}</span>
          </p>
          <p>
            Local development proxies <span className="mono">/api</span> to the
            backend on port 3000. Set{" "}
            <code className="inline-code">VITE_API_BASE_URL</code> for another
            origin.
          </p>
        </div>
      </div>
    </div>
  );
}
