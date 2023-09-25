import { NextFunction, Request, Response } from 'express'
import jwt, { JwtPayload } from 'jsonwebtoken'
import dotenv from 'dotenv'
dotenv.config()

export const validateToken = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const token = req.headers.token as string

        const decodeToken = await jwt.verify(token, `${process.env.JWT_ENCRYPT}`) as JwtPayload;

        if (decodeToken) {
            req.body.email = decodeToken.email
            next();
        }
    } catch (error) {
        res.status(401).json({ "Message": "Unauthorized Access" });
    }
}