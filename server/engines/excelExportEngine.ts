import ExcelJS from 'exceljs';
import type { ExcelAnalyzedStock } from '../../src/types/excel.ts';
import { sanitizeSpreadsheetCell } from '../../src/utils/excelRescore.ts';

/**
 * Builds the formatted ExcelJS workbook buffer for ranked 39-parameter recommendations.
 */
export async function buildRankedExcelExportBuffer(
  stocks: Array<Partial<ExcelAnalyzedStock>>,
  presetLabel: string
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'StockPilot AI';
  const ws = wb.addWorksheet('Ranked_Recommendations');

  const headers = [
    'Rank',
    'Symbol',
    'Company',
    'Sector',
    'Size Class',
    'Rating',
    'Composite Score (0-100)',
    'Evidence Quality Score (0-100)',
    'Coverage %',
    'Freshness',
    'Consistency',
    'Ref Price',
    'Strategy Preset',
    'Fundamental Score',
    'Financial Quality Score',
    'Shareholding Trend Score',
    'Price & Pivots Score',
    'Liquidity & Book Score',
    'Tier Gate Note',
    'Top Positive Driver',
    'Top Risk Factor',
  ];

  ws.addRow(headers);
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F172A' },
  };

  for (const st of stocks) {
    const pillarMap = new Map<string, number | null>(
      Array.isArray(st.pillars)
        ? st.pillars.map((p) => [p.key, p.score])
        : []
    );
    ws.addRow([
      Number(st.rank) || '',
      sanitizeSpreadsheetCell(st.symbol),
      sanitizeSpreadsheetCell(st.companyName),
      sanitizeSpreadsheetCell(st.sector ?? ''),
      sanitizeSpreadsheetCell(st.sizeCategory ?? ''),
      sanitizeSpreadsheetCell(st.signal),
      st.compositeScore ?? '',
      st.evidenceQuality?.score ?? st.confidencePct ?? '',
      st.coveragePct ?? '',
      sanitizeSpreadsheetCell(st.freshness?.label ?? ''),
      sanitizeSpreadsheetCell(st.consistency?.status ?? ''),
      st.referencePrice ?? '',
      presetLabel,
      pillarMap.get('fundamentalValue') ?? '',
      pillarMap.get('financialQuality') ?? '',
      pillarMap.get('shareholding') ?? '',
      pillarMap.get('priceAndPivots') ?? '',
      pillarMap.get('orderBookLiquidity') ?? '',
      sanitizeSpreadsheetCell(st.tierGateNote ?? ''),
      sanitizeSpreadsheetCell(st.topPositiveDriver),
      sanitizeSpreadsheetCell(st.topRiskFactor),
    ]);
  }

  ws.columns.forEach((col) => {
    col.width = 18;
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
