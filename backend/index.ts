import express from 'express'
import mongoose from 'mongoose'
import cors from 'cors'
import route from './Routes/Route'
import dotenv from 'dotenv'
const app = express()
app.use(cors())
dotenv.config()
app.use(express.json())

mongoose.connect(`${process.env.MONGO_CONNECT_URL}/incomeManagement`).then(() => console.log("Database Connected.....")).catch((err) => console.log(err));
app.use('/', route)

app.listen(3010, () => {
    console.log("Server is running...")
});