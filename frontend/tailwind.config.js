import colors from 'tailwindcss/colors'

// Neutral colours are *tokens* (CSS variables defined in src/index.css) so they can change with the
// theme: `bg-surface` is white in light mode and dark slate in dark mode – components don't need
// `dark:` variants for them. `<alpha-value>` keeps opacity modifiers working (e.g. bg-surface/80).
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  // Dark mode is switched by a `dark` class on <html> (set by the theme toggle), not by the OS.
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // One name for the brand colour, so the whole theme can be re-coloured in one place.
        brand: colors.blue,
        // Accent used for time/expiry (matches the clock in the logo).
        accent: colors.amber,
        canvas: token('canvas'), // page background
        surface: { DEFAULT: token('surface'), muted: token('surface-muted') }, // cards / tiles inside cards
        fg: { DEFAULT: token('fg'), soft: token('fg-soft'), muted: token('fg-muted') }, // text
        line: { DEFAULT: token('line'), strong: token('line-strong') }, // borders, rings
        hover: token('hover'), // hover backgrounds
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'Helvetica', 'Arial', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
