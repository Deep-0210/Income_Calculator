import { expect, test } from 'vitest';
import { looksLikeDate, parseDate } from '../../../src/Service/StatementParsers/GenericStatementDates';
import { statementMetadata } from '../../../src/Service/StatementParsers/StatementText';

test.each([
    'Statement Period: 02/01/2026 - 02/10/2026',
    'Statement Period: 01/12/2026 - 05/12/2026',
    'Statement Period: 13/01/2026 - 02/14/2026',
])('omits the period when the printed dates have ambiguous or conflicting order (%s)', period => {
    const { metadata } = statementMetadata([period]);
    expect(metadata.statementFrom).toBeUndefined();
    expect(metadata.statementTo).toBeUndefined();
});

test.each([
    ['Statement Period: 01/12/2026 - 14/12/2026', '2026-12-01', '2026-12-14'],
    ['Statement Period: 02/01/2026 - 02/14/2026', '2026-02-01', '2026-02-14'],
    ['Statement Period: 2026-02-01 to 2026-02-10', '2026-02-01', '2026-02-10'],
    ['Statement from Jan 14, 2026 – 16 Jan 2026', '2026-01-14', '2026-01-16'],
])('reads an unambiguous period (%s)', (period, statementFrom, statementTo) => {
    expect(statementMetadata([period]).metadata).toMatchObject({ statementFrom, statementTo });
});

test.each([
    ['Saldo: €1.234,56', 'EUR'],
    ['Betrag CHF 1.234,56', 'CHF'],
    ['Montant: €1 234,56', 'EUR'],
    ['Débito: GBP 25,00', 'GBP'],
])('detects currency from a multilingual financial label (%s)', (line, currency) => {
    expect(statementMetadata([line]).metadata.detectedCurrency).toBe(currency);
});

test.each([
    ['15. März 2026', '2026-03-15'],
    ['02. Okt. 2026', '2026-10-02'],
    ['14 févr. 2026', '2026-02-14'],
    ['18 juin 2026', '2026-06-18'],
    ['22 juil. 2026', '2026-07-22'],
    ['05 déc. 2026', '2026-12-05'],
    ['20 ene 2026', '2026-01-20'],
    ['10 ago 2026', '2026-08-10'],
    ['2026年6月15日', '2026-06-15'],
])('parses multilingual European and CJK date strings (%s)', (raw, expected) => {
    expect(looksLikeDate(raw)).toBe(true);
    expect(parseDate(raw, 'day-first')).toBe(expected);
});

test('reads French/German accented statement period strings', () => {
    expect(statementMetadata(['Statement Period: 01. März 2026 - 31. März 2026']).metadata).toMatchObject({
        statementFrom: '2026-03-01',
        statementTo: '2026-03-31',
    });
});
