import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const escape = value => value.replace(/[\\()]/g, '\\$&');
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

function statement(groups, { skipSource = '', currency = 'INR' } = {}) {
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
            const date = row.amountDate.split('-').reverse().join('/');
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

const encrypt = spawnSync(process.env.STATEMENT_QPDF || 'qpdf', [
    '--encrypt', 'Statement-QA-123', 'FixtureOwner-QA-123', '256', '--', basic, resolve(directory, 'statement-synthetic-protected.pdf'),
], { stdio: 'inherit', windowsHide: true });
if (encrypt.error?.code === 'ENOENT') console.warn('qpdf is unavailable. Generated the unprotected fixtures.');
else if (encrypt.error || encrypt.status !== 0) throw encrypt.error ?? new Error('Could not generate the protected fixture.');
