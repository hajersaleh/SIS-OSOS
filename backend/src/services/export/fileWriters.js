/**
 * @file services/export/fileWriters.js
 * @description Dependency-free file writers for the async Download Center
 * (W8-1). Deliberately hand-rolled instead of pulling in the `xlsx` (SheetJS)
 * npm package: the registry build carries two open, unpatched high-severity
 * advisories (prototype pollution + ReDoS) as of this writing. Since this
 * module only ever WRITES query results (never parses untrusted spreadsheets),
 * a small escaped-string writer avoids that dependency entirely.
 *
 * "Excel" format is SpreadsheetML 2003 (a plain, well-documented XML dialect
 * Excel has opened natively since Excel 2003 — no OOXML/zip machinery
 * needed) rather than a real .xlsx, which is enough for Excel/LibreOffice to
 * open it directly with correct column headers and typed cells.
 */

function csvEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** @returns {string} CSV text (CRLF line endings, UTF-8 BOM for Excel's benefit). */
export function toCsv(columns, rows) {
  const header = columns.map((c) => csvEscape(c.label)).join(',');
  const lines = rows.map((row) => columns.map((c) => csvEscape(row[c.key])).join(','));
  return `﻿${[header, ...lines].join('\r\n')}\r\n`;
}

function xmlEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlCell(value) {
  const isNumber = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value)));
  const type = isNumber ? 'Number' : 'String';
  return `<Cell><Data ss:Type="${type}">${xmlEscape(isNumber ? Number(value) : value)}</Data></Cell>`;
}

/** @returns {string} SpreadsheetML 2003 XML — opens natively in Excel/LibreOffice. */
export function toExcelXml(columns, rows, sheetName = 'Export') {
  const headerRow = `<Row>${columns.map((c) => `<Cell><Data ss:Type="String">${xmlEscape(c.label)}</Data></Cell>`).join('')}</Row>`;
  const dataRows = rows
    .map((row) => `<Row>${columns.map((c) => xmlCell(row[c.key])).join('')}</Row>`)
    .join('');

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="${xmlEscape(sheetName).slice(0, 31)}">
  <Table>
   ${headerRow}
   ${dataRows}
  </Table>
 </Worksheet>
</Workbook>`;
}
