/**
 * AdmissionsPortalPage
 * ----------------------------------------------------------------------------
 * Public (no-login) admissions portal at /main — the site's landing page for
 * anonymous visitors (see ProtectedRoute.jsx: an unauthenticated "/" visit
 * redirects here). Editorial "academic
 * prestige" design: alternating full-bleed navy/parchment sections, large
 * Fraunces display type, gold accents — continues LoginPage's established
 * brand treatment as the app's other "designed moment" surface, not a
 * generic operational screen.
 *
 * Every apiClient call here passes `_isAuthCall: true` — without it, a real
 * 401 from this page's own endpoints (e.g. an expired OTP-verification
 * token) would trip the shared axios interceptor's silent-refresh path,
 * which fails (no session exists for an anonymous visitor) and dispatches
 * `sis:session-expired`, force-navigating this public page to /auth/login.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, GraduationCap, LogIn, Clock, BookOpen, Users, TrendingUp, Mail } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useOrgTheme from '../../hooks/useOrgTheme';
import useCountUp from './useCountUp';
import LanguageSwitcher from '../../components/common/LanguageSwitcher';
import ThemeToggle from '../../components/common/ThemeToggle';
import ProgramDetailDrawer from './ProgramDetailDrawer';
import ApplicationModal from './ApplicationModal';
import StatusCheckModal from './StatusCheckModal';
import VoiceAgentWidget, { RobotIcon } from './VoiceAgentWidget';
import './AdmissionsPortalPage.css';
import './AdmissionsPortalModals.css';

function slugifyOrgName(name) {
  const slug = (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 28);
  return slug || 'admissions';
}

function useReveal() {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          node.classList.add('is-visible');
          observer.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return ref;
}

function StatTile({ icon: Icon, accent, value, suffix = '', label }) {
  const [ref, display] = useCountUp(value);
  return (
    <div className="sis-portal-stat-card" ref={ref}>
      <span className={`sis-portal-stat-icon sis-portal-stat-icon--${accent}`}>
        <Icon size={20} />
      </span>
      <div className="sis-portal-stat-num">
        {display}
        <span className="accent">{suffix}</span>
      </div>
      <div className="sis-portal-stat-label">{label}</div>
    </div>
  );
}

export default function AdmissionsPortalPage() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const branding = useOrgTheme();
  const [scrolled, setScrolled] = useState(false);
  const [selectedProgramId, setSelectedProgramId] = useState(null);
  const [applyProgram, setApplyProgram] = useState(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [statusModalOpen, setStatusModalOpen] = useState(false);

  const aboutRef = useReveal();
  const programsRef = useReveal();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const { data: programs = [] } = useQuery({
    queryKey: ['public-programs'],
    queryFn: async () => (await api.get('/public/programs', { _isAuthCall: true })).data?.data ?? [],
  });

  const { data: stats } = useQuery({
    queryKey: ['public-stats'],
    queryFn: async () => (await api.get('/public/stats', { _isAuthCall: true })).data?.data,
  });

  const contactEmail = useMemo(
    () => `admissions@${slugifyOrgName(branding?.name)}.edu`,
    [branding?.name],
  );

  const scrollTo = (id) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="sis-portal" dir={i18n.dir()}>
      <nav className={`sis-portal-nav ${scrolled ? 'is-scrolled' : ''}`}>
        <a href="#top" className="sis-portal-brand">
          <span className="sis-portal-brand-mark">
            {branding?.logoUrl ? <img src={branding.logoUrl} alt="" /> : <GraduationCap size={20} />}
          </span>
          <span className="sis-portal-brand-name">{branding?.name ?? t('portal.appName')}</span>
        </a>
        <div className="sis-portal-nav-links">
          <button type="button" className="sis-portal-nav-link" onClick={() => scrollTo('about')}>{t('portal.nav.about')}</button>
          <button type="button" className="sis-portal-nav-link" onClick={() => scrollTo('programs')}>{t('portal.nav.programs')}</button>
          <button type="button" className="sis-portal-nav-link" onClick={() => setStatusModalOpen(true)}>{t('portal.nav.checkStatus')}</button>
          <div className="sis-portal-nav-controls">
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
          <Link to="/auth/login" className="sis-portal-nav-cta">
            <LogIn size={15} /> {t('portal.nav.login')}
          </Link>
        </div>
        <div className="sis-portal-nav-mobile-group">
          <button type="button" className="sis-portal-nav-link" onClick={() => setStatusModalOpen(true)}>{t('portal.nav.checkStatus')}</button>
          <div className="sis-portal-nav-controls">
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
          <Link to="/auth/login" className="sis-portal-nav-cta sis-portal-nav-cta-mobile">
            <LogIn size={15} />
          </Link>
        </div>
      </nav>

      <header id="top" className="sis-portal-hero">
        <div
          className={`sis-portal-hero-bg ${!branding?.loginBackgroundUrl ? 'sis-portal-hero-bg--fallback' : ''}`}
          style={branding?.loginBackgroundUrl ? { backgroundImage: `url(${branding.loginBackgroundUrl})` } : undefined}
        />
        <div className="sis-portal-hero-scrim" />
        <div className="sis-portal-hero-grain" />

        <div className="sis-portal-hero-content">
          <div className="sis-portal-hero-eyebrow">
            <span className="sis-portal-hero-eyebrow-dot" />
            {t('portal.hero.eyebrow')}
          </div>
          <h1 className="sis-portal-hero-title">
            {t('portal.hero.titleLine1')} <em>{t('portal.hero.titleEmphasis')}</em>
          </h1>
          <p className="sis-portal-hero-sub">{t('portal.hero.subtitle')}</p>
          <div className="sis-portal-hero-actions">
            <button type="button" className="sis-portal-btn sis-portal-btn-primary" onClick={() => scrollTo('programs')}>
              {t('portal.hero.ctaPrograms')} <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </header>

      <section className="sis-portal-stats">
        <div className="sis-portal-stats-grid">
          <StatTile icon={Users} accent="primary" value={stats?.ActiveStudents} label={t('portal.stats.activeStudents')} />
          <StatTile icon={GraduationCap} accent="secondary" value={stats?.TotalGraduates} label={t('portal.stats.graduates')} />
          <StatTile icon={TrendingUp} accent="primary" value={stats?.GraduationRatePercent} suffix="%" label={t('portal.stats.graduationRate')} />
          <StatTile icon={BookOpen} accent="secondary" value={stats?.OpenPrograms} label={t('portal.stats.openPrograms')} />
        </div>
      </section>

      <section id="about" className="sis-portal-about sis-portal-reveal" ref={aboutRef}>
        <div className="sis-portal-about-grid">
          <div>
            <span className="sis-portal-eyebrow">{t('portal.about.eyebrow')}</span>
            <h2 className="sis-portal-h2 sis-portal-serif">{t('portal.about.title')}</h2>
          </div>
          <div>
            <div className="sis-portal-about-body">
              <p>{t('portal.about.paragraph1', { org: branding?.name ?? t('portal.appName') })}</p>
              <p>{t('portal.about.paragraph2')}</p>
            </div>
            <div className="sis-portal-about-facts">
              <div className="sis-portal-about-fact">
                <div className="sis-portal-about-fact-num">{stats?.TotalFaculties ?? '-'}</div>
                <div className="sis-portal-about-fact-label">{t('portal.about.faculties')}</div>
              </div>
              <div className="sis-portal-about-fact">
                <div className="sis-portal-about-fact-num">{stats?.TotalCampuses ?? '-'}</div>
                <div className="sis-portal-about-fact-label">{t('portal.about.campuses')}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="programs" className="sis-portal-programs sis-portal-reveal" ref={programsRef}>
        <div className="sis-portal-programs-head">
          <div>
            <span className="sis-portal-eyebrow">{t('portal.programs.eyebrow')}</span>
            <h2 className="sis-portal-h2 sis-portal-serif">{t('portal.programs.title')}</h2>
          </div>
        </div>
        <div className="sis-portal-programs-grid">
          {programs.map((p) => (
            <div key={p.ProgramId} className="sis-portal-card" onClick={() => setSelectedProgramId(p.ProgramId)} role="presentation">
              <span className="sis-portal-card-tag">{p.ProgramType}</span>
              <h3 className="sis-portal-card-title">{p.ProgramName}</h3>
              <p className="sis-portal-card-desc">{p.PublicDescription ?? t('portal.programs.noDescription')}</p>
              <div className="sis-portal-card-meta">
                <span className="d-flex align-items-center gap-1"><Clock size={13} /> {p.DurationYears} {t('portal.programs.years')}</span>
                <span className="d-flex align-items-center gap-1"><BookOpen size={13} /> {p.CreditHoursRequired} {t('portal.programs.credits')}</span>
              </div>
              <span className="sis-portal-card-cta">{t('portal.programs.viewCta')} <ArrowRight size={15} /></span>
            </div>
          ))}
          {programs.length === 0 && (
            <div className="text-muted">{t('portal.programs.none')}</div>
          )}
        </div>
      </section>

      <footer className="sis-portal-footer">
        <div className="sis-portal-footer-top">
          <div className="sis-portal-footer-col">
            <div className="sis-portal-footer-brand">
              <GraduationCap size={20} />
              {branding?.name ?? t('portal.appName')}
            </div>
            <p className="sis-portal-footer-tagline">{t('portal.footer.tagline')}</p>
          </div>

          <div className="sis-portal-footer-col">
            <span className="sis-portal-footer-col-head">{t('portal.footer.linksHead')}</span>
            <div className="sis-portal-footer-links">
              <button type="button" onClick={() => scrollTo('about')}>{t('portal.nav.about')}</button>
              <button type="button" onClick={() => scrollTo('programs')}>{t('portal.nav.programs')}</button>
              <button type="button" onClick={() => setStatusModalOpen(true)}>{t('portal.nav.checkStatus')}</button>
              <Link to="/auth/login">{t('portal.nav.login')}</Link>
            </div>
          </div>

          <div className="sis-portal-footer-col">
            <span className="sis-portal-footer-col-head">{t('portal.footer.contactHead')}</span>
            <div className="sis-portal-footer-contact">
              <a className="sis-portal-footer-contact-row" href={`mailto:${contactEmail}`}>
                <Mail size={15} /> {contactEmail}
              </a>
              <button type="button" className="sis-portal-footer-contact-row" onClick={() => setVoiceOpen(true)}>
                <RobotIcon size={18} /> {t('portal.footer.talkToUs')}
              </button>
            </div>
          </div>
        </div>
        <div className="sis-portal-footer-bottom">
          <span>{t('portal.footer.copyright', { year: new Date().getFullYear(), org: branding?.name ?? t('portal.appName') })}</span>
        </div>
      </footer>

      {selectedProgramId && (
        <ProgramDetailDrawer
          programId={selectedProgramId}
          onClose={() => setSelectedProgramId(null)}
          onApply={(program) => {
            setSelectedProgramId(null);
            setApplyProgram(program);
          }}
        />
      )}

      {applyProgram && (
        <ApplicationModal program={applyProgram} onClose={() => setApplyProgram(null)} />
      )}

      {statusModalOpen && (
        <StatusCheckModal onClose={() => setStatusModalOpen(false)} />
      )}

      <VoiceAgentWidget open={voiceOpen} onOpenChange={setVoiceOpen} />
    </div>
  );
}
