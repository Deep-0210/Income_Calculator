import React, { useState } from 'react';
import './App.css';
import { Route, BrowserRouter as Router, Routes } from 'react-router-dom';
import LogIn from './Components/LogIn';
import SignUp from './Components/SignUp';
import CheckOtp from './Components/CheckOtp';
import { Data } from './Components/Types/Type';
import UserMainPage from './Components/AddAmount';

function App() {
  const [userSignUpData, setUserSignUpData] = useState<Data[]>([])
  const signUpData = (data: Data) => {
    setUserSignUpData((userSignUpData) => [...userSignUpData, data])
  }
  return (
    <Router>
      <Routes>
        <Route path='/' element={<LogIn />} />
        <Route path='/sign-up' element={<SignUp signUpData={signUpData} />} />
        <Route path='/check-otp' element={<CheckOtp userSignUpData={userSignUpData} />} />
        <Route path='/userPage' element={<UserMainPage />} />
      </Routes>
    </Router>
  );
}

export default App;
