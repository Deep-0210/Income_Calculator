import type { PositionedText } from '../../Components/Types/StatementImport';
import { looksLikeDate } from './GenericStatementDates';
import { display, groupLines, money } from './StatementText';

const textKey = (item: PositionedText) => display(item.text).toLowerCase();
const numeric = (item: PositionedText) => money(item.text, 'balance') !== undefined;
const date = (item: PositionedText) => looksLikeDate(item.text);

export function hasTransactionLine(items: PositionedText[]) {
    return groupLines(items).some(line => line.items.some(date) && line.items.some(numeric));
}

function aligned(first: PositionedText, second: PositionedText) {
    const width = Math.min(first.width, second.width);
    const overlap = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
    return overlap >= width / 2;
}

export function mergeScanText(native: PositionedText[], scan: PositionedText[]) {
    const nativeLines = groupLines(native);
    const carry: PositionedText[] = [];
    let index = 0;
    const result = groupLines(scan).flatMap(line => {
        const tolerance = 5;
        while (index < nativeLines.length && nativeLines[index].y > line.y + tolerance) {
            carry.push(...nativeLines[index++].items);
        }
        const near: PositionedText[] = [];
        while (index < nativeLines.length && nativeLines[index].y >= line.y - tolerance) {
            near.push(...nativeLines[index++].items);
        }
        const dateFromScan = line.items.find(date);
        const completeNative = near.some(date) && near.some(numeric);
        const completeScan = dateFromScan && line.items.some(numeric);
        if (completeNative && completeScan) {
            const completeNativeMoney = near.filter(numeric);
            const scanMoney = line.items.filter(numeric);
            const conflicts = near.some(dateItem => date(dateItem) && aligned(dateItem, dateFromScan) && textKey(dateItem) !== textKey(dateFromScan))
                || scanMoney.some(item => completeNativeMoney.some(original => (
                    aligned(original, item) && money(item.text, 'balance') !== money(original.text, 'balance')
                )));
            const missingCells = line.items.filter(item => !near.some(original => aligned(original, item)));
            return [...near, ...missingCells].map(item => ({
                ...item, y: line.y, locator: date(item) ? dateFromScan.locator : item.locator,
                conflicts: date(item) ? conflicts : undefined,
            }));
        }
        // Merge by position so a searchable heading or a partial text layer does not duplicate the scan.
        return [
            ...line.items,
            ...near.filter(item => !line.items.some(word => aligned(item, word))).map(item => ({ ...item, y: line.y })),
        ];
    });
    for (; index < nativeLines.length; index++) carry.push(...nativeLines[index].items);
    return [...result, ...carry].sort((a, b) => b.y - a.y || a.x - b.x);
}

export function scanValueNeedsReview(items: PositionedText[]) {
    return items.some(item => item.conflicts || (
        item.source === 'ocr' && (date(item) || numeric(item)) && (item.confidence ?? 0) < 75
    ));
}

export function retainScanLocators(previous: PositionedText[], next: PositionedText[]) {
    const anchor = (item: PositionedText) => date(item) && item.locator
        ? item.locator.split('-').slice(1).map(value => Number(value.replace('o', ''))) : [];
    const original = previous.flatMap(item => {
        const [y, x] = anchor(item);
        return x === undefined ? [] : [{ x, y, locator: item.locator! }];
    });
    const proposals = new Map<PositionedText, string>();
    const used = new Map<string, number>();
    const present = new Set(next.map(item => item.locator));
    for (const item of next) {
        const [y, x] = anchor(item);
        if (x === undefined) continue;
        const candidates = original.filter(point => Math.abs(point.y - y) <= 65 && Math.abs(point.x - x) <= 65);
        if (candidates.length !== 1 || present.has(candidates[0].locator)) continue;
        const id = candidates[0].locator;
        proposals.set(item, id);
        used.set(id, (used.get(id) ?? 0) + 1);
    }
    return next.map(item => {
        const id = proposals.get(item);
        return id && used.get(id) === 1 ? { ...item, locator: id } : item;
    });
}
