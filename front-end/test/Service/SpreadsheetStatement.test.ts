import { describe, expect, test } from 'vitest';
import { readSpreadsheetStatement } from '../../src/Service/StatementParsers/SpreadsheetStatement';

function binaryFile(bytes: Uint8Array, name: string, type = 'application/vnd.ms-excel') {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const file = new File([buffer], name, { type });
    if (typeof file.arrayBuffer !== 'function') {
        Object.defineProperty(file, 'arrayBuffer', { value: async () => buffer });
    }
    return file;
}

function textFile(content: string, name: string, type = 'application/vnd.ms-excel') {
    return binaryFile(new TextEncoder().encode(content), name, type);
}

// Builds a minimal valid binary OLE2 + BIFF8 .xls file for deterministic parser verification.
function buildBiff8Xls(records: Array<{ opcode: number; payload: number[] | Uint8Array }>): Uint8Array {
    const streamChunks = records.map(({ opcode, payload }) => {
        const bytes = payload instanceof Uint8Array ? payload : Uint8Array.from(payload);
        const rec = new Uint8Array(4 + bytes.length);
        const v = new DataView(rec.buffer);
        v.setUint16(0, opcode, true);
        v.setUint16(2, bytes.length, true);
        rec.set(bytes, 4);
        return rec;
    });
    const streamLen = streamChunks.reduce((sum, c) => sum + c.length, 0);
    const wbStream = new Uint8Array(streamLen);
    let p = 0;
    for (const c of streamChunks) { wbStream.set(c, p); p += c.length; }

    // Put Workbook stream in normal FAT (>= 4096 bytes padded) so no miniFAT needed.
    const wbSectors = Math.max(8, Math.ceil(wbStream.length / 512));
    const dirSector = wbSectors;
    const fatSector = wbSectors + 1;
    const totalSectors = fatSector + 1;
    const img = new Uint8Array(512 + totalSectors * 512);
    const hdr = new DataView(img.buffer, 0, 512);

    img.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    hdr.setUint16(0x18, 0x003e, true);
    hdr.setUint16(0x1a, 0x0003, true);
    hdr.setUint16(0x1c, 0xfffe, true);
    hdr.setUint16(0x1e, 9, true);
    hdr.setUint16(0x20, 6, true);
    hdr.setInt32(0x2c, 1, true); // 1 FAT sector
    hdr.setInt32(0x30, dirSector, true);
    hdr.setUint32(0x38, 4096, true);
    hdr.setInt32(0x3c, -2, true);
    hdr.setInt32(0x44, -2, true);
    hdr.setInt32(0x4c, fatSector, true);
    for (let i = 1; i < 109; i++) hdr.setInt32(0x4c + i * 4, -1, true);

    img.set(wbStream, 512);

    // Directory entries: Root (index 0) + Workbook (index 1)
    const dirOff = 512 + dirSector * 512;
    const dirView = new DataView(img.buffer, dirOff, 512);
    const writeDirName = (entryOff: number, name: string) => {
        for (let i = 0; i < name.length; i++) dirView.setUint16(entryOff + i * 2, name.charCodeAt(i), true);
        dirView.setUint16(entryOff + 0x40, (name.length + 1) * 2, true);
    };
    writeDirName(0, 'Root Entry');
    img[dirOff + 0x42] = 5;
    dirView.setInt32(0x44, -1, true);
    dirView.setInt32(0x48, -1, true);
    dirView.setInt32(0x4c, 1, true);
    dirView.setInt32(0x74, -2, true);

    writeDirName(128, 'Workbook');
    img[dirOff + 128 + 0x42] = 2;
    dirView.setInt32(128 + 0x44, -1, true);
    dirView.setInt32(128 + 0x48, -1, true);
    dirView.setInt32(128 + 0x4c, -1, true);
    dirView.setInt32(128 + 0x74, 0, true);
    dirView.setUint32(128 + 0x78, wbStream.length, true);

    // FAT table
    const fatOff = 512 + fatSector * 512;
    const fatView = new DataView(img.buffer, fatOff, 512);
    for (let i = 0; i < wbSectors - 1; i++) fatView.setInt32(i * 4, i + 1, true);
    fatView.setInt32((wbSectors - 1) * 4, -2, true);
    fatView.setInt32(dirSector * 4, -2, true);
    fatView.setInt32(fatSector * 4, -3, true); // FATSECT marker

    return img;
}

function u16Bytes(v: number) { return [v & 0xff, (v >> 8) & 0xff]; }
function u32Bytes(v: number) { return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]; }
function f64Bytes(v: number) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); return [...b]; }
function inlineStringRecord(row: number, col: number, text: string) {
    const raw = new TextEncoder().encode(text);
    return { opcode: 0x0204, payload: [...u16Bytes(row), ...u16Bytes(col), 0, 0, ...u16Bytes(raw.length), 0, ...raw] };
}
function numberRecord(row: number, col: number, xf: number, value: number) {
    return { opcode: 0x0203, payload: [...u16Bytes(row), ...u16Bytes(col), ...u16Bytes(xf), ...f64Bytes(value)] };
}

// Builds an uncompressed (STORE method=0) OOXML .xlsx zip archive cleanly for tests.
function buildStoredXlsx(files: Record<string, string>): Uint8Array {
    const encoder = new TextEncoder();
    const locals: Uint8Array[] = [];
    const centrals: Uint8Array[] = [];
    let offset = 0;

    for (const [name, content] of Object.entries(files)) {
        const nameBytes = encoder.encode(name);
        const data = encoder.encode(content);
        const local = new Uint8Array(30 + nameBytes.length + data.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(8, 0, true); // stored
        lv.setUint32(18, data.length, true);
        lv.setUint32(22, data.length, true);
        lv.setUint16(26, nameBytes.length, true);
        local.set(nameBytes, 30);
        local.set(data, 30 + nameBytes.length);

        const central = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint32(20, data.length, true);
        cv.setUint32(24, data.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint32(42, offset, true);
        central.set(nameBytes, 46);

        locals.push(local);
        centrals.push(central);
        offset += local.length;
    }

    const cdSize = centrals.reduce((sum, c) => sum + c.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, Object.keys(files).length, true);
    ev.setUint16(10, Object.keys(files).length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    const out = new Uint8Array(offset + cdSize + eocd.length);
    let pos = 0;
    for (const c of locals) { out.set(c, pos); pos += c.length; }
    for (const c of centrals) { out.set(c, pos); pos += c.length; }
    out.set(eocd, pos);
    return out;
}

describe('SpreadsheetStatement (.xls and .xlsx exports)', () => {
    test('parses HTML-table .xls exports commonly downloaded from banks', async () => {
        const html = `
            <html><body>
            <table>
                <tr><td colspan="2">Account No: XXXX 4821</td><td>Currency: INR</td></tr>
            </table>
            <table>
                <thead>
                    <tr><th>Date</th><th>Narration</th><th>Withdrawal Amt.</th><th>Deposit Amt.</th><th>Closing Balance</th></tr>
                </thead>
                <tbody>
                    <tr><td>01/09/2026</td><td>Salary credit</td><td></td><td>68,500.00</td><td>92,880.65</td></tr>
                    <tr><td>15/09/2026</td><td>Rent transfer</td><td>18,500.00</td><td></td><td>74,380.65</td></tr>
                </tbody>
            </table>
            </body></html>
        `;

        const result = await readSpreadsheetStatement(textFile(html, 'statement.xls'), 'HDFC Bank', 'INR');
        expect(result.error).toBeUndefined();
        expect(result.statement?.maskedAccountHint).toBe('4821');
        expect(result.statement?.reconciled).toBe(true);
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: '2026-09-01', description: 'Salary credit', reference: undefined, amount: 68500, amountType: 'Credit' },
            { sourceRowId: 'p1-r2', amountDate: '2026-09-15', description: 'Rent transfer', reference: undefined, amount: 18500, amountType: 'Debit' },
        ]);
    });

    test('parses SpreadsheetML 2003 XML .xls exports with sparse ss:Index cells', async () => {
        const xml = `<?xml version="1.0"?>
        <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
            <Worksheet ss:Name="Statement">
                <Table>
                    <Row>
                        <Cell><Data ss:Type="String">Date</Data></Cell>
                        <Cell><Data ss:Type="String">Description</Data></Cell>
                        <Cell><Data ss:Type="String">Debit</Data></Cell>
                        <Cell><Data ss:Type="String">Credit</Data></Cell>
                        <Cell><Data ss:Type="String">Balance</Data></Cell>
                    </Row>
                    <Row>
                        <Cell><Data ss:Type="DateTime">2026-05-15T00:00:00.000</Data></Cell>
                        <Cell><Data ss:Type="String">Consulting Invoice</Data></Cell>
                        <Cell ss:Index="4"><Data ss:Type="Number">1500</Data></Cell>
                        <Cell><Data ss:Type="Number">2500</Data></Cell>
                    </Row>
                    <Row>
                        <Cell><Data ss:Type="DateTime">2026-05-16T00:00:00.000</Data></Cell>
                        <Cell><Data ss:Type="String">Wire Fee</Data></Cell>
                        <Cell><Data ss:Type="Number">25</Data></Cell>
                        <Cell ss:Index="5"><Data ss:Type="Number">2475</Data></Cell>
                    </Row>
                </Table>
            </Worksheet>
        </Workbook>`;

        const result = await readSpreadsheetStatement(textFile(xml, 'bank.xls'), 'US Checking', 'USD');
        expect(result.error).toBeUndefined();
        expect(result.statement?.reconciled).toBe(true);
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: '2026-05-15', description: 'Consulting Invoice', reference: undefined, amount: 1500, amountType: 'Credit' },
            { sourceRowId: 'p1-r2', amountDate: '2026-05-16', description: 'Wire Fee', reference: undefined, amount: 25, amountType: 'Debit' },
        ]);
    });

    test('parses true binary OLE2 BIFF8 .xls workbooks with Excel serial dates and RK/float amounts', async () => {
        // Serial 46200 = 2026-06-27 (verified UTC 1899-12-30 + 46200 days)
        const expectedDate = new Date(Date.UTC(1899, 11, 30) + 46200 * 86_400_000).toISOString().slice(0, 10);
        const expectedNext = new Date(Date.UTC(1899, 11, 30) + 46201 * 86_400_000).toISOString().slice(0, 10);

        const xlsBytes = buildBiff8Xls([
            { opcode: 0x0809, payload: [...u16Bytes(0x0600), ...u16Bytes(0x0005)] }, // Globals BOF
            { opcode: 0x00e0, payload: [0, 0, ...u16Bytes(0), ...Array(16).fill(0)] }, // XF 0: plain
            { opcode: 0x00e0, payload: [0, 0, ...u16Bytes(14), ...Array(16).fill(0)] }, // XF 1: date fmt 14
            { opcode: 0x000a, payload: [] }, // EOF Globals
            { opcode: 0x0809, payload: [...u16Bytes(0x0600), ...u16Bytes(0x0010)] }, // Worksheet BOF
            inlineStringRecord(0, 0, 'Date'),
            inlineStringRecord(0, 1, 'Description'),
            inlineStringRecord(0, 2, 'Debit'),
            inlineStringRecord(0, 3, 'Credit'),
            inlineStringRecord(0, 4, 'Balance'),
            numberRecord(1, 0, 1, 46200),
            inlineStringRecord(1, 1, 'Payroll Transfer'),
            numberRecord(1, 3, 0, 2500),
            numberRecord(1, 4, 0, 3500),
            numberRecord(2, 0, 1, 46201),
            inlineStringRecord(2, 1, 'Utility Bill'),
            // RK int*100 for 125.50? Let's use NUMBER cleanly and RK for integer 125 -> (125 << 2) | 2 = 502
            { opcode: 0x027e, payload: [...u16Bytes(2), ...u16Bytes(2), ...u16Bytes(0), ...u32Bytes((125 << 2) | 2)] },
            numberRecord(2, 4, 0, 3375),
            { opcode: 0x000a, payload: [] },
        ]);

        const result = await readSpreadsheetStatement(binaryFile(xlsBytes, 'biff8.xls'), 'Savings', 'INR');
        expect(result.error).toBeUndefined();
        expect(result.statement?.reconciled).toBe(true);
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: expectedDate, description: 'Payroll Transfer', reference: undefined, amount: 2500, amountType: 'Credit' },
            { sourceRowId: 'p1-r2', amountDate: expectedNext, description: 'Utility Bill', reference: undefined, amount: 125, amountType: 'Debit' },
        ]);

        const encryptedXls = buildBiff8Xls([
            { opcode: 0x0809, payload: [...u16Bytes(0x0600), ...u16Bytes(0x0005)] },
            { opcode: 0x002f, payload: [1, 0, 1, 0] }, // FILEPASS
        ]);
        await expect(readSpreadsheetStatement(binaryFile(encryptedXls, 'locked.xls'), 'Savings', 'INR')).rejects.toThrow(/password-protected/i);
    });

    test('parses OOXML .xlsx workbooks via ZIP and XML extraction', async () => {
        const expectedDate = new Date(Date.UTC(1899, 11, 30) + 46205 * 86_400_000).toISOString().slice(0, 10);
        const xlsxBytes = buildStoredXlsx({
            'xl/workbook.xml': '<workbook><sheets><sheet name="Sheet1" sheetId="1"/></sheets></workbook>',
            'xl/sharedStrings.xml': '<sst><si><t>Date</t></si><si><t>Description</t></si><si><t>Amount</t></si><si><t>Client Deposit</t></si></sst>',
            'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
            'xl/worksheets/sheet1.xml': `<worksheet><sheetData>
                <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
                <row r="2"><c r="A2" s="1"><v>46205</v></c><c r="B2" t="s"><v>3</v></c><c r="C2"><v>950.25</v></c></row>
                <row r="3"><c r="A3" s="1"><v>46205</v></c><c r="B3" t="inlineStr"><is><t>Cloud Hosting</t></is></c><c r="C3"><v>-45.25</v></c></row>
            </sheetData></worksheet>`,
        });

        const result = await readSpreadsheetStatement(
            binaryFile(xlsxBytes, 'export.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
            'Wise USD',
            'USD',
        );
        expect(result.error).toBeUndefined();
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: expectedDate, description: 'Client Deposit', reference: undefined, amount: 950.25, amountType: 'Credit' },
            { sourceRowId: 'p1-r2', amountDate: expectedDate, description: 'Cloud Hosting', reference: undefined, amount: 45.25, amountType: 'Debit' },
        ]);
    });

    test('parses TSV text exports saved with a .xls extension and blocks PDFs masqueraded as .xls', async () => {
        const tsvInXls = [
            'Date\tDescription\tDebit\tCredit\tBalance',
            '2026-07-01\tSalary\t\t5000.00\t15000.00',
            '2026-07-02\tGroceries\t350.00\t\t14650.00',
        ].join('\n');
        const res = await readSpreadsheetStatement(textFile(tsvInXls, 'fake.xls'), 'Bank', 'INR');
        expect(res.error).toBeUndefined();
        expect(res.statement?.reconciled).toBe(true);
        expect(res.statement?.rows).toHaveLength(2);

        const pdfBytes = textFile('%PDF-1.7', 'renamed.xls');
        await expect(readSpreadsheetStatement(pdfBytes, 'Bank', 'INR')).rejects.toThrow(/This file is a PDF/);
    });

    test('parses OpenDocument Spreadsheet (.ods) workbooks via ZIP content.xml extraction', async () => {
        const odsBytes = buildStoredXlsx({
            'content.xml': `<?xml version="1.0" encoding="UTF-8"?>
            <office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
                xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
                xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
                <office:body><office:spreadsheet><table:table table:name="Statement">
                    <table:table-row>
                        <table:table-cell office:value-type="string"><text:p>Date</text:p></table:table-cell>
                        <table:table-cell office:value-type="string"><text:p>Description</text:p></table:table-cell>
                        <table:table-cell office:value-type="string"><text:p>Debit</text:p></table:table-cell>
                        <table:table-cell office:value-type="string"><text:p>Credit</text:p></table:table-cell>
                        <table:table-cell office:value-type="string"><text:p>Balance</text:p></table:table-cell>
                    </table:table-row>
                    <table:table-row>
                        <table:table-cell office:value-type="date" office:date-value="2026-08-10"><text:p>10/08/2026</text:p></table:table-cell>
                        <table:table-cell office:value-type="string"><text:p>Retainer Fee</text:p></table:table-cell>
                        <table:table-cell/>
                        <table:table-cell office:value-type="currency" office:value="2000"><text:p>2,000.00</text:p></table:table-cell>
                        <table:table-cell office:value-type="currency" office:value="5000"><text:p>5,000.00</text:p></table:table-cell>
                    </table:table-row>
                </table:table></office:spreadsheet></office:body>
            </office:document-content>`,
        });

        const result = await readSpreadsheetStatement(
            binaryFile(odsBytes, 'calc.ods', 'application/vnd.oasis.opendocument.spreadsheet'),
            'EU Account',
            'EUR',
        );
        expect(result.error).toBeUndefined();
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: '2026-08-10', description: 'Retainer Fee', reference: undefined, amount: 2000, amountType: 'Credit' },
        ]);
    });
});
