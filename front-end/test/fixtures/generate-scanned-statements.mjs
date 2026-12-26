import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = resolve(process.argv[2] || fileURLToPath(new URL('./', import.meta.url)));
mkdirSync(directory, { recursive: true });

const width = 612;
const height = 792;
const scale = 3;
const columns = [42, 125, 295, 372, 451, 521];
const rows = [
    ['01/12/2026', 'Customer payment', '', '2,500.00', '12,500.00'],
    ['02/12/2026', 'Fuel purchase', '450.50', '', '12,049.50'],
    ['02/12/2026', 'Fuel purchase', '450.50', '', '11,599.00'],
    ['03/12/2026', 'Consulting fee', '', '1,200.00', '12,799.00'],
    ['04/12/2026', 'Bank charges', '99.00', '', '12,700.00'],
    ['05/12/2026', 'Refund', '', '300.00', '13,000.00'],
];
const text = (x, y, value) => ({ x, y, value });
const line = (y, parts) => parts.map((part, index) => text(columns[index], y, part)).filter(item => item.value);

function pageText(page, transactions) {
    return [
        text(42, 751, 'HDFC Synthetic Account Statement'),
        text(42, 730, 'Currency: INR'),
        ...(page === 1 ? [text(42, 707, 'Opening balance: 10,000.00')] : []),
        ...line(664, ['Date', 'Narration', 'Reference', 'Withdrawal', 'Deposit', 'Running balance']),
        ...transactions.flatMap(([date, description, debit, credit, balance], i) => (
            line(634 - i * 25, [date, description, '', debit, credit, balance])
        )),
        ...(page === 3 ? [
            text(42, 545, 'Total deposits: 4,000.00'),
            text(42, 524, 'Total withdrawals: 1,000.00'),
            text(42, 503, 'Closing balance: 13,000.00'),
        ] : []),
        text(42, 35, `Page ${page} of 3`),
    ];
}

// Windows System.Drawing renders synthetic fixture text into a single JPEG per scanned page.
function rasterize(items) {
    const script = `
        $ErrorActionPreference = 'Stop'
        Add-Type -AssemblyName System.Drawing
        $items = [Console]::In.ReadToEnd() | ConvertFrom-Json
        $bitmap = [System.Drawing.Bitmap]::new(${width * scale}, ${height * scale})
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $font = [System.Drawing.Font]::new('Arial', ${11 * scale}, [System.Drawing.GraphicsUnit]::Pixel)
        $graphics.Clear([System.Drawing.Color]::White)
        $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        foreach ($item in $items) {
            $graphics.DrawString($item.value, $font, [System.Drawing.Brushes]::Black,
                [single]($item.x * ${scale} - 5), [single]((${height} - $item.y - 11) * ${scale}))
        }
        $stream = [System.IO.MemoryStream]::new()
        $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Jpeg)
        [Console]::Out.Write([Convert]::ToBase64String($stream.ToArray()))
        $stream.Dispose()
        $font.Dispose()
        $graphics.Dispose()
        $bitmap.Dispose()
    `;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
        input: JSON.stringify(items), encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) throw result.error ?? new Error(result.stderr || 'Could not create the synthetic scan.');
    return Buffer.from(result.stdout.trim(), 'base64');
}

function pdf(pages) {
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>', '',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    const add = value => objects.push(value);
    const stream = (metadata, data) => Buffer.concat([
        Buffer.from(`<< ${metadata} /Length ${data.length} >>\nstream\n`),
        data, Buffer.from('\nendstream'),
    ]);
    const pageIds = [];
    for (const { image, native = [], rotation = 0, hidden = false } of pages) {
        const pageId = add('');
        pageIds.push(pageId);
        const imageId = image && add(stream(`/Type /XObject /Subtype /Image /Width ${width * scale} /Height ${height * scale} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, image));
        const textCommands = native.map(({ x, y, value }) =>
            `BT /F1 11 Tf ${hidden ? '3 Tr ' : ''}1 0 0 1 ${x} ${y} Tm (${value}) Tj ET\n`,
        ).join('');
        const pageContents = Buffer.from((image ? `q ${width} 0 0 ${height} 0 0 cm /Scan Do Q\n` : '') + textCommands);
        const contentsId = add(stream('', pageContents));
        const resources = `/Font << /F1 3 0 R >> ${image ? `/XObject << /Scan ${imageId} 0 R >>` : ''}`;
        objects[pageId - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Rotate ${rotation} /Resources << ${resources} >> /Contents ${contentsId} 0 R >>`;
    }
    objects[1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] >>`;
    const parts = [Buffer.from('%PDF-1.7\n')];
    const offsets = [0];
    let length = parts[0].length;
    for (const [index, object] of objects.entries()) {
        offsets.push(length);
        const part = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from('\nendobj\n')]);
        parts.push(part);
        length += part.length;
    }
    const xref = offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    parts.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${xref}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
    return Buffer.concat(parts);
}

const first = pageText(1, rows.slice(0, 2));
const second = pageText(2, rows.slice(2, 5));
const third = pageText(3, rows.slice(5));
const firstImage = rasterize(first);
const secondImage = rasterize(second);
const thirdImage = rasterize(third);
const firstNative = { native: first };
const thirdHybrid = {
    image: thirdImage, hidden: true,
    native: [third[0], ...line(634, ['05/12/2026', 'Refund', '', '', '300.00', '13,000.00'])],
};

const variants = {
    'statement-scan-mixed.pdf': [firstNative, { image: secondImage }, thirdHybrid],
    'statement-scan-rotated.pdf': [firstNative, { image: secondImage, rotation: 270 }, thirdHybrid],
    'statement-scan-unreadable.pdf': [firstNative, { image: rasterize([text(42, 700, 'Illegible page')]) }, thirdHybrid],
};
let balance = 10_000;
const amount = number => number.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
variants['statement-scan-100.pdf'] = Array.from({ length: 4 }, (_, page) => ({
    image: rasterize([
        text(42, 751, 'HDFC Synthetic Account Statement'), text(42, 730, 'Currency: INR'),
        ...(page === 0 ? [text(42, 707, 'Opening balance: 10,000.00')] : []),
        ...line(680, ['Date', 'Narration', 'Reference', 'Withdrawal', 'Deposit', 'Running balance']),
        ...Array.from({ length: 25 }, (_, index) => {
            const ordinal = page * 25 + index + 1;
            const credit = ordinal % 2 === 1;
            balance += credit ? 100 : -20;
            return line(655 - index * 22, [
                `0${page + 1}/12/2026`, `Fixture transaction ${ordinal}`, '', credit ? '' : '20.00', credit ? '100.00' : '', amount(balance),
            ]);
        }).flat(),
        ...(page === 3 ? [
            text(42, 89, 'Total deposits: 5,000.00'),
            text(42, 68, 'Total withdrawals: 1,000.00'),
            text(42, 47, 'Closing balance: 14,000.00'),
        ] : []),
        text(42, 25, `Page ${page + 1} of 4`),
    ]),
}));
for (const [filename, pages] of Object.entries(variants)) writeFileSync(resolve(directory, filename), pdf(pages));

const allScanned = resolve(directory, 'statement-scan.pdf');
writeFileSync(allScanned, pdf([{ image: firstImage }, { image: secondImage }, { image: thirdImage }]));
const encrypt = spawnSync(process.env.STATEMENT_QPDF || 'qpdf', [
    '--encrypt', 'Statement-QA-123', 'FixtureOwner-QA-123', '256', '--', allScanned,
    resolve(directory, 'statement-scan-protected.pdf'),
], { stdio: 'inherit', windowsHide: true });
if (encrypt.error?.code === 'ENOENT') console.warn('qpdf is unavailable. Generated the unprotected scan fixtures.');
else if (encrypt.error || encrypt.status !== 0) throw encrypt.error ?? new Error('Could not generate the protected scan fixture.');
