import { cliError } from "../errors";

/**
 * RFC 4180-style CSV rows: quoted commas, escaped quotes and multiline cells; blank rows are dropped.
 * Unquoted cells are trimmed. A quoted cell keeps its content literally, and whitespace is allowed only
 * around the quotes. A quote inside an unquoted cell, or text after a closing quote, is a parse error.
 */
export function parseCsvRows(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  /** The current cell was quoted; set from its opening quote until the cell ends. */
  let quoted = false;

  const parseError = (message: string) => cliError("CLI_USAGE", `CSV parse error: ${message} on row ${rows.length + 1}`);
  const endCell = () => {
    row.push(quoted ? cell : cell.trim());
    cell = "";
    quoted = false;
  };

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      // A quote opens a field only before any content; leading spaces are dropped.
      if (quoted || cell.trim().length > 0) throw parseError("quote inside an unquoted field or after a closing quote");
      cell = "";
      quoted = true;
      inQuotes = true;
      continue;
    }

    if (ch === ",") {
      endCell();
      continue;
    }

    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && raw[i + 1] === "\n") i += 1;
      endCell();
      if (row.some((x) => x.length > 0)) rows.push(row);
      row = [];
      continue;
    }

    // After a closing quote only whitespace may precede the delimiter.
    if (quoted && !/\s/.test(ch)) throw parseError("text after a closing quote");
    if (!quoted) cell += ch;
  }

  if (inQuotes) {
    throw cliError("CLI_USAGE", "CSV parse error: unterminated quoted field");
  }

  if (cell.length > 0 || quoted || row.length > 0) {
    endCell();
    if (row.some((x) => x.length > 0)) rows.push(row);
  }

  return rows;
}
