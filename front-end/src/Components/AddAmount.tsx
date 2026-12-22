import { useState } from 'react';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { toast } from 'react-toastify';
import { apiRequest, errorMessage } from '../Service/Service';
import { AmountEntry, AmountFormValues, MessageResponse } from './Types/Type';
import DataPrint from './DataPrint';

const initialValues: AmountFormValues = { userAmount: '', amountType: '', description: '', spentDate: '' };
const validationSchema = yup.object({
    userAmount: yup.string().required('Amount is required').matches(/^\d+(\.\d{1,2})?$/, 'Enter a positive amount with up to two decimal places')
        .test('amount', 'Amount must be between 0.01 and 1,000,000,000', value => Number(value) >= 0.01 && Number(value) <= 1_000_000_000),
    amountType: yup.string().oneOf(['Debit', 'Credit'], 'Select Debit or Credit').required('Amount type is required'),
    description: yup.string().max(500, 'Description must contain at most 500 characters'),
    spentDate: yup.string().required('Date is required'),
});

function localDate() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function UserMainPage({ onLogout }: { onLogout: () => void }) {
    const [editId, setEditId] = useState<string | null>(null);
    const [refresh, setRefresh] = useState(0);
    const [loggingOut, setLoggingOut] = useState(false);
    const form = useFormik<AmountFormValues>({
        initialValues,
        validationSchema,
        onSubmit: async (values, { resetForm }) => {
            const body = {
                amount: Number(values.userAmount),
                amountType: values.amountType,
                description: values.description.trim(),
                amountDate: values.spentDate,
            };
            try {
                const result = editId
                    ? await apiRequest<MessageResponse>('updateUserData', { method: 'PUT', body: { ...body, id: editId } })
                    : await apiRequest<MessageResponse>('addAmount', { method: 'POST', body });
                toast.success(result.Message);
                setEditId(null);
                resetForm();
                setRefresh(value => value + 1);
            } catch (error) {
                toast.error(errorMessage(error));
            }
        },
    });

    function editEntry(entry: AmountEntry) {
        setEditId(entry._id);
        form.resetForm({ values: { userAmount: String(entry.amount), amountType: entry.amountType, description: entry.description ?? '', spentDate: entry.date } });
    }

    function cancelEdit() {
        setEditId(null);
        form.resetForm();
    }

    async function logout() {
        setLoggingOut(true);
        try {
            await apiRequest<MessageResponse>('logout', { method: 'POST', body: {} });
            onLogout();
        } catch (error) {
            toast.error(errorMessage(error));
        } finally {
            setLoggingOut(false);
        }
    }

    return (
        <main className="min-h-screen signUpCard text-white">
            <header className="flex justify-between items-center gap-3">
                <h1 className="text-3xl font-semibold p-3.5 headingText">Calculate Your Spent</h1>
                <button type="button" disabled={loggingOut} className="bg-green-700 py-2 px-3 rounded-lg font-semibold mr-3.5 whitespace-nowrap" onClick={logout}>{loggingOut ? 'Logging out...' : 'Log-Out'}</button>
            </header>
            <div className="w-[500px] max-w-[calc(100%-2rem)] pb-5 border-2 border-white rounded-lg mx-auto mt-14">
                <form onSubmit={form.handleSubmit}>
                    <div className="w-full px-5 mt-5">
                        <label htmlFor="userAmount" className="block text-sm font-semibold mb-1">Amount</label>
                        <input id="userAmount" type="text" inputMode="decimal" required className="bg-white rounded-lg w-full px-2 h-8 text-black" {...form.getFieldProps('userAmount')} />
                        {form.touched.userAmount && form.errors.userAmount && <p role="alert" className="text-red-400 text-sm">{form.errors.userAmount}</p>}
                    </div>
                    <div className="w-full px-5 mt-5">
                        <label htmlFor="amountType" className="block text-sm font-semibold mb-1">Amount type</label>
                        <select id="amountType" required className="rounded-lg w-full h-8 text-black" {...form.getFieldProps('amountType')}>
                            <option value="">Please Select</option>
                            <option value="Debit">Debit</option>
                            <option value="Credit">Credit</option>
                        </select>
                        {form.touched.amountType && form.errors.amountType && <p role="alert" className="text-red-400 text-sm">{form.errors.amountType}</p>}
                    </div>
                    <div className="w-full px-5 mt-5">
                        <label htmlFor="description" className="block text-sm font-semibold mb-1">Description</label>
                        <textarea id="description" rows={3} maxLength={500} className="w-full rounded-lg px-2 pt-1 text-black" {...form.getFieldProps('description')} />
                        {form.touched.description && form.errors.description && <p role="alert" className="text-red-400 text-sm">{form.errors.description}</p>}
                    </div>
                    <div className="w-full px-5 mt-5">
                        <label htmlFor="spentDate" className="block text-sm font-semibold mb-1">Date</label>
                        <input type="date" id="spentDate" min="1900-01-01" max={localDate()} required className="w-full rounded-lg h-8 px-2 text-black" {...form.getFieldProps('spentDate')} />
                        {form.touched.spentDate && form.errors.spentDate && <p role="alert" className="text-red-400 text-sm">{form.errors.spentDate}</p>}
                    </div>
                    <div className="flex justify-center gap-3 mt-5">
                        <button type="submit" disabled={form.isSubmitting} className="bg-green-700 rounded-lg py-2 px-3">{form.isSubmitting ? 'Saving...' : editId ? 'Save' : 'Submit'}</button>
                        {editId && <button type="button" disabled={form.isSubmitting} className="border border-white rounded-lg py-2 px-3" onClick={cancelEdit}>Cancel</button>}
                    </div>
                </form>
            </div>
            <div className="mt-24 p-5">
                <DataPrint refresh={refresh} onEdit={editEntry} onDelete={id => { if (id === editId) cancelEdit(); }} disabled={form.isSubmitting} />
            </div>
        </main>
    );
}
