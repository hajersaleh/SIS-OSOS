/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  // `tw-` prefix keeps Tailwind utilities from colliding with Bootstrap 5 class
  // names (both ship `.d-none`-style helpers, flex, grid, spacing, etc.).
  prefix: 'tw-',
  // Preflight is disabled: Bootstrap 5's Reboot owns the base reset, so we avoid
  // double-resets and specificity fights. Tailwind is used for utilities only.
  corePlugins: {
    preflight: false,
  },
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#1E3A5F',
          dark: '#152a45',
          light: '#2E4A6F',
        },
        secondary: {
          DEFAULT: '#C8922A',
          light: '#dcae4d',
        },
        success: '#28A745',
        warning: '#FFC107',
        danger: '#DC3545',
        info: '#17A2B8',
        sidebar: {
          DEFAULT: '#1E3A5F',
          hover: '#2E4A6F',
          active: '#C8922A',
        },
        muted: '#6C757D',
        surface: '#FFFFFF',
        canvas: '#F8F9FA',
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 3px rgba(16, 24, 40, 0.1), 0 1px 2px rgba(16, 24, 40, 0.06)',
        'card-hover': '0 4px 12px rgba(16, 24, 40, 0.12)',
        dropdown: '0 8px 24px rgba(16, 24, 40, 0.16)',
      },
      borderRadius: {
        card: '0.5rem',
      },
      spacing: {
        navbar: '64px',
        sidebar: '240px',
        'sidebar-collapsed': '60px',
      },
      zIndex: {
        navbar: '1030',
        sidebar: '1035',
        backdrop: '1040',
      },
    },
  },
  plugins: [],
};
