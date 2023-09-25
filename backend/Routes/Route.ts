import express from 'express'
import { checkUser } from '../Controller/SignUp';
import { checkUserOtp } from '../Controller/CheckOtp';
import { userLogIn } from '../Controller/LogIn';
import { validateToken } from '../Middleware/Middleware';
import { addAmount, getAddedData } from '../Controller/AddAmount';
const route = express.Router()

route.post('/checkRegisterUser', checkUser)
route.post('/checkUserOtp', checkUserOtp)
route.post('/userLogIn', userLogIn)

route.use(validateToken)

route.post('/addAmount', addAmount)
route.get('/getAllData',getAddedData)

export default route;