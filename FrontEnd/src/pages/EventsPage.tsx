import { useId, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Send, Zap } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import {
  buttonClass,
  Callout,
  CopyButton,
  EmptyState,
  ErrorBanner,
  JsonBlock,
  PageHeader,
  Pagination,
  Panel,
  Skeleton,
  TableSkeleton,
} from "../components/ui";
import { api, fieldIssue } from "../lib/api";
import {
  formatDateTime,
  formatRelativeTime,
  formatJson,
  payloadPreview,
  shortId,
} from "../lib/format";
import { overviewQueryKeys } from "../lib/overview";
import {
  MAX_EVENT_TYPE_LENGTH,
  parseEventPayloadInput,
  SAMPLE_EVENT_PAYLOAD,
  SAMPLE_EVENT_TYPE,
  validateEventType,
} from "../lib/validation";

const PAGE_SIZE = 20;
const EVENTS_QUERY_KEY = ["events"] as const;

function EventComposer({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (result: { event_id: string; delivery_count: number }) => void;
}) {
  const typeId = useId();
  const payloadId = useId();
  const [type, setType] = useState("");
  const [payloadText, setPayloadText] = useState("");
  const [typeClientError, setTypeClientError] = useState<string | null>(null);
  const [payloadClientError, setPayloadClientError] = useState<string | null>(
    null,
  );
  const mutation = useMutation({ mutationFn: api.createEvent });
  const typeServerError = fieldIssue(mutation.error, "type");
  const payloadServerError = fieldIssue(mutation.error, "payload");

  function useSample() {
    setType(SAMPLE_EVENT_TYPE);
    setPayloadText(SAMPLE_EVENT_PAYLOAD);
    setTypeClientError(null);
    setPayloadClientError(null);
    mutation.reset();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    mutation.reset();
    const nextTypeError = validateEventType(type);
    const parsed = parseEventPayloadInput(payloadText);
    setTypeClientError(nextTypeError);
    setPayloadClientError(parsed.ok ? null : parsed.error);
    if (nextTypeError !== null || !parsed.ok) return;
    mutation.mutate(
      { type: type.trim(), payload: parsed.payload },
      { onSuccess: onCreated },
    );
  }

  const typeError = typeClientError ?? typeServerError;
  const payloadError = payloadClientError ?? payloadServerError;

  return (
    <Panel
      title="Send an event"
      description="The API stores the parsed payload and signs deliveries with its original JSON bytes."
    >
      <form
        className="event-composer"
        onSubmit={(event) => submit(event)}
        noValidate
      >
        <label className="field" htmlFor={typeId}>
          <span className="field-label">Event type</span>
          <input
            id={typeId}
            className="input mono"
            value={type}
            maxLength={MAX_EVENT_TYPE_LENGTH}
            placeholder="order.created"
            aria-invalid={typeError ? true : undefined}
            aria-describedby={typeError ? `${typeId}-error` : undefined}
            onChange={(event) => {
              setType(event.target.value);
              setTypeClientError(null);
              mutation.reset();
            }}
          />
          {typeError && (
            <span id={`${typeId}-error`} className="field-error">
              {typeError}
            </span>
          )}
        </label>
        <div className="field">
          <div className="field-label-row">
            <label className="field-label" htmlFor={payloadId}>
              JSON payload
            </label>
            <button
              type="button"
              className="text-link text-link-button"
              onClick={useSample}
            >
              Use sample
            </button>
          </div>
          <textarea
            id={payloadId}
            className="textarea"
            value={payloadText}
            placeholder={'{\n  "order_id": "ord_1001"\n}'}
            spellCheck={false}
            aria-invalid={payloadError ? true : undefined}
            aria-describedby={`${payloadId}-hint${payloadError ? ` ${payloadId}-error` : ""}`}
            onChange={(event) => {
              setPayloadText(event.target.value);
              setPayloadClientError(null);
              mutation.reset();
            }}
          />
          <span id={`${payloadId}-hint`} className="field-hint">
            Must be a JSON object or array, up to 1 MiB. The receiver gets the
            exact JSON bytes you submit.
          </span>
          {payloadError && (
            <span id={`${payloadId}-error`} className="field-error">
              {payloadError}
            </span>
          )}
        </div>
        {mutation.isError && (
          <ErrorBanner error={mutation.error} title="Could not send event" />
        )}
        <div className="form-actions">
          <button
            type="button"
            className={buttonClass("secondary", "md")}
            onClick={onClose}
          >
            Close
          </button>
          <button
            type="submit"
            className={buttonClass("primary", "md")}
            disabled={mutation.isPending}
            aria-busy={mutation.isPending}
          >
            <Send size={15} aria-hidden="true" />
            {mutation.isPending ? "Sending…" : "Send event"}
          </button>
        </div>
      </form>
    </Panel>
  );
}

function EventList() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [offset, setOffset] = useState(0);
  const [composerOpen, setComposerOpen] = useState(
    () => searchParams.get("new") === "1",
  );
  const [created, setCreated] = useState<{
    event_id: string;
    delivery_count: number;
  } | null>(null);
  const listQuery = useQuery({
    queryKey: [...EVENTS_QUERY_KEY, { limit: PAGE_SIZE, offset }] as const,
    queryFn: () => api.listEvents({ limit: PAGE_SIZE, offset }),
    placeholderData: (previous) => previous,
  });
  const events = listQuery.data?.data ?? [];
  const total = listQuery.data?.pagination.total ?? 0;

  function closeComposer() {
    setComposerOpen(false);
    if (searchParams.has("new")) {
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="Events"
        description="Browse ingested events and inspect the exact payload sent to matching endpoints."
        actions={
          <button
            type="button"
            className={buttonClass("primary", "md")}
            onClick={() => {
              setCreated(null);
              setComposerOpen((open) => !open);
            }}
          >
            <Send size={15} aria-hidden="true" />
            {composerOpen ? "Close composer" : "Send event"}
          </button>
        }
      />
      {composerOpen && (
        <EventComposer
          onClose={closeComposer}
          onCreated={(result) => {
            setCreated(result);
            setOffset(0);
            closeComposer();
            void queryClient.invalidateQueries({ queryKey: EVENTS_QUERY_KEY });
            void queryClient.invalidateQueries({ queryKey: ["deliveries"] });
            void queryClient.invalidateQueries({
              queryKey: overviewQueryKeys.deliveryStats,
            });
            void queryClient.invalidateQueries({
              queryKey: overviewQueryKeys.recentEvents,
            });
            void queryClient.invalidateQueries({
              queryKey: overviewQueryKeys.recentDeliveries,
            });
          }}
        />
      )}
      {created && (
        <div className="event-result">
          <Callout tone="success" title="Event accepted">
            <div className="event-result-body">
              <span>
                Event{" "}
                <code className="inline-code">{shortId(created.event_id)}</code>{" "}
                was accepted. {created.delivery_count}{" "}
                {created.delivery_count === 1 ? "delivery" : "deliveries"}{" "}
                created.
              </span>
              <CopyButton
                value={created.event_id}
                label="Copy event ID"
                compact
              />
            </div>
            {created.delivery_count === 0 && (
              <p className="event-zero-note">
                No active endpoint is subscribed to this event type. Add or
                update an endpoint to receive matching events.
              </p>
            )}
            <div className="event-result-links">
              <Link to={`/events/${created.event_id}`} className="text-link">
                Open event <ArrowRight size={14} aria-hidden="true" />
              </Link>
              <Link to="/deliveries" className="text-link">
                View deliveries <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </Callout>
        </div>
      )}
      <Panel
        title="Event log"
        description={`${total.toLocaleString()} ${total === 1 ? "event" : "events"} in this workspace.`}
        flush
      >
        {listQuery.isError ? (
          <div className="panel-pad">
            <ErrorBanner
              error={listQuery.error}
              title="Could not load events"
              onRetry={() => void listQuery.refetch()}
            />
          </div>
        ) : listQuery.isLoading ? (
          <div className="table-wrap" role="region" aria-label="Events table" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Event ID</th>
                  <th>Payload</th>
                  <th>Received</th>
                </tr>
              </thead>
              <tbody>
                <TableSkeleton rows={6} columns={4} />
              </tbody>
            </table>
          </div>
        ) : events.length === 0 ? (
          <EmptyState
            icon={Zap}
            title="No events yet"
            description="Send an event to see its payload here and create deliveries for matching active endpoints."
            action={
              <button
                type="button"
                className={buttonClass("primary", "sm")}
                onClick={() => setComposerOpen(true)}
              >
                <Send size={14} aria-hidden="true" />
                Send event
              </button>
            }
          />
        ) : (
          <>
            <div className="table-wrap" role="region" aria-label="Events table" tabIndex={0}>
              <table className="table event-table">
                <thead>
                  <tr>
                    <th scope="col">Type</th>
                    <th scope="col">Event ID</th>
                    <th scope="col">Payload preview</th>
                    <th scope="col">Received</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <Link
                          to={`/events/${item.id}`}
                          className="event-type-link mono"
                          title={item.type}
                        >
                          {item.type}
                        </Link>
                      </td>
                      <td>
                        <div className="id-cell">
                          <Link
                            to={`/events/${item.id}`}
                            className="id-link mono"
                            title={item.id}
                          >
                            {shortId(item.id)}
                          </Link>
                          <CopyButton
                            value={item.id}
                            label={`Copy event ID ${shortId(item.id)}`}
                            compact
                          />
                        </div>
                      </td>
                      <td>
                        <span
                          className="event-preview mono"
                          title={payloadPreview(item.payload, 2048)}
                        >
                          {payloadPreview(item.payload, 100)}
                        </span>
                      </td>
                      <td className="num time-cell">
                        <time
                          dateTime={item.created_at}
                          title={formatDateTime(item.created_at)}
                        >
                          {formatRelativeTime(item.created_at)}
                        </time>
                      </td>
                    </tr>
                  ))}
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
    </div>
  );
}

function EventDetail({ id }: { id: string }) {
  const query = useQuery({
    queryKey: [...EVENTS_QUERY_KEY, id] as const,
    queryFn: () => api.getEvent(id),
  });
  const event = query.data;
  if (query.isLoading)
    return (
      <div className="page">
        <PageHeader title="Event" description="Loading event details…" />
        <Panel>
          <Skeleton className="skeleton-block" />
          <Skeleton className="skeleton-block" />
        </Panel>
      </div>
    );
  if (query.isError) {
    const notFound = (query.error as { status?: number })?.status === 404;
    return (
      <div className="page">
        <PageHeader
          title="Event not found"
          actions={
            <Link to="/events" className={buttonClass("secondary", "md")}>
              <ArrowLeft size={15} aria-hidden="true" />
              Back to events
            </Link>
          }
        />
        <Panel>
          {notFound ? (
            <EmptyState
              icon={Zap}
              title="This event is unavailable"
              description="It may have been deleted or does not belong to this workspace."
              action={
                <Link to="/events" className={buttonClass("secondary", "sm")}>
                  Back to events
                </Link>
              }
            />
          ) : (
            <ErrorBanner
              error={query.error}
              title="Could not load event"
              onRetry={() => void query.refetch()}
            />
          )}
        </Panel>
      </div>
    );
  }
  if (!event) return null;
  const payload = formatJson(event.payload);
  return (
    <div className="page">
      <PageHeader
        title={<span className="mono event-detail-title">{event.type}</span>}
        description="Event details and receiver verification guidance."
        actions={
          <Link to="/events" className={buttonClass("secondary", "md")}>
            <ArrowLeft size={15} aria-hidden="true" />
            Back to events
          </Link>
        }
      />
      <div className="event-detail-grid">
        <Panel title="Event metadata">
          <dl className="event-metadata">
            <div>
              <dt>Event ID</dt>
              <dd className="event-id-value">
                <code className="mono break-all">{event.id}</code>
                <CopyButton value={event.id} label="Copy event ID" compact />
              </dd>
            </div>
            <div>
              <dt>Type</dt>
              <dd>
                <code className="mono">{event.type}</code>
              </dd>
            </div>
            <div>
              <dt>Received</dt>
              <dd>
                <time
                  dateTime={event.created_at}
                  title={formatRelativeTime(event.created_at)}
                >
                  {formatDateTime(event.created_at)}
                </time>
              </dd>
            </div>
          </dl>
        </Panel>
        <Panel
          title="Payload"
          description="Parsed JSON payload stored with this event."
          actions={<CopyButton value={payload} label="Copy JSON" />}
        >
          <JsonBlock value={event.payload} />
        </Panel>
      </div>
      <div className="event-verification">
        <Callout tone="info" title="Verify this webhook at your receiver">
          <p>
            Use the <code className="inline-code">X-Webhook-Event-Id</code>{" "}
            header as the stable idempotency key. Verify{" "}
            <code className="inline-code">X-Webhook-Signature</code> with the
            endpoint signing secret (the full{" "}
            <code className="inline-code">whsec_</code> value) and the exact raw
            request body; do not re-serialize the JSON before checking the
            signature.
          </p>
          <p>
            Record processed event IDs and ignore repeats to safely handle
            at-least-once delivery.
          </p>
          <Link to="/deliveries" className="text-link">
            View deliveries <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </Callout>
      </div>
    </div>
  );
}

export function EventsPage() {
  const { id } = useParams();
  return id ? <EventDetail id={id} /> : <EventList />;
}
