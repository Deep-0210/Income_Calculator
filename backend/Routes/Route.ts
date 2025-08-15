import express from 'express'
import { checkUser } from '../Controller/SignUp';
import { checkUserOtp } from '../Controller/CheckOtp';
import { userLogIn } from '../Controller/LogIn';
import { validateToken } from '../Middleware/Middleware';
import { addAmount, deleteUSerData, getAddedData, updateUserData } from '../Controller/AddAmount';
import { getLogs } from '../Controller/logs';
const route = express.Router()

route.post('/checkRegisterUser', checkUser)
route.post('/checkUserOtp', checkUserOtp)
route.post('/userLogIn', userLogIn)

route.use(validateToken)

route.get('/logs', getLogs)
route.post('/addAmount', addAmount)
route.get('/getAllData', getAddedData)
route.put('/updateUserData', updateUserData)
route.delete('/deleteUserData', deleteUSerData)

export default route;