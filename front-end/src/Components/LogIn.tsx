import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom';
import * as yup from 'yup'
import { useFormik } from 'formik';
import { ToastContainer, toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { VscEyeClosed, VscEye } from 'react-icons/vsc'
import { postRequest } from '../Service/Service';
import { Data } from '../../Types/Type'

export default function LogIn() {

    const navigate = useNavigate()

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
    }

    // Function to print message in toastify
    const errorMessage = (data: string) => {
        toast.error(`${data}`, {
            className: "login-toast",
            position: toast.POSITION.BOTTOM_LEFT,
            autoClose: 3000
        });
    }

    // Function to validate user data
    const validateLogInData = yup.object({
        userEmail: yup.string().required("* Email is a required field").matches(/^[a-zA-Z0-9.]+@[a-zA-Z.]+\.[a-zA-Z]{2,4}$/, "* Invalid Email"),
        userPassword: yup.string().required("* Password is a required field").min(6, "* Password must be 6 characters long")
    });

    // [a-zA-Z0-9.]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}

    // Function to access formic for validation
    const { values, errors, handleBlur, handleChange, handleSubmit, touched } = useFormik({
        initialValues: { userEmail: "", userPassword: "" },
        validationSchema: validateLogInData,
        onSubmit: (values: Data) => {
            submitLogInData(values)
        }
    });

    // Function to submit userData
    const submitLogInData = (values: Data) => {
        const data = JSON.stringify({
            email: values.userEmail,
            password: values.userPassword
        });

        postRequest("userLogIn", data).then((res) => {
            responseMessage(res)
        }).catch((err) => {
            console.log(err)
        });
    };

    // Function to print error message
    const responseMessage = (err: any) => {
        if (err.Message.includes("Please check your email or password")) {
            errorMessage("Invalid Credentials")
        }
        else if (err.Message.includes("User Not Exist")) {
            errorMessage("User Not Found")
        }
        else if (err.Message.includes("Success")) {
            localStorage.setItem("token", err.token)
            navigate('/userPage')
        }
        else {
            errorMessage("Something Went Wrong");
        }
    };

    return (
        <div className='signUpCard w-screen h-screen text-white'>
            <div className='flex justify-between'>
                <div className='text-3xl font-semibold p-3.5 headingText'>Calculate Your Spent</div>
                <div className='p-3.5'>
                    <button className='bg-green-700 py-2 px-3 rounded-lg' type='submit'><Link to='/sign-up'>Sign-Up</Link></button>
                </div>
            </div>


            <div className='w-[400px] mx-auto h-max pb-5 mt-32 rounded-lg userCard border-2 border-white'>
                <form onSubmit={handleSubmit}>
                    {/* div to take email input from user */}
                    <div className='w-full mt-5 px-5'>
                        <div className='text-white font-semibold text-xs pb-1 ps-0.5'><span>Email</span></div>
                        <input type="email" name="userEmail" id="userEmail" value={values.userEmail} className='rounded-lg px-2 bg-white h-8 w-full placeholder:text-black placeholder:font-semibold text-black' placeholder='Email' onChange={handleChange} onBlur={handleBlur} />
                        <div className='text-red-700 font-semibold'><small>{touched.userEmail && errors.userEmail}</small></div>
                    </div>

                    {/* div to take password input from user */}
                    <div className='w-full mt-4 px-5 relative'>
                        <div className='text-white font-semibold text-xs pb-1 ps-0.5'><span>Password</span></div>
                        {passwdEye === 0 ? <div className='absolute right-0 pe-10 text-black mt-2 hover:cursor-pointer'><VscEyeClosed onClick={showHidePassword} /></div>
                            :
                            <div className='absolute right-0 pe-10 text-black mt-2 hover:cursor-pointer'><VscEye onClick={showHidePassword} /></div>
                        }
                        <input type="password" name="userPassword" id="userPassword" value={values.userPassword} className='rounded-lg px-2 bg-white h-8 w-full placeholder:text-black placeholder:font-semibold text-black' placeholder='Password' onChange={handleChange} onBlur={handleBlur} />
                        <div className='text-red-700 font-semibold'><small>{touched.userPassword && errors.userPassword}</small></div>
                    </div>

                    {/* log-in button */}
                    <div className='mt-5 w-max mx-auto'>
                        <button className='bg-green-700 py-2 px-3 rounded-lg' type='submit'>Log-In</button>
                    </div>
                </form>
            </div>

            <ToastContainer />
        </div>
    )
}
