import express from 'express'
import { checkUser } from '../Controller/SignUp';
import { checkUserOtp } from '../Controller/CheckOtp';
import { userLogIn } from '../Controller/LogIn';
const route = express.Router()

route.post('/checkRegisterUser', checkUser)
route.post('/checkUserOtp', checkUserOtp)
route.post('/userLogIn', userLogIn)

export default route;