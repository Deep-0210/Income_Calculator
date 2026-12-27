import { Types } from 'mongoose';
import { bankModel } from '../Models/Bank';
import { CurrencyCode, DEFAULT_CURRENCY, normalizeCurrency, toMinorUnitString } from '../Utils/currency';
import { AmountInput } from '../Validation/ValidateAddAmount';

export function amountFields(
    value: Pick<AmountInput, 'amount' | 'amountMinor' | 'amountType' | 'description' | 'amountDate'>,
    currency: CurrencyCode = DEFAULT_CURRENCY,
) {
    const amount = value.amount ?? 0;
    const amountMinor = value.amountMinor ?? toMinorUnitString(amount, currency);
    return {
        amount,
        currency,
        amountMinor,
        amountType: value.amountType,
        description: value.description,
        date: value.amountDate,
        amountDateMonth: Number(value.amountDate.slice(5, 7)),
        amountDateYear: Number(value.amountDate.slice(0, 4)),
    };
}

export function ownedBank(bankId: string, user: Types.ObjectId) {
    return bankModel.findOne({ _id: bankId, user }).select('name currency').lean();
}

export async function resolveBank(bankId: AmountInput['bankId'], user: Types.ObjectId): Promise<{
    bankFields: { bankId?: Types.ObjectId | null; bankName?: string };
    bankCurrency?: CurrencyCode;
} | null> {
    if (bankId === undefined) return { bankFields: {} };
    if (bankId === null) return { bankFields: { bankId: null, bankName: '' } };
    const bank = await ownedBank(bankId, user);
    if (!bank) return null;
    return {
        bankFields: { bankId: bank._id, bankName: bank.name },
        bankCurrency: normalizeCurrency(bank.currency),
    };
}
