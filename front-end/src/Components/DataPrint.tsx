import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow } from '@mui/material';
import { apiRequest, errorMessage } from '../Service/Service';
import { AmountEntry, AmountResponse, MessageResponse } from './Types/Type';

interface DataPrintProps {
    refresh: number;
    onEdit: (entry: AmountEntry) => void;
    onDelete: (id: string) => void;
    disabled: boolean;
}

const months = Array.from({ length: 12 }, (_, index) => index + 1);
const currentYear = new Date().getFullYear();
const years = Array.from({ length: 11 }, (_, index) => currentYear - index);
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 0 });
const cellStyle = { border: 2, borderColor: 'white', color: 'white' };

function Total({ label, value, balance = false }: { label: string; value: number; balance?: boolean }) {
    return (
        <div className="border-2 border-white p-2.5 text-center">
            <div className={balance ? (value >= 0 ? 'text-green-400 font-semibold' : 'text-red-400 font-semibold') : undefined}>{label}</div>
            <div className="border border-white w-full my-2" />
            <div>{numberFormat.format(value)}</div>
        </div>
    );
}

export default function DataPrint({ refresh, onEdit, onDelete, disabled }: DataPrintProps) {
    const [month, setMonth] = useState(new Date().getMonth() + 1);
    const [year, setYear] = useState(currentYear);
    const [page, setPage] = useState(1);
    const [rowsPerPage, setRowsPerPage] = useState(10);
    const [reload, setReload] = useState(0);
    const [data, setData] = useState<AmountResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [failure, setFailure] = useState('');
    const [deleting, setDeleting] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setFailure('');
        setData(null);
        const query = new URLSearchParams({ pageNo: JSON.stringify({ pageNo: page, rowPerPage: rowsPerPage, month, year }) });
        apiRequest<AmountResponse>(`getAllData?${query.toString()}`, { signal: controller.signal })
            .then(result => {
                if (controller.signal.aborted) return;
                const lastPage = Math.max(1, result.length);
                if (page > lastPage) setPage(lastPage);
                else setData(result);
            })
            .catch(error => { if (!controller.signal.aborted) setFailure(errorMessage(error)); })
            .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [page, rowsPerPage, month, year, refresh, reload]);

    async function deleteEntry(id: string) {
        setDeleting(id);
        try {
            const result = await apiRequest<MessageResponse>(`deleteUserData?${new URLSearchParams({ id })}`, { method: 'DELETE' });
            toast.success(result.Message);
            onDelete(id);
            setReload(value => value + 1);
        } catch (error) {
            toast.error(errorMessage(error));
        } finally {
            setDeleting(null);
        }
    }

    const debit = data?.DebitData[0]?.totalDebitAmount ?? 0;
    const credit = data?.CreditData[0]?.totalCreditAmount ?? 0;
    const totalDebit = data?.userTotalDebit[0]?.totalDebitAmount ?? 0;
    const totalCredit = data?.userTotalCredit[0]?.totalCreditAmount ?? 0;
    const balance = Math.round((credit - debit) * 100) / 100;
    const totalBalance = Math.round((totalCredit - totalDebit) * 100) / 100;
    const busy = disabled || deleting !== null || loading;

    return (
        <section aria-label="Income and expense records" className="text-white">
            <div className="flex flex-wrap items-start gap-5 justify-between">
                <div className="flex gap-3">
                    <div>
                        <label htmlFor="month" className="block">Month</label>
                        <select id="month" value={month} onChange={event => { setMonth(Number(event.target.value)); setPage(1); }} className="rounded-lg h-8 text-black px-2">
                            {months.map(value => <option value={value} key={value}>{value}</option>)}
                        </select>
                    </div>
                    <div>
                        <label htmlFor="year" className="block">Year</label>
                        <select id="year" value={year} onChange={event => { setYear(Number(event.target.value)); setPage(1); }} className="rounded-lg h-8 text-black px-2">
                            {years.map(value => <option value={value} key={value}>{value}</option>)}
                        </select>
                    </div>
                </div>
                {data && <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
                    <Total label={totalBalance >= 0 ? 'You are in Plus' : 'You are in Minus'} value={totalBalance} balance />
                    <Total label="Total Debit Amount" value={totalDebit} />
                    <Total label="Total Credit Amount" value={totalCredit} />
                    <Total label="Debit Amount" value={debit} />
                    <Total label="Credit Amount" value={credit} />
                    <Total label={balance >= 0 ? 'You are in Plus' : 'You are in Minus'} value={balance} balance />
                </div>}
            </div>
            {loading && <p role="status" className="mt-8">Loading records...</p>}
            {failure && <div role="alert" className="mt-8 text-red-400">{failure} <button type="button" className="underline text-white ml-2" onClick={() => setReload(value => value + 1)}>Retry</button></div>}
            {data && data.UserAllDAta.length === 0 && <p className="mt-8">No records for this month.</p>}
            {data && data.UserAllDAta.length > 0 && <>
                <TableContainer component={Paper} className="mt-10">
                    <Table aria-label="Income and expense records">
                        <TableHead>
                            <TableRow className="signUpCard">
                                {['Amount', 'Spent Type', 'Description', 'Date', 'Controls'].map(label => <TableCell key={label} align="center" sx={cellStyle}><span className="text-xl font-semibold">{label}</span></TableCell>)}
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {data.UserAllDAta.map(entry => (
                                <TableRow key={entry._id} className="signUpCard">
                                    <TableCell align="center" sx={cellStyle}>{numberFormat.format(entry.amount)}</TableCell>
                                    <TableCell align="center" sx={cellStyle}><span className={entry.amountType === 'Credit' ? 'text-green-400 font-semibold' : 'text-red-400 font-semibold'}>{entry.amountType}</span></TableCell>
                                    <TableCell align="center" sx={cellStyle} className="break-words max-w-xs">{entry.description}</TableCell>
                                    <TableCell align="center" sx={cellStyle}>{entry.date}</TableCell>
                                    <TableCell align="center" sx={cellStyle}>
                                        <div className="flex justify-center gap-3">
                                            <button type="button" disabled={busy} className="bg-green-700 rounded-lg py-2 px-3 font-semibold" onClick={() => onEdit(entry)}>Edit</button>
                                            <button type="button" disabled={busy} className="bg-red-700 rounded-lg py-2 px-3 font-semibold" onClick={() => deleteEntry(entry._id)}>{deleting === entry._id ? 'Deleting...' : 'Delete'}</button>
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </TableContainer>
                <div className="flex flex-wrap pt-5 justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <label htmlFor="rowPerPage">Rows Per Page</label>
                        <select id="rowPerPage" value={rowsPerPage} className="h-8 bg-white text-black rounded-lg px-2" onChange={event => { setRowsPerPage(Number(event.target.value)); setPage(1); }}>
                            {[10, 20, 30, 40, 50].map(value => <option value={value} key={value}>{value}</option>)}
                        </select>
                    </div>
                    <div className="flex items-center gap-3">
                        <button type="button" className="bg-blue-700 rounded-lg py-2 px-3" disabled={busy || page === 1} onClick={() => setPage(value => value - 1)}>Prev</button>
                        <span>Page {page} of {data.length}</span>
                        <button type="button" className="bg-blue-700 rounded-lg py-2 px-3" disabled={busy || page >= data.length} onClick={() => setPage(value => value + 1)}>Next</button>
                    </div>
                </div>
            </>}
        </section>
    );
}
