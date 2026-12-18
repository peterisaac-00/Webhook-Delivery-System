import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { Request, Response } from "express";
import type { Logger } from "pino";
import { pinoHttp, type HttpLogger } from "pino-http";

import {
  defaultLogger,
  serializeError,
  serializeRequest,
  serializeResponse,
} from "./logger.js";

/**
 * Trace identifiers attached to the current request. The same IDs are logged
 * by the API handlers, the queue enqueue/recovery paths, and the worker so one
 * event/delivery/attempt can be followed end to end (D19).
 */
export interface RequestLogContext {
  event_id?: string;
  delivery_id?: string;
  delivery_ids?: string[];
  delivery_count?: number;
  endpoint_id?: string;
  attempt_id?: string;
  attempt_number?: number;
}

declare global {
  namespace Express {
    interface Request {
      log_context?: RequestLogContext;
    }
  }
}

interface LoggingRequest {
  id?: unknown;
  log?: Logger;
  log_context?: RequestLogContext;
}

/** Returns the request-scoped logger, falling back for direct handler tests. */
export function requestLogger(request: Request): Logger {
  return (request as Request & { log?: Logger }).log ?? defaultLogger;
}

/**
 * Adds trace IDs to the request context. pino-http's completion log merges
 * this context, so the request line carries the event/delivery IDs touched by
 * the handler in addition to the per-step domain logs.
 */
export function setRequestLogContext(
  request: Request,
  context: RequestLogContext,
): void {
  request.log_context = { ...request.log_context, ...context };
}

/**
 * D19 HTTP logging: one JSON line per request with a server-generated UUID
 * request ID (also returned as `X-Request-Id`). Request bodies are never
 * logged; the request serializer redacts credential headers and the response
 * serializer records only the status code.
 */
export function createHttpLogger(
  logger: Logger = defaultLogger,
): HttpLogger & ((request: Request, response: Response, next: () => void) => void) {
  const middleware = pinoHttp({
    logger,
    // Serializers below are already sanitized; wrapping them in pino-http's
    // wrappers is unnecessary and would hide the custom redaction behavior.
    wrapSerializers: false,
    serializers: {
      err: (error: unknown) => serializeError(error),
      req: (request: IncomingMessage) => serializeRequest(request),
      res: (response: ServerResponse) => serializeResponse(response),
    },
    genReqId(_request, response) {
      const requestId = randomUUID();
      response.setHeader("X-Request-Id", requestId);
      return requestId;
    },
    customProps(request) {
      const loggingRequest = request as unknown as LoggingRequest;
      const requestId =
        typeof loggingRequest.id === "string" ? loggingRequest.id : undefined;

      return {
        request_id: requestId,
        ...(loggingRequest.log_context ?? {}),
      };
    },
    customLogLevel(_request, response, error) {
      if (error !== undefined || response.statusCode >= 500) {
        return "error";
      }
      if (response.statusCode >= 400) {
        return "warn";
      }
      return "info";
    },
  });

  return middleware as HttpLogger &
    ((request: Request, response: Response, next: () => void) => void);
}
