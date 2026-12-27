import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const directory = resolve(process.argv[2] || fileURLToPath(new URL('./', import.meta.url)));
mkdirSync(directory, { recursive: true });

const expected = [
    { sourceRowId: 'p1-r1', amountDate: '2026-12-01', description: 'Customer payment Invoice 1042', reference: 'SYN-001', amountType: 'Credit', amount: 2500 },
    { sourceRowId: 'p1-r2', amountDate: '2026-12-02', description: 'Fuel purchase', amountType: 'Debit', amount: 450.50 },
    { sourceRowId: 'p1-r3', amountDate: '2026-12-02', description: 'Fuel purchase', amountType: 'Debit', amount: 450.50 },
    { sourceRowId: 'p2-r1', amountDate: '2026-12-03', description: 'Consulting fee', reference: 'SYN-004', amountType: 'Credit', amount: 1200 },
    { sourceRowId: 'p2-r2', amountDate: '2026-12-04', description: 'Bank charges', reference: 'SYN-005', amountType: 'Debit', amount: 99 },
    { sourceRowId: 'p2-r3', amountDate: '2026-12-05', description: 'Refund', reference: 'SYN-006', amountType: 'Credit', amount: 300 },
];

const columns = [42, 112, 282, 370, 448, 523];
const money = amount => (amount / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const escape = value => value.replace(/[\\()]/g, '\\$&').replace(/£/g, '\\243');
const text = (x, y, value) => value ? `BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm (${escape(value)}) Tj ET\n` : '';

function generatePdf(pages) {
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ];
    for (const [index, content] of pages.entries()) {
        objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`);
        objects.push(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`);
    }
    let pdf = '%PDF-1.7\n';
    const offsets = [0];
    for (const [index, content] of objects.entries()) {
        offsets.push(Buffer.byteLength(pdf));
        pdf += `${index + 1} 0 obj\n${content}\nendobj\n`;
    }
    const start = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
    pdf += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
    return pdf;
}

function statement(groups, { skipSource = '', currency = 'INR', spacedDatesPage = 0 } = {}) {
    let running = 1_000_000;
    let credits = 0;
    let debits = 0;
    return generatePdf(groups.map((rows, page) => {
        let pdf = text(42, 750, 'HDFC synthetic statement');
        if (page === 0) {
            pdf += text(42, 728, 'Account ending 1234');
            pdf += text(42, 710, 'Statement period: 01/12/2026 - 05/12/2026');
            if (currency) pdf += text(42, 692, `Currency: ${currency}`);
            pdf += text(42, 674, 'Opening balance: 10,000.00');
        }
        pdf += ['Date', 'Narration', 'Reference', 'Withdrawal', 'Deposit', 'Running balance'].map((value, index) => text(columns[index], 646, value)).join('');
        let y = 624;
        for (const row of rows) {
            const credit = row.amountType === 'Credit' ? Math.round(row.amount * 100) : 0;
            const debit = row.amountType === 'Debit' ? Math.round(row.amount * 100) : 0;
            credits += credit;
            debits += debit;
            running += credit - debit;
            if (row.sourceRowId === skipSource) continue;
            const date = row.amountDate.split('-').reverse().join(page + 1 === spacedDatesPage ? '/ ' : '/');
            const narration = row.reference === 'SYN-001' ? 'Customer payment' : row.description;
            pdf += [date, narration, row.reference, debit ? money(debit) : '', credit ? money(credit) : '', money(running)]
                .map((value, index) => text(columns[index], y, value)).join('');
            y -= 18;
            if (row.reference === 'SYN-001') { pdf += text(columns[1], y, 'Invoice 1042'); y -= 18; }
        }
        if (page === groups.length - 1) {
            pdf += text(42, y - 12, `Total deposits: ${money(credits)}`);
            pdf += text(42, y - 30, `Total withdrawals: ${money(debits)}`);
            pdf += text(42, y - 48, `Closing balance: ${money(running)}`);
        }
        return pdf + text(42, 34, `Page ${page + 1} of ${groups.length}`);
    }));
}

const golden = [expected.slice(0, 3), expected.slice(3)];
const large = Array.from({ length: 4 }, (_, page) => Array.from({ length: 25 }, (_unused, index) => ({
    amountDate: `2026-12-0${page + 1}`, description: `Fixture transaction ${page * 25 + index + 1}`,
    amountType: (page * 25 + index) % 2 ? 'Debit' : 'Credit',
    amount: (page * 25 + index) % 2 ? 20 : 100,
})));

const basic = resolve(directory, 'statement-synthetic.pdf');
writeFileSync(basic, statement(golden));
writeFileSync(resolve(directory, 'statement-100-rows.pdf'), statement(large));
writeFileSync(resolve(directory, 'statement-missing-debit.pdf'), statement(golden, { skipSource: 'p1-r2' }));
writeFileSync(resolve(directory, 'statement-currency-unknown.pdf'), statement(golden, { currency: '' }));
writeFileSync(resolve(directory, 'statement-currency-usd.pdf'), statement(golden, { currency: 'USD' }));
writeFileSync(resolve(directory, 'statement-manual-recovery.pdf'), statement([
    expected.slice(0, 3), expected.slice(3, 4), expected.slice(4),
], { spacedDatesPage: 2 }));
writeFileSync(resolve(directory, 'statement-synthetic.expected.json'), JSON.stringify(expected, null, 2) + '\n');

const savingsHeaders = () => text(42, 640, 'Date') + text(96, 648, 'Transaction') + text(116, 632, 'Id')
    + text(229, 640, 'Remarks') + text(361, 648, 'Debit') + text(350, 632, 'Amount (INR)')
    + text(439, 648, 'Credit') + text(429, 632, 'Amount (INR)') + text(509, 640, 'Balance (INR)');
const savingsRow = (y, date, reference, remarks, debit, credit, balance) => text(29, y, date) + text(99, y, reference)
    + remarks.map((part, line) => text(179, y + (remarks.length - 1) * 5 - line * 10, part)).join('')
    + text(351, y, debit) + text(428, y, credit) + text(508, y, balance);
const savingsAccount = '999999900001234';
writeFileSync(resolve(directory, 'statement-savings-multiline.pdf'), generatePdf([
    text(407, 750, 'Savings Account') + text(28, 728, 'Account Number') + text(170, 728, savingsAccount)
    + text(28, 710, 'Currency') + text(170, 710, 'INR')
    + text(28, 692, 'Statement Period') + text(170, 692, '01-12-2026 to 04-12-2026') + savingsHeaders()
    + savingsRow(604, '01-12-2026', 'QA-101', ['Customer transfer', 'Account ' + savingsAccount, 'Invoice 8'], '', '1250.00(Cr)', '9250.00(Cr)')
    + savingsRow(565, '02-12-2026', 'QA-102', ['Supply purchase'], '70.50(Dr)', '', '9179.50(Cr)')
    + text(530, 30, 'Page 1 of 2'),
    savingsHeaders()
    + savingsRow(604, '03-12-2026', 'QA-103', ['Service', 'fee'], '2.00(Dr)', '', '9177.50(Cr)')
    + savingsRow(565, '04-12-2026', 'QA-104', ['Refund'], '', '50.00(Cr)', '9227.50(Cr)')
    + text(530, 30, 'Page 2 of 2'),
]));

const genericColumns = [42, 140, 310, 405, 500];
const genericLine = (y, parts) => parts.map((part, index) => text(genericColumns[index], y, part)).join('');
writeFileSync(resolve(directory, 'statement-generic-columns.pdf'), generatePdf([
    text(42, 745, 'Synthetic bank statement') + text(42, 725, 'Currency: INR')
    + genericLine(665, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total'])
    + genericLine(640, ['02/03/2026', 'Customer receipt', '', '800.00', '1,800.00'])
    + genericLine(620, ['02/04/2026', 'Account fee', '40.00', '', '1,760.00'])
    + text(520, 30, 'Page 1 of 1'),
]));

const markedColumns = [42, 116, 259, 326, 391, 462, 527, 571];
const markedLine = (y, values) => values.map((value, index) => text(markedColumns[index], y, value)).join('');
writeFileSync(resolve(directory, 'statement-marked-table.pdf'), generatePdf([
    text(42, 746, 'Synthetic account statement') + text(42, 727, 'Currency: INR')
    + markedLine(614, ['Booked', 'Activity details', 'Outgoing', 'Incoming', 'Ledger', 'Date', 'Details', 'Debit'])
    + markedLine(588, ['01/02/2026', 'Product receipt', '', '1200.50', '3200.50', '01/02/2026', 'Paper', '19.00'])
    + markedLine(564, ['02/02/2026', 'Office expense', '75.50', '', '3125.00', '02/02/2026', 'Pencils', '6.00']),
    text(42, 746, 'Synthetic account statement / continued')
    + markedLine(588, ['03/02/2026', 'Second receipt', '', '150.00', '3275.00', '03/02/2026', 'Stamps', '14.00'])
    + markedLine(564, ['04/02/2026', 'Delivery expense', '25.00', '', '3250.00', '04/02/2026', 'Folders', '9.00']),
]));

const encrypt = spawnSync(process.env.STATEMENT_QPDF || 'qpdf', [
    '--encrypt', 'Statement-QA-123', 'FixtureOwner-QA-123', '256', '--', basic, resolve(directory, 'statement-synthetic-protected.pdf'),
], { stdio: 'inherit', windowsHide: true });
if (encrypt.error?.code === 'ENOENT') console.warn('qpdf is unavailable. Generated the unprotected fixtures.');
else if (encrypt.error || encrypt.status !== 0) throw encrypt.error ?? new Error('Could not generate the protected fixture.');

// Additional synthetic regional and multi-currency bank-layout fixtures for coverage matrix.
const drcrCols = [36, 118, 200, 355, 435, 490];
const drcrLine = (y, parts) => parts.map((part, idx) => text(drcrCols[idx], y, part)).join('');
writeFileSync(resolve(directory, 'statement-regional-drcr-inr.pdf'), generatePdf([
    text(36, 748, 'Synthetic Regional Bank Statement') + text(36, 728, 'Currency: INR')
    + drcrLine(680, ['Posting Date', 'Value Date', 'Particulars', 'Amount', 'Dr/Cr', 'Balance'])
    + drcrLine(656, ['01-Dec-2026', '01-Dec-2026', 'Opening settle credit', '2,500.00', 'CR', '12,500.00'])
    + drcrLine(636, ['02-Dec-2026', '02-Dec-2026', 'Utility debit', '450.50', 'DR', '12,049.50'])
    + drcrLine(616, ['03-Dec-2026', '03-Dec-2026', 'Merchant refund', '200.00', 'CR', '12,249.50'])
    + text(36, 30, 'Page 1 of 1'),
]));

const signedUsdCols = [36, 128, 360, 480];
const signedUsdLine = (y, parts) => parts.map((part, idx) => text(signedUsdCols[idx], y, part)).join('');
writeFileSync(resolve(directory, 'statement-signed-usd.pdf'), generatePdf([
    text(36, 748, 'Synthetic US Checking Statement') + text(36, 728, 'Currency: USD')
    + signedUsdLine(680, ['Date', 'Memo', 'Signed Amount', 'Balance'])
    + signedUsdLine(656, ['02/14/2026', 'Wire deposit', '+1,234.56', '$2,234.56'])
    + signedUsdLine(636, ['02/15/2026', 'Card charge', '(45.50)', '$2,189.06'])
    + signedUsdLine(616, ['02/16/2026', 'Service rebate', '10.94 Cr', '$2,200.00'])
    + text(36, 30, 'Page 1 of 1'),
]));

const eurCols = [36, 125, 310, 405, 495];
const eurLine = (y, parts) => parts.map((part, idx) => text(eurCols[idx], y, part)).join('');
writeFileSync(resolve(directory, 'statement-european-eur.pdf'), generatePdf([
    text(36, 748, 'Synthetic Eurozone Account Statement') + text(36, 728, 'Currency: EUR')
    + eurLine(680, ['Date', 'Description', 'Debit', 'Credit', 'Balance'])
    + eurLine(656, ['14.02.2026', 'Invoice payout', '', '1.234,56', '2.234,56'])
    + eurLine(636, ['15.02.2026', 'Transfer fee', '34,56', '', '2.200,00'])
    + text(36, 30, 'Page 1 of 1'),
]));

const jpyCols = [36, 130, 320, 415, 500];
const jpyLine = (y, parts) => parts.map((part, idx) => text(jpyCols[idx], y, part)).join('');
writeFileSync(resolve(directory, 'statement-zero-decimal-jpy.pdf'), generatePdf([
    text(36, 748, 'Synthetic Tokyo Bank Statement') + text(36, 728, 'Currency: JPY')
    + jpyLine(680, ['Date', 'Description', 'Withdrawal', 'Deposit', 'Balance'])
    + jpyLine(656, ['2026/02/10', 'Salary credit', '', '12,500', '22,500'])
    + jpyLine(636, ['2026/02/11', 'Transit card', '1,500', '', '21,000'])
    + text(36, 30, 'Page 1 of 1'),
]));

const kwdCols = [36, 125, 315, 410, 495];
const kwdLine = (y, parts) => parts.map((part, idx) => text(kwdCols[idx], y, part)).join('');
writeFileSync(resolve(directory, 'statement-kwd-3decimals.pdf'), generatePdf([
    text(36, 748, 'Synthetic Gulf Bank Statement') + text(36, 728, 'Currency: KWD')
    + kwdLine(680, ['Date', 'Description', 'Debit', 'Credit', 'Balance'])
    + kwdLine(656, ['2026-02-10', 'Retainer fee', '', '1,250.375', '2,250.375'])
    + kwdLine(636, ['2026-02-11', 'Clearing charge', '0.125', '', '2,250.250'])
    + text(36, 30, 'Page 1 of 1'),
]));

const revCols = [36, 125, 310, 405, 495];
const revLine = (y, parts) => parts.map((part, idx) => text(revCols[idx], y, part)).join('');
writeFileSync(resolve(directory, 'statement-reversed-order.pdf'), generatePdf([
    text(36, 748, 'Synthetic Reverse-Order Statement') + text(36, 728, 'Currency: INR')
    + revLine(680, ['Posting Date', 'Particulars', 'Debit', 'Credit', 'Balance'])
    + revLine(656, ['24/12/2026', 'Latest credit', '', '500.00', '1,450.00'])
    + revLine(636, ['23/12/2026', 'Mid debit', '150.00', '', '950.00'])
    + text(36, 30, 'Page 1 of 2'),
    text(36, 748, 'Synthetic Reverse-Order Statement (cont.)') + text(36, 728, 'Currency: INR')
    + revLine(680, ['Posting Date', 'Particulars', 'Debit', 'Credit', 'Balance'])
    + revLine(656, ['22/12/2026', 'Earlier credit', '', '100.00', '1,100.00'])
    + text(36, 30, 'Page 2 of 2'),
]));

const gbpCols = [36, 125, 310, 405, 495];
const gbpLine = (y, parts) => parts.map((part, idx) => text(gbpCols[idx], y, part)).join('');
writeFileSync(resolve(directory, 'statement-gbp-moneyinout.pdf'), generatePdf([
    text(36, 748, 'Synthetic UK Account Statement') + text(36, 728, 'Currency: GBP')
    + gbpLine(680, ['Paid On', 'Payment Details', 'Money Out', 'Money In', 'Available Balance'])
    + gbpLine(656, ['18/02/2026', 'Client settlement', '', '£1,200.50', '£2,200.50'])
    + gbpLine(636, ['19/02/2026', 'Card purchase', '£45.25', '', '£2,155.25'])
    + text(36, 30, 'Page 1 of 1'),
]));

function generateWatermarkedStatementPdf() {
    const bgBytes = deflateSync(Buffer.alloc(600 * 800, 255));
    const wmBytes = deflateSync(Buffer.alloc(320 * 320, 250));
    const bannerBytes = deflateSync(Buffer.alloc(1000 * 200, 252));
    const imgObj = (w, h, compressed) => Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`),
        compressed,
        Buffer.from('\nendstream'),
    ]);

    const objects = [
        Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
        Buffer.from(''), // Pages placeholder
        Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
        imgObj(600, 800, bgBytes),
        imgObj(320, 320, wmBytes),
        imgObj(1000, 200, bannerBytes),
    ];

    const headerBand = (baseY) => (
        text(96, baseY + 15, 'Transaction') + text(361, baseY + 15, 'Debit') + text(439, baseY + 15, 'Credit')
        + text(42, baseY + 7.5, 'Date') + text(229, baseY + 7.5, 'Remarks') + text(509, baseY + 7.5, 'Balance(') + text(553, baseY + 7.5, ')')
        + text(118, baseY, 'Id') + text(349, baseY, 'Amount(') + text(393, baseY, ')') + text(429, baseY, 'Amount(') + text(473, baseY, ')')
    );
    const txRow = (y, date, ref, remark, debit, credit, balance) => (
        text(29, y, date)
        + text(99, y, ref)
        + text(179, y, remark)
        + (debit ? text(351, y, debit) : '')
        + (credit ? text(428, y, credit) : '')
        + text(507, y, balance)
    );

    const pageContents = [
        'q 595 0 0 842 0 0 cm /Bg Do Q\nq 419 0 0 419 88 211 cm /Wm Do Q\n'
            + text(34, 780, 'Synthetic Watermarked Savings Statement') + text(34, 760, 'Currency: INR')
            + text(34, 534, 'Statement Date') + text(157, 534, '14-12-2026 12:56')
            + text(34, 507, 'Statement Period') + text(157, 507, '01-06-2026 to 14-12-2026')
            + headerBand(447.6)
            + txRow(427, '01-06-2026', 'QA1001', 'Opening payout', '', '10000.00(Cr)', '14654.31(Cr)')
            + txRow(404, '02-06-2026', 'QA1002', 'Vendor payment', '2000.00(Dr)', '', '12654.31(Cr)')
            + text(549, 26, 'Page 1 of 3'),
        'q 595 0 0 842 0 0 cm /Bg Do Q\nq 419 0 0 419 88 211 cm /Wm Do Q\n'
            + headerBand(725)
            + txRow(705, '03-06-2026', 'QA1003', 'Client retainer', '', '5000.00(Cr)', '17654.31(Cr)')
            + txRow(682, '04-06-2026', 'QA1004', 'Utility bill', '500.00(Dr)', '', '17154.31(Cr)')
            + text(549, 26, 'Page 2 of 3'),
        'q 595 0 0 842 0 0 cm /Bg Do Q\nq 419 0 0 419 88 211 cm /Wm Do Q\nq 540 0 0 110 28 30 cm /Banner Do Q\n'
            + headerBand(725)
            + txRow(705, '05-06-2026', 'QA1005', 'Invoice settlement', '', '3000.00(Cr)', '20154.31(Cr)')
            + txRow(682, '06-06-2026', 'QA1006', 'Quarterly SMS fee', '10.62(Dr)', '', '20143.69(Cr)')
            + text(549, 26, 'Page 3 of 3'),
    ];

    const pageIds = [];
    for (const content of pageContents) {
        const contentId = objects.length + 1;
        objects.push(Buffer.from(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`));
        const pageId = objects.length + 1;
        pageIds.push(pageId);
        objects.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> /XObject << /Bg 4 0 R /Wm 5 0 R /Banner 6 0 R >> >> /Contents ${contentId} 0 R >>`));
    }
    objects[1] = Buffer.from(`<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] >>`);

    const chunks = [Buffer.from('%PDF-1.7\n')];
    const offsets = [0];
    let pos = chunks[0].length;
    for (const [idx, obj] of objects.entries()) {
        offsets.push(pos);
        const entry = Buffer.concat([Buffer.from(`${idx + 1} 0 obj\n`), obj, Buffer.from('\nendobj\n')]);
        chunks.push(entry);
        pos += entry.length;
    }
    const xref = offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
    chunks.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${xref}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
    return Buffer.concat(chunks);
}

writeFileSync(resolve(directory, 'statement-watermarked-multiline.pdf'), generateWatermarkedStatementPdf());

const cadLine = (y, cells, offset = 0) => cells.map((value, index) => text([42, 170, 365, 500][index] + offset, y, value)).join('');
writeFileSync(resolve(directory, 'statement-signed-cad-same-day.pdf'), generatePdf([
    text(42, 745, 'Account currency: CAD')
    + text(42, 725, 'Opening balance: CA$ 1,000.00')
    + cadLine(690, ['Date (MM/DD/YYYY)', 'Description', 'Amount ($)', 'Balance ($)'])
    + cadLine(667, ['03/04/2026', 'Card payment', '(CA$ 125.50)', '$2,124.50'])
    + cadLine(645, ['03/04/2026', 'Invoice payment', '$+1,250.00', '$2,250.00'])
    + cadLine(625, ['', 'Invoice 47'])
    + text(42, 590, 'Closing balance: $2,124.50')
    + text(42, 570, 'Total debits: CA$ 125.50')
    + text(42, 550, 'Total credits: CA$ 1,250.00'),
]));

const unlabeledLine = (y, cells) => cells.map((value, index) => text([42, 140, 310, 405, 500][index], y, value)).join('');
writeFileSync(resolve(directory, 'statement-unfamiliar-columns.pdf'), generatePdf([
    text(42, 745, 'Currency: INR')
    + unlabeledLine(700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total'])
    + unlabeledLine(675, ['2026-04-15', 'Opening payout', '', '150.00', '1,150.00'])
    + unlabeledLine(650, ['2026-04-16', 'Account fee', '10.00', '', '1,140.00'])
    + unlabeledLine(625, ['2026-04-17', 'Another payout', '', '25.00', '1,165.00']),
]));
