import {
    ParsedStatement,
    SavedBankMapping,
    StatementPage,
    StatementRow,
} from '../../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY, fromMinorUnits } from '../../Utils/currency';
import { automaticImportProblem, reconcileReviewedRows } from '../StatementReview';
import { CsvReadResult, decodeTextStatement, inspectTabularRecords, sha256Hex } from './CsvStatement';
import { currencyMismatchMessage } from './GenericStatement';
import { dateOrderEvidence, looksLikeDate, parseDate } from './GenericStatementDates';
import { display, money, statementMetadata } from './StatementText';

const MAX_STRUCTURED_BYTES = 10 * 1024 * 1024;
const DEBIT_OFX_TYPES = new Set(['DEBIT', 'ATM', 'POS', 'FEE', 'SRVCHG', 'CHECK', 'PAYMENT', 'CASH', 'XFER']);

function redactFromHint(accountHint: string | undefined) {
    const digits = accountHint?.replace(/\D/g, '') ?? '';
    if (digits.length <= 4) return { redact: (text: string) => text, masked: digits || undefined };
    const pattern = new RegExp(digits.split('').join('[\\s-]*'), 'g');
    const masked = digits.slice(-4);
    return {
        redact: (text: string) => text.replace(pattern, `•••• ${masked}`),
        masked,
    };
}

function ofxDateToIso(raw: string): string {
    const digits = /^(\d{4})(\d{2})(\d{2})/.exec(raw.trim());
    if (!digits) return parseDate(raw, 'as-written');
    const iso = `${digits[1]}-${digits[2]}-${digits[3]}`;
    const parsed = new Date(`${iso}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : '';
}

function readOfxTag(block: string, tag: string): string {
    const xmlMatch = new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i').exec(block);
    if (xmlMatch) return display(xmlMatch[1]);
    const sgmlMatch = new RegExp(`<${tag}>([^\r\n<]*)`, 'i').exec(block);
    return sgmlMatch ? display(sgmlMatch[1]) : '';
}

function parseOfxStatement(
    text: string,
    targetCurrency: CurrencyCode,
): { statement?: Omit<ParsedStatement, 'statementHash'>; redact: (t: string) => string; error?: string } {
    const detectedCur = readOfxTag(text, 'CURDEF').toUpperCase();
    if (detectedCur && detectedCur !== targetCurrency) {
        return {
            redact: t => t,
            error: currencyMismatchMessage(detectedCur, targetCurrency),
        };
    }

    const accountRaw = readOfxTag(text, 'ACCTID');
    const { redact, masked } = redactFromHint(accountRaw);

    const trnMatches = text.match(/<STMTTRN>[\s\S]*?(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTRS>|$))/gi) ?? [];
    if (!trnMatches.length) {
        return { redact, error: 'No <STMTTRN> transactions were found in this OFX/QFX file.' };
    }

    const rows: StatementRow[] = [];
    for (let i = 0; i < trnMatches.length; i++) {
        const block = trnMatches[i];
        const posted = ofxDateToIso(readOfxTag(block, 'DTPOSTED') || readOfxTag(block, 'DTUSER'));
        const rawAmt = readOfxTag(block, 'TRNAMT');
        const trnType = readOfxTag(block, 'TRNTYPE').toUpperCase();
        const name = readOfxTag(block, 'NAME');
        const memo = readOfxTag(block, 'MEMO');
        const fitId = readOfxTag(block, 'CHECKNUM') || readOfxTag(block, 'FITID');
        const rawMinor = money(rawAmt, 'balance', targetCurrency);
        if (!posted || !rawMinor) continue;

        let amountType: StatementRow['amountType'];
        if (rawMinor < 0) amountType = 'Debit';
        else if (/^\s*\+/.test(rawAmt)) amountType = 'Credit';
        else amountType = DEBIT_OFX_TYPES.has(trnType) ? 'Debit' : 'Credit';

        const desc = redact(display([name, memo && memo !== name ? memo : ''].filter(Boolean).join(' — ')));
        rows.push({
            sourceRowId: `p1-r${i + 1}`,
            amountDate: posted,
            description: desc || trnType || 'Transaction',
            reference: redact(fitId) || undefined,
            amount: fromMinorUnits(Math.abs(rawMinor), targetCurrency),
            amountType,
        });
    }

    if (!rows.length) {
        return { redact, error: 'No valid transactions could be parsed from this OFX/QFX file.' };
    }

    const balMatch = /<LEDGERBAL>[\s\S]*?<BALAMT>([^\r\n<]*)/i.exec(text)
        ?? /<AVAILBAL>[\s\S]*?<BALAMT>([^\r\n<]*)/i.exec(text);
    const closingBalancePaise = balMatch ? money(display(balMatch[1]), 'balance', targetCurrency) : undefined;
    const dates = rows.map(r => r.amountDate).sort();
    const statement = reconcileReviewedRows({
        currency: targetCurrency,
        detectedCurrency: detectedCur || null,
        maskedAccountHint: masked,
        closingBalancePaise,
        parserId: 'generic-text-statement',
        parserVersion: '1',
        reconciled: false,
        rows,
        issues: [],
        evidence: Object.fromEntries(rows.map((row, idx) => [
            row.sourceRowId,
            idx === rows.length - 1 && closingBalancePaise !== undefined ? { runningPaise: closingBalancePaise } : {},
        ])),
        statementFrom: dates[0],
        statementTo: dates.at(-1),
    }, rows, []);

    return { statement, redact };
}

function parseQifToTabular(text: string): string[][] {
    const lines = text.split(/\r\n|\n|\r/);
    const rows: string[][] = [['Date', 'Description', 'Reference', 'Amount']];
    let current: { date: string; amount: string; payee: string; memo: string; ref: string } = {
        date: '', amount: '', payee: '', memo: '', ref: '',
    };

    const flush = () => {
        if (current.date || current.amount || current.payee || current.memo) {
            const desc = display([current.payee, current.memo && current.memo !== current.payee ? current.memo : ''].filter(Boolean).join(' — '));
            rows.push([current.date, desc, current.ref, current.amount]);
        }
        current = { date: '', amount: '', payee: '', memo: '', ref: '' };
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('!')) continue;
        if (line === '^') {
            flush();
            continue;
        }
        const tag = line[0].toUpperCase();
        const value = display(line.slice(1));
        if (tag === 'D') current.date = value.replace(/'/g, '/');
        else if (tag === 'T' || (tag === 'U' && !current.amount)) current.amount = value;
        else if (tag === 'P') current.payee = value;
        else if (tag === 'M') current.memo = value;
        else if (tag === 'N') current.ref = value;
    }
    flush();
    return rows.length > 1 ? rows : [];
}

function parseSwiftDate(yymmdd: string): string {
    const m = /^(\d{2})(\d{2})(\d{2})$/.exec(yymmdd.trim());
    if (!m) return '';
    const iso = `20${m[1]}-${m[2]}-${m[3]}`;
    const parsed = new Date(`${iso}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : '';
}

function parseMt940BalanceTag(value: string, targetCurrency: CurrencyCode): { minor?: number; currency?: string } {
    const m = /^([CD])(\d{6})([A-Z]{3})([\d.,]+)/.exec(display(value).replace(/\s+/g, ''));
    if (!m) return {};
    const [, dir, _date, cur, num] = m;
    if (cur !== targetCurrency) return { currency: cur };
    const normalizedAmt = num.replace(/,$/, '');
    const absMinor = money(normalizedAmt, 'balance', targetCurrency);
    if (absMinor === undefined) return { currency: cur };
    return { currency: cur, minor: dir === 'D' ? -Math.abs(absMinor) : Math.abs(absMinor) };
}

function cleanMt940Narration(raw: string): string {
    const compact = display(raw);
    if (!/\?\d{2}/.test(compact)) return compact;
    const subfields = Array.from(compact.matchAll(/\?(\d{2})([^?]*)/g))
        .filter(([, code]) => Number(code) >= 20 && Number(code) <= 33)
        .map(([, , val]) => display(val))
        .filter(Boolean);
    return subfields.length ? display(subfields.join(' ')) : display(compact.replace(/\?\d{2}/g, ' '));
}

function parseMt940Statement(
    text: string,
    targetCurrency: CurrencyCode,
): { statement?: Omit<ParsedStatement, 'statementHash'>; redact: (t: string) => string; error?: string } {
    const fields: Array<{ tag: string; value: string }> = [];
    for (const rawLine of text.split(/\r\n|\n|\r/)) {
        const line = rawLine.trimEnd();
        const tagMatch = /^:(\d{2}[A-Z]?):(.*)$/.exec(line);
        if (tagMatch) {
            fields.push({ tag: tagMatch[1].toUpperCase(), value: tagMatch[2] });
        } else if (fields.length && !/^-+$/.test(line.trim()) && !/^\{/.test(line.trim())) {
            fields[fields.length - 1].value += ` ${line.trim()}`;
        }
    }

    let accountRaw = '';
    let detectedCurrency: string | undefined;
    let openingBalancePaise: number | undefined;
    let closingBalancePaise: number | undefined;
    const rawTransactions: Array<{ line61: string; narrative: string }> = [];

    for (const field of fields) {
        if (field.tag === '25') {
            accountRaw = display(field.value);
        } else if (field.tag === '60F' || field.tag === '60M') {
            const parsed = parseMt940BalanceTag(field.value, targetCurrency);
            if (parsed.currency && parsed.currency !== targetCurrency) {
                return { redact: t => t, error: currencyMismatchMessage(parsed.currency, targetCurrency) };
            }
            detectedCurrency ??= parsed.currency;
            if (field.tag === '60F' || openingBalancePaise === undefined) openingBalancePaise = parsed.minor;
        } else if (field.tag === '62F' || field.tag === '62M') {
            const parsed = parseMt940BalanceTag(field.value, targetCurrency);
            if (parsed.currency && parsed.currency !== targetCurrency) {
                return { redact: t => t, error: currencyMismatchMessage(parsed.currency, targetCurrency) };
            }
            detectedCurrency ??= parsed.currency;
            if (field.tag === '62F') closingBalancePaise = parsed.minor;
        } else if (field.tag === '61') {
            rawTransactions.push({ line61: field.value, narrative: '' });
        } else if (field.tag === '86' && rawTransactions.length) {
            const current = rawTransactions[rawTransactions.length - 1];
            current.narrative = current.narrative ? `${current.narrative} ${field.value}` : field.value;
        }
    }

    if (!rawTransactions.length) {
        return { redact: t => t, error: 'No :61: transactions were found in this MT940 file.' };
    }

    const { redact, masked } = redactFromHint(accountRaw);
    const meta = statementMetadata(fields.map(f => `${f.tag}: ${f.value}`));
    const hint = masked ?? meta.metadata.maskedAccountHint;
    const redactFn = (s: string) => meta.redact(redact(s));

    const rows: StatementRow[] = [];
    for (let i = 0; i < rawTransactions.length; i++) {
        const entry = rawTransactions[i];
        const m = /^(\d{6})(?:\d{4})?(RC|RD|C|D)[A-Z]?([\d.,]+)(?:[A-Z]{4})?([^\r\n/]*)(?:\/\/([^\r\n]*))?/i.exec(display(entry.line61));
        if (!m) continue;
        const [, valDate, dirCode, rawAmt, customerRef, bankRef] = m;
        const amountDate = parseSwiftDate(valDate);
        const absMinor = money(rawAmt.replace(/,$/, ''), 'balance', targetCurrency);
        if (!amountDate || !absMinor) continue;
        const upperDir = dirCode.toUpperCase();
        // RC = reversal of credit (money out -> Debit); RD = reversal of debit (money in -> Credit)
        const amountType: StatementRow['amountType'] = (upperDir === 'D' || upperDir === 'RC') ? 'Debit' : 'Credit';
        const ref = redactFn(display(bankRef || customerRef || '')) || undefined;
        const description = redactFn(cleanMt940Narration(entry.narrative || customerRef || `SWIFT ${upperDir}`));
        rows.push({
            sourceRowId: `p1-r${i + 1}`,
            amountDate,
            description,
            reference: ref && !/^NONREF$/i.test(ref) ? ref : undefined,
            amount: fromMinorUnits(Math.abs(absMinor), targetCurrency),
            amountType,
        });
    }

    if (!rows.length) {
        return { redact: redactFn, error: 'No valid transactions could be parsed from this MT940 file.' };
    }

    const dates = rows.map(r => r.amountDate).sort();
    const statement = reconcileReviewedRows({
        currency: targetCurrency,
        detectedCurrency: detectedCurrency ?? null,
        maskedAccountHint: hint,
        openingBalancePaise,
        closingBalancePaise,
        parserId: 'generic-text-statement',
        parserVersion: '1',
        reconciled: false,
        rows,
        issues: [],
        evidence: {},
        statementFrom: dates[0],
        statementTo: dates.at(-1),
    }, rows, []);

    return { statement, redact: redactFn };
}

export async function readStructuredBankStatement(
    file: File,
    bankName: string,
    bankCurrency: CurrencyCode = DEFAULT_CURRENCY,
    savedMappings: SavedBankMapping[] = [],
): Promise<CsvReadResult & { redact: (text: string) => string }> {
    const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toUpperCase() ?? 'BANK';
    if (file.size === 0) throw new Error(`This ${ext} file is empty.`);
    if (file.size > MAX_STRUCTURED_BYTES) throw new Error(`Choose a ${ext} statement under 10 MiB.`);

    const bytes = await file.arrayBuffer();
    const statementHash = await sha256Hex(bytes);
    const text = decodeTextStatement(bytes, ext);
    const pages: StatementPage[] = [{ page: 1, rotation: 0, status: 'read', source: 'native' }];

    if (ext === 'OFX' || ext === 'QFX' || /<OFX>|OFXHEADER:/i.test(text.slice(0, 1024))) {
        const parsed = parseOfxStatement(text, bankCurrency);
        const problem = parsed.error ?? automaticImportProblem({ pages }, parsed.statement, bankName);
        return {
            statementHash,
            pages,
            statement: problem ? undefined : parsed.statement,
            error: problem,
            sourceRowCount: parsed.statement?.rows.length ?? 0,
            redact: parsed.redact,
        };
    }

    if (ext === 'QIF' || /^!Type:/im.test(text.slice(0, 512))) {
        const records = parseQifToTabular(text);
        if (!records.length) {
            return {
                statementHash,
                pages,
                error: 'No transactions were found in this QIF file.',
                sourceRowCount: 0,
                redact: t => t,
            };
        }
        const inspected = inspectTabularRecords(records, bankCurrency, savedMappings, 'QIF');
        // Check if QIF had unambiguous dates while missing a balance column; allow signed tabular QIF automatically.
        let statement = inspected.statement;
        let error = inspected.error;
        if (!statement && inspected.draft && !error?.includes('currency') && !error?.includes('Only INR')) {
            const layout = inspected.draft.layouts[0];
            if (layout?.mapping.dateOrder && records.slice(1).every(r => !r[0] || looksLikeDate(r[0]))) {
                const body = records.slice(1);
                const evidence = new Set(body.map(r => dateOrderEvidence(r[0] ?? '')));
                if (!(evidence.has('day-first') && evidence.has('month-first'))) {
                    const order = layout.mapping.dateOrder;
                    const rows: StatementRow[] = body.flatMap((r, idx): StatementRow[] => {
                        const dt = parseDate(r[0] ?? '', order);
                        const rawMinor = money(r[3] ?? '', 'balance', bankCurrency);
                        if (!dt || !rawMinor) return [];
                        return [{
                            sourceRowId: `p1-r${idx + 1}`,
                            amountDate: dt,
                            description: inspected.draft!.redact(r[1] || 'Transaction'),
                            reference: inspected.draft!.redact(r[2]) || undefined,
                            amount: fromMinorUnits(Math.abs(rawMinor), bankCurrency),
                            amountType: rawMinor < 0 ? 'Debit' : 'Credit',
                        }];
                    });
                    if (rows.length) {
                        const dates = rows.map(r => r.amountDate).sort();
                        statement = reconcileReviewedRows({
                            currency: bankCurrency,
                            detectedCurrency: null,
                            maskedAccountHint: inspected.draft.metadata.maskedAccountHint,
                            parserId: 'generic-text-statement',
                            parserVersion: '1',
                            reconciled: false,
                            rows,
                            issues: [],
                            evidence: {},
                            statementFrom: dates[0],
                            statementTo: dates.at(-1),
                        }, rows, []);
                        error = undefined;
                    }
                }
            }
        }
        const problem = error ?? automaticImportProblem({ pages }, statement, bankName);
        return {
            statementHash,
            pages,
            draft: inspected.draft,
            statement: problem ? undefined : statement,
            error: problem,
            sourceRowCount: inspected.sourceRowCount,
            redact: inspected.draft?.redact ?? ((t: string) => t),
        };
    }

    if (ext === 'MT940' || ext === 'STA' || ext === '940' || /^:20:|^\s*:25:|^\s*:60F:/m.test(text.slice(0, 2048))) {
        const parsed = parseMt940Statement(text, bankCurrency);
        const problem = parsed.error ?? automaticImportProblem({ pages }, parsed.statement, bankName);
        return {
            statementHash,
            pages,
            statement: problem ? undefined : parsed.statement,
            error: problem,
            sourceRowCount: parsed.statement?.rows.length ?? 0,
            redact: parsed.redact,
        };
    }

    return {
        statementHash,
        pages,
        error: `Unsupported ${ext} file structure.`,
        sourceRowCount: 0,
        redact: (t: string) => t,
    };
}
