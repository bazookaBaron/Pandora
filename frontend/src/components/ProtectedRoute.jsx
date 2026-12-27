import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { authPathFor } from '../lib/returnTo'

export default function ProtectedRoute({ children }) {
    const { session, loading } = useAuth()
    const location = useLocation()

    if (loading) {
        return (
            <div className="loading-screen">
                <div className="spinner-lg"></div>
            </div>
        )
    }

    if (!session) {
        return <Navigate to={authPathFor(location)} replace />
    }

    return children
}
