import { useNavigate } from 'react-router-dom';
import CredentialsForm from './CredentialsForm';
import { apiRequest, ApiError } from '../Service/Service';
import { RegistrationCredentials, MessageResponse, PendingRegistration } from './Types/Type';

export default function SignUp({ onRegistration }: { onRegistration: (registration: PendingRegistration) => void }) {
    const navigate = useNavigate();
    async function register(values: RegistrationCredentials) {
        const result = await apiRequest<MessageResponse & { registrationToken: string }>('auth/registrations', {
            method: 'POST', body: values, authenticated: false,
        });
        if (!/^[a-f0-9]{64}$/i.test(result.registrationToken)) throw new ApiError('The server returned an invalid registration response.', 500);
        onRegistration({ email: values.email, registrationToken: result.registrationToken, requestedAt: Date.now() });
        navigate('/verify-email');
    }
    return <CredentialsForm registration onSubmit={register} />;
}
