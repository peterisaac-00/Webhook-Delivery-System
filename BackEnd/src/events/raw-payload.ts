/**
 * Extracts the exact text of a top-level JSON member from an already-validated
 * JSON document. Event ingestion stores the raw `payload` member so delivery
 * can sign and send the producer's original bytes instead of a re-serialized
 * approximation (D25/D28).
 *
 * Duplicate member names follow `JSON.parse` semantics: the last value wins.
 * The scanner assumes the input parsed successfully and only needs to find
 * value boundaries, not validate JSON.
 */
export function extractJsonMemberRawValue(
  raw: string,
  member: string,
): string | undefined {
  let index = raw.charCodeAt(0) === 0xfeff ? 1 : 0;
  const length = raw.length;

  const fail = (): never => {
    throw new Error("Unable to locate a JSON member value");
  };

  const isWhitespace = (character: string | undefined): boolean =>
    character === " " ||
    character === "\t" ||
    character === "\n" ||
    character === "\r";

  const skipWhitespace = (): void => {
    while (index < length && isWhitespace(raw[index])) {
      index += 1;
    }
  };

  const readString = (): string => {
    const start = index;

    if (raw[index] !== '"') {
      fail();
    }

    index += 1;

    while (index < length) {
      const character = raw[index];

      if (character === "\\") {
        // Skip the escaped character; `\uXXXX` continues as ordinary hex
        // characters until the closing quote.
        index += 2;
        continue;
      }

      if (character === '"') {
        index += 1;
        return raw.slice(start, index);
      }

      index += 1;
    }

    return fail();
  };

  const skipValue = (): void => {
    const character = raw[index];

    if (character === '"') {
      readString();
      return;
    }

    if (character === "{" || character === "[") {
      const closing = character === "{" ? "}" : "]";
      index += 1;
      skipWhitespace();

      if (raw[index] === closing) {
        index += 1;
        return;
      }

      while (true) {
        skipWhitespace();

        if (character === "{") {
          readString();
          skipWhitespace();

          if (raw[index] !== ":") {
            fail();
          }

          index += 1;
          skipWhitespace();
        }

        skipValue();
        skipWhitespace();

        const separator = raw[index];

        if (separator === ",") {
          index += 1;
          continue;
        }

        if (separator === closing) {
          index += 1;
          return;
        }

        fail();
      }
    }

    // Number, true, false, or null.
    const start = index;

    while (index < length) {
      const current = raw[index];

      if (
        current === "," ||
        current === "}" ||
        current === "]" ||
        isWhitespace(current)
      ) {
        break;
      }

      index += 1;
    }

    if (index === start) {
      fail();
    }
  };

  skipWhitespace();

  if (raw[index] !== "{") {
    return undefined;
  }

  index += 1;
  skipWhitespace();

  if (raw[index] === "}") {
    return undefined;
  }

  let found: string | undefined;

  while (true) {
    skipWhitespace();

    const keyText = readString();
    let key: string;

    try {
      key = JSON.parse(keyText) as string;
    } catch {
      return fail();
    }

    skipWhitespace();

    if (raw[index] !== ":") {
      fail();
    }

    index += 1;
    skipWhitespace();

    const valueStart = index;
    skipValue();

    if (key === member) {
      found = raw.slice(valueStart, index);
    }

    skipWhitespace();

    if (raw[index] === ",") {
      index += 1;
      continue;
    }

    if (raw[index] === "}") {
      return found;
    }

    fail();
  }
}
