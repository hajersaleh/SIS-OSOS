import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Compass } from 'lucide-react';

export default function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="d-flex flex-column align-items-center justify-content-center text-center p-5" style={{ minHeight: '60vh' }}>
      <Compass size={64} className="text-primary mb-3" aria-hidden="true" />
      <h1 className="h3 fw-bold mb-2">{t('errors.notFoundTitle')}</h1>
      <p className="text-muted mb-4" style={{ maxWidth: 480 }}>
        {t('errors.notFoundText')}
      </p>
      <Link to="/dashboard" className="btn btn-primary">
        {t('errors.backToDashboard')}
      </Link>
    </div>
  );
}
