import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

/**
 * Client-side export helpers for DataTable and report views.
 *
 * `columns` shape: [{ key, label, render? }]
 *  - When a column defines `render`, the raw cell value is used for export
 *    (render output may be JSX and is not exportable); use `exportValue(row)`
 *    on the column to override the exported scalar when needed.
 */

function resolveCell(column, row) {
  if (typeof column.exportValue === 'function') return column.exportValue(row);
  const value = row?.[column.key];
  if (value == null) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

function stamp(filename, ext) {
  const date = new Date().toISOString().slice(0, 10);
  const base = filename?.replace(/\.[a-z]+$/i, '') || 'export';
  return `${base}_${date}.${ext}`;
}

/**
 * Exports tabular data to an .xlsx workbook and triggers a download.
 * @param {Array<{key:string,label:string}>} columns
 * @param {Array<object>} data
 * @param {string} [filename='export']
 * @param {string} [sheetName='Sheet1']
 */
export function exportToExcel(columns, data, filename = 'export', sheetName = 'Sheet1') {
  const exportable = columns.filter((c) => c.exportable !== false);
  const header = exportable.map((c) => c.label);
  const rows = (data || []).map((row) => exportable.map((c) => resolveCell(c, row)));

  const worksheet = XLSX.utils.aoa_to_sheet([header, ...rows]);
  worksheet['!cols'] = exportable.map((c) => ({ wch: Math.max(12, (c.label || '').length + 4) }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, stamp(filename, 'xlsx'));
}

/**
 * Exports tabular data to a landscape PDF with a branded header.
 * @param {Array<{key:string,label:string}>} columns
 * @param {Array<object>} data
 * @param {string} [filename='export']
 * @param {object} [options] { title, subtitle, orientation }
 */
export function exportToPdf(columns, data, filename = 'export', options = {}) {
  const { title = 'SIS Export', subtitle, orientation = 'landscape' } = options;
  const exportable = columns.filter((c) => c.exportable !== false);

  const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFontSize(14);
  doc.setTextColor(30, 58, 95);
  doc.text(title, 40, 40);

  if (subtitle) {
    doc.setFontSize(9);
    doc.setTextColor(108, 117, 125);
    doc.text(subtitle, 40, 56);
  }

  doc.setFontSize(8);
  doc.setTextColor(108, 117, 125);
  doc.text(`Generated: ${new Date().toLocaleString()}`, pageWidth - 40, 40, { align: 'right' });

  autoTable(doc, {
    startY: subtitle ? 68 : 56,
    head: [exportable.map((c) => c.label)],
    body: (data || []).map((row) => exportable.map((c) => String(resolveCell(c, row) ?? ''))),
    styles: { fontSize: 8, cellPadding: 4, overflow: 'linebreak' },
    headStyles: { fillColor: [30, 58, 95], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [245, 247, 250] },
    margin: { left: 40, right: 40 },
    didDrawPage: (hookData) => {
      const page = doc.internal.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(108, 117, 125);
      doc.text(
        `Page ${hookData.pageNumber} of ${page}`,
        pageWidth - 40,
        doc.internal.pageSize.getHeight() - 20,
        { align: 'right' },
      );
    },
  });

  doc.save(stamp(filename, 'pdf'));
}
