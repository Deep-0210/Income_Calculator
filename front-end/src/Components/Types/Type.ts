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

// Interface for edit data
export interface EditData {
    amount: number,
    amountDateMonth: number,
    amountDateYear: number,
    amountType: string,
    date: string,
    description: string
    user: string,
    createdAt: string,
    updatedAt: string,
    __v: number,
    _id: string
};