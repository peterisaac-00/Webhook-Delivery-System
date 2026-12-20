import { useId, useState, type FormEvent } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, Trash2, Webhook } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Pagination,
  Panel,
  SecretDialog,
  TableSkeleton,
  Toggle,
} from "../components/ui";
import { ApiError, api, fieldIssue } from "../lib/api";
import { formatDateTime, formatRelativeTime } from "../lib/format";
import { overviewQueryKeys } from "../lib/overview";
import type { Endpoint } from "../lib/types";
import {
  formatEventTypesInput,
  parseEventTypesInput,
  validateEndpointUrl,
} from "../lib/validation";

const PAGE_SIZE = 20;
const MAX_VISIBLE_CHIPS = 3;

export const endpointsQueryKey = ["endpoints"] as const;

interface RevealedSecretState {
  title: string;
  description: string;
  secret: string;
}

interface EndpointFormValues {
  url: string;
  event_types: string[];
  is_active: boolean;
}

function EndpointForm({
  idPrefix,
  initialUrl = "",
  initialEventTypes = "",
  initialIsActive = true,
  submitLabel,
  submitting,
  serverError,
  onSubmit,
  onCancel,
}: {
  idPrefix: string;
  initialUrl?: string;
  initialEventTypes?: string;
  initialIsActive?: boolean;
  submitLabel: string;
  submitting: boolean;
  serverError: unknown;
  onSubmit: (values: EndpointFormValues) => void;
  onCancel: () => void;
}) {
  const [url, setUrl] = useState(initialUrl);
  const [eventTypesRaw, setEventTypesRaw] = useState(initialEventTypes);
  const [isActive, setIsActive] = useState(initialIsActive);
  const [urlClientError, setUrlClientError] = useState<string | null>(null);
  const [eventTypesClientError, setEventTypesClientError] = useState<
    string | null
  >(null);

  const urlId = `${idPrefix}-url`;
  const urlHintId = `${idPrefix}-url-hint`;
  const urlErrId = `${idPrefix}-url-error`;
  const typesId = `${idPrefix}-types`;
  const typesHintId = `${idPrefix}-types-hint`;
  const typesErrId = `${idPrefix}-types-error`;

  const serverUrlIssue =
    fieldIssue(serverError, "url") ??
    (serverError instanceof ApiError && serverError.code === "ssrf_blocked"
      ? serverError.message
      : undefined);
  const serverTypesIssue = fieldIssue(serverError, "event_types");

  const urlError = urlClientError ?? serverUrlIssue ?? null;
  const eventTypesError = eventTypesClientError ?? serverTypesIssue ?? null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextUrlError = validateEndpointUrl(url);
    const parsedTypes = parseEventTypesInput(eventTypesRaw);
    const nextTypesError =
      parsedTypes.errors.length > 0 ? parsedTypes.errors.join(" ") : null;

    setUrlClientError(nextUrlError);
    setEventTypesClientError(nextTypesError);

    if (nextUrlError !== null || nextTypesError !== null) {
      return;
    }

    onSubmit({
      url: url.trim(),
      event_types: parsedTypes.eventTypes,
      is_active: isActive,
    });
  }

  return (
    <form className="inline-form" onSubmit={handleSubmit} noValidate>
      {serverError !== null && serverError !== undefined && (
        <ErrorBanner error={serverError} title="Could not save endpoint" />
      )}

      <div className="inline-form-grid">
        <div className="field">
          <label htmlFor={urlId} className="field-label">
            Destination URL
          </label>
          <input
            id={urlId}
            type="url"
            className="input mono"
            placeholder="https://example.com/webhooks"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (urlClientError !== null) setUrlClientError(null);
            }}
            aria-invalid={urlError !== null || undefined}
            aria-describedby={urlError !== null ? `${urlHintId} ${urlErrId}` : urlHintId}
            disabled={submitting}
            autoComplete="off"
          />
          <p id={urlHintId} className="field-hint">
            Absolute HTTPS URL (plain HTTP only if allowed by the backend).
            Private, loopback, and link-local targets are blocked.
          </p>
          {urlError !== null && (
            <p id={urlErrId} className="field-error">
              {urlError}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor={typesId} className="field-label">
            Event types
          </label>
          <input
            id={typesId}
            type="text"
            className="input mono"
            placeholder="order.created, invoice.paid"
            value={eventTypesRaw}
            onChange={(e) => {
              setEventTypesRaw(e.target.value);
              if (eventTypesClientError !== null) {
                setEventTypesClientError(null);
              }
            }}
            aria-invalid={eventTypesError !== null || undefined}
            aria-describedby={
              eventTypesError !== null
                ? `${typesHintId} ${typesErrId}`
                : typesHintId
            }
            disabled={submitting}
            autoComplete="off"
          />
          <p id={typesHintId} className="field-hint">
            Comma-separated, trimmed and de-duplicated (max 50). Leave empty to
            subscribe to nothing.
          </p>
          {eventTypesError !== null && (
            <p id={typesErrId} className="field-error">
              {eventTypesError}
            </p>
          )}
        </div>

        <div className="field">
          <span className="field-label">Delivery status</span>
          <div className="field-inline">
            <Toggle
              checked={isActive}
              onChange={setIsActive}
              disabled={submitting}
              label="Endpoint active"
            />
            <span className={`toggle-label${isActive ? " is-on" : ""}`}>
              {isActive ? "Active" : "Inactive"}
            </span>
          </div>
        </div>
      </div>

      <div className="inline-form-actions">
        <Button variant="secondary" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={submitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function EventTypeChips({ eventTypes }: { eventTypes: string[] }) {
  if (eventTypes.length === 0) {
    return <span className="muted chip-empty">No event types</span>;
  }

  const visible = eventTypes.slice(0, MAX_VISIBLE_CHIPS);
  const overflowCount = eventTypes.length - visible.length;

  return (
    <div className="chip-list">
      {visible.map((type) => (
        <span key={type} className="chip mono" title={type}>
          {type}
        </span>
      ))}
      {overflowCount > 0 && (
        <span
          className="chip chip-overflow num"
          title={eventTypes.join(", ")}
          aria-label={`${overflowCount} more event types: ${eventTypes.slice(MAX_VISIBLE_CHIPS).join(", ")}`}
        >
          +{overflowCount}
        </span>
      )}
    </div>
  );
}

export function EndpointsPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const createFormId = useId();

  const [offset, setOffset] = useState(0);
  const [createOpen, setCreateOpen] = useState(
    () => searchParams.get("new") === "1",
  );
  const [editingEndpointId, setEditingEndpointId] = useState<string | null>(
    null,
  );
  const [rotateTarget, setRotateTarget] = useState<Endpoint | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Endpoint | null>(null);
  const [revealedSecret, setRevealedSecret] =
    useState<RevealedSecretState | null>(null);
  const [togglePendingId, setTogglePendingId] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<unknown>(null);

  const listQuery = useQuery({
    queryKey: [...endpointsQueryKey, { limit: PAGE_SIZE, offset }] as const,
    queryFn: () => api.listEndpoints({ limit: PAGE_SIZE, offset }),
    placeholderData: keepPreviousData,
  });

  const endpoints = listQuery.data?.data ?? [];
  const total = listQuery.data?.pagination.total ?? 0;

  function invalidateEndpointQueries() {
    void queryClient.invalidateQueries({ queryKey: endpointsQueryKey });
    void queryClient.invalidateQueries({
      queryKey: overviewQueryKeys.endpointsTotal,
    });
  }

  function closeCreateForm() {
    setCreateOpen(false);
    createMutation.reset();
    if (searchParams.get("new") === "1") {
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
    }
  }

  function openCreateForm() {
    createMutation.reset();
    setEditingEndpointId(null);
    setCreateOpen(true);
  }

  const createMutation = useMutation({
    mutationFn: (values: EndpointFormValues) => api.createEndpoint(values),
    onSuccess: (created) => {
      closeCreateForm();
      setOffset(0);
      invalidateEndpointQueries();
      setRevealedSecret({
        title: "Signing secret created",
        description: `Save the signing secret for ${created.url}. Use the full value (including whsec_) to verify X-Webhook-Signature.`,
        secret: created.signing_secret,
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: string; values: EndpointFormValues }) =>
      api.updateEndpoint(id, values),
    onSuccess: () => {
      setEditingEndpointId(null);
      updateMutation.reset();
      invalidateEndpointQueries();
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      api.updateEndpoint(id, { is_active }),
    onMutate: ({ id }) => {
      setTogglePendingId(id);
      setToggleError(null);
    },
    onSuccess: () => {
      invalidateEndpointQueries();
    },
    onError: (error) => {
      setToggleError(error);
    },
    onSettled: () => {
      setTogglePendingId(null);
    },
  });

  const rotateMutation = useMutation({
    mutationFn: (id: string) => api.rotateEndpointSecret(id),
    onSuccess: (rotated) => {
      setRotateTarget(null);
      rotateMutation.reset();
      invalidateEndpointQueries();
      setRevealedSecret({
        title: "Signing secret rotated",
        description: `The previous secret for ${rotated.url} was replaced immediately. Update your receiver before the next delivery attempt.`,
        secret: rotated.signing_secret,
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteEndpoint(id),
    onSuccess: () => {
      const wasLastOnPage = endpoints.length === 1 && offset > 0;
      setDeleteTarget(null);
      deleteMutation.reset();
      if (wasLastOnPage) {
        setOffset(Math.max(0, offset - PAGE_SIZE));
      }
      invalidateEndpointQueries();
    },
  });

  return (
    <div className="page">
      <PageHeader
        title="Endpoints"
        description="Destinations that receive matching events as signed HTTPS POST requests."
        actions={
          <Button
            variant="primary"
            icon={Plus}
            onClick={() => {
              if (createOpen) {
                closeCreateForm();
              } else {
                openCreateForm();
              }
            }}
          >
            {createOpen ? "Close form" : "New endpoint"}
          </Button>
        }
      />

      {createOpen && (
        <Panel
          title="New endpoint"
          description="A signing secret is generated by the server and shown once after creation."
        >
          <EndpointForm
            idPrefix={createFormId}
            submitLabel="Create endpoint"
            submitting={createMutation.isPending}
            serverError={createMutation.error}
            onSubmit={(values) => createMutation.mutate(values)}
            onCancel={closeCreateForm}
          />
        </Panel>
      )}

      {toggleError !== null && (
        <div className="page-banner">
          <ErrorBanner
            error={toggleError}
            title="Could not update endpoint status"
          />
        </div>
      )}

      <Panel flush>
        {listQuery.isError ? (
          <div className="panel-pad">
            <ErrorBanner
              error={listQuery.error}
              title="Could not load endpoints"
              onRetry={() => void listQuery.refetch()}
            />
          </div>
        ) : listQuery.isLoading ? (
          <div className="table-wrap" role="region" aria-label="Endpoints table" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">URL</th>
                  <th scope="col">Event types</th>
                  <th scope="col">Status</th>
                  <th scope="col">Updated</th>
                  <th scope="col" className="col-actions">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                <TableSkeleton rows={5} columns={5} />
              </tbody>
            </table>
          </div>
        ) : endpoints.length === 0 ? (
          <EmptyState
            icon={Webhook}
            title="No endpoints yet"
            description="Create an HTTPS endpoint and subscribe it to event types to start receiving signed webhook deliveries."
            action={
              <Button variant="primary" size="sm" icon={Plus} onClick={openCreateForm}>
                New endpoint
              </Button>
            }
          />
        ) : (
          <>
            <div className="table-wrap" role="region" aria-label="Endpoints table" tabIndex={0}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">URL</th>
                    <th scope="col">Event types</th>
                    <th scope="col">Status</th>
                    <th scope="col">Updated</th>
                    <th scope="col" className="col-actions">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {endpoints.map((endpoint) => {
                    if (editingEndpointId === endpoint.id) {
                      return (
                        <tr key={endpoint.id} className="edit-row">
                          <td colSpan={5} className="edit-row-cell">
                            <p className="edit-row-title">Edit endpoint</p>
                            <EndpointForm
                              idPrefix={`edit-${endpoint.id}`}
                              initialUrl={endpoint.url}
                              initialEventTypes={formatEventTypesInput(
                                endpoint.event_types,
                              )}
                              initialIsActive={endpoint.is_active}
                              submitLabel="Save changes"
                              submitting={updateMutation.isPending}
                              serverError={updateMutation.error}
                              onSubmit={(values) =>
                                updateMutation.mutate({
                                  id: endpoint.id,
                                  values,
                                })
                              }
                              onCancel={() => {
                                setEditingEndpointId(null);
                                updateMutation.reset();
                              }}
                            />
                          </td>
                        </tr>
                      );
                    }

                    const isToggling = togglePendingId === endpoint.id;
                    return (
                      <tr key={endpoint.id}>
                        <td className="endpoint-url-cell">
                          <span className="endpoint-url mono" title={endpoint.url}>
                            {endpoint.url}
                          </span>
                        </td>
                        <td>
                          <EventTypeChips eventTypes={endpoint.event_types} />
                        </td>
                        <td>
                          <div className="toggle-cell">
                            <Toggle
                              checked={endpoint.is_active}
                              disabled={isToggling}
                              label={`Toggle active status for ${endpoint.url}`}
                              onChange={(next) =>
                                toggleMutation.mutate({
                                  id: endpoint.id,
                                  is_active: next,
                                })
                              }
                            />
                            <span
                              className={`toggle-label${endpoint.is_active ? " is-on" : ""}`}
                            >
                              {endpoint.is_active ? "Active" : "Inactive"}
                            </span>
                          </div>
                        </td>
                        <td className="num time-cell">
                          <time
                            dateTime={endpoint.updated_at}
                            title={formatDateTime(endpoint.updated_at)}
                          >
                            {formatRelativeTime(endpoint.updated_at)}
                          </time>
                        </td>
                        <td className="col-actions">
                          <div className="row-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Edit ${endpoint.url}`}
                              title="Edit endpoint"
                              onClick={() => {
                                updateMutation.reset();
                                setEditingEndpointId(endpoint.id);
                              }}
                            >
                              <Pencil size={15} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Rotate secret for ${endpoint.url}`}
                              title="Rotate secret"
                              onClick={() => {
                                rotateMutation.reset();
                                setRotateTarget(endpoint);
                              }}
                            >
                              <KeyRound size={15} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="icon-btn icon-btn-danger"
                              aria-label={`Delete ${endpoint.url}`}
                              title="Delete endpoint"
                              onClick={() => {
                                deleteMutation.reset();
                                setDeleteTarget(endpoint);
                              }}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Pagination
              limit={PAGE_SIZE}
              offset={offset}
              total={total}
              onChange={setOffset}
            />
          </>
        )}
      </Panel>

      <ConfirmDialog
        open={rotateTarget !== null}
        title="Rotate signing secret?"
        description={
          rotateTarget !== null
            ? `Rotating the secret for ${rotateTarget.url} immediately replaces the previous signing secret. Update your receiver before the next delivery attempt.`
            : ""
        }
        confirmLabel="Rotate secret"
        loading={rotateMutation.isPending}
        error={rotateMutation.error}
        onConfirm={() => {
          if (rotateTarget !== null) {
            rotateMutation.mutate(rotateTarget.id);
          }
        }}
        onClose={() => {
          if (!rotateMutation.isPending) {
            setRotateTarget(null);
            rotateMutation.reset();
          }
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete endpoint?"
        description={
          deleteTarget !== null
            ? `Deleting ${deleteTarget.url} stops future deliveries immediately. Existing events and delivery history are retained.`
            : ""
        }
        confirmLabel="Delete endpoint"
        tone="danger"
        loading={deleteMutation.isPending}
        error={deleteMutation.error}
        onConfirm={() => {
          if (deleteTarget !== null) {
            deleteMutation.mutate(deleteTarget.id);
          }
        }}
        onClose={() => {
          if (!deleteMutation.isPending) {
            setDeleteTarget(null);
            deleteMutation.reset();
          }
        }}
      />

      <SecretDialog
        open={revealedSecret !== null}
        title={revealedSecret?.title ?? ""}
        description={revealedSecret?.description ?? ""}
        secret={revealedSecret?.secret ?? ""}
        onClose={() => setRevealedSecret(null)}
      />
    </div>
  );
}
