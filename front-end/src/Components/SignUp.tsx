import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom';
import { postRequest } from '../Service/Service';
import { VscEyeClosed, VscEye } from 'react-icons/vsc'
import { useFormik } from 'formik';
import * as Yup from 'yup';
import { ToastContainer, toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { Data } from '../../Types/Type'

export default function SignUp({ signUpData }: { signUpData: Function }) {

    const navigate = useNavigate()

    // Function to validate user data
    const validatePassword = Yup.object({
        userEmail: Yup.string().required('* Email is a required field').matches(/^[a-zA-Z0-9.]+@[a-zA-Z]+\.[a-zA-Z]{2,5}$/, "* Invalid Email"),
        userPassword: Yup.string().required('* Password is a required field').min(6, "Password must be 6 character long").matches(/[a-z]/, "* Password requires a lowercase letter").matches(/[A-Z]/, "* Password requires an uppercase letter").matches(/[\d]/, "* Password requires a number").matches(/[@#$%]/, "* Password required a special character")
    });

    // formic to set and user data and validate data
    const { values, errors, handleBlur, handleChange, handleSubmit, touched } = useFormik({
        initialValues: { userEmail: "", userPassword: "" },
        validationSchema: validatePassword,
        onSubmit: (values: Data) => {
            signUpUser(values)
        }
    });

    // Function to submit sign-up data
    const signUpUser = (data: Data) => {
        const Data = JSON.stringify({
            email: data.userEmail,
            password: data.userPassword
        });

        postRequest("checkRegisterUser", Data).then((res) => {
            if (res.Message.includes("User Already Exist")) {
                errorMessage("User Already Exist");
            }
            else {
                signUpData(data)
                navigate('/check-otp')
            }
        }).catch((err) => {
            console.log(err)
            errorMessage("Something Went Wrong");
        });
    };

    // Function to show and hide password
    const [passwdEye, setPasswdWye] = useState(0)
    const showHidePassword = () => {
        const val = document.getElementById('userPassword') as HTMLInputElement;

        if (passwdEye === 0 && val?.type === "password") {
            setPasswdWye(1)
            val.type = "text";
        }
        else {
            setPasswdWye(0)
            val.type = "password";
        }
    };

    // Function to print error Message
    const errorMessage = (data: string) => {
        toast.error(`${data}`, {
            // className: "login-toast",
            position: toast.POSITION.BOTTOM_LEFT,
            autoClose: 3000
        });
    }

    return (
        <div className='signUpCard w-screen h-screen text-white'>
            <div className='flex justify-between'>
                <div className='text-3xl font-semibold p-3.5 headingText'>Calculate Your Spent</div>
                <div>
                    <div className='flex'>
                        <div className='pt-3 px-2'>
                            <button className='bg-green-700 py-2 px-3 rounded-lg' type='submit'><Link to='/'>log-in</Link></button>
                        </div>
                    </div>
                </div>
            </div>

            <div className='w-[400px] mx-auto h-max pb-5 mt-32 rounded-lg userCard border-2 border-white'>
                <form onSubmit={handleSubmit}>

                    {/* div to take email input */}
                    <div className='w-full mt-5 px-5'>
                        <div className='text-white font-semibold text-xs pb-1 ps-0.5'><span>Email</span></div>
                        <input type="email" name="userEmail" id="userEmail" value={values.userEmail} className='rounded-lg px-2 bg-white h-8 w-full placeholder:text-black placeholder:font-semibold text-black' placeholder='Email' onChange={handleChange} onBlur={handleBlur} />
                        <div className='text-sm text-red-700 font-semibold mt-1'>{touched.userEmail && errors.userEmail}</div>
                    </div>

                    {/* div for password input */}
                    <div className='w-full mt-4 px-5 relative'>
                        <div className='text-white font-semibold text-xs pb-1 ps-0.5'><span>Password</span></div>

                        {passwdEye === 0 ?
                            <div className='absolute right-0 pe-10 text-black pt-2.5 hover:cursor-pointer'><VscEyeClosed onClick={showHidePassword} /></div>
                            :
                            <div className='absolute right-0 pe-10 text-black pt-2.5 hover:cursor-pointer'><VscEye onClick={showHidePassword} /></div>}

                        <input type="password" name="userPassword" value={values.userPassword} id="userPassword" className='rounded-lg px-2 bg-white h-8 w-full placeholder:text-black placeholder:font-semibold text-black' placeholder='Password' onChange={handleChange} onBlur={handleBlur} />
                        <div className='text-sm text-red-700 font-semibold mt-1'>{touched.userPassword && errors.userPassword}</div>
                    </div>

                    {/* div for submit button */}
                    <div className='mt-5 w-max mx-auto'>
                        <button className='bg-green-700 py-2 px-3 rounded-lg' type='submit'>Sign-Up</button>
                    </div>
                </form>
            </div>
            <ToastContainer />
        </div>
    )
}
