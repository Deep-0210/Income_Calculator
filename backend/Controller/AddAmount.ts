import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { userAmountModel } from '../Models/Amount';
import { bankModel } from '../Models/Bank';
import { amountFields, resolveBank } from '../Service/TransactionFields';
import {
    CurrencyCode,
    CURRENCY_EXPONENTS,
    DEFAULT_CURRENCY,
    fromMinorUnits,
    normalizeCurrency,
    resolveMajorAndMinorAmount,
    toMinorUnitString,
} from '../Utils/currency';
import { parseInput } from '../Utils/http';
import { validateAmount, validateAmountId, validateAmountUpdate, validatePagination } from '../Validation/ValidateAddAmount';
import { linkLegacyBanks } from './Bank';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function resolveBankFilter(
    bankId: string | undefined,
    user: Types.ObjectId,
): Promise<{ ok: true; value?: Types.ObjectId | null } | { ok: false }> {
    if (bankId === undefined) return { ok: true, value: undefined };
    if (bankId === 'none') return { ok: true, value: null };

    const bank = await bankModel.findOne({ _id: bankId, user }).select('_id').lean();
    if (!bank) return { ok: false };
    return { ok: true, value: bank._id };
}

function currencyFilterCriteria(currency?: CurrencyCode) {
    if (!currency) return {};
    if (currency === DEFAULT_CURRENCY) {
        return { $or: [{ currency: DEFAULT_CURRENCY }, { currency: { $exists: false } }, { currency: null }] };
    }
    return { currency };
}

function buildPeriodCriteria(params: { month?: number; year?: number; from?: string; to?: string }) {
    const { month, year, from, to } = params;

    if (from && to) {
        return {
            queryFilter: { date: { $gte: from, $lte: to } },
            aggregateCondition: { $and: [{ $gte: ['$date', from] }, { $lte: ['$date', to] }] },
        };
    }

    if (month !== undefined && year !== undefined) {
        return {
            queryFilter: { amountDateMonth: month, amountDateYear: year },
            aggregateCondition: { $and: [{ $eq: ['$amountDateMonth', month] }, { $eq: ['$amountDateYear', year] }] },
        };
    }

    return { queryFilter: {}, aggregateCondition: true };
}

interface CurrencyAggBucket {
    _id: { currency: CurrencyCode; amountType: 'Debit' | 'Credit' };
    totalMinor: string;
    monthlyMinor: string;
}

const defaultMinorFactor = 10 ** CURRENCY_EXPONENTS[DEFAULT_CURRENCY];
const legacyMinorFactor = {
    $switch: {
        branches: Object.entries(CURRENCY_EXPONENTS)
            .filter(([, exponent]) => exponent !== CURRENCY_EXPONENTS[DEFAULT_CURRENCY])
            .map(([currency, exponent]) => ({ case: { $eq: ['$currency', currency] }, then: 10 ** exponent })),
        default: defaultMinorFactor,
    },
};

// Keep aggregation sums exact in MongoDB and read them as strings before converting to BigInt.
const minorUnitExpression = {
    $toDecimal: {
        $ifNull: [
            '$amountMinor',
            { $toLong: { $round: [{ $multiply: ['$amount', legacyMinorFactor] }, 0] } },
        ],
    },
};

const serializeMinorTotals = {
    $project: { totalMinor: { $toString: '$totalMinor' }, monthlyMinor: { $toString: '$monthlyMinor' } },
};

function groupByCurrency(rows: CurrencyAggBucket[]) {
    const byCurrency = new Map<CurrencyCode, {
        periodCreditMinor: bigint;
        periodDebitMinor: bigint;
        totalCreditMinor: bigint;
        totalDebitMinor: bigint;
    }>();

    for (const row of rows) {
        const currency = normalizeCurrency(row._id.currency);
        const bucket = byCurrency.get(currency) ?? {
            periodCreditMinor: 0n,
            periodDebitMinor: 0n,
            totalCreditMinor: 0n,
            totalDebitMinor: 0n,
        };
        if (row._id.amountType === 'Credit') {
            bucket.totalCreditMinor += BigInt(row.totalMinor);
            bucket.periodCreditMinor += BigInt(row.monthlyMinor);
        } else {
            bucket.totalDebitMinor += BigInt(row.totalMinor);
            bucket.periodDebitMinor += BigInt(row.monthlyMinor);
        }
        byCurrency.set(currency, bucket);
    }

    return [...byCurrency.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, bucket]) => {
            const periodNetMinor = bucket.periodCreditMinor - bucket.periodDebitMinor;
            const totalNetMinor = bucket.totalCreditMinor - bucket.totalDebitMinor;
            return {
                currency,
                periodCreditMinor: bucket.periodCreditMinor.toString(),
                periodDebitMinor: bucket.periodDebitMinor.toString(),
                periodNetMinor: periodNetMinor.toString(),
                filteredTotalCreditMinor: bucket.totalCreditMinor.toString(),
                filteredTotalDebitMinor: bucket.totalDebitMinor.toString(),
                filteredNetMinor: totalNetMinor.toString(),
                periodCredit: fromMinorUnits(bucket.periodCreditMinor, currency),
                periodDebit: fromMinorUnits(bucket.periodDebitMinor, currency),
                periodNet: fromMinorUnits(periodNetMinor, currency),
                credit: fromMinorUnits(bucket.totalCreditMinor, currency),
                debit: fromMinorUnits(bucket.totalDebitMinor, currency),
                net: fromMinorUnits(totalNetMinor, currency),
            };
        });
}

export async function createTransaction(req: Request, res: Response): Promise<void> {
    const value = parseInput(validateAmount, req.body, res);
    if (!value) return;

    const resolvedBank = await resolveBank(value.bankId ?? null, res.locals.userId);
    if (!resolvedBank) {
        res.status(400).json({ Message: 'Select a bank from your saved banks.' });
        return;
    }

    if (resolvedBank.bankCurrency && value.currency && value.currency !== resolvedBank.bankCurrency) {
        res.status(400).json({
            Message: `Transaction currency must match the selected bank account currency (${resolvedBank.bankCurrency}).`,
        });
        return;
    }

    const currency = resolvedBank.bankCurrency ?? value.currency ?? DEFAULT_CURRENCY;
    const amounts = resolveMajorAndMinorAmount({
        amount: value.amount,
        amountMinor: value.amountMinor,
        currency,
    });
    if (amounts.error || amounts.amount === undefined) {
        res.status(400).json({ Message: amounts.error ?? 'Invalid amount.' });
        return;
    }

    await userAmountModel.create({
        user: res.locals.userId,
        ...amountFields({ ...value, amount: amounts.amount, amountMinor: amounts.amountMinor }, currency),
        ...resolvedBank.bankFields,
    });
    res.status(201).json({ Message: 'Data Added Successfully' });
}

export async function listTransactions(req: Request, res: Response): Promise<void> {
    const query = parseInput(validatePagination, req.query, res);
    if (!query) return;

    const user: Types.ObjectId = res.locals.userId;
    await linkLegacyBanks(user, res.locals.legacyBanksLinked);

    const bankSelection = await resolveBankFilter(query.bankId, user);
    if (!bankSelection.ok) {
        res.status(400).json({ Message: 'Select a bank from your saved banks.' });
        return;
    }

    const { page, limit, amountType, search, currency: currencyFilter } = query;
    const baseFilter = {
        user,
        amountType: amountType ?? { $in: ['Debit', 'Credit'] as const },
        ...(bankSelection.value !== undefined ? { bankId: bankSelection.value } : {}),
        ...(search ? { description: new RegExp(escapeRegex(search), 'i') } : {}),
        ...currencyFilterCriteria(currencyFilter),
    };

    const { queryFilter, aggregateCondition } = buildPeriodCriteria(query);
    const filter = { ...baseFilter, ...queryFilter };

    const [entries, count, filteredCurrencyRows, overallCurrencyRows] = await Promise.all([
        userAmountModel
            .find(filter)
            .select('amount currency amountMinor amountType bankId bankName description date')
            .sort({ date: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
        userAmountModel.countDocuments(filter),
        userAmountModel.aggregate<CurrencyAggBucket>([
            { $match: baseFilter },
            {
                $group: {
                    _id: {
                        currency: { $ifNull: ['$currency', DEFAULT_CURRENCY] },
                        amountType: '$amountType',
                    },
                    totalMinor: { $sum: minorUnitExpression },
                    monthlyMinor: { $sum: { $cond: [aggregateCondition, minorUnitExpression, 0] } },
                },
            },
            serializeMinorTotals,
        ]),
        userAmountModel.aggregate<CurrencyAggBucket>([
            { $match: { user } },
            {
                $group: {
                    _id: {
                        currency: { $ifNull: ['$currency', DEFAULT_CURRENCY] },
                        amountType: '$amountType',
                    },
                    totalMinor: { $sum: minorUnitExpression },
                    monthlyMinor: { $sum: minorUnitExpression },
                },
            },
            serializeMinorTotals,
        ]),
    ]);

    const currencySummaries = groupByCurrency(filteredCurrencyRows);
    const overallCurrencyTotals = groupByCurrency(overallCurrencyRows).map(item => ({
        currency: item.currency,
        creditMinor: item.filteredTotalCreditMinor,
        debitMinor: item.filteredTotalDebitMinor,
        netMinor: item.filteredNetMinor,
        credit: item.credit,
        debit: item.debit,
        net: item.net,
    }));

    const primaryFiltered = currencySummaries.find(c => c.currency === DEFAULT_CURRENCY)
        ?? (currencySummaries.length === 1 ? currencySummaries[0] : undefined);
    const primaryOverall = overallCurrencyTotals.find(c => c.currency === DEFAULT_CURRENCY)
        ?? (overallCurrencyTotals.length === 1 ? overallCurrencyTotals[0] : undefined);

    const normalizedEntries = entries.map(entry => {
        const currency = normalizeCurrency(entry.currency);
        return {
            ...entry,
            currency,
            amountMinor: entry.amountMinor ?? toMinorUnitString(entry.amount, currency),
        };
    });

    res.json({
        DebitData: [{ totalDebitAmount: primaryFiltered?.periodDebit ?? 0 }],
        CreditData: [{ totalCreditAmount: primaryFiltered?.periodCredit ?? 0 }],
        UserAllDAta: normalizedEntries,
        length: Math.ceil(count / limit),
        totalCount: count,
        userTotalDebit: [{ totalDebitAmount: primaryFiltered?.debit ?? 0 }],
        userTotalCredit: [{ totalCreditAmount: primaryFiltered?.credit ?? 0 }],
        overallTotalDebit: primaryOverall?.debit ?? 0,
        overallTotalCredit: primaryOverall?.credit ?? 0,
        currencySummaries,
        overallCurrencyTotals,
    });
}

export async function getTransaction(req: Request, res: Response): Promise<void> {
    const { error, value: id } = validateAmountId(req.params.id);
    if (error) {
        res.status(400).json({ Message: 'Invalid record ID.' });
        return;
    }
    const transaction = await userAmountModel.findOne({ _id: id, user: res.locals.userId })
        .select('amount currency amountMinor amountType bankId bankName description date').lean();
    if (!transaction) {
        res.status(404).json({ Message: 'Record not found.' });
        return;
    }
    const currency = normalizeCurrency(transaction.currency);
    res.json({
        ...transaction,
        currency,
        amountMinor: transaction.amountMinor ?? toMinorUnitString(transaction.amount, currency),
    });
}

export async function updateTransaction(req: Request, res: Response): Promise<void> {
    const { error: idError, value: id } = validateAmountId(req.params.id);
    if (idError) {
        res.status(400).json({ Message: 'Invalid record ID.' });
        return;
    }

    const value = parseInput(validateAmountUpdate, req.body, res);
    if (!value) return;

    const scope = { _id: id, user: res.locals.userId };
    const existing = value.bankId === undefined
        ? await userAmountModel.findOne(scope).select('bankId currency').lean()
        : undefined;
    if (existing === null) {
        res.status(404).json({ Message: 'Record not found.' });
        return;
    }

    const resolvedBank = await resolveBank(value.bankId === undefined ? existing?.bankId?.toString() : value.bankId, scope.user);
    if (!resolvedBank) {
        res.status(400).json({ Message: 'Select a bank from your saved banks.' });
        return;
    }

    if (resolvedBank.bankCurrency && value.currency && value.currency !== resolvedBank.bankCurrency) {
        res.status(400).json({
            Message: `Transaction currency must match the selected bank account currency (${resolvedBank.bankCurrency}).`,
        });
        return;
    }

    const currency = resolvedBank.bankCurrency ?? value.currency ?? existing?.currency ?? DEFAULT_CURRENCY;

    const amounts = resolveMajorAndMinorAmount({
        amount: value.amount,
        amountMinor: value.amountMinor,
        currency,
    });
    if (amounts.error || amounts.amount === undefined) {
        res.status(400).json({ Message: amounts.error ?? 'Invalid amount.' });
        return;
    }

    const result = await userAmountModel.updateOne(
        existing ? { ...scope, bankId: existing.bankId ?? null, currency: existing.currency ?? null } : scope,
        {
            $set: {
                ...amountFields({ ...value, amount: amounts.amount, amountMinor: amounts.amountMinor }, currency),
                ...(value.bankId !== undefined && resolvedBank.bankFields),
            },
        },
        { runValidators: true },
    );

    if (result.matchedCount === 0) {
        if (existing && await userAmountModel.exists(scope)) {
            res.status(409).json({ Message: 'The record changed while it was being edited. Reload it and try again.' });
            return;
        }
        res.status(404).json({ Message: 'Record not found.' });
        return;
    }

    res.json({ Message: 'Data Updated Successfully' });
}

export async function deleteTransaction(req: Request, res: Response): Promise<void> {
    const { error, value: id } = validateAmountId(req.params.id);
    if (error) {
        res.status(400).json({ Message: 'Invalid record ID.' });
        return;
    }

    const result = await userAmountModel.deleteOne({ _id: id, user: res.locals.userId });
    if (result.deletedCount === 0) {
        res.status(404).json({ Message: 'Record not found.' });
        return;
    }

    res.json({ Message: 'Data Deleted Successfully' });
}
