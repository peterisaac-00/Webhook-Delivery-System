import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";

import { requestLogger } from "../logging/http.js";

/**
 * Canonical error response from D18:
 *   { "error": { "code": string, "message": string, "details"?: object } }
 */
export interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

/**
 * Application error that already knows its HTTP status and canonical code.
 * Route handlers will throw this instead of shaping responses by hand.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const notFoundHandler: RequestHandler = (request, response) => {
  response.status(404).json({
    error: {
      code: "not_found",
      message: `Route not found: ${request.method} ${request.path}`,
    },
  } satisfies ErrorResponseBody);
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
      statusCode: 413,
      body: {
        error: {
          code: "payload_too_large",
          message: "Request body is too large",
        },
      },
    };
  }

  if (
    type === "charset.unsupported" ||
    type === "encoding.unsupported" ||
    status === 415
  ) {
    return {
      statusCode: 415,
      body: {
        error: {
          code: "unsupported_media_type",
          message: "Unsupported request media type",
        },
      },
    };
  }

  if (type === "entity.parse.failed") {
    return {
      statusCode: 400,
      body: {
        error: {
          code: "validation_error",
          message: "Request body is not valid JSON",
        },
      },
    };
  }

  return undefined;
}

function describeError(error: unknown): ResponseDescription {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      },
    };
  }

  if (error instanceof ZodError) {
    return {
      statusCode: 400,
      body: {
        error: {
          code: "validation_error",
          message: "Request validation failed",
          details: {
            issues: error.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
              code: issue.code,
            })),
          },
        },
      },
    };
  }

  const bodyParserError = describeBodyParserError(error);

  if (bodyParserError !== undefined) {
    return bodyParserError;
  }

  // Never expose internal messages or stack traces (D18).
  return {
    statusCode: 500,
    body: {
      error: {
        code: "internal_error",
        message: "Internal server error",
      },
    },
  };
}

export const errorHandler: ErrorRequestHandler = (
  error,
  request,
  response,
  next,
) => {
  if (response.headersSent) {
    requestLogger(request).error(
      { err: error },
      "Request failed after response headers were sent",
    );
    next(error);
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
