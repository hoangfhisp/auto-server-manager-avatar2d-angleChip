const { Readable } = require('stream');
const { DateTimeUtil } = require('../../shared/utils/dateTime');

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;
const RFC4180_NEEDS_QUOTE_RE = /[",\r\n]/;

/**
 * CsvFormatter (Infrastructure Layer - Export)
 * Streaming RFC 4180 CSV formatter with UTF-8 BOM and CSV Formula Injection protection.
 */
class CsvFormatter {
  static get UTF8_BOM() {
    return UTF8_BOM;
  }

  /**
   * Neutralize spreadsheet formula injection by prefixing leading =, +, -, @, \t, \r
   * with a single quote (') on non-numeric string values.
   */
  static sanitizeFormula(str) {
    if (!str) return str;
    return FORMULA_TRIGGER_RE.test(str) ? `'${str}` : str;
  }

  /**
   * Format a single cell according to RFC 4180 + formula injection neutralization.
   */
  static formatCell(value) {
    if (value === null || value === undefined) {
      return '';
    }

    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return '';
      return String(value);
    }

    if (typeof value === 'boolean') {
      return value ? 'true' : 'false';
    }

    let raw;
    if (value instanceof Date) {
      raw = Number.isNaN(value.getTime()) ? '' : DateTimeUtil.formatIso(value);
    } else if (typeof value === 'object') {
      raw = JSON.stringify(value);
    } else {
      raw = String(value);
    }

    const safe = CsvFormatter.sanitizeFormula(raw);
    if (RFC4180_NEEDS_QUOTE_RE.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  }

  /**
   * Format an array of cell values into one CSV line ending with CRLF.
   */
  static formatRow(cells) {
    return `${cells.map((c) => CsvFormatter.formatCell(c)).join(',')}\r\n`;
  }

  /**
   * Create a Node.js Readable stream emitting UTF-8 BOM + header row + chunked data rows.
   * @param {Array<{ key: string, label?: string }|string>} columns
   * @param {Iterable|AsyncIterable} rowsIterable
   * @param {number} [batchSize=100]
   * @returns {Readable}
   */
  createStream(columns, rowsIterable, batchSize = 100) {
    const normalizedCols = (columns || []).map((col) =>
      typeof col === 'string' ? { key: col, label: col } : { key: col.key, label: col.label || col.key }
    );

    async function* generateChunks() {
      const headerLine = CsvFormatter.formatRow(normalizedCols.map((c) => c.label));
      yield Buffer.concat([UTF8_BOM, Buffer.from(headerLine, 'utf8')]);

      let bufferLines = '';
      let count = 0;

      for await (const row of rowsIterable || []) {
        const record = row || {};
        const line = CsvFormatter.formatRow(normalizedCols.map((c) => record[c.key]));
        bufferLines += line;
        count += 1;

        if (count >= batchSize) {
          yield Buffer.from(bufferLines, 'utf8');
          bufferLines = '';
          count = 0;
        }
      }

      if (bufferLines.length > 0) {
        yield Buffer.from(bufferLines, 'utf8');
      }
    }

    return Readable.from(generateChunks(), { objectMode: false });
  }
}

module.exports = CsvFormatter;
