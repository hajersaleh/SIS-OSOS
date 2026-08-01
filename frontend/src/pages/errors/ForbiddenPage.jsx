import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldOff } from 'lucide-react';

export default function ForbiddenPage() {
  const { t } = useTranslation();
  return (
    <div className="d-flex flex-column align-items-center justify-content-center text-center p-5" style={{ minHeight: '60vh' }}>
      <ShieldOff size={64} className="text-danger mb-3" aria-hidden="true" />
      <h1 className="h3 fw-bold mb-2">{t('errors.forbiddenTitle')}</h1>
      <p className="text-muted mb-4" style={{ maxWidth: 480 }}>
        {t('errors.forbiddenText')}
      </p>
      <Link to="/dashboard" className="btn btn-primary">
        {t('errors.backToDashboard')}
      </Link>
    </div>
  );
}
