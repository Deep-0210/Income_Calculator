import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { VscEye, VscEyeClosed } from 'react-icons/vsc';
import { toast } from 'react-toastify';
import { errorMessage } from '../Service/Service';
import { Credentials } from './Types/Type';

const loginPassword = yup.string().max(1024, 'Password is too long').required('Password is required');
const registrationPassword = loginPassword.test('length', 'Use at least 15 characters', value => Array.from(value).length >= 15)
    .test('bytes', 'Password must be at most 72 UTF-8 bytes', value => new TextEncoder().encode(value).length <= 72);
const emailSchema = yup.string().trim().email('Enter a valid email address').max(254).required('Email is required');

interface CredentialsFormProps {
    registration?: boolean;
    onSubmit: (values: Credentials) => Promise<void>;
}

export default function CredentialsForm({ registration = false, onSubmit }: CredentialsFormProps) {
    const [showPassword, setShowPassword] = useState(false);
    const form = useFormik<Credentials>({
        initialValues: { email: '', password: '' },
        validationSchema: yup.object({
            email: emailSchema,
            password: registration ? registrationPassword : loginPassword,
        }),
        onSubmit: async (values, { resetForm }) => {
            try {
                await onSubmit({ email: values.email.trim().toLowerCase(), password: values.password });
                resetForm();
            } catch (error) {
                toast.error(errorMessage(error));
            }
        },
    });

    return (
        <div className="signUpCard min-h-screen text-white">
            <header className="flex justify-between items-center gap-3">
                <h1 className="text-3xl font-semibold p-3.5 headingText">Calculate Your Spent</h1>
                <Link className="bg-green-700 py-2 px-3 rounded-lg mr-3.5 whitespace-nowrap" to={registration ? '/' : '/sign-up'}>
                    {registration ? 'Log-In' : 'Sign-Up'}
                </Link>
            </header>
            <div className="w-[400px] max-w-[calc(100%-2rem)] mx-auto pb-5 mt-32 rounded-lg border-2 border-white">
                <form onSubmit={form.handleSubmit}>
                    <div className="w-full mt-5 px-5">
                        <label htmlFor="email" className="block font-semibold text-xs pb-1">Email</label>
                        <input type="email" id="email" autoComplete="email" required className="rounded-lg px-2 bg-white h-8 w-full text-black" {...form.getFieldProps('email')} />
                        {form.touched.email && form.errors.email && <p role="alert" className="text-red-400 font-semibold text-sm">{form.errors.email}</p>}
                    </div>
                    <div className="w-full mt-4 px-5">
                        <label htmlFor="password" className="block font-semibold text-xs pb-1">Password</label>
                        <div className="relative">
                            <input type={showPassword ? 'text' : 'password'} id="password" autoComplete={registration ? 'new-password' : 'current-password'} required className="rounded-lg pl-2 pr-10 bg-white h-8 w-full text-black" {...form.getFieldProps('password')} />
                            <button type="button" className="absolute right-2 top-1.5 text-black" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>
                                {showPassword ? <VscEye /> : <VscEyeClosed />}
                            </button>
                        </div>
                        {form.touched.password && form.errors.password && <p role="alert" className="text-red-400 font-semibold text-sm">{form.errors.password}</p>}
                    </div>
                    <div className="mt-5 w-max mx-auto">
                        <button className="bg-green-700 py-2 px-3 rounded-lg" type="submit" disabled={form.isSubmitting}>
                            {form.isSubmitting ? 'Please wait...' : registration ? 'Sign-Up' : 'Log-In'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
