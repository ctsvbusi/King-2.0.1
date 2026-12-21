function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadCsvReport(
  filename: string,
  headers: string[],
  rows: (string | number)[][],
): void {
  const lines = [
    headers.map(escapeCsvCell).join(';'),
    ...rows.map((row) => row.map(escapeCsvCell).join(';')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

function toPdfAscii(input: string): string {
  // Preserve readable French text safely for Helvetica Type1 WinAnsi encoding
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[«»]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/’/g, "'")
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export interface PdfReportSection {
  title: string;
  lines: string[];
}

/**
 * Generates a real downloadable single-page PDF document completely client-side
 * (no window.open / popup required, safe inside sandboxed iframes).
 */
export function downloadPdfReport(
  filename: string,
  reportTitle: string,
  subtitle: string,
  sections: PdfReportSection[],
): void {
  const contentOps: string[] = [];
  let y = 780;

  // Title header bar (dark emerald accent feel)
  contentOps.push('0.05 0.08 0.06 rg 36 748 523 56 re f');
  contentOps.push('0.13 0.84 0.35 rg 36 748 523 3 re f');

  contentOps.push('BT');
  contentOps.push('/F2 17 Tf 1 1 1 rg 52 780 Td');
  contentOps.push(`(${toPdfAscii(reportTitle)}) Tj`);
  contentOps.push('ET');

  contentOps.push('BT');
  contentOps.push('/F1 9 Tf 0.78 0.83 0.80 rg 52 762 Td');
  contentOps.push(`(${toPdfAscii(subtitle)}) Tj`);
  contentOps.push('ET');

  y = 720;

  for (const section of sections) {
    if (y < 76) break;
    contentOps.push('BT');
    contentOps.push(`/F2 11 Tf 0.08 0.45 0.20 rg 42 ${y} Td`);
    contentOps.push(`(${toPdfAscii(section.title)}) Tj`);
    contentOps.push('ET');
    y -= 6;
    contentOps.push(`0.82 0.87 0.84 rg 42 ${y} 511 0.8 re f`);
    y -= 14;

    for (const line of section.lines) {
      if (y < 52) break;
      const truncated = line.length > 94 ? `${line.slice(0, 91)}...` : line;
      contentOps.push('BT');
      contentOps.push(`/F1 9.5 Tf 0.14 0.18 0.16 rg 46 ${y} Td`);
      contentOps.push(`(${toPdfAscii(truncated)}) Tj`);
      contentOps.push('ET');
      y -= 14;
    }
    y -= 12;
  }

  // Footer
  contentOps.push('BT');
  contentOps.push('/F1 8 Tf 0.45 0.50 0.47 rg 42 30 Td');
  contentOps.push(`(${toPdfAscii('Genere depuis l espace administrateur KING YVAN')}) Tj`);
  contentOps.push('ET');

  const streamContent = contentOps.join('\n');
  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /MediaBox [0 0 595 842] /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  triggerDownload(blob, filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
