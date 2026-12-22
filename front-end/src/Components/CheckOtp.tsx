import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { toast } from 'react-toastify';
import { apiRequest, errorMessage } from '../Service/Service';
import { MessageResponse, PendingRegistration } from './Types/Type';

interface CheckOtpProps {
    registration: PendingRegistration | null;
    onAuthenticated: () => void;
    onCancel: () => void;
}

export default function CheckOtp({ registration, onAuthenticated, onCancel }: CheckOtpProps) {
    const navigate = useNavigate();
    const form = useFormik({
        initialValues: { otp: '' },
        validationSchema: yup.object({ otp: yup.string().matches(/^\d{6}$/, 'Enter a six-digit code').required('Code is required') }),
        onSubmit: async ({ otp }) => {
            if (!registration) return;
            try {
                await apiRequest<MessageResponse>('checkUserOtp', { method: 'POST', body: { ...registration, otp }, authenticated: false });
                onAuthenticated();
                navigate('/userPage', { replace: true });
            } catch (error) {
                toast.error(errorMessage(error));
            }
        },
    });
    if (!registration) return <Navigate to="/sign-up" replace />;

    return (
        <div className="signUpCard min-h-screen text-white">
            <h1 className="text-3xl font-semibold p-3.5 headingText">Calculate Your Spent</h1>
            <div className="mt-32 border-2 border-white w-[400px] max-w-[calc(100%-2rem)] pb-5 rounded-lg mx-auto">
                <form onSubmit={form.handleSubmit}>
                    <p className="p-3 text-lg text-center">If your registration is eligible, a code was sent to <strong className="break-all">{registration.email}</strong>.</p>
                    <p className="px-5 text-sm text-center">Codes expire after 10 minutes. Wait at least one minute before requesting another.</p>
                    <div className="mt-5 px-5">
                        <label htmlFor="otp" className="block text-sm font-semibold mb-1">Registration code</label>
                        <input type="text" id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required className="rounded-lg px-2 bg-white h-8 w-full text-black" {...form.getFieldProps('otp')} />
                        {form.touched.otp && form.errors.otp && <p role="alert" className="text-red-400 font-semibold text-sm">{form.errors.otp}</p>}
                    </div>
                    <div className="mt-5 flex justify-center items-center gap-4">
                        <button type="submit" disabled={form.isSubmitting} className="bg-green-700 rounded-lg py-2 px-3">{form.isSubmitting ? 'Verifying...' : 'Submit'}</button>
                        <Link to="/sign-up" onClick={onCancel} className="underline">Request a new code</Link>
                    </div>
                </form>
            </div>
        </div>
    );
}
