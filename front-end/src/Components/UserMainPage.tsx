import React from 'react'
import { useNavigate } from 'react-router-dom'

export default function UserMainPage() {

  const navigate = useNavigate()

  // Function to logout user
  const logOut = () => {
    localStorage.removeItem('token')
    navigate('/')
  }

  return (
    <div className='w-screen h-screen signUpCard'>
      <div className='flex justify-between'>
        <div className='text-3xl font-semibold p-3.5 headingText'>Calculate Your Spent</div>
        <div className='p-3.5'>
          <button className='bg-green-700 py-2 px-3 rounded-lg text-white font-semibold' onClick={logOut}>Log-Out</button>
        </div>
      </div>

      <div className='w-[500px] h-max pb-5 border-2 border-white rounded-lg mx-auto mt-32'>
        <div className='w-full px-5 mt-5'>
          <input type="text" name="userAmount" id="userAmount" className='bg-white rounded-lg w-full px-2 h-8 placeholder:text-black' placeholder='Amount' />
        </div>

        <div className='w-full px-5 mt-5'>
          <select name="amountType" id="amountType" className='rounded-lg w-full h-8'>
            <option value="def">Please Select</option>
            <option value="Debit">Debit</option>
            <option value="Credit">Credit</option>
          </select>
        </div>

        <div className='w-full px-5 mt-5'>
          <textarea name="" id="description" rows={5} className='w-full rounded-lg px-2 pt-1 placeholder:text-black' placeholder='Description'></textarea>
        </div>

        <div className='w-full px-5 mt-5'>
          <input type="date" name="spentDate" id="spentDate" className='w-full rounded-lg h-8 px-2' />
        </div>

        <div className='w-max mx-auto mt-5'>
          <button className='bg-green-700 rounded-lg py-2 px-3'>Submit</button>
        </div>
      </div>
    </div >
  )
}
