// Interface of log-In and sign-up data
export interface Data {
    userEmail: string,
    userPassword: string
};

// Interface for addAmount type
export interface AddAmount {
    userAmount: string,
    amountType: string,
    description: string,
    spentDate: string
};