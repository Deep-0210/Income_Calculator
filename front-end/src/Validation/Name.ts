import * as yup from 'yup';

export const nameSchema = yup.string().trim().max(100, 'Use 100 characters or fewer')
    .matches(/^[^\x00-\x1f\x7f]*$/, 'Enter a valid name')
    .required('Name is required');
