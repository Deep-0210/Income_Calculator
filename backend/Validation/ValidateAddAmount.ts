import joi from 'joi'

export const validateAddAmount = (data: object) => {
    const validateData = joi.object({
        amount: joi.number().required(),
        amountType: joi.string().required(),
        description: joi.string().allow(""),
        amountDate: joi.string().required()
    });

    return validateData.validate(data)
}