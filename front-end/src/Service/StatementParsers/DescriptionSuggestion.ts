import type { StatementRow } from '../../Components/Types/StatementImport';

export interface DescriptionSuggestion {
    suggested: string;
    counterparty?: string;
    rail?: string;
}

const ACRONYMS = new Set([
    'UPI', 'ATM', 'EMI', 'TDS', 'GST', 'LLC', 'GMBH', 'PVT', 'LTD', 'LLP', 'INC', 'PLC',
    'NEFT', 'IMPS', 'RTGS', 'ACH', 'SEPA', 'IBAN', 'POS', 'OTP', 'SMS', 'PIN', 'FY', 'QTR', 'USA', 'UK',
]);

const BANK_CODES = new Set([
    'HDFC', 'SBIN', 'UTIB', 'ICIC', 'YESB', 'AXIS', 'KKBK', 'BARB', 'CNRB', 'UBIN', 'PUNB',
    'IDIB', 'IOBA', 'BKID', 'FDRL', 'INDB', 'RATN', 'IDFB', 'JIOB', 'AIRP', 'PYTM', 'YESP',
    'CIUB', 'KARB', 'SIBL', 'KVBL', 'TMBL', 'MAHB', 'UCBA', 'PSIB', 'CBIN', 'DBSS', 'HSBC',
    'CITI', 'SCBL', 'IN', 'US', 'UK', 'EU', 'DE', 'FR',
]);

const UPI_NOISE = new Set([
    'UPI', 'UPIAB', 'UPIAR', 'UPICR', 'UPIDR', 'P2P', 'P2M', 'P2A', 'CR', 'DR', 'CREDIT', 'DEBIT',
    'SUCCESS', 'FAILED', 'PENDING', 'PAY', 'PAYMENT', 'COLLECT', 'REV', 'REVERSAL', 'NA', 'NONE',
    'OKAXIS', 'OKHDFCBANK', 'OKICICI', 'OKSBI', 'YBL', 'IBL', 'AXL', 'PAYTM', 'APL', 'WAXIS',
]);

const GENERIC_REMARKS = new Set([
    'upi', 'payment', 'pay', 'na', 'n/a', 'none', 'nil', 'sent from paytm', 'sent using paytm',
    'sent from gpay', 'sent from google pay', 'sent from phonepe', 'paid via cred', 'transfer',
    'fund transfer', 'money transfer', 'imps', 'neft', 'rtgs', 'ach', 'sepa', 'pos', 'card',
]);

const PHONE_PATTERN = /(?<!\d)(?:\+?91[-.\s]?)?[6-9]\d{9}(?!\d)|(?<!\d)\+?\d{1,3}[-.\s]?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?!\d)/g;
const IFSC_PATTERN = /\b[A-Z]{4}0[A-Z0-9]{6}\b/gi;
const VPA_PATTERN = /\b[A-Z0-9._+-]+@[A-Z0-9.-]+\b/gi;
const MASKED_ACCOUNT_PATTERN = /\b(?:X{2,}\d*|\*{2,}\d*|[A-Z]{0,4}\*{2,}[A-Z0-9]*)\b/gi;
const LONG_DIGITS_PATTERN = /\b\d{6,}\b/g;

function cleanWhitespace(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function containsSensitiveDigitsOrId(token: string): boolean {
    const compact = token.trim();
    if (!compact) return false;
    if (PHONE_PATTERN.test(compact)) {
        PHONE_PATTERN.lastIndex = 0;
        return true;
    }
    PHONE_PATTERN.lastIndex = 0;
    if (/\b\d{6,}\b/.test(compact)) return true;
    if (/^[A-Z0-9._+-]+@[A-Z0-9.-]+$/i.test(compact)) return true;
    if (/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(compact)) return true;
    // Reference / UTR / masked account IDs mixing letters and >= 4 digits
    const digitCount = (compact.match(/\d/g) ?? []).length;
    if (digitCount >= 4 && !/\s/.test(compact)) return true;
    if (/^[X*#•-]{2,}\d*$/i.test(compact)) return true;
    return false;
}

function sanitizeText(raw: string): string {
    return cleanWhitespace(
        raw
            .replace(VPA_PATTERN, ' ')
            .replace(IFSC_PATTERN, ' ')
            .replace(PHONE_PATTERN, ' ')
            .replace(MASKED_ACCOUNT_PATTERN, ' ')
            .replace(LONG_DIGITS_PATTERN, ' ')
            .replace(/\b[A-Z]{1,6}\d{6,}[A-Z0-9]*\b/gi, ' ')
            .replace(/\b(?:REF|UTR|RRN|TRACE|MANDATE|MNDT|IBAN|BIC|INDN|CO\s*ID|ID)\s*[:=#-]?\s*[A-Z0-9-]{4,}\b/gi, ' ')
            .replace(/\b\d{4}[X*#]{2,}\d{2,4}\b/gi, ' ')
            .replace(/[|/]+/g, ' ')
            .replace(/^[\s.,:;-]+|[\s.,:;-]+$/g, ''),
    );
}

function toCleanTitleCase(text: string): string {
    return cleanWhitespace(text)
        .split(' ')
        .map(word => {
            const stripped = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
            const upper = stripped.toUpperCase();
            if (stripped && ACRONYMS.has(upper)) {
                return word.replace(stripped, upper);
            }
            if (!stripped) return word;
            const lower = word.toLowerCase();
            // Capitalize first alphabetic character while leaving punctuation intact.
            return lower.replace(/[a-z]/, char => char.toUpperCase());
        })
        .join(' ');
}

function looksLikeVpaOrHandleToken(token: string): boolean {
    const trimmed = token.trim();
    if (!trimmed) return false;
    if (trimmed.includes('@')) return true;
    if (/[a-z]/i.test(trimmed) && /^[a-z0-9._-]+$/i.test(trimmed) && !/\s/.test(trimmed)) {
        // Handles often pair dots/underscores with digits (abhishek.ap291, yespay.mabs120) or include 2+ consecutive digits (mukesh010669-1).
        if (/[._]/.test(trimmed) || /\d{2,}/.test(trimmed)) return true;
    }
    return false;
}

function extractVpaAlphaWords(vpaToken: string): string[] {
    const localPart = vpaToken.trim().split('@')[0] ?? '';
    if (!localPart || /^\+?\d+$/.test(localPart) || PHONE_PATTERN.test(localPart)) {
        PHONE_PATTERN.lastIndex = 0;
        return [];
    }
    PHONE_PATTERN.lastIndex = 0;
    const rawParts = localPart.split(/[._-]+/).filter(Boolean);
    const words: string[] = [];
    for (const part of rawParts) {
        if (/^\d+$/.test(part)) continue;
        // Accept handles with up to 8-digit suffixes (YYYY / DDMMYY / DDMMYYYY) while rejecting short codes (ap291) and 10-digit phones.
        const alphaOnly = /^([a-z]{4,})\d{0,8}$/i.exec(part)?.[1];
        if (!alphaOnly) continue;
        const lower = alphaOnly.toLowerCase();
        if (BANK_CODES.has(lower.toUpperCase()) || UPI_NOISE.has(lower.toUpperCase())) continue;
        words.push(alphaOnly);
    }
    return [...new Set(words.map(word => word.toLowerCase()))];
}

function expandTruncatedCounterparty(rawName: string, vpaTokens: string[]): string {
    const sanitized = sanitizeText(rawName);
    const parts = sanitized.split(' ').filter(Boolean);
    if (parts.length !== 2) return toCleanTitleCase(sanitized);

    const alphaCandidates = vpaTokens.flatMap(extractVpaAlphaWords);
    if (!alphaCandidates.length) return toCleanTitleCase(sanitized);

    const [first, second] = parts;
    // LAST FIRST order (e.g., PATEL AB + handle abhishek.ap291 -> Abhishek Patel)
    if (/^[a-z]{2,4}$/i.test(second) && /^[a-z]{3,}$/i.test(first)) {
        const prefix = second.toLowerCase();
        const matches = alphaCandidates.filter(
            candidate => candidate.startsWith(prefix) && candidate.length > prefix.length && candidate !== first.toLowerCase(),
        );
        if (matches.length === 1) {
            return `${toCleanTitleCase(matches[0])} ${toCleanTitleCase(first)}`;
        }
    }

    // Short first token in natural order (e.g., AB PATEL + handle abhishek.ap291 -> Abhishek Patel)
    if (/^[a-z]{2,4}$/i.test(first) && /^[a-z]{3,}$/i.test(second)) {
        const prefix = first.toLowerCase();
        const matches = alphaCandidates.filter(
            candidate => candidate.startsWith(prefix) && candidate.length > prefix.length && candidate !== second.toLowerCase(),
        );
        if (matches.length === 1) {
            return `${toCleanTitleCase(matches[0])} ${toCleanTitleCase(second)}`;
        }
    }

    return toCleanTitleCase(sanitized);
}

function cleanRemark(raw: string, counterparty: string): string | undefined {
    const cleaned = sanitizeText(raw).replace(/\s*[()[\]]+\s*/g, ' ').trim();
    if (!cleaned || cleaned.length < 2) return undefined;
    const lower = cleaned.toLowerCase();
    if (GENERIC_REMARKS.has(lower)) return undefined;
    if (lower === counterparty.toLowerCase()) return undefined;
    if (!/[a-z]/i.test(cleaned)) return undefined;
    // Drop short opaque alphanumeric codes like "TXN12" or "OK".
    if (!/\s/.test(cleaned) && (cleaned.length <= 2 || /\d{3,}/.test(cleaned))) return undefined;
    return toCleanTitleCase(cleaned);
}

function isUsableCounterparty(name: string): boolean {
    const cleaned = cleanWhitespace(name);
    if (!cleaned || cleaned.length < 2) return false;
    if (!/[a-z]/i.test(cleaned)) return false;
    const letters = cleaned.replace(/[^a-z]/gi, '');
    if (letters.length < 2) return false;
    const upper = cleaned.toUpperCase();
    if (UPI_NOISE.has(upper) || BANK_CODES.has(upper) || GENERIC_REMARKS.has(cleaned.toLowerCase())) return false;
    if (containsSensitiveDigitsOrId(cleaned)) return false;
    return true;
}

function parseUpi(raw: string): { counterparty?: string; remark?: string; vpa?: string; rail: 'UPI' } | undefined {
    if (!/^UPI(?:AB|AR|CR|DR|IN|OUT)?(?:[/\s-]|$)/i.test(raw)) return undefined;
    const parts = (raw.includes('/') ? raw.split('/') : raw.split('-')).map(part => cleanWhitespace(part)).filter(Boolean);

    const vpaTokens: string[] = [];
    const candidates: string[] = [];
    let prevWasBankCode = false;

    for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        const upper = part.toUpperCase();

        if (UPI_NOISE.has(upper) || BANK_CODES.has(upper)) {
            prevWasBankCode = BANK_CODES.has(upper);
            continue;
        }
        if (IFSC_PATTERN.test(part)) {
            IFSC_PATTERN.lastIndex = 0;
            prevWasBankCode = true;
            continue;
        }
        IFSC_PATTERN.lastIndex = 0;

        if (looksLikeVpaOrHandleToken(part)) {
            vpaTokens.push(part);
            prevWasBankCode = false;
            continue;
        }
        // A bare handle immediately after a bank code when we already have a counterparty name (e.g. .../PATEL AB /HDFC/abhishek)
        if (prevWasBankCode && candidates.length >= 1 && !/\s/.test(part) && index === parts.length - 1 && /^[a-z0-9._-]+$/i.test(part)) {
            vpaTokens.push(part);
            prevWasBankCode = false;
            continue;
        }
        prevWasBankCode = false;
        if (containsSensitiveDigitsOrId(part)) continue;

        const cleaned = sanitizeText(part);
        if (cleaned) candidates.push(cleaned);
    }

    let counterparty: string | undefined;
    const remarkParts: string[] = [];

    for (const candidate of candidates) {
        if (!counterparty) {
            const expanded = expandTruncatedCounterparty(candidate, vpaTokens);
            if (isUsableCounterparty(expanded)) {
                counterparty = expanded;
                continue;
            }
        }
        remarkParts.push(candidate);
    }

    // Fallback: when a bank omits a separate name field and only includes a clean merchant VPA like swiggy@axisbank.
    if (!counterparty && vpaTokens.length) {
        for (const vpa of vpaTokens) {
            const words = extractVpaAlphaWords(vpa);
            if (words.length >= 1 && words.length <= 2) {
                const candidate = toCleanTitleCase(words.join(' '));
                if (isUsableCounterparty(candidate)) {
                    counterparty = candidate;
                    break;
                }
            }
        }
    }

    const vpa = vpaTokens[0]?.toLowerCase();
    if (!counterparty && !vpa) return undefined;
    const remark = counterparty ? cleanRemark(remarkParts.join(' '), counterparty) : undefined;
    return { counterparty, remark, vpa, rail: 'UPI' };
}

function parseTransferRail(raw: string): { counterparty?: string; remark?: string; rail: 'NEFT' | 'RTGS' | 'IMPS' } | undefined {
    const railMatch = /^(NEFT|RTGS|IMPS)\b/i.exec(raw);
    if (!railMatch) return undefined;
    const rail = railMatch[1].toUpperCase() as 'NEFT' | 'RTGS' | 'IMPS';

    const parts = raw.includes('/')
        ? raw.split('/').map(cleanWhitespace).filter(Boolean)
        : raw.includes('-')
            ? raw.split('-').map(cleanWhitespace).filter(Boolean)
            : [raw.split(/\s+/).filter(token => !containsSensitiveDigitsOrId(token)).join(' ')].map(cleanWhitespace).filter(Boolean);
    const meaningful: string[] = [];

    for (const part of parts) {
        // Strip inline prefixes like "NEFT CR" or "IMPS DR".
        const strippedPrefix = cleanWhitespace(part.replace(/^(?:NEFT|RTGS|IMPS|INWARD|OUTWARD|P2A|P2P|CR|DR)(?:\s+(?:CR|DR))?\b/gi, ''));
        const candidate = cleanWhitespace(strippedPrefix);
        if (!candidate) continue;
        const upper = candidate.toUpperCase();
        if (UPI_NOISE.has(upper) || BANK_CODES.has(upper)) continue;
        if (/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(candidate)) continue;
        if (containsSensitiveDigitsOrId(candidate)) continue;
        const sanitized = sanitizeText(candidate);
        if (sanitized && /[a-z]/i.test(sanitized)) meaningful.push(sanitized);
    }

    const counterpartyRaw = meaningful.find(item => isUsableCounterparty(toCleanTitleCase(item)));
    if (!counterpartyRaw) return undefined;
    const counterparty = toCleanTitleCase(counterpartyRaw);
    const remarkRaw = meaningful.slice(meaningful.indexOf(counterpartyRaw) + 1).join(' ');
    const remark = cleanRemark(remarkRaw, counterparty);
    return { counterparty, remark, rail };
}

function parseGlobalRail(raw: string): { counterparty?: string; remark?: string; rail: 'ACH' | 'SEPA' | 'Card' } | undefined {
    const match = /^(ACH(?:\s+(?:DIRECT\s+(?:DEPOSIT|DEBIT)|CREDIT|DEBIT))?|SEPA(?:\s+(?:CREDIT\s+TRANSFER|DIRECT\s+DEBIT|INSTANT))?|CARD\s+PAYMENT|POS(?:\s+(?:DEBIT|PURCHASE))?|ECOM)\b\s*[:/-]?\s*(.+)$/i.exec(raw);
    if (!match) return undefined;

    const head = match[1].toUpperCase();
    const rail: 'ACH' | 'SEPA' | 'Card' = head.startsWith('ACH')
        ? 'ACH'
        : head.startsWith('SEPA')
            ? 'SEPA'
            : 'Card';

    const rest = match[2];
    const parts = (rest.includes('/') ? rest.split('/') : rest.split(/\s+-\s+/))
        .map(cleanWhitespace)
        .filter(Boolean);

    const cleanedSegments: string[] = [];
    for (const part of parts) {
        if (/^(?:REF|UTR|RRN|TRACE|MANDATE|MNDT|IBAN|BIC|INDN|CO\s*ID|AUTH|ID)\b/i.test(part)) continue;
        if (containsSensitiveDigitsOrId(part)) continue;
        const sanitized = sanitizeText(
            part
                .replace(/\b(?:WEB\s+PAY|PPD|CCD|POS\s+PURCHASE)\b/gi, ' ')
                .replace(/\bID\s*[:=#-]?\s*\w+\b/gi, ' '),
        );
        if (sanitized && /[a-z]/i.test(sanitized)) cleanedSegments.push(sanitized);
    }

    const counterpartyRaw = cleanedSegments.find(segment => isUsableCounterparty(toCleanTitleCase(segment)));
    if (!counterpartyRaw) return undefined;
    const counterparty = toCleanTitleCase(counterpartyRaw);
    const remarkRaw = cleanedSegments.slice(cleanedSegments.indexOf(counterpartyRaw) + 1).join(' ');
    const remark = cleanRemark(remarkRaw, counterparty);
    return { counterparty, remark, rail };
}

export function suggestDescription(
    row: Pick<StatementRow, 'description' | 'amountType'>,
    redact?: (text: string) => string,
): DescriptionSuggestion | undefined {
    const raw = cleanWhitespace(row.description);
    if (!raw) return undefined;

    const parsed = parseUpi(raw) ?? parseTransferRail(raw) ?? parseGlobalRail(raw);
    if (!parsed?.counterparty) return undefined;

    const prefix = row.amountType === 'Credit' ? 'Received from' : 'Paid to';
    const base = `${prefix} ${parsed.counterparty}`;
    const full = parsed.remark ? `${base} — ${parsed.remark}` : base;

    const redactedCounterparty = cleanWhitespace((redact ? redact(parsed.counterparty) : parsed.counterparty));
    const redactedSuggested = cleanWhitespace((redact ? redact(full) : full)).slice(0, 500).trim();

    if (!redactedSuggested || redactedSuggested.toLowerCase() === raw.toLowerCase()) return undefined;
    // Final privacy guard: never suggest text containing '@' VPAs, IFSC codes, phone numbers, or 6+ digit sequences.
    if (/@/.test(redactedSuggested) || IFSC_PATTERN.test(redactedSuggested) || PHONE_PATTERN.test(redactedSuggested) || /\b\d{6,}\b/.test(redactedSuggested)) {
        IFSC_PATTERN.lastIndex = 0;
        PHONE_PATTERN.lastIndex = 0;
        return undefined;
    }
    IFSC_PATTERN.lastIndex = 0;
    PHONE_PATTERN.lastIndex = 0;

    return {
        suggested: redactedSuggested,
        counterparty: redactedCounterparty,
        rail: parsed.rail,
    };
}

export function extractCounterpartyKey(row: Pick<StatementRow, 'description'>): string | undefined {
    const raw = cleanWhitespace(row.description);
    if (!raw) return undefined;
    const upi = parseUpi(raw);
    if (upi) {
        const keyParts = [upi.counterparty?.toLowerCase() ?? '', upi.vpa ?? ''].filter(Boolean);
        return keyParts.length ? `upi:${keyParts.join('|')}` : undefined;
    }
    const parsed = parseTransferRail(raw) ?? parseGlobalRail(raw);
    if (!parsed?.counterparty) return undefined;
    return `${parsed.rail.toLowerCase()}:${parsed.counterparty.toLowerCase()}`;
}

export function adaptDescriptionDirection(
    description: string,
    targetAmountType: StatementRow['amountType'],
): string {
    const targetPrefix = targetAmountType === 'Credit' ? 'Received from ' : 'Paid to ';
    if (/^Received from /i.test(description)) return `${targetPrefix}${description.slice('Received from '.length)}`;
    if (/^Paid to /i.test(description)) return `${targetPrefix}${description.slice('Paid to '.length)}`;
    return description;
}
