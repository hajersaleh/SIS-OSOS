import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { X, Clock, BookOpen, CheckCircle2 } from 'lucide-react';

import useApi from '../../hooks/useApi';

export default function ProgramDetailDrawer({ programId, onClose, onApply }) {
  const { t } = useTranslation();
  const api = useApi();

  const { data: program, isLoading } = useQuery({
    queryKey: ['public-program', programId],
    queryFn: async () => (await api.get(`/public/programs/${programId}`, { _isAuthCall: true })).data?.data,
  });

  const documents = (program?.criteria ?? [])
    .filter((c) => c.RequiredDocuments)
    .flatMap((c) => c.RequiredDocuments.split(/[,.]\s*/).map((d) => d.trim()).filter(Boolean));

  return (
    <>
      <div className="sis-portal-overlay" onClick={onClose} />
      <div className="sis-portal-drawer" role="dialog" aria-modal="true">
        <div className="sis-portal-drawer-head">
          <button type="button" className="sis-portal-drawer-close" onClick={onClose} aria-label={t('common.close')}>
            <X size={18} />
          </button>
          {isLoading || !program ? (
            <div className="sis-portal-drawer-title">{t('common.loading')}</div>
          ) : (
            <>
              <span className="sis-portal-drawer-tag">{program.ProgramType}</span>
              <h2 className="sis-portal-drawer-title">{program.ProgramName}</h2>
              <div className="sis-portal-drawer-meta">
                <span className="d-flex align-items-center gap-1"><Clock size={14} /> {program.DurationYears} {t('portal.programs.years')}</span>
                <span className="d-flex align-items-center gap-1"><BookOpen size={14} /> {program.CreditHoursRequired} {t('portal.programs.credits')}</span>
              </div>
            </>
          )}
        </div>

        {program && (
          <>
            <div className="sis-portal-drawer-body">
              <div className="sis-portal-drawer-section">
                <h4>{t('portal.drawer.about')}</h4>
                <p>{program.PublicDescription ?? t('portal.programs.noDescription')}</p>
              </div>
              <div className="sis-portal-drawer-section">
                <h4>{t('portal.drawer.eligibility')}</h4>
                <p>{program.PublicEligibility ?? t('portal.drawer.noEligibility')}</p>
              </div>
              {(program.requirements ?? []).length > 0 && (
                <div className="sis-portal-drawer-section">
                  <h4>{t('portal.drawer.requirements')}</h4>
                  <ul className="sis-portal-req-list">
                    {program.requirements.map((r, i) => (
                      <li key={i}>
                        <span>{r.Description}</span>
                        <span className={`sis-portal-req-badge ${r.IsMandatory ? 'mandatory' : 'optional'}`}>
                          {r.IsMandatory ? t('portal.drawer.mandatory') : t('portal.drawer.optional')}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {documents.length > 0 && (
                <div className="sis-portal-drawer-section">
                  <h4>{t('portal.drawer.documents')}</h4>
                  <ul className="sis-portal-doc-list">
                    {documents.map((doc) => (
                      <li key={doc}>
                        <CheckCircle2 size={16} />
                        {doc}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="sis-portal-drawer-footer">
              <button
                type="button"
                className="sis-portal-btn sis-portal-btn-primary"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => onApply(program)}
              >
                {t('portal.drawer.applyCta')}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
