import { Request, Response } from 'express';
import { userRegisterModel } from '../Models/UserRegister';
import { parseInput } from '../Utils/http';
import { validateProfile } from '../Validation/SignUpValidation';

export async function updateProfile(req: Request, res: Response): Promise<void> {
    const body = parseInput(validateProfile, req.body, res);
    if (!body) return;

    const result = await userRegisterModel.updateOne(
        { _id: res.locals.userId },
        { $set: { name: body.name } },
        { runValidators: true },
    );

    if (result.matchedCount === 0) {
        res.status(404).json({ Message: 'Profile not found.' });
        return;
    }

    res.json({ name: body.name, email: res.locals.userEmail });
}
