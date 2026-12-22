export interface Credentials {
    email: string;
    password: string;
}

export interface PendingRegistration {
    email: string;
    registrationToken: string;
}

export interface AmountFormValues {
    userAmount: string;
    amountType: string;
    description: string;
    spentDate: string;
}

export interface AmountEntry {
    _id: string;
    amount: number;
    amountType: 'Debit' | 'Credit';
    date: string;
    description?: string;
}

export interface AmountResponse {
    DebitData: { totalDebitAmount: number }[];
    CreditData: { totalCreditAmount: number }[];
    UserAllDAta: AmountEntry[];
    length: number;
    userTotalDebit: { totalDebitAmount: number }[];
    userTotalCredit: { totalCreditAmount: number }[];
}

export interface MessageResponse {
    Message: string;
}
