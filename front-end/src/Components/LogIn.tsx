import { useNavigate } from 'react-router-dom';
import CredentialsForm from './CredentialsForm';
import { apiRequest } from '../Service/Service';
import { Credentials, MessageResponse } from './Types/Type';

export default function LogIn({ onAuthenticated }: { onAuthenticated: () => void }) {
    const navigate = useNavigate();
    async function login(values: Credentials) {
        await apiRequest<MessageResponse>('userLogIn', { method: 'POST', body: values, authenticated: false });
        onAuthenticated();
        navigate('/userPage', { replace: true });
    }
    return <CredentialsForm onSubmit={login} />;
}
