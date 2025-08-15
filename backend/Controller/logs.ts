import { Request, Response } from 'express'
import fs from 'fs'

export const getLogs = async (req: Request, res: Response) => {
    try {
        if (req?.body?.email === "deep485386@gmail.com") {
            fs.readFile("logs.txt", "utf-8", (err, data) => {
                if (err) {
                    console.log("Error while reading the logs file");
                };

                console.log(data)

                res.status(200).jsonp({ data: data.split("\n") });
            });
        }
    } catch (error) {
        res.status(500).json({ message: "Error while read the log file", error })
    }
}