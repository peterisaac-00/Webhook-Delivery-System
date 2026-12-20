import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Clock3, RotateCw, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import {
  Button,
  buttonClass,
  Callout,
  ClassificationBadge,
  CopyButton,
  EmptyState,
  ErrorBanner,
  JsonBlock,
  PageHeader,
  Pagination,
  Panel,
  Skeleton,
  StatusBadge,
  TableSkeleton,
} from "../components/ui";
import { ApiError, api } from "../lib/api";
import { deliveryDetailPollInterval, deliveryListPollInterval } from "../lib/deliveries";
import { formatDateTime, formatRelativeTime, hasInFlightDelivery, isDeliveryStatus, isInFlight, MAX_ATTEMPTS, shortId } from "../lib/format";
import { overviewQueryKeys } from "../lib/overview";
import type { DeliveryStatus } from "../lib/types";

const PAGE_SIZE = 20;
const DELIVERY_QUERY_KEY = ["deliveries"] as const;
const FILTERS: { label: string; value: DeliveryStatus | undefined }[] = [
  { label: "All", value: undefined },
  { label: "Pending", value: "pending" },
  { label: "Retrying", value: "retrying" },
  { label: "Success", value: "success" },
  { label: "Failed", value: "failed" },
];
function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

function DeliveryList() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [offset, setOffset] = useState(0);
  const rawStatus = searchParams.get("status");
  const status = isDeliveryStatus(rawStatus) ? rawStatus : undefined;
  const query = useQuery({
    queryKey: [...DELIVERY_QUERY_KEY, { status, limit: PAGE_SIZE, offset }] as const,
    queryFn: () => api.listDeliveries({ limit: PAGE_SIZE, offset, status }),
    placeholderData: keepPreviousData,
    refetchInterval: (current) =>
      deliveryListPollInterval(status, current.state.data?.data),
  });
  const deliveries = query.data?.data ?? [];
  const total = query.data?.pagination.total ?? 0;

  useEffect(() => {
    if (rawStatus !== null && !isDeliveryStatus(rawStatus)) {
      const next = new URLSearchParams(searchParams);
      next.delete("status");
      setSearchParams(next, { replace: true });
      setOffset(0);
    }
  }, [rawStatus, searchParams, setSearchParams]);

  function chooseFilter(nextStatus: DeliveryStatus | undefined) {
    const next = new URLSearchParams(searchParams);
    if (nextStatus === undefined) next.delete("status");
    else next.set("status", nextStatus);
    setSearchParams(next);
    setOffset(0);
  }

  const isFiltered = status !== undefined;
  const liveRows = hasInFlightDelivery(deliveries);

  return (
    <div className="page">
      <PageHeader
        title="Deliveries"
        description="Track each attempt to deliver an event to an endpoint."
        actions={<Link to="/events?new=1" className={buttonClass("primary", "md")}><Send size={15} aria-hidden="true" />Send event</Link>}
      />
      <Panel
        title="Delivery log"
        description={liveRows || status === "pending" || status === "retrying" ? "Refreshing every 3 seconds while deliveries are in flight." : `${total.toLocaleString()} ${total === 1 ? "delivery" : "deliveries"} in this view.`}
        flush
      >
        <div className="delivery-filters" role="group" aria-label="Filter deliveries by status">
          {FILTERS.map((filter) => (
            <button
              key={filter.label}
              type="button"
              className={`delivery-filter${status === filter.value ? " is-active" : ""}`}
              aria-pressed={status === filter.value}
              onClick={() => chooseFilter(filter.value)}
            >
              {filter.label}
            </button>
          ))}
        </div>
        {query.isError ? (
          <div className="panel-pad"><ErrorBanner error={query.error} title="Could not load deliveries" onRetry={() => void query.refetch()} /></div>
        ) : query.isLoading ? (
          <div className="table-wrap" role="region" aria-label="Deliveries table" tabIndex={0}><table className="table"><thead><tr><th>Status</th><th>Delivery</th><th>Event</th><th>Endpoint</th><th>Attempts</th><th>Updated</th></tr></thead><tbody><TableSkeleton rows={6} columns={6} /></tbody></table></div>
        ) : deliveries.length === 0 ? (
          isFiltered ? (
            <EmptyState icon={Send} title={`No ${status} deliveries`} description="No deliveries currently match this status filter." action={<button type="button" className={buttonClass("secondary", "sm")} onClick={() => chooseFilter(undefined)}>Clear filter</button>} />
          ) : (
            <EmptyState icon={Send} title="No deliveries yet" description="Deliveries are created when an event matches an active endpoint." action={<Link to="/events?new=1" className={buttonClass("primary", "sm")}><Send size={14} aria-hidden="true" />Send event</Link>} />
          )
        ) : (
          <>
            <div className="table-wrap" role="region" aria-label="Deliveries table" tabIndex={0}><table className="table delivery-table">
              <thead><tr><th scope="col">Status</th><th scope="col">Delivery</th><th scope="col">Event</th><th scope="col">Endpoint</th><th scope="col">Attempts</th><th scope="col">Updated</th></tr></thead>
              <tbody>{deliveries.map((delivery) => (
                <tr key={delivery.id}>
                  <td><StatusBadge status={delivery.status} /></td>
                  <td><div className="id-cell"><Link to={`/deliveries/${delivery.id}`} className="id-link mono" title={delivery.id}>{shortId(delivery.id)}</Link><CopyButton value={delivery.id} label={`Copy delivery ID ${shortId(delivery.id)}`} compact /></div></td>
                  <td><Link to={`/events/${delivery.event_id}`} className="delivery-id-link mono" title={delivery.event_id}>{shortId(delivery.event_id)}</Link></td>
                  <td><span className="delivery-endpoint-id mono" title={delivery.endpoint_id}>{shortId(delivery.endpoint_id)}</span></td>
                  <td className="num attempts-cell">{delivery.attempt_count} / {MAX_ATTEMPTS}</td>
                  <td className="num time-cell"><time dateTime={delivery.updated_at} title={formatDateTime(delivery.updated_at)}>{formatRelativeTime(delivery.updated_at)}</time></td>
                </tr>
              ))}</tbody>
            </table></div>
            <Pagination limit={PAGE_SIZE} offset={offset} total={total} onChange={setOffset} />
          </>
        )}
      </Panel>
    </div>
  );
}

function DeliveryDetail({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const [retryResult, setRetryResult] = useState<string | null>(null);
  const deliveryQuery = useQuery({
    queryKey: [...DELIVERY_QUERY_KEY, id] as const,
    queryFn: () => api.getDelivery(id),
    refetchInterval: (current) =>
      deliveryDetailPollInterval(current.state.data?.status),
  });
  const delivery = deliveryQuery.data;
  const attemptsQuery = useQuery({
    queryKey: [...DELIVERY_QUERY_KEY, id, "attempts"] as const,
    queryFn: () => api.listDeliveryAttempts(id, { limit: 20 }),
    enabled: delivery !== undefined,
    refetchInterval: () => deliveryDetailPollInterval(delivery?.status),
  });
  const eventQuery = useQuery({
    queryKey: ["events", delivery?.event_id],
    queryFn: () => api.getEvent(delivery!.event_id),
    enabled: delivery !== undefined,
    retry: false,
  });
  const endpointQuery = useQuery({
    queryKey: ["endpoints", delivery?.endpoint_id],
    queryFn: () => api.getEndpoint(delivery!.endpoint_id),
    enabled: delivery !== undefined,
    retry: false,
  });
  const retryMutation = useMutation({
    mutationFn: () => api.retryDelivery(id),
    onSuccess: (result) => {
      setRetryResult(result.delivery_id);
      void queryClient.invalidateQueries({ queryKey: DELIVERY_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: overviewQueryKeys.deliveryStats });
      void queryClient.invalidateQueries({ queryKey: overviewQueryKeys.recentDeliveries });
    },
  });

  if (deliveryQuery.isLoading) {
    return <div className="page"><PageHeader title="Delivery" description="Loading delivery details…" /><Panel><Skeleton className="skeleton-block" /><Skeleton className="skeleton-block" /></Panel></div>;
  }
  if (deliveryQuery.isError) {
    const notFound = isNotFound(deliveryQuery.error);
    return (
      <div className="page">
        <PageHeader title={notFound ? "Delivery not found" : "Delivery"} actions={<Link to="/deliveries" className={buttonClass("secondary", "md")}><ArrowLeft size={15} aria-hidden="true" />Back to deliveries</Link>} />
        <Panel>{notFound ? <EmptyState icon={Send} title="This delivery is unavailable" description="It may not exist or may not belong to this workspace." action={<Link to="/deliveries" className={buttonClass("secondary", "sm")}>Back to deliveries</Link>} /> : <ErrorBanner error={deliveryQuery.error} title="Could not load delivery" onRetry={() => void deliveryQuery.refetch()} />}</Panel>
      </div>
    );
  }
  if (!delivery) return null;

  const inFlight = isInFlight(delivery.status);
  const attempts = attemptsQuery.data?.data ?? [];
  return (
    <div className="page">
      <PageHeader
        title={<span className="delivery-heading">Delivery <StatusBadge status={delivery.status} /></span>}
        description={inFlight ? "This delivery is in flight; details and attempts refresh every 2.5 seconds." : `Delivery ${shortId(delivery.id)} for event ${shortId(delivery.event_id)}.`}
        actions={
          <div className="delivery-header-actions">
            {delivery.status === "failed" && <Button variant="primary" size="md" icon={RotateCw} loading={retryMutation.isPending} onClick={() => { setRetryResult(null); retryMutation.mutate(); }}>{retryMutation.isPending ? "Retrying…" : "Retry delivery"}</Button>}
            <Link to="/deliveries" className={buttonClass("secondary", "md")}><ArrowLeft size={15} aria-hidden="true" />Back to deliveries</Link>
          </div>
        }
      />
      {retryMutation.isError && <div className="delivery-feedback"><ErrorBanner error={retryMutation.error} title="Could not retry delivery" /></div>}
      {retryResult && <div className="delivery-feedback"><Callout tone="success" title="Retry created"><p>A new delivery has been queued. The original delivery remains failed for audit.</p><Link to={`/deliveries/${retryResult}`} className="text-link">Open new delivery <ArrowRight size={14} aria-hidden="true" /></Link></Callout></div>}
      <div className="delivery-detail-grid">
        <div className="delivery-detail-main">
          <Panel title="Attempts" description={inFlight ? "Newest first · automatically refreshing while in flight." : "Newest first · delivery attempts are immutable."}>
            {attemptsQuery.isError ? <ErrorBanner error={attemptsQuery.error} title="Could not load attempts" onRetry={() => void attemptsQuery.refetch()} />
              : attemptsQuery.isLoading ? <div className="attempt-loading"><Skeleton className="skeleton-line" /><Skeleton className="skeleton-line" /></div>
              : attempts.length === 0 ? <EmptyState icon={Clock3} title={inFlight ? "Waiting for the first attempt" : "No attempts recorded"} description={inFlight ? "The delivery is queued or waiting for a worker. This timeline will update automatically." : "No request attempt was recorded for this delivery."} />
              : <ol className="attempt-timeline">{attempts.map((attempt) => (
                <li key={attempt.id} className="attempt-item">
                  <span className="attempt-marker" aria-hidden="true" />
                  <div className="attempt-card">
                    <div className="attempt-head">
                      <strong>Attempt {attempt.attempt_number}</strong>
                      <ClassificationBadge classification={attempt.classification} />
                      <time className="attempt-time num" dateTime={attempt.created_at} title={formatDateTime(attempt.created_at)}>{formatRelativeTime(attempt.created_at)}</time>
                    </div>
                    <p className="attempt-http">{attempt.status_code === null ? "No HTTP response" : `HTTP ${attempt.status_code}`}</p>
                    {attempt.error !== null && <p className="attempt-error">{attempt.error}</p>}
                    {attempt.response_body !== null && <div className="attempt-response"><span className="attempt-response-label">Response body</span><pre className="response-body" tabIndex={0} aria-label="HTTP response body">{attempt.response_body === "" ? "(empty)" : attempt.response_body}</pre></div>}
                  </div>
                </li>
              ))}</ol>}
          </Panel>
        </div>
        <aside className="delivery-detail-side" aria-label="Delivery context">
          <Panel title="Summary">
            <dl className="delivery-summary">
              <div><dt>Delivery ID</dt><dd className="summary-id"><code className="mono break-all">{delivery.id}</code><CopyButton value={delivery.id} label="Copy delivery ID" compact /></dd></div>
              <div><dt>Event</dt><dd className="summary-id"><Link to={`/events/${delivery.event_id}`} className="mono" title={delivery.event_id}>{shortId(delivery.event_id)}</Link><CopyButton value={delivery.event_id} label="Copy event ID" compact /></dd></div>
              <div><dt>Endpoint ID</dt><dd><code className="mono" title={delivery.endpoint_id}>{shortId(delivery.endpoint_id)}</code></dd></div>
              <div><dt>Attempts</dt><dd className="num">{delivery.attempt_count} / {MAX_ATTEMPTS}</dd></div>
              <div><dt>Created</dt><dd><time dateTime={delivery.created_at} title={formatRelativeTime(delivery.created_at)}>{formatDateTime(delivery.created_at)}</time></dd></div>
              <div><dt>Updated</dt><dd><time dateTime={delivery.updated_at} title={formatRelativeTime(delivery.updated_at)}>{formatDateTime(delivery.updated_at)}</time></dd></div>
            </dl>
          </Panel>
          <Panel title="Event">
            {eventQuery.isLoading ? <Skeleton className="skeleton-block" /> : eventQuery.isError ? <ErrorBanner error={eventQuery.error} title="Could not load event" onRetry={() => void eventQuery.refetch()} /> : eventQuery.data ? <div className="context-card"><Link to={`/events/${eventQuery.data.id}`} className="context-title mono">{eventQuery.data.type}</Link><time className="context-time num" dateTime={eventQuery.data.created_at} title={formatDateTime(eventQuery.data.created_at)}>{formatRelativeTime(eventQuery.data.created_at)}</time><JsonBlock value={eventQuery.data.payload} maxHeight={220} /></div> : null}
          </Panel>
          <Panel title="Endpoint">
            {endpointQuery.isLoading ? <Skeleton className="skeleton-line" /> : endpointQuery.isError ? isNotFound(endpointQuery.error) ? <Callout tone="info" title="Endpoint unavailable">This endpoint was deleted or is no longer available. Delivery history is retained.</Callout> : <ErrorBanner error={endpointQuery.error} title="Could not load endpoint" onRetry={() => void endpointQuery.refetch()} /> : endpointQuery.data ? <dl className="endpoint-context"><div><dt>URL</dt><dd className="mono break-all">{endpointQuery.data.url}</dd></div><div><dt>Status</dt><dd>{endpointQuery.data.is_active ? "Active" : "Inactive"}</dd></div></dl> : null}
          </Panel>
        </aside>
      </div>
    </div>
  );
}

export function DeliveriesPage() {
  const { id } = useParams();
  return id ? <DeliveryDetail id={id} /> : <DeliveryList />;
}
