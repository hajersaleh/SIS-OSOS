import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import LoadingScreen from '@/components/routing/LoadingScreen';

/**
 * Gate for authenticated routes. Redirects unauthenticated users to the login
 * page, preserving the attempted location so they can be sent back after login.
 * A bare "/" visit is the one exception: that's the site's public entry point,
 * so an anonymous visitor lands on the /main portal instead of a bare login form.
 */
export default function ProtectedRoute({ children }) {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <LoadingScreen />;

  if (!isAuthenticated) {
    if (location.pathname === '/') {
      return <Navigate to="/main" replace />;
    }
    return <Navigate to="/auth/login" replace state={{ from: location }} />;
  }

  return children;
}
