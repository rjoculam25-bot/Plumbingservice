/**
 * CSV generation for bookkeeping exports.
 *
 * Two things this handles that a naive `rows.join(",")` does not:
 *
 * 1. RFC 4180 quoting — values containing a comma, quote or newline are wrapped
 *    in double quotes with internal quotes doubled.
 *
 * 2. CSV injection (a.k.a. formula injection). Excel and Google Sheets will
 *    execute a cell that begins with =, +, -, @, tab or CR as a formula. Since
 *    customers control fields like their own name, an address or a dispute
 *    description, an exported file could otherwise run a formula on the
 *    accountant's machine. We prefix those values with a single quote.
 */

const DANGEROUS_PREFIX = /^[=+\-@\t\r]/;

function escapeCell(value) {
  if (value === null || value === undefined) return "";

  let str = value instanceof Date ? value.toISOString() : String(value);

  if (DANGEROUS_PREFIX.test(str)) {
    str = `'${str}`;
  }

  if (/[",\n\r]/.test(str)) {
    str = `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

/**
 * @param {Array<{key: string, label: string, map?: (row:any)=>any}>} columns
 * @param {Array<object>} rows
 * @returns {string} CSV text, with a UTF-8 BOM so Excel renders accented
 *          characters and the peso sign correctly on Windows.
 */
function toCsv(columns, rows) {
  const header = columns.map((c) => escapeCell(c.label)).join(",");

  const body = rows.map((row) =>
    columns
      .map((c) => {
        const raw = c.map ? c.map(row) : row[c.key];
        return escapeCell(raw);
      })
      .join(",")
  );

  return `\uFEFF${[header, ...body].join("\r\n")}\r\n`;
}

/**
 * Sets the headers that make a browser download the response as a file.
 */
function sendCsv(res, filename, csv) {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store");
  return res.send(csv);
}

module.exports = { toCsv, sendCsv, escapeCell };
