import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";

import { requestLogger } from "../logging/http.js";

/**
 * D18 canonical error codes and their fixed HTTP statuses. Keeping the mapping
 * in one place prevents a route from accidentally pairing a code with a
 * different status or inventing a non-canonical code.
 */
export const ERROR_STATUS_BY_CODE = {
  validation_error: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  ssrf_blocked: 400,
  internal_error: 500,
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_STATUS_BY_CODE;

/**
 * Canonical error response from D18:
 *   { "error": { "code": string, "message": string, "details"?: object } }
 */
export interface ErrorResponseBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

export function errorResponseBody(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): ErrorResponseBody {
  return {
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
    },
  };
}

/**
 * Application error that already knows its HTTP status and canonical code.
 * Route handlers throw this instead of shaping responses by hand.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    const canonicalStatus = ERROR_STATUS_BY_CODE[code];

    if (statusCode !== canonicalStatus) {
      throw new Error(
        `Invalid error mapping for ${code}: expected status ${canonicalStatus}, got ${statusCode}`,
      );
    }

    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const notFoundHandler: RequestHandler = (request, response) => {
  response
    .status(ERROR_STATUS_BY_CODE.not_found)
    .json(
      errorResponseBody(
        "not_found",
        `Route not found: ${request.method} ${request.path}`,
      ),
    );
};

interface ResponseDescription {
  statusCode: number;
  body: ErrorResponseBody;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function describeBodyParserError(error: unknown): ResponseDescription | undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  const type = typeof error["type"] === "string" ? error["type"] : undefined;
  const status = typeof error["status"] === "number" ? error["status"] : undefined;

  if (type === "entity.too.large" || status === 413) {
    return {
      statusCode: ERROR_STATUS_BY_CODE.payload_too_large,
      body: errorResponseBody(
        "payload_too_large",
        "Request body is too large",
      ),
    };
  }

  if (
    type === "charset.unsupported" ||
    type === "encoding.unsupported" ||
    status === 415
  ) {
    return {
      statusCode: ERROR_STATUS_BY_CODE.unsupported_media_type,
      body: errorResponseBody(
        "unsupported_media_type",
        "Unsupported request media type",
      ),
    };
  }

  if (type === "entity.parse.failed") {
    return {
      statusCode: ERROR_STATUS_BY_CODE.validation_error,
      body: errorResponseBody(
        "validation_error",
        "Request body is not valid JSON",
      ),
    };
  }

  return undefined;
}

function describeError(error: unknown): ResponseDescription {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: errorResponseBody(error.code, error.message, error.details),
    };
  }

  if (error instanceof ZodError) {
    return {
      statusCode: ERROR_STATUS_BY_CODE.validation_error,
      body: errorResponseBody(
        "validation_error",
        "Request validation failed",
        {
          issues: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
            code: issue.code,
          })),
        },
      ),
    };
  }

  const bodyParserError = describeBodyParserError(error);

  if (bodyParserError !== undefined) {
    return bodyParserError;
  }

  // Express route matching reports malformed percent-encoding as a URIError
  // with status 400. It is a client validation fault, not an internal error.
  if (error instanceof URIError) {
    return {
      statusCode: ERROR_STATUS_BY_CODE.validation_error,
      body: errorResponseBody(
        "validation_error",
        "Request path is not valid",
      ),
    };
  }

  // Never expose internal messages or stack traces (D18).
  return {
    statusCode: ERROR_STATUS_BY_CODE.internal_error,
    body: errorResponseBody("internal_error", "Internal server error"),
  };
}

export const errorHandler: ErrorRequestHandler = (
  error,
  request,
  response,
  _next,
) => {
  if (response.headersSent) {
    // The status line is already on the wire, so a JSON error body is no
    // longer possible. Log the redacted error and close the connection without
    // handing off to Express's default handler, which can emit stack traces in
    // non-production environments (D18/D19).
    requestLogger(request).error(
      { err: error },
      "Request failed after response headers were sent",
    );
    response.destroy();
    return;
  }

  const { statusCode, body } = describeError(error);

  // D18/D19: internal error details stay in structured logs, never in the
  // response body. The error serializer redacts credential-shaped strings.
  if (statusCode >= 500) {
    requestLogger(request).error({ err: error }, "Unhandled request error");
  }

  response.status(statusCode).json(body);
};

/**
 * Last-resort guard in case an error escapes the main error handler (for
 * example if response serialization itself throws). Express's built-in final
 * handler can write stack traces outside production, so keep the D18 JSON
 * contract here instead.
 */
export const fallbackErrorHandler: ErrorRequestHandler = (
  error,
  request,
  response,
  _next,
) => {
  requestLogger(request).error({ err: error }, "Unhandled request error");

  if (response.headersSent) {
    response.destroy();
    return;
  }

  response
    .status(ERROR_STATUS_BY_CODE.internal_error)
    .json(errorResponseBody("internal_error", "Internal server error"));
};
