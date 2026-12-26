import { Types } from 'mongoose';
import { bankModel } from '../Models/Bank';
import { AmountInput } from '../Validation/ValidateAddAmount';

export function amountFields(value: AmountInput) {
    return {
        amount: value.amount,
        amountType: value.amountType,
        description: value.description,
        date: value.amountDate,
        amountDateMonth: Number(value.amountDate.slice(5, 7)),
        amountDateYear: Number(value.amountDate.slice(0, 4)),
    };
}

export function ownedBank(bankId: string, user: Types.ObjectId) {
    return bankModel.findOne({ _id: bankId, user }).select('name').lean();
}

export async function resolveBank(bankId: AmountInput['bankId'], user: Types.ObjectId) {
    if (bankId === undefined) return {};
    if (bankId === null) return { bankId: null, bankName: '' };
    const bank = await ownedBank(bankId, user);
    return bank ? { bankId: bank._id, bankName: bank.name } : null;
}
