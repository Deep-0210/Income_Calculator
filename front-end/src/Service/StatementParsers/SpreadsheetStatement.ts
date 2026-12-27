import {
    SavedBankMapping,
    StatementPage,
} from '../../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY } from '../../Utils/currency';
import { automaticImportProblem } from '../StatementReview';
import {
    CsvReadResult,
    decodeTextStatement,
    inspectCsvRecords,
    inspectTabularRecords,
    sha256Hex,
} from './CsvStatement';
import { display } from './StatementText';

const MAX_SPREADSHEET_BYTES = 10 * 1024 * 1024;
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

const BUILTIN_DATE_FORMAT_IDS = new Set([
    14, 15, 16, 17, 18, 19, 20, 21, 22,
    27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
    45, 46, 47,
    50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

function matchesMagic(bytes: Uint8Array, magic: number[]): boolean {
    return bytes.length >= magic.length && magic.every((value, index) => bytes[index] === value);
}

function isDateFormatString(format: string): boolean {
    const cleaned = format
        .replace(/"[^"]*"/g, '')
        .replace(/\[[^\]]*\]/g, '')
        .replace(/\\./g, '');
    return /(?:y{2,4}|d{1,2})/i.test(cleaned) && /[mdy]/i.test(cleaned);
}

function excelSerialToIso(serial: number, date1904: boolean): string {
    if (!Number.isFinite(serial) || serial < 0 || serial > 100_000) return String(serial);
    const wholeDays = Math.floor(serial);
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const date = new Date(epoch + wholeDays * 86_400_000);
    return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : String(serial);
}

function formatExcelNumber(value: number): string {
    if (!Number.isFinite(value)) return '';
    return String(Number(value.toFixed(10)));
}

function decodeRk(raw: number): number {
    const div100 = (raw & 1) !== 0;
    const isInt = (raw & 2) !== 0;
    let value: number;
    if (isInt) {
        value = raw >> 2;
    } else {
        const buf = new ArrayBuffer(8);
        const view = new DataView(buf);
        view.setUint32(4, raw & 0xfffffffc, true);
        value = view.getFloat64(0, true);
    }
    return div100 ? value / 100 : value;
}

function gridToRecords(grid: Map<number, Map<number, string>>): string[][] {
    const rowIndices = [...grid.keys()].sort((a, b) => a - b);
    const records: string[][] = [];
    for (const rowIndex of rowIndices) {
        const cells = grid.get(rowIndex)!;
        const maxCol = Math.max(0, ...cells.keys());
        const row = Array.from({ length: maxCol + 1 }, (_u, col) => display(cells.get(col) ?? ''));
        if (row.some(Boolean)) records.push(row);
    }
    return records;
}

function pickBestSheetRecords(sheets: string[][][]): string[][] {
    const nonEmpty = sheets.filter(sheet => sheet.length >= 2);
    if (!nonEmpty.length) return sheets[0] ?? [];
    for (const sheet of nonEmpty) {
        const result = inspectTabularRecords(sheet, DEFAULT_CURRENCY, [], 'spreadsheet');
        if (result.statement) return sheet;
    }
    return [...nonEmpty].sort((a, b) => b.length - a.length)[0];
}

// --- 1. Binary OLE2 Compound File + BIFF8 (.xls) reader ---

function extractOle2WorkbookStream(bytes: Uint8Array): Uint8Array {
    if (bytes.length < 512) throw new Error('Invalid binary .xls file.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const secShift = view.getUint16(0x1e, true);
    const miniShift = view.getUint16(0x20, true);
    const sectorSize = 1 << secShift;
    const miniSize = 1 << miniShift;
    if (sectorSize < 512 || sectorSize > 4096 || miniSize < 16 || miniSize > sectorSize) {
        throw new Error('Unsupported binary .xls sector layout.');
    }

    const totalSectors = Math.floor((bytes.length - 512) / sectorSize);
    const firstDirSector = view.getInt32(0x30, true);
    const miniCutoff = view.getUint32(0x38, true);
    const firstMiniFatSector = view.getInt32(0x3c, true);
    const firstDifatSector = view.getInt32(0x44, true);

    const fatSectorIds: number[] = [];
    for (let i = 0; i < 109; i++) {
        const sec = view.getInt32(0x4c + i * 4, true);
        if (sec >= 0) fatSectorIds.push(sec);
    }
    let difatSec = firstDifatSector;
    const visitedDifat = new Set<number>();
    while (difatSec >= 0 && !visitedDifat.has(difatSec)) {
        visitedDifat.add(difatSec);
        const offset = 512 + difatSec * sectorSize;
        if (offset + sectorSize > bytes.length) break;
        const perSector = sectorSize / 4 - 1;
        for (let i = 0; i < perSector; i++) {
            const sec = view.getInt32(offset + i * 4, true);
            if (sec >= 0) fatSectorIds.push(sec);
        }
        difatSec = view.getInt32(offset + perSector * 4, true);
    }

    const fat: number[] = [];
    for (const sec of fatSectorIds) {
        const offset = 512 + sec * sectorSize;
        if (offset + sectorSize > bytes.length) break;
        for (let i = 0; i < sectorSize; i += 4) {
            fat.push(view.getInt32(offset + i, true));
        }
    }

    function readChain(startSector: number, expectedLength?: number): Uint8Array {
        const chunks: Uint8Array[] = [];
        const visited = new Set<number>();
        let sec = startSector;
        while (sec >= 0 && sec < totalSectors && !visited.has(sec) && visited.size <= totalSectors + 1) {
            visited.add(sec);
            const offset = 512 + sec * sectorSize;
            if (offset + sectorSize > bytes.length) break;
            chunks.push(bytes.subarray(offset, offset + sectorSize));
            sec = sec < fat.length ? fat[sec] : -2;
        }
        const raw = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
        let pos = 0;
        for (const c of chunks) {
            raw.set(c, pos);
            pos += c.length;
        }
        return expectedLength !== undefined ? raw.subarray(0, expectedLength) : raw;
    }

    const dirStream = readChain(firstDirSector);
    const dirView = new DataView(dirStream.buffer, dirStream.byteOffset, dirStream.byteLength);
    let rootStart = -2;
    let rootSize = 0;
    let wbStart = -2;
    let wbSize = 0;

    for (let off = 0; off + 128 <= dirStream.length; off += 128) {
        const nameLen = dirView.getUint16(off + 0x40, true);
        const type = dirStream[off + 0x42];
        if (!type || nameLen < 2 || nameLen > 64) continue;
        let name = '';
        for (let j = 0; j < nameLen - 2; j += 2) {
            name += String.fromCharCode(dirView.getUint16(off + j, true));
        }
        const startSector = dirView.getInt32(off + 0x74, true);
        const streamSize = dirView.getUint32(off + 0x78, true);
        if (type === 5) {
            rootStart = startSector;
            rootSize = streamSize;
        } else if (/^(?:workbook|book)$/i.test(name)) {
            wbStart = startSector;
            wbSize = streamSize;
        }
    }

    if (wbStart < 0 || !wbSize) {
        throw new Error('Could not find a Workbook sheet inside this .xls file.');
    }
    if (wbSize >= miniCutoff || firstMiniFatSector < 0) {
        return readChain(wbStart, wbSize);
    }

    const miniContainer = readChain(rootStart, rootSize);
    const miniFatRaw = readChain(firstMiniFatSector);
    const miniFatView = new DataView(miniFatRaw.buffer, miniFatRaw.byteOffset, miniFatRaw.byteLength);
    const miniFat: number[] = [];
    for (let i = 0; i + 4 <= miniFatRaw.length; i += 4) miniFat.push(miniFatView.getInt32(i, true));

    const out = new Uint8Array(wbSize);
    const visited = new Set<number>();
    let sec = wbStart;
    let written = 0;
    while (sec >= 0 && !visited.has(sec) && written < wbSize) {
        visited.add(sec);
        const srcOff = sec * miniSize;
        if (srcOff >= miniContainer.length) break;
        const copyLen = Math.min(miniSize, wbSize - written, miniContainer.length - srcOff);
        out.set(miniContainer.subarray(srcOff, srcOff + copyLen), written);
        written += copyLen;
        sec = sec < miniFat.length ? miniFat[sec] : -2;
    }
    return out;
}

class BiffChunkReader {
    private chunkIdx = 0;
    private offset = 0;

    constructor(private readonly chunks: Uint8Array[], private readonly decoder: TextDecoder) {}

    private ensureChunk() {
        while (this.chunkIdx < this.chunks.length && this.offset >= this.chunks[this.chunkIdx].length) {
            this.chunkIdx++;
            this.offset = 0;
        }
    }

    u8(): number {
        this.ensureChunk();
        if (this.chunkIdx >= this.chunks.length) throw new Error('Unexpected end of BIFF8 string.');
        return this.chunks[this.chunkIdx][this.offset++];
    }

    u16(): number {
        const lo = this.u8();
        const hi = this.u8();
        return lo | (hi << 8);
    }

    u32(): number {
        return (this.u16() | (this.u16() << 16)) >>> 0;
    }

    skip(count: number) {
        let remaining = count;
        while (remaining > 0 && this.chunkIdx < this.chunks.length) {
            this.ensureChunk();
            const avail = this.chunks[this.chunkIdx].length - this.offset;
            const take = Math.min(avail, remaining);
            this.offset += take;
            remaining -= take;
        }
    }

    readBiffString(): string {
        const charCount = this.u16();
        let flags = this.u8();
        let highByte = (flags & 1) !== 0;
        const hasExt = (flags & 4) !== 0;
        const hasRich = (flags & 8) !== 0;
        const richRuns = hasRich ? this.u16() : 0;
        const extSize = hasExt ? this.u32() : 0;

        let result = '';
        let charsLeft = charCount;
        while (charsLeft > 0 && this.chunkIdx < this.chunks.length) {
            if (this.offset >= this.chunks[this.chunkIdx].length) {
                this.chunkIdx++;
                this.offset = 0;
                if (this.chunkIdx >= this.chunks.length) break;
                // BIFF8 CONTINUE record inserts a 1-byte high/low encoding flag when splitting a string across records.
                highByte = (this.chunks[this.chunkIdx][this.offset++] & 1) !== 0;
            }
            const chunk = this.chunks[this.chunkIdx];
            const bytesPerChar = highByte ? 2 : 1;
            const charsAvail = Math.floor((chunk.length - this.offset) / bytesPerChar);
            if (!charsAvail) {
                this.offset = chunk.length;
                continue;
            }
            const take = Math.min(charsLeft, charsAvail);
            const slice = chunk.subarray(this.offset, this.offset + take * bytesPerChar);
            if (highByte) {
                for (let i = 0; i < slice.length; i += 2) {
                    result += String.fromCharCode(slice[i] | (slice[i + 1] << 8));
                }
            } else {
                result += this.decoder.decode(slice);
            }
            this.offset += take * bytesPerChar;
            charsLeft -= take;
        }

        if (richRuns > 0) this.skip(richRuns * 4);
        if (extSize > 0) this.skip(extSize);
        return result;
    }
}

function parseInlineBiffString(data: Uint8Array, decoder: TextDecoder): string {
    if (data.length < 3) return '';
    const charCount = data[0] | (data[1] << 8);
    const highByte = (data[2] & 1) !== 0;
    const raw = data.subarray(3, 3 + charCount * (highByte ? 2 : 1));
    if (!highByte) return decoder.decode(raw);
    let out = '';
    for (let i = 0; i + 1 < raw.length; i += 2) out += String.fromCharCode(raw[i] | (raw[i + 1] << 8));
    return out;
}

function parseBiff8Workbook(bytes: Uint8Array): string[][] {
    const stream = extractOle2WorkbookStream(bytes);
    const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
    let codepage = 'windows-1252';
    const customFormats = new Map<number, string>();
    const xfFormatIds: number[] = [];
    const sst: string[] = [];
    let date1904 = false;

    const isDateXf = (xf: number) => {
        const fmtId = xfFormatIds[xf];
        if (fmtId === undefined) return false;
        if (BUILTIN_DATE_FORMAT_IDS.has(fmtId)) return true;
        const custom = customFormats.get(fmtId);
        return custom ? isDateFormatString(custom) : false;
    };

    const sheets: Map<number, Map<number, string>>[] = [];
    let activeGrid: Map<number, Map<number, string>> | undefined;
    let pendingStringFormula: { row: number; col: number } | undefined;

    const setCell = (row: number, col: number, value: string) => {
        if (!activeGrid || !value) return;
        let rowMap = activeGrid.get(row);
        if (!rowMap) {
            rowMap = new Map();
            activeGrid.set(row, rowMap);
        }
        rowMap.set(col, value);
    };

    let pos = 0;
    while (pos + 4 <= stream.length) {
        const opcode = view.getUint16(pos, true);
        const len = view.getUint16(pos + 2, true);
        pos += 4;
        if (pos + len > stream.length) break;
        const payload = stream.subarray(pos, pos + len);
        pos += len;

        if (opcode === 0x002f) {
            throw new Error('This .xls file is password-protected. Export an unencrypted .xls, .csv, or .pdf instead.');
        }
        if (opcode === 0x0042 && len >= 2) {
            const cp = view.getUint16(pos - len, true);
            if (cp === 65001) codepage = 'utf-8';
            else if (cp === 28591) codepage = 'iso-8859-1';
            continue;
        }
        if (opcode === 0x0022 && len >= 2) {
            date1904 = view.getUint16(pos - len, true) === 1;
            continue;
        }
        if (opcode === 0x041e && len >= 5) {
            const fmtId = view.getUint16(pos - len, true);
            customFormats.set(fmtId, parseInlineBiffString(payload.subarray(2), new TextDecoder(codepage)));
            continue;
        }
        if (opcode === 0x00e0 && len >= 4) {
            xfFormatIds.push(view.getUint16(pos - len + 2, true));
            continue;
        }
        if (opcode === 0x00fc && len >= 8) {
            const sstChunks = [payload];
            while (pos + 4 <= stream.length && view.getUint16(pos, true) === 0x003c) {
                const cLen = view.getUint16(pos + 2, true);
                pos += 4;
                if (pos + cLen > stream.length) break;
                sstChunks.push(stream.subarray(pos, pos + cLen));
                pos += cLen;
            }
            const reader = new BiffChunkReader(sstChunks, new TextDecoder(codepage));
            reader.skip(4);
            const uniqueCount = reader.u32();
            for (let i = 0; i < uniqueCount; i++) {
                sst.push(reader.readBiffString());
            }
            continue;
        }
        if (opcode === 0x0809 && len >= 4) {
            const subType = view.getUint16(pos - len + 2, true);
            if (subType === 0x0010) {
                activeGrid = new Map();
                sheets.push(activeGrid);
            } else if (subType !== 0x0005) {
                activeGrid = undefined;
            }
            pendingStringFormula = undefined;
            continue;
        }
        if (opcode === 0x000a) {
            pendingStringFormula = undefined;
            continue;
        }
        if (!activeGrid) continue;

        const rView = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
        if (opcode === 0x00fd && len >= 10) {
            const r = rView.getUint16(0, true);
            const c = rView.getUint16(2, true);
            const strIdx = rView.getUint32(6, true);
            setCell(r, c, sst[strIdx] ?? '');
        } else if (opcode === 0x0203 && len >= 14) {
            const r = rView.getUint16(0, true);
            const c = rView.getUint16(2, true);
            const xf = rView.getUint16(4, true);
            const num = rView.getFloat64(6, true);
            setCell(r, c, isDateXf(xf) ? excelSerialToIso(num, date1904) : formatExcelNumber(num));
        } else if (opcode === 0x027e && len >= 10) {
            const r = rView.getUint16(0, true);
            const c = rView.getUint16(2, true);
            const xf = rView.getUint16(4, true);
            const num = decodeRk(rView.getUint32(6, true));
            setCell(r, c, isDateXf(xf) ? excelSerialToIso(num, date1904) : formatExcelNumber(num));
        } else if (opcode === 0x00bd && len >= 10) {
            const r = rView.getUint16(0, true);
            const firstCol = rView.getUint16(2, true);
            const count = Math.floor((len - 6) / 6);
            for (let i = 0; i < count; i++) {
                const xf = rView.getUint16(4 + i * 6, true);
                const num = decodeRk(rView.getUint32(6 + i * 6, true));
                setCell(r, firstCol + i, isDateXf(xf) ? excelSerialToIso(num, date1904) : formatExcelNumber(num));
            }
        } else if ((opcode === 0x0204 || opcode === 0x00d6) && len >= 9) {
            const r = rView.getUint16(0, true);
            const c = rView.getUint16(2, true);
            setCell(r, c, parseInlineBiffString(payload.subarray(6), new TextDecoder(codepage)));
        } else if (opcode === 0x0006 && len >= 14) {
            const r = rView.getUint16(0, true);
            const c = rView.getUint16(2, true);
            const xf = rView.getUint16(4, true);
            const marker = payload[12] === 0xff && payload[13] === 0xff;
            if (!marker) {
                const num = rView.getFloat64(6, true);
                setCell(r, c, isDateXf(xf) ? excelSerialToIso(num, date1904) : formatExcelNumber(num));
            } else if (payload[6] === 0) {
                pendingStringFormula = { row: r, col: c };
            }
        } else if (opcode === 0x0207 && pendingStringFormula) {
            setCell(pendingStringFormula.row, pendingStringFormula.col, parseInlineBiffString(payload, new TextDecoder(codepage)));
            pendingStringFormula = undefined;
        }
    }

    return pickBestSheetRecords(sheets.map(gridToRecords));
}

// --- 2. OpenXML (.xlsx) ZIP reader using Web DecompressionStream ---

async function inflateRawZipEntry(compressed: Uint8Array, method: number): Promise<Uint8Array> {
    if (method === 0) return compressed;
    if (method !== 8) throw new Error('Unsupported .xlsx compression method.');
    if (typeof DecompressionStream === 'undefined') {
        throw new Error('This browser cannot decompress .xlsx files directly. Export as .csv or .pdf instead.');
    }
    const stream = new Blob([compressed.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readZipEntries(bytes: Uint8Array): Promise<Map<string, string>> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocdOffset = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset < 0) throw new Error('Invalid .xlsx archive.');
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const files = new Map<string, string>();
    const decoder = new TextDecoder('utf-8');

    let ptr = cdOffset;
    const cdEnd = Math.min(bytes.length, cdOffset + cdSize);
    while (ptr + 46 <= cdEnd && view.getUint32(ptr, true) === 0x02014b50) {
        const method = view.getUint16(ptr + 10, true);
        const compSize = view.getUint32(ptr + 20, true);
        const nameLen = view.getUint16(ptr + 28, true);
        const extraLen = view.getUint16(ptr + 30, true);
        const commentLen = view.getUint16(ptr + 32, true);
        const localHeaderOffset = view.getUint32(ptr + 42, true);
        const entryName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen)).replace(/^\/+/, '');
        ptr += 46 + nameLen + extraLen + commentLen;

        if (!/^(?:content\.xml|xl\/(?:sharedStrings|styles|workbook|worksheets\/sheet\d+)\.xml)$/i.test(entryName)) continue;
        if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;
        const localNameLen = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        if (dataStart + compSize > bytes.length) continue;
        const decompressed = await inflateRawZipEntry(bytes.subarray(dataStart, dataStart + compSize), method);
        files.set(entryName, decoder.decode(decompressed));
    }
    return files;
}

function colLettersToIndex(ref: string): number {
    const match = /^[A-Z]+/i.exec(ref);
    if (!match) return -1;
    let index = 0;
    for (const ch of match[0].toUpperCase()) {
        index = index * 26 + (ch.charCodeAt(0) - 64);
    }
    return index - 1;
}

async function parseXlsxFromEntries(entries: Map<string, string>): Promise<string[][]> {
    const parser = new DOMParser();

    const sharedStrings: string[] = [];
    const sstXml = entries.get('xl/sharedStrings.xml');
    if (sstXml) {
        const doc = parser.parseFromString(sstXml, 'application/xml');
        for (const si of Array.from(doc.getElementsByTagName('si'))) {
            const parts = Array.from(si.getElementsByTagName('t')).map(node => node.textContent ?? '');
            sharedStrings.push(parts.join(''));
        }
    }

    const customFormats = new Map<number, string>();
    const cellXfIds: number[] = [];
    let date1904 = false;
    const wbXml = entries.get('xl/workbook.xml');
    if (wbXml) {
        const wbDoc = parser.parseFromString(wbXml, 'application/xml');
        const props = wbDoc.getElementsByTagName('workbookPr')[0];
        if (props?.getAttribute('date1904') === '1' || props?.getAttribute('date1904') === 'true') {
            date1904 = true;
        }
    }
    const stylesXml = entries.get('xl/styles.xml');
    if (stylesXml) {
        const stylesDoc = parser.parseFromString(stylesXml, 'application/xml');
        for (const numFmt of Array.from(stylesDoc.getElementsByTagName('numFmt'))) {
            const id = Number(numFmt.getAttribute('numFmtId'));
            const code = numFmt.getAttribute('formatCode');
            if (Number.isInteger(id) && code) customFormats.set(id, code);
        }
        const cellXfs = stylesDoc.getElementsByTagName('cellXfs')[0];
        if (cellXfs) {
            for (const xf of Array.from(cellXfs.getElementsByTagName('xf'))) {
                cellXfIds.push(Number(xf.getAttribute('numFmtId') ?? '0'));
            }
        }
    }

    const isDateStyle = (styleAttr: string | null) => {
        if (!styleAttr) return false;
        const fmtId = cellXfIds[Number(styleAttr)];
        if (fmtId === undefined) return false;
        if (BUILTIN_DATE_FORMAT_IDS.has(fmtId)) return true;
        const custom = customFormats.get(fmtId);
        return custom ? isDateFormatString(custom) : false;
    };

    const sheetNames = [...entries.keys()].filter(name => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)).sort();
    const sheets: string[][][] = [];
    for (const sheetName of sheetNames) {
        const doc = parser.parseFromString(entries.get(sheetName)!, 'application/xml');
        const grid = new Map<number, Map<number, string>>();
        const rows = Array.from(doc.getElementsByTagName('row'));
        for (let rIdx = 0; rIdx < rows.length; rIdx++) {
            const rowNode = rows[rIdx];
            const rowNum = Number(rowNode.getAttribute('r') ?? rIdx + 1) - 1;
            const rowMap = new Map<number, string>();
            let nextCol = 0;
            for (const cell of Array.from(rowNode.getElementsByTagName('c'))) {
                const ref = cell.getAttribute('r');
                const colIdx = ref ? colLettersToIndex(ref) : nextCol;
                nextCol = colIdx + 1;
                const cellType = cell.getAttribute('t');
                let value = '';
                if (cellType === 's') {
                    const idx = Number(cell.getElementsByTagName('v')[0]?.textContent ?? '-1');
                    value = sharedStrings[idx] ?? '';
                } else if (cellType === 'inlineStr') {
                    value = Array.from(cell.getElementsByTagName('t')).map(node => node.textContent ?? '').join('');
                } else if (cellType === 'str' || cellType === 'e' || cellType === 'b') {
                    value = cell.getElementsByTagName('v')[0]?.textContent ?? '';
                } else {
                    const raw = cell.getElementsByTagName('v')[0]?.textContent ?? '';
                    if (raw) {
                        const num = Number(raw);
                        if (Number.isFinite(num) && isDateStyle(cell.getAttribute('s'))) {
                            value = excelSerialToIso(num, date1904);
                        } else {
                            value = raw;
                        }
                    }
                }
                if (value) rowMap.set(colIdx, display(value));
            }
            if (rowMap.size) grid.set(rowNum, rowMap);
        }
        sheets.push(gridToRecords(grid));
    }
    return pickBestSheetRecords(sheets);
}

function parseOdsWorkbook(contentXml: string): string[][] {
    const doc = new DOMParser().parseFromString(contentXml, 'application/xml');
    const tables = elementsByLocalName(doc, 'table');
    const sheets: string[][][] = [];

    for (const table of tables) {
        const records: string[][] = [];
        for (const rowNode of elementsByLocalName(table, 'table-row')) {
            const rowRepeat = Math.max(1, Number(rowNode.getAttribute('table:number-rows-repeated') ?? '1') || 1);
            const row: string[] = [];
            for (const cellNode of elementsByLocalName(rowNode, 'table-cell')) {
                const colRepeat = Math.max(1, Number(cellNode.getAttribute('table:number-columns-repeated') ?? '1') || 1);
                const colSpan = Math.max(1, Number(cellNode.getAttribute('table:number-columns-spanned') ?? '1') || 1);
                const valueType = cellNode.getAttribute('office:value-type');
                let value = '';
                if (valueType === 'date') {
                    value = display((cellNode.getAttribute('office:date-value') ?? '').slice(0, 10));
                } else if (valueType === 'float' || valueType === 'currency' || valueType === 'percentage') {
                    const num = Number(cellNode.getAttribute('office:value') ?? '');
                    value = Number.isFinite(num) ? formatExcelNumber(num) : '';
                }
                if (!value) {
                    const paragraphs = elementsByLocalName(cellNode, 'p').map(p => p.textContent ?? '').filter(Boolean);
                    value = display(paragraphs.join(' ') || cellNode.textContent || '');
                }
                if (!value && colRepeat > 64) break;
                const repeat = Math.min(colRepeat, 32);
                for (let r = 0; r < repeat && row.length < 32; r++) {
                    row.push(value);
                    for (let s = 1; s < colSpan && s < 14 && row.length < 32; s++) row.push('');
                }
            }
            if (row.some(Boolean)) {
                const copies = Math.min(rowRepeat, 10);
                for (let r = 0; r < copies; r++) records.push([...row]);
            }
        }
        sheets.push(records);
    }
    return pickBestSheetRecords(sheets);
}

// --- 3. HTML table & SpreadsheetML 2003 XML (.xls) readers ---

function parseHtmlSpreadsheet(text: string): string[][] {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const tables = Array.from(doc.querySelectorAll('table'));
    const leafTables = tables.filter(table => !table.querySelector('table'));
    const candidates = leafTables.length ? leafTables : tables;
    const allRows: string[][] = [];

    for (const table of candidates) {
        const tableRows: string[][] = [];
        for (const tr of Array.from(table.querySelectorAll('tr'))) {
            const cells: string[] = [];
            for (const cell of Array.from(tr.children)) {
                if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue;
                const value = display(cell.textContent ?? '');
                const colspan = Math.max(1, Number(cell.getAttribute('colspan') ?? '1') || 1);
                cells.push(value);
                for (let extra = 1; extra < colspan && extra < 14; extra++) cells.push('');
            }
            if (cells.some(Boolean)) tableRows.push(cells);
        }
        allRows.push(...tableRows);
    }
    return allRows;
}

function elementsByLocalName(root: Document | Element, name: string): Element[] {
    const target = name.toLowerCase();
    return Array.from(root.getElementsByTagName('*')).filter(node => (
        (node.localName || node.tagName.replace(/^[^:]+:/, '')).toLowerCase() === target
    ));
}

function parseXmlSpreadsheet(text: string): string[][] {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const worksheets = elementsByLocalName(doc, 'Worksheet');
    const targets = worksheets.length ? worksheets : doc.documentElement ? [doc.documentElement] : [];
    const sheets: string[][][] = [];

    for (const sheet of targets) {
        const records: string[][] = [];
        for (const rowNode of elementsByLocalName(sheet, 'Row')) {
            const row: string[] = [];
            for (const cellNode of elementsByLocalName(rowNode, 'Cell')) {
                const indexAttr = cellNode.getAttribute('ss:Index') ?? cellNode.getAttribute('Index');
                if (indexAttr) {
                    const targetIdx = Math.max(0, Number(indexAttr) - 1);
                    while (row.length < targetIdx) row.push('');
                }
                const dataNode = elementsByLocalName(cellNode, 'Data')[0];
                const raw = display(dataNode?.textContent ?? cellNode.textContent ?? '');
                row.push(raw);
                const mergeAttr = Number(cellNode.getAttribute('ss:MergeAcross') ?? cellNode.getAttribute('MergeAcross') ?? '0');
                for (let i = 0; i < mergeAttr && i < 14; i++) row.push('');
            }
            if (row.some(Boolean)) records.push(row);
        }
        sheets.push(records);
    }
    return pickBestSheetRecords(sheets);
}

export async function inspectSpreadsheetBytes(
    bytes: ArrayBuffer,
    bankCurrency: CurrencyCode = DEFAULT_CURRENCY,
    savedMappings: SavedBankMapping[] = [],
    formatName = 'XLS',
) {
    const viewBytes = new Uint8Array(bytes);
    if (viewBytes.length >= 5
        && viewBytes[0] === 0x25 && viewBytes[1] === 0x50 && viewBytes[2] === 0x44 && viewBytes[3] === 0x46 && viewBytes[4] === 0x2d) {
        throw new Error(`This file is a PDF. Upload it with the .pdf extension.`);
    }

    if (matchesMagic(viewBytes, OLE2_MAGIC)) {
        const records = parseBiff8Workbook(viewBytes);
        return inspectTabularRecords(records, bankCurrency, savedMappings, formatName);
    }
    if (matchesMagic(viewBytes, ZIP_MAGIC)) {
        const entries = await readZipEntries(viewBytes);
        if (entries.has('content.xml')) {
            const records = parseOdsWorkbook(entries.get('content.xml')!);
            return inspectTabularRecords(records, bankCurrency, savedMappings, 'ODS');
        }
        const records = await parseXlsxFromEntries(entries);
        return inspectTabularRecords(records, bankCurrency, savedMappings, formatName === 'ODS' ? 'XLSX' : formatName);
    }

    const text = decodeTextStatement(bytes, formatName);
    const trimmed = text.trimStart();
    if (/^<\?xml\b|<workbook\b/i.test(trimmed) && /urn:schemas-microsoft-com:office:spreadsheet/i.test(trimmed.slice(0, 4096))) {
        return inspectTabularRecords(parseXmlSpreadsheet(text), bankCurrency, savedMappings, formatName);
    }
    if (/^<(?:!doctype\s+html|html|table|thead|tbody|tr)\b/i.test(trimmed) || /<table[\s>]/i.test(trimmed.slice(0, 4096))) {
        return inspectTabularRecords(parseHtmlSpreadsheet(text), bankCurrency, savedMappings, formatName);
    }
    return inspectCsvRecords(text, bankCurrency, savedMappings);
}

export async function readSpreadsheetStatement(
    file: File,
    bankName: string,
    bankCurrency: CurrencyCode = DEFAULT_CURRENCY,
    savedMappings: SavedBankMapping[] = [],
): Promise<CsvReadResult> {
    const label = /\.xlsx$/i.test(file.name) ? 'XLSX' : /\.ods$/i.test(file.name) ? 'ODS' : 'XLS';
    if (file.size === 0) throw new Error(`This ${label} file is empty.`);
    if (file.size > MAX_SPREADSHEET_BYTES) throw new Error(`Choose an ${label} statement under 10 MiB.`);

    const bytes = await file.arrayBuffer();
    const statementHash = await sha256Hex(bytes);
    const inspected = await inspectSpreadsheetBytes(bytes, bankCurrency, savedMappings, label);
    const pages: StatementPage[] = [{ page: 1, rotation: 0, status: 'read', source: 'native' }];

    let statement = inspected.statement;
    let error = inspected.error;
    if (statement) {
        const problem = automaticImportProblem({ pages, error }, statement, bankName);
        if (problem) {
            error = problem;
            statement = undefined;
        }
    }

    return {
        statementHash,
        pages,
        draft: inspected.draft,
        statement,
        error,
        sourceRowCount: inspected.sourceRowCount,
    };
}
