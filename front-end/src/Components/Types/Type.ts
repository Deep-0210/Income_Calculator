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
    description: string;
    spentDate: string;
}

export interface AmountEntry {
    _id: string;
    amount: number;
    amountType: 'Debit' | 'Credit';
    bankName?: string;
    bankId?: string | null;
    date: string;
    description?: string;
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
}

export interface Bank {
    _id: string;
    name: string;
}

export interface MessageResponse {
    Message: string;
}
