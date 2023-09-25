import React, { useEffect } from 'react'
import * as Yup from 'yup'
import { useFormik } from 'formik'
import { Data } from '../../Types/Type'
import { useNavigate } from 'react-router-dom'
import { postRequest } from '../Service/Service'
import { ToastContainer, toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';

export default function CheckOtp({ userSignUpData }: { userSignUpData: Data[] }) {

    const navigate = useNavigate()

    useEffect(() => {
        if (!userSignUpData[0]?.userEmail) {
            navigate('/sign-up')
        }
        // eslint-disable-next-line
    }, [])

    // Function to validate OTP
    const validateOTP = Yup.object({
        OTP: Yup.string().required("* Please enter OTP")
    })

    // function to manage formic state and check for validation
    const { values, errors, handleChange, handleBlur, handleSubmit, touched } = useFormik({
        initialValues: { OTP: "" },
        validationSchema: validateOTP,
        onSubmit: (values) => {
            submitUserData(values.OTP)
        }
    });

    // Function to submit otp
    const submitUserData = (data: string) => {
        const Data = JSON.stringify({
            email: userSignUpData[0]?.userEmail,
            password: userSignUpData[0]?.userPassword,
            otp: data
        });

        postRequest("checkUserOtp", Data).then((res) => {
            if (res.Message.includes("Wrong OTP")) {
                errorMessage("Wrong OTP")
            }
            else {
                localStorage.setItem("token", res.Message)
                navigate('/userPage')
            }
        }).catch((err) => {
            console.log(err)
        })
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
        <div>
            <div className='signUpCard h-screen w-screen'>
                <div className='flex justify-between'>
                    <div className='text-3xl font-semibold p-3.5 headingText'>Calculate Your Spent</div>
                </div>
                <div className='mt-56 border-2 border-white w-[400px] h-max pb-5 rounded-lg mx-auto'>
                    <form onSubmit={handleSubmit}>
                        <div className='text-white p-3 text-lg text-center'>We sent your registration code on <span className='font-semibold text-xl'>{userSignUpData[0]?.userEmail}</span> </div>
                        <div className='mt-5 px-5'>
                            <input type="text" name="OTP" value={values.OTP} id="OTP" className='rounded-lg px-2 bg-white h-8 w-full placeholder:text-black placeholder:font-semibold text-black' placeholder='OTP' onChange={handleChange} onBlur={handleBlur} />
                            <div className='text-red-700 font-semibold'><small>{touched.OTP && errors.OTP}</small></div>
                        </div>

                        <div className='mt-5 w-max mx-auto'>
                            <button className='bg-green-700 rounded-lg py-2 px-3'>Submit</button>
                        </div>
                    </form>
                </div>
            </div>
            <ToastContainer />
        </div>
    )
}
