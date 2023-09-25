import express from 'express'
import { checkUser } from '../Controller/SignUp';
import { checkUserOtp } from '../Controller/CheckOtp';
const route = express.Router()

route.post('/checkRegisterUser', checkUser)
route.post('/checkUserOtp', checkUserOtp)

export default route;