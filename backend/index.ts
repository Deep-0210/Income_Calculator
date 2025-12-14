import express, { NextFunction, Request, Response } from 'express'
import mongoose from 'mongoose'
import cors from 'cors'
import route from './Routes/Route'
import dotenv from 'dotenv'
import fs from 'fs'
const app = express()
app.use(cors())
dotenv.config()
app.use(express.json())

const requestLogs = async (req: Request, res:Response, next: NextFunction) => {

    const log = new Date().toISOString().split("T")[0] + " | " + req.method + " | " + req.url + " | " + `Ip: ${req.ip}\n`

    fs.appendFile("logs.txt", log, "utf-8", (err) => {
        if (err) console.log("Error while adding log")
    })

    next();
}


mongoose.connect(`${process.env.MONGO_CONNECT_URL}/incomeManagement`).then(() => console.log("Database Connected.....")).catch((err) => console.log(err));
// app.use(requestLogs);
app.use('/', route)

app.listen(3010, () => {
    console.log("Server is running...")
});

export default app;