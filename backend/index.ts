import express from 'express'
import mongoose from 'mongoose'
import cors from 'cors'
import route from './Routes/Route'
const app = express()
app.use(cors())
app.use(express.json())

mongoose.connect('mongodb://localhost:27017/incomeManagement').then(() => console.log("Database Connected.....")).catch((err) => console.log(err));

app.use('/', route)

app.listen(3010, () => {
    console.log("Server is running...")
});