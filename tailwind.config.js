/** @type {import('tailwindcss').Config} */
const neutralCharcoal = {
  50: '#f7f7f7',
  100: '#e3e4e4',
  200: '#c8caca',
  300: '#a4a7a7',
  400: '#868989',
  500: '#6b6e6e',
  600: '#494c4c',
  700: '#2a2c2c', // Inputs, pills, hover states
  800: '#202222', // Elevated cards, modals, dropdowns, table headers
  900: '#161717', // Primary cards, sidebar, topnav, panels
  950: '#111111', // Main app background canvas
};

export default {
  content: [
    './index.html',
    './src/**/*.{js,jsx,ts,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        slate: neutralCharcoal,
        gray: neutralCharcoal,
        zinc: neutralCharcoal,
        // Brand tokens mapped to charcoal theme
        'bg-base':    '#111111',
        'bg-surface': '#161717',
        'bg-card':    '#202222',
        'accent':     '#CCFF00',
        'emerald-gym': '#10B981',
        'ice':        '#38BDF8',
        'crimson':    '#EF4444',
      },
      animation: {
        'fade-in': 'fadeIn 0.2s ease-in-out',
        'slide-up': 'slideUp 0.25s ease-out',
      },
      keyframes: {
        fadeIn: {
          '0%':   { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%':   { transform: 'translateY(8px)', opacity: '0' },
          '100%': { transform: 'translateY(0)',   opacity: '1' },
        },
      },
    },
  },
  plugins: [],
};
