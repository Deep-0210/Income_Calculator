import { Request, Response } from 'express';
import { userRegisterModel } from '../Models/UserRegister';
import { validateProfile } from '../Validation/SignUpValidation';

export async function updateProfile(req: Request, res: Response): Promise<void> {
    const { error, value } = validateProfile(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }

    const result = await userRegisterModel.updateOne({ _id: res.locals.userId }, { $set: { name: value.name } }, { runValidators: true });
    if (result.matchedCount === 0) {
        res.status(404).json({ Message: 'Profile not found.' });
        return;
    }

    res.json({ name: value.name, email: res.locals.userEmail });
}
