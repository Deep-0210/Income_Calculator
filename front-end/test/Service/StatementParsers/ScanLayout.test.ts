import { expect, test } from 'vitest';
import type { PositionedText } from '../../../src/Components/Types/StatementImport';
import { mergeScanText, retainScanLocators, scanValueNeedsReview, shouldRunInitialScan } from '../../../src/Service/StatementParsers/ScanLayout';
import { groupLines } from '../../../src/Service/StatementParsers/StatementText';

const item = (text: string, x: number, y: number, source: 'native' | 'ocr' = 'native'): PositionedText => ({
    text, x, y, source, page: 2, confidence: 95, width: 40, height: 9,
});

test('merges a native layer by position and keeps identical payments on separate lines', () => {
    const native = [item('05/12/2026', 42, 630), item('Refund', 125, 630), item('300.00', 451, 630)];
    const scanned = [629, 604].flatMap((y, index) => [
        { ...item('05/12/2026', 42, y, 'ocr'), locator: `p2-o${2000 + index * 300}-900` },
        item('Refund', 125, y, 'ocr'),
        item('300.00', 451, y, 'ocr'),
    ]);
    const lines = groupLines(mergeScanText(native, scanned));
    expect(lines.map(line => line.items.map(word => word.text))).toEqual([
        ['05/12/2026', 'Refund', '300.00'], ['05/12/2026', 'Refund', '300.00'],
    ]);
    expect(lines.map(line => line.items[0].locator)).toEqual(['p2-o2000-900', 'p2-o2300-900']);
    expect(lines[0].items[0].source).toBe('native');
});

test('requires review for a conflicting financial value or low-confidence scan', () => {
    const native = [item('05/12/2026', 42, 630), item('300.00', 451, 630)];
    const scanned = [item('05/12/2026', 42, 629, 'ocr'), item('800.00', 451, 629, 'ocr')];
    const merged = mergeScanText(native, scanned);
    expect(merged).toHaveLength(2);
    expect(scanValueNeedsReview(merged)).toBe(true);
    expect(scanValueNeedsReview([{ ...scanned[1], confidence: 65 }])).toBe(true);
    expect(scanValueNeedsReview([{ ...item('Refund', 125, 629, 'ocr'), confidence: 65 }])).toBe(false);
});

test('keeps a previous locator on a retry only when the new position has one unambiguous match', () => {
    const first = { ...item('05/12/2026', 42, 629, 'ocr'), locator: 'p2-o2030-1000' };
    const shifted = { ...first, locator: 'p2-o2060-1040' };
    expect(retainScanLocators([first], [shifted])[0].locator).toBe(first.locator);
    expect(retainScanLocators([first, { ...first, locator: 'p2-o2080-1040' }], [shifted])[0].locator).toBe(shifted.locator);
    expect(retainScanLocators([first], [first, shifted]).map(value => value.locator)).toEqual([first.locator, shifted.locator]);
});

test('deduplicates slight baseline-to-scan vertical offsets and keeps clean native headers', () => {
    const native = [
        item('Date', 42, 732.5),
        item('Remarks', 229, 732.5),
        item('05-06-2026', 29, 427.6),
        item('1,000.00(Cr)', 428, 427.6),
    ];
    const scanned = [
        { ...item('Date EE', 42, 732.5, 'ocr'), width: 45 },
        { ...item('Remarks', 229, 732.5, 'ocr'), width: 42 },
        { ...item('05-06-2026', 29, 421.5, 'ocr'), locator: 'p1-o5000-800' },
        item('1,000.00(Cr)', 428, 421.5, 'ocr'),
    ];
    const lines = groupLines(mergeScanText(native, scanned));
    expect(lines).toHaveLength(2);
    expect(lines[0].items.map(cell => cell.text)).toEqual(['Date', 'Remarks']);
    expect(lines[1].items[0]).toMatchObject({ text: '05-06-2026', source: 'native', locator: 'p1-o5000-800' });
});

test('skips eager OCR on readable native pages with decorative raster images while keeping OCR for image and hidden-text pages', () => {
    expect(shouldRunInitialScan(0, 0, false, { hasRaster: true, hasHiddenText: false })).toBe(true);
    expect(shouldRunInitialScan(120, 0, false, { hasRaster: false, hasHiddenText: false })).toBe(false);
    expect(shouldRunInitialScan(128, 13, true, { hasRaster: true, hasHiddenText: false })).toBe(false);
    expect(shouldRunInitialScan(12, 1, true, { hasRaster: true, hasHiddenText: false })).toBe(false);
    expect(shouldRunInitialScan(6, 1, false, { hasRaster: true, hasHiddenText: true })).toBe(true);
    expect(shouldRunInitialScan(10, 0, true, { hasRaster: true, hasHiddenText: false })).toBe(true);
});
