import type { CurrencyCode } from '../../Utils/currency';

export interface Credentials {
    email: string;
    password: string;
}

export interface RegistrationCredentials extends Credentials {
    name: string;
}

export interface UserProfile {
    name: string;
    email: string;
}

export interface SessionResponse extends MessageResponse {
    user: UserProfile;
}

export interface PendingRegistration {
    email: string;
    registrationToken: string;
    requestedAt: number;
}

export interface AmountFormValues {
    userAmount: string;
    amountType: string;
    bankId: string;
    currency: string;
    description: string;
    spentDate: string;
}

export interface AmountEntry {
    _id: string;
    amount: number;
    currency?: CurrencyCode;
    amountMinor?: string;
    amountType: 'Debit' | 'Credit';
    bankName?: string;
    bankId?: string | null;
    date: string;
    description?: string;
}

export interface CurrencySummary {
    currency: CurrencyCode;
    periodCreditMinor: string;
    periodDebitMinor: string;
    periodNetMinor: string;
    filteredTotalCreditMinor: string;
    filteredTotalDebitMinor: string;
    filteredNetMinor: string;
    periodCredit: number;
    periodDebit: number;
    periodNet: number;
    credit: number;
    debit: number;
    net: number;
}

export interface OverallCurrencyTotal {
    currency: CurrencyCode;
    creditMinor: string;
    debitMinor: string;
    netMinor: string;
    credit: number;
    debit: number;
    net: number;
}

export interface AmountResponse {
    DebitData: { totalDebitAmount: number }[];
    CreditData: { totalCreditAmount: number }[];
    UserAllDAta: AmountEntry[];
    length: number;
    totalCount?: number;
    userTotalDebit: { totalDebitAmount: number }[];
    userTotalCredit: { totalCreditAmount: number }[];
    overallTotalDebit?: number;
    overallTotalCredit?: number;
    currencySummaries?: CurrencySummary[];
    overallCurrencyTotals?: OverallCurrencyTotal[];
}

export interface Bank {
    _id: string;
    name: string;
    currency?: CurrencyCode;
}

export interface MessageResponse {
    Message: string;
}
