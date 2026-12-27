import { describe, expect, test } from 'vitest';
import { adaptDescriptionDirection, extractCounterpartyKey, suggestDescription } from '../../../src/Service/StatementParsers/DescriptionSuggestion';

describe('suggestDescription', () => {
    test('expands truncated LAST FIRST UPI names using VPA handle for Credit and Debit', () => {
        const credit = suggestDescription({
            description: 'UPIAB/718428569066/CR/PATEL AB /HDFC/abhishek.ap291',
            amountType: 'Credit',
        });
        expect(credit).toEqual({
            suggested: 'Received from Abhishek Patel',
            counterparty: 'Abhishek Patel',
            rail: 'UPI',
        });

        const debit = suggestDescription({
            description: 'UPIAB/718428569066/CR/PATEL AB /HDFC/abhishek.ap291',
            amountType: 'Debit',
        });
        expect(debit).toEqual({
            suggested: 'Paid to Abhishek Patel',
            counterparty: 'Abhishek Patel',
            rail: 'UPI',
        });
    });

    test('expands date-of-birth and trailing-bank-suffix UPI handles with or without remarks', () => {
        expect(suggestDescription({
            description: 'UPIAB/615647927697/CR/PATEL MU /UBIN/mukesh010669-1',
            amountType: 'Credit',
        })).toEqual({
            suggested: 'Received from Mukesh Patel',
            counterparty: 'Mukesh Patel',
            rail: 'UPI',
        });

        expect(suggestDescription({
            description: 'UPIAB/615647927697/CR/PATEL MU /UBIN/mukesh010669-1/Rent',
            amountType: 'Credit',
        })).toEqual({
            suggested: 'Received from Mukesh Patel — Rent',
            counterparty: 'Mukesh Patel',
            rail: 'UPI',
        });
    });

    test('handles standard UPI P2P/P2M remarks, hyphenated UPI, and strips phone-number VPAs', () => {
        expect(suggestDescription({
            description: 'UPI/P2M/412345678901/ZOMATO MEDIA PVT LTD/zomato@hdfcbank/Dinner order',
            amountType: 'Debit',
        })).toEqual({
            suggested: 'Paid to Zomato Media PVT LTD — Dinner Order',
            counterparty: 'Zomato Media PVT LTD',
            rail: 'UPI',
        });

        expect(suggestDescription({
            description: 'UPIAR/987654321012/CR/RAHUL SHARMA/SBIN/rahul@okaxis/Sent from Paytm',
            amountType: 'Credit',
        })).toEqual({
            suggested: 'Received from Rahul Sharma',
            counterparty: 'Rahul Sharma',
            rail: 'UPI',
        });

        expect(suggestDescription({
            description: 'UPI-SWIGGY-swiggy@okicici-ICIC0001234-412345678901-Lunch',
            amountType: 'Debit',
        })).toEqual({
            suggested: 'Paid to Swiggy — Lunch',
            counterparty: 'Swiggy',
            rail: 'UPI',
        });

        // Phone-number VPA without a counterparty name must never leak the phone number
        expect(suggestDescription({
            description: 'UPI/DR/412345678901/9876543210@ybl/NA',
            amountType: 'Debit',
        })).toBeUndefined();

        // Ambiguous or numeric VPA handle keeps safe formatting without inventing a name
        expect(suggestDescription({
            description: 'UPI/DR/412345678901/PATEL AB/HDFC/9876543210',
            amountType: 'Debit',
        })).toEqual({
            suggested: 'Paid to Patel Ab',
            counterparty: 'Patel Ab',
            rail: 'UPI',
        });
    });

    test('parses NEFT, RTGS, and IMPS narrations while removing IFSC and UTR noise', () => {
        expect(suggestDescription({
            description: 'NEFT/CR/HDFC0001234/ACME CONSULTING LLC/INV 2026',
            amountType: 'Credit',
        })).toEqual({
            suggested: 'Received from Acme Consulting LLC — Inv 2026',
            counterparty: 'Acme Consulting LLC',
            rail: 'NEFT',
        });

        expect(suggestDescription({
            description: 'IMPS/P2A/412345678901/PRIYA VERMA/ICIC/Office Rent',
            amountType: 'Debit',
        })).toEqual({
            suggested: 'Paid to Priya Verma — Office Rent',
            counterparty: 'Priya Verma',
            rail: 'IMPS',
        });

        expect(suggestDescription({
            description: 'RTGS/ICIC0000011/GLOBAL EXPORTS LTD/HDFCR52026123456789/Settlement',
            amountType: 'Credit',
        })).toEqual({
            suggested: 'Received from Global Exports LTD — Settlement',
            counterparty: 'Global Exports LTD',
            rail: 'RTGS',
        });
    });

    test('parses ACH, SEPA, and card narrations without card numbers or mandates', () => {
        expect(suggestDescription({
            description: 'ACH DIRECT DEPOSIT - ACME PAYROLL',
            amountType: 'Credit',
        })).toEqual({
            suggested: 'Received from Acme Payroll',
            counterparty: 'Acme Payroll',
            rail: 'ACH',
        });

        expect(suggestDescription({
            description: 'SEPA DIRECT DEBIT / HETZNER ONLINE GMBH / MANDATE MNDT-998811 / CLOUD HOSTING',
            amountType: 'Debit',
        })).toEqual({
            suggested: 'Paid to Hetzner Online GMBH — Cloud Hosting',
            counterparty: 'Hetzner Online GMBH',
            rail: 'SEPA',
        });

        expect(suggestDescription({
            description: 'SEPA CREDIT TRANSFER / MULLER GMBH / REF:12345678 / IBAN DE89370400440532013000 / INVOICE 88',
            amountType: 'Credit',
        })).toEqual({
            suggested: 'Received from Muller GMBH — Invoice 88',
            counterparty: 'Muller GMBH',
            rail: 'SEPA',
        });

        expect(suggestDescription({
            description: 'CARD PAYMENT / AMAZON RETAIL / **** 4321',
            amountType: 'Debit',
        })).toEqual({
            suggested: 'Paid to Amazon Retail',
            counterparty: 'Amazon Retail',
            rail: 'Card',
        });

        expect(suggestDescription({
            description: 'POS/4111XXXXXXXX1234/STARBUCKS COFFEE/MUMBAI',
            amountType: 'Debit',
        })).toEqual({
            suggested: 'Paid to Starbucks Coffee — Mumbai',
            counterparty: 'Starbucks Coffee',
            rail: 'Card',
        });
    });

    test('returns undefined for already clean descriptions and enforces length and redaction bounds', () => {
        expect(suggestDescription({ description: 'Fuel purchase', amountType: 'Debit' })).toBeUndefined();
        expect(suggestDescription({ description: 'Consulting fee', amountType: 'Credit' })).toBeUndefined();
        expect(suggestDescription({ description: 'Refund', amountType: 'Credit' })).toBeUndefined();

        const longMerchant = 'UPI/CR/412345678901/' + 'ACME ENTERPRISE '.repeat(40) + '/SBIN/acme@sbi';
        const result = suggestDescription({ description: longMerchant, amountType: 'Credit' }, text => text.replace(/Acme/g, 'Redacted'));
        expect(result).toBeDefined();
        expect(result!.suggested.length).toBeLessThanOrEqual(500);
        expect(result!.suggested).toContain('Redacted');
    });

    test('groups recurring counterparties including phone-number VPAs and adapts direction prefixes', () => {
        const firstKey = extractCounterpartyKey({
            description: 'UPIAR/652227896467/DR/Deep Muk /HDFC/9726500573@yes',
        });
        const secondKey = extractCounterpartyKey({
            description: 'UPIAB/652206924018/CR/Deep Muk /HDFC/9726500573@yes',
        });
        const thirdKey = extractCounterpartyKey({
            description: 'UPIAB/652229926379/CR/THAKAR A /ICIC/8890597347@yes',
        });
        expect(firstKey).toBeDefined();
        expect(firstKey).toBe(secondKey);
        expect(firstKey).not.toBe(thirdKey);
        expect(extractCounterpartyKey({ description: 'Fuel purchase' })).toBeUndefined();

        expect(adaptDescriptionDirection('Paid to Deep Mukesh', 'Credit')).toBe('Received from Deep Mukesh');
        expect(adaptDescriptionDirection('Received from Deep Mukesh', 'Debit')).toBe('Paid to Deep Mukesh');
        expect(adaptDescriptionDirection('Office Rent', 'Debit')).toBe('Office Rent');
    });
});
