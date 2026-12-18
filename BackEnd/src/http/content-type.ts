import type { RequestHandler } from "express";

import { AppError } from "./errors.js";

/**
 * D29: every route that accepts a JSON request body requires
 * `Content-Type: application/json`; other media types (including a missing
 * Content-Type header) return the canonical 415 error before validation.
 *
 * Mount this after authentication so missing credentials still produce 401/403
 * rather than leaking route-level validation behavior.
 */
export const requireJsonContentType: RequestHandler = (
  request,
  _response,
  next,
) => {
  if (!request.is("application/json")) {
    next(
      new AppError(
        415,
        "unsupported_media_type",
        "Unsupported request media type",
      ),
    );
    return;
  }

  next();
};
