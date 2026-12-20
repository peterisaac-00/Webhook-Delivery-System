import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Plus, Send, Zap } from "lucide-react";
import { Link } from "react-router-dom";

import {
  buttonClass,
  CopyButton,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Panel,
  Skeleton,
  StatusBadge,
  TableSkeleton,
} from "../components/ui";
import { api } from "../lib/api";
import {
  formatDateTime,
  formatRelativeTime,
  hasInFlightDelivery,
  MAX_ATTEMPTS,
  payloadPreview,
  shortId,
} from "../lib/format";
import {
  computeHealthSegments,
  fetchDeliveryStats,
  hasInFlightStats,
  healthSummaryLabel,
  overviewQueryKeys,
  overviewStatsRefetchInterval,
  RECENT_DELIVERIES_LIMIT,
  RECENT_EVENTS_LIMIT,
  recentDeliveriesRefetchInterval,
} from "../lib/overview";

function formatPercent(percent: number): string {
  if (percent === 0) {
    return "0%";
  }
  if (percent < 1) {
    return "<1%";
  }
  if (percent > 99 && percent < 100) {
    return ">99%";
  }
  return `${Math.round(percent)}%`;
}

function previewTitle(payload: unknown): string {
  const full = payloadPreview(payload, 512);
  return full;
}

export function OverviewPage() {
  const statsQuery = useQuery({
    queryKey: overviewQueryKeys.deliveryStats,
    queryFn: fetchDeliveryStats,
    refetchInterval: (query) => overviewStatsRefetchInterval(query.state.data),
  });

  const recentDeliveriesQuery = useQuery({
    queryKey: overviewQueryKeys.recentDeliveries,
    queryFn: () => api.listDeliveries({ limit: RECENT_DELIVERIES_LIMIT }),
    refetchInterval: (query) =>
      recentDeliveriesRefetchInterval(query.state.data?.data),
  });

  const recentEventsQuery = useQuery({
    queryKey: overviewQueryKeys.recentEvents,
    queryFn: () => api.listEvents({ limit: RECENT_EVENTS_LIMIT }),
  });

  const endpointsTotalQuery = useQuery({
    queryKey: overviewQueryKeys.endpointsTotal,
    queryFn: () => api.listEndpoints({ limit: 1 }),
  });

  const statsInFlight = hasInFlightStats(statsQuery.data);
  const deliveriesInFlight = hasInFlightDelivery(recentDeliveriesQuery.data?.data);
  const recentDeliveries = recentDeliveriesQuery.data?.data ?? [];
  const recentEvents = recentEventsQuery.data?.data ?? [];

  const stats = statsQuery.data;
  const segments = stats !== undefined ? computeHealthSegments(stats) : [];

  return (
    <div className="page">
      <PageHeader
        title="Overview"
        description="What your webhooks are doing right now."
        actions={
          <>
            <Link to="/endpoints?new=1" className={buttonClass("secondary", "md")}>
              <Plus size={15} aria-hidden="true" />
              New endpoint
            </Link>
            <Link to="/events?new=1" className={buttonClass("primary", "md")}>
              <Send size={15} aria-hidden="true" />
              Send event
            </Link>
          </>
        }
      />

      <div className="overview-grid">
        <div className="overview-main">
          <Panel
            title="Recent deliveries"
            description={
              deliveriesInFlight
                ? "Auto-refreshing every 4s while deliveries are in flight."
                : `Latest ${RECENT_DELIVERIES_LIMIT} deliveries across your endpoints.`
            }
            actions={
              <Link to="/deliveries" className="text-link">
                View all
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            }
            flush
          >
            {recentDeliveriesQuery.isError ? (
              <div className="panel-pad">
                <ErrorBanner
                  error={recentDeliveriesQuery.error}
                  title="Could not load recent deliveries"
                  onRetry={() => void recentDeliveriesQuery.refetch()}
                />
              </div>
            ) : recentDeliveriesQuery.isLoading ? (
              <div className="table-wrap" role="region" aria-label="Recent deliveries table" tabIndex={0}>
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Status</th>
                      <th scope="col">Delivery</th>
                      <th scope="col">Attempts</th>
                      <th scope="col">Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    <TableSkeleton rows={5} columns={4} />
                  </tbody>
                </table>
              </div>
            ) : recentDeliveries.length === 0 ? (
              <EmptyState
                icon={Send}
                title="No deliveries yet"
                description="Deliveries appear when you send an event that matches an active endpoint."
                action={
                  <Link to="/events?new=1" className={buttonClass("primary", "sm")}>
                    <Send size={14} aria-hidden="true" />
                    Send event
                  </Link>
                }
              />
            ) : (
              <div className="table-wrap" role="region" aria-label="Recent deliveries table" tabIndex={0}>
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Status</th>
                      <th scope="col">Delivery</th>
                      <th scope="col">Attempts</th>
                      <th scope="col">Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentDeliveries.map((delivery) => (
                      <tr key={delivery.id}>
                        <td>
                          <StatusBadge status={delivery.status} />
                        </td>
                        <td>
                          <div className="id-stack">
                            <div className="id-cell">
                              <Link
                                to={`/deliveries/${delivery.id}`}
                                className="id-link mono"
                                title={delivery.id}
                              >
                                {shortId(delivery.id)}
                              </Link>
                              <CopyButton
                                value={delivery.id}
                                label={`Copy delivery ID ${shortId(delivery.id)}`}
                                compact
                              />
                            </div>
                            <span className="id-sub">
                              event{" "}
                              <Link
                                to={`/events/${delivery.event_id}`}
                                className="id-sub-link mono"
                                title={delivery.event_id}
                              >
                                {shortId(delivery.event_id)}
                              </Link>
                            </span>
                          </div>
                        </td>
                        <td className="num mono attempts-cell">
                          {delivery.attempt_count} / {MAX_ATTEMPTS}
                        </td>
                        <td className="num time-cell">
                          <time
                            dateTime={delivery.updated_at}
                            title={formatDateTime(delivery.updated_at)}
                          >
                            {formatRelativeTime(delivery.updated_at)}
                          </time>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Recent events"
            description={`Latest ${RECENT_EVENTS_LIMIT} events ingested into your workspace.`}
            actions={
              <Link to="/events" className="text-link">
                View all
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            }
            flush
          >
            {recentEventsQuery.isError ? (
              <div className="panel-pad">
                <ErrorBanner
                  error={recentEventsQuery.error}
                  title="Could not load recent events"
                  onRetry={() => void recentEventsQuery.refetch()}
                />
              </div>
            ) : recentEventsQuery.isLoading ? (
              <ul className="event-feed" aria-hidden="true">
                {Array.from({ length: 4 }, (_, index) => (
                  <li key={index} className="event-feed-item">
                    <div className="event-feed-head">
                      <Skeleton
                        className="skeleton-line"
                        style={{ width: `${32 + ((index * 13) % 24)}%` }}
                      />
                      <Skeleton className="skeleton-line" style={{ width: "54px" }} />
                    </div>
                    <Skeleton
                      className="skeleton-line"
                      style={{ width: `${64 + ((index * 17) % 28)}%`, marginTop: "8px" }}
                    />
                  </li>
                ))}
              </ul>
              ) : recentEvents.length === 0 ? (
                <EmptyState
                icon={Zap}
                title="No events yet"
                description="Send a test event to verify your endpoints and inspect delivery attempts."
                action={
                  <Link to="/events?new=1" className={buttonClass("primary", "sm")}>
                    <Send size={14} aria-hidden="true" />
                    Send event
                  </Link>
                }
              />
            ) : (
              <ul className="event-feed">
                {recentEvents.map((event) => (
                  <li key={event.id} className="event-feed-item">
                    <div className="event-feed-head">
                      <Link
                        to={`/events/${event.id}`}
                        className="event-feed-type mono"
                        title={event.type}
                      >
                        {event.type}
                      </Link>
                      <time
                        dateTime={event.created_at}
                        title={formatDateTime(event.created_at)}
                        className="event-feed-time num"
                      >
                        {formatRelativeTime(event.created_at)}
                      </time>
                    </div>
                    <p
                      className="event-feed-preview mono"
                      title={previewTitle(event.payload)}
                    >
                      {payloadPreview(event.payload, 96)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="overview-side">
          <Panel
            title="Delivery health"
            description={
              statsInFlight
                ? "Auto-refreshing every 5s while in flight."
                : "Deliveries grouped by current status."
            }
          >
            {statsQuery.isError ? (
              <ErrorBanner
                error={statsQuery.error}
                title="Could not load delivery health"
                onRetry={() => void statsQuery.refetch()}
              />
            ) : statsQuery.isLoading || stats === undefined ? (
              <div className="health-skeleton" aria-hidden="true">
                <Skeleton className="health-bar-skeleton" />
                <div className="health-legend-skeleton">
                  {Array.from({ length: 4 }, (_, index) => (
                    <div key={index} className="health-row-skeleton">
                      <Skeleton className="skeleton-line" style={{ width: "86px" }} />
                      <Skeleton className="skeleton-line" style={{ width: "36px" }} />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div
                  className={`health-bar${stats.total === 0 ? " is-empty" : ""}`}
                  role="img"
                  aria-label={healthSummaryLabel(stats)}
                >
                  {segments.map((segment) =>
                    segment.count > 0 ? (
                      <span
                        key={segment.status}
                        className={`health-seg health-seg-${segment.status}`}
                        style={{ width: `${segment.percent}%` }}
                        title={`${segment.status}: ${segment.count}`}
                      />
                    ) : null,
                  )}
                </div>

                {stats.total === 0 && (
                  <p className="health-empty-note">
                    No deliveries recorded yet. Health appears after your first
                    matching event is sent.
                  </p>
                )}

                <ul className="health-legend">
                  {segments.map((segment) => (
                    <li key={segment.status}>
                      <Link
                        to={`/deliveries?status=${segment.status}`}
                        className="health-legend-link"
                      >
                        <StatusBadge status={segment.status} />
                        <span className="health-legend-metrics num">
                          {stats.total > 0 && (
                            <span className="health-percent">
                              {formatPercent(segment.percent)}
                            </span>
                          )}
                          <span className="health-count">{segment.count}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>

                <div className="health-total">
                  <span className="health-total-label">Total deliveries</span>
                  <span className="health-total-value num">{stats.total}</span>
                </div>
              </>
            )}
          </Panel>

          <Panel title="Workspace">
            <dl className="workspace-totals">
              <div className="workspace-row">
                <dt>
                  <Link to="/endpoints" className="workspace-link">
                    Endpoints
                  </Link>
                </dt>
                <dd className="num">
                  {endpointsTotalQuery.isLoading ? (
                    <Skeleton className="skeleton-inline" />
                  ) : endpointsTotalQuery.isError ? (
                    <span className="muted" title="Unavailable">
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">Unavailable</span>
                    </span>
                  ) : (
                    endpointsTotalQuery.data?.pagination.total ?? 0
                  )}
                </dd>
              </div>
              <div className="workspace-row">
                <dt>
                  <Link to="/events" className="workspace-link">
                    Events
                  </Link>
                </dt>
                <dd className="num">
                  {recentEventsQuery.isLoading ? (
                    <Skeleton className="skeleton-inline" />
                  ) : recentEventsQuery.isError ? (
                    <span className="muted" title="Unavailable">
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">Unavailable</span>
                    </span>
                  ) : (
                    recentEventsQuery.data?.pagination.total ?? 0
                  )}
                </dd>
              </div>
              <div className="workspace-row">
                <dt>
                  <Link to="/deliveries" className="workspace-link">
                    Deliveries
                  </Link>
                </dt>
                <dd className="num">
                  {statsQuery.isLoading ? (
                    <Skeleton className="skeleton-inline" />
                  ) : statsQuery.isError ? (
                    <span className="muted" title="Unavailable">
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">Unavailable</span>
                    </span>
                  ) : (
                    stats?.total ?? 0
                  )}
                </dd>
              </div>
            </dl>

            {endpointsTotalQuery.isError && (
              <div className="workspace-error">
                <ErrorBanner
                  error={endpointsTotalQuery.error}
                  title="Could not load endpoint total"
                  onRetry={() => void endpointsTotalQuery.refetch()}
                />
              </div>
            )}

            <p className="workspace-note">
              Counts come from API pagination totals.
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}
