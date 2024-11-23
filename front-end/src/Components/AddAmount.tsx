import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useFormik } from 'formik'
import * as yup from 'yup'
import { AddAmount, EditData } from './Types/Type'
import { postRequest, putRequest } from '../Service/Service'
import { ToastContainer, toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import DataPrint from './DataPrint'

export default function UserMainPage() {

  const navigate = useNavigate()

  useEffect(() => {
    const token = localStorage.getItem("token")
    if (!token) {
      navigate('/')
    }
  }, [])

  // Function to logout user
  const logOut = () => {
    localStorage.removeItem('token')
    navigate('/')
  };

  // Function to validate user entered data
  const validateUserData = yup.object({
    userAmount: yup.string().required("* Amount is a required field").matches(/^[\d]+$/, "* First Name should be numbers only"),
    amountType: yup.string().required("* Spent-type is a required field").notOneOf(['def'], '* Spent-type is a required field'),
    description: yup.string(),
    spentDate: yup.date().required("* Date is a required field")
  });

  // Formik state for store value and validate value
  const { values, errors, setValues, handleChange, handleSubmit, handleBlur, touched } = useFormik({
    initialValues: { userAmount: "", amountType: "", description: "", spentDate: "" },
    validationSchema: validateUserData,
    onSubmit: () => {
      if (enableEdit === 1) {
        updateUserData(values)
      }
      else {
        submitSpentData(values)
      }
    }
  });

  // Function to submit data
  const [apiCall, setApiCall] = useState(0)
  const submitSpentData = (data: AddAmount) => {
    const Data = JSON.stringify({
      amount: data.userAmount,
      amountType: data.amountType,
      description: data.description,
      amountDate: data.spentDate
    })

    postRequest("addAmount", Data).then((res) => {
      if (res.Message.includes("Data Added Successfully")) {
        values.userAmount = ""
        values.amountType = ""
        values.description = ""
        values.spentDate = ""
        successMessage("Data Added Successfully")
        setApiCall(1)
        setTimeout(() => {
          setApiCall(0)
        }, 200)
      }
      else {
        errorMessage("Something Went Wrong");
      }
    }).catch((err) => {
      errorMessage("Something Went Wrong");
    })
  };

  // Function to update user data
  const updateUserData = (data: AddAmount) => {
    const Data = JSON.stringify({
      id: editId,
      amount: data.userAmount,
      amountType: data.amountType,
      description: data.description,
      amountDate: data.spentDate
    });

    putRequest('updateUserData', Data).then((res) => {
      if (res.Message.includes("Data Updated Successfully")) {
        successMessage("Data Updated Successfully");
        values.userAmount = ""
        values.amountType = ""
        values.description = ""
        values.spentDate = ""
        setApiCall(1)
        setTimeout(() => {
          setApiCall(0)
        }, 200)
      }
    }).catch((err) => {
      errorMessage("Something Went Wrong")
    })
  }

  // Function to print error Message
  const errorMessage = (data: string) => {
    toast.error(`${data}`, {
      // className: "login-toast",
      position: toast.POSITION.BOTTOM_LEFT,
      autoClose: 3000
    });
  };

  // Function to print success Message
  const successMessage = (data: string) => {
    toast.success(`${data}`, {
      // className: "login-toast",
      position: toast.POSITION.BOTTOM_LEFT,
      autoClose: 3000
    });
  };

  // Function to set user data when user click on edit button
  const [enableEdit, setEnableEdit] = useState<number>(0)
  const [editId, setEditId] = useState<string>('')
  const userData = (e: Array<EditData>) => {
    if (e[0]) {
      setEnableEdit(1)
      setEditId(e[0]?._id)
      const value = {
        description: e[0]?.description,
        userAmount: (e[0]?.amount)?.toString(),
        amountType: e[0]?.amountType,
        spentDate: e[0]?.date
      }
      setValues(value)
    }
  }

  // Function to print success message on delete user data
  const deleteApiCall = (e: number) => {
    if (e === 1) {
      successMessage("Data Deleted Successfully")
    }
    else {
      errorMessage("Something Went Wrong")
    }
  }

  return (
    <div className='w-screen h-screen signUpCard'>
      <div className='flex justify-between'>
        <div className='text-3xl font-semibold p-3.5 headingText'>Calculate Your Spent</div>
        <div className='p-3.5'>
          <button className='bg-green-700 py-2 px-3 rounded-lg text-white font-semibold' onClick={logOut}>Log-Out</button>
        </div>
      </div>

      <div className='w-[500px] h-max pb-5 border-2 border-white rounded-lg mx-auto mt-14'>
        <form onSubmit={handleSubmit}>
          <div className='w-full px-5 mt-5'>
            <input type="text" name="userAmount" value={values.userAmount} id="userAmount" className='bg-white rounded-lg w-full px-2 h-8 placeholder:text-black' placeholder='Amount' onChange={handleChange} onBlur={handleBlur} />
            <div className='text-red-700 font-semibold'><small>{touched.userAmount && errors.userAmount}</small></div>
          </div>

          <div className='w-full px-5 mt-5'>
            <select name="amountType" value={values.amountType} id="amountType" className='rounded-lg w-full h-8' onChange={handleChange} onBlur={handleBlur}>
              <option value="def">Please Select</option>
              <option value="Debit">Debit</option>
              <option value="Credit">Credit</option>
            </select>
            <div className='text-red-700 font-semibold'><small>{touched.amountType && errors.amountType}</small></div>
          </div>

          <div className='w-full px-5 mt-5'>
            <textarea name="description" value={values.description} id="description" rows={3} className='w-full rounded-lg px-2 pt-1 placeholder:text-black' placeholder='Description' onChange={handleChange} onBlur={handleBlur} />
            <div className='text-red-700 font-semibold'><small>{touched.description && errors.description}</small></div>
          </div>

          <div className='w-full px-5 mt-5'>
            <input type="date" name="spentDate" value={values.spentDate} max={new Date().toISOString().split('T')[0]} id="spentDate" className='w-full rounded-lg h-8 px-2' onChange={handleChange} onBlur={handleBlur} />
            <div className='text-red-700 font-semibold'><small>{touched.spentDate && errors.spentDate}</small></div>
          </div>

          <div className='w-max mx-auto mt-5'>
            {enableEdit === 1 ? <button className='bg-green-700 rounded-lg py-2 px-3'>Save</button> : <button className='bg-green-700 rounded-lg py-2 px-3'>Submit</button>}
          </div>

        </form>
      </div>
      <ToastContainer />

      <div className='mt-24'>
        <DataPrint apiCall={apiCall} userData={userData} deleteApiCall={deleteApiCall} />
      </div>
    </div >
  )
}
