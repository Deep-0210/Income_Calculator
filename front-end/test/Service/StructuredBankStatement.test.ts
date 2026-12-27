import { describe, expect, test } from 'vitest';
import { readStructuredBankStatement } from '../../src/Service/StatementParsers/StructuredBankStatement';

function structFile(content: string, name: string, type = 'text/plain') {
    const buffer = new TextEncoder().encode(content).buffer;
    const file = new File([buffer], name, { type });
    if (typeof file.arrayBuffer !== 'function') {
        Object.defineProperty(file, 'arrayBuffer', { value: async () => buffer });
    }
    return file;
}

describe('StructuredBankStatement (OFX, QFX, QIF, MT940)', () => {
    test('parses OFX v1 SGML exports and checks currency & account redaction', async () => {
        const ofx = `OFXHEADER:100
DATA:OFXSGML
<OFX>
<BANKMSGSRSV1>
<STMTTRNRS>
<STMTRS>
<CURDEF>USD
<BANKACCTFROM><ACCTID>998877667890</ACCTID></BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260601120000
<TRNAMT>2500.00
<FITID>FIT001
<NAME>Employer Payroll
<MEMO>June Salary
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260602
<TRNAMT>-14.50
<FITID>FIT002
<NAME>Blue Bottle Coffee
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>5485.50</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>`;

        const ok = await readStructuredBankStatement(structFile(ofx, 'chase.qfx', 'application/x-ofx'), 'Chase', 'USD');
        expect(ok.error).toBeUndefined();
        expect(ok.statement?.maskedAccountHint).toBe('7890');
        expect(ok.statement?.rows).toEqual([
            {
                sourceRowId: 'p1-r1',
                amountDate: '2026-06-01',
                description: 'Employer Payroll — June Salary',
                reference: 'FIT001',
                amount: 2500,
                amountType: 'Credit',
            },
            {
                sourceRowId: 'p1-r2',
                amountDate: '2026-06-02',
                description: 'Blue Bottle Coffee',
                reference: 'FIT002',
                amount: 14.5,
                amountType: 'Debit',
            },
        ]);

        const wrongCurrency = await readStructuredBankStatement(structFile(ofx, 'chase.ofx'), 'HDFC', 'INR');
        expect(wrongCurrency.statement).toBeUndefined();
        expect(wrongCurrency.error).toMatch(/Only INR bank statements/);
    });

    test('parses QIF exports accurately', async () => {
        const qif = [
            '!Type:Bank',
            'D15/06/2026',
            'T1500.00',
            'PClient Invoice 42',
            'NWIRE42',
            '^',
            'D16/06/2026',
            'T-45.50',
            'PCorner Grocery',
            'MFood supplies',
            '^',
        ].join('\n');

        const result = await readStructuredBankStatement(structFile(qif, 'bank.qif'), 'Checking', 'GBP');
        expect(result.error).toBeUndefined();
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: '2026-06-15', description: 'Client Invoice 42', reference: 'WIRE42', amount: 1500, amountType: 'Credit' },
            { sourceRowId: 'p1-r2', amountDate: '2026-06-16', description: 'Corner Grocery — Food supplies', reference: undefined, amount: 45.5, amountType: 'Debit' },
        ]);
    });

    test('parses SWIFT MT940 statements with IBAN, SEPA ?20 subfields, RC/RD reversals, and opening/closing balance check', async () => {
        const mt940 = [
            ':20:STMT2026',
            ':25:DE89370400440532013000',
            ':60F:C260601EUR1000,00',
            ':61:2606020602C2500,00NTRFREF001//BANK01',
            ':86:?00SEPA?20Consulting Payout?21Invoice 88',
            ':61:2606030603D100,50NTRFNONREF',
            ':86:?20Cloud Server',
            ':61:2606040604RD50,00NTRFREV1',
            ':86:Fee Reversal',
            ':62F:C260604EUR3449,50',
            '-',
        ].join('\r\n');

        const result = await readStructuredBankStatement(structFile(mt940, 'deutsche.mt940'), 'Deutsche Bank', 'EUR');
        expect(result.error).toBeUndefined();
        expect(result.statement?.maskedAccountHint).toBe('3000');
        expect(result.statement?.reconciled).toBe(true);
        expect(result.statement?.openingBalancePaise).toBe(100000);
        expect(result.statement?.closingBalancePaise).toBe(344950);
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: '2026-06-02', description: 'Consulting Payout Invoice 88', reference: 'BANK01', amount: 2500, amountType: 'Credit' },
            { sourceRowId: 'p1-r2', amountDate: '2026-06-03', description: 'Cloud Server', reference: undefined, amount: 100.5, amountType: 'Debit' },
            { sourceRowId: 'p1-r3', amountDate: '2026-06-04', description: 'Fee Reversal', reference: 'REV1', amount: 50, amountType: 'Credit' },
        ]);
    });
});
