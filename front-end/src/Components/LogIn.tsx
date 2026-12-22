import { useNavigate } from 'react-router-dom';
import CredentialsForm from './CredentialsForm';
import { apiRequest } from '../Service/Service';
import { Credentials, SessionResponse, UserProfile } from './Types/Type';

export default function LogIn({ onAuthenticated }: { onAuthenticated: (profile: UserProfile) => void }) {
    const navigate = useNavigate();
    async function login(values: Credentials) {
        const result = await apiRequest<SessionResponse>('auth/session', { method: 'POST', body: values, authenticated: false });
        onAuthenticated(result.user);
        navigate('/dashboard', { replace: true });
    }
    return <CredentialsForm onSubmit={login} />;
}
