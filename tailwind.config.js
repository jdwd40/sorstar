/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    // The usual widths at normal text size. In em they move with the reader's own
    // text size, so large text gets the layout a narrow screen gets.
    screens: { sm: '40em', md: '48em', lg: '64em', xl: '80em', '2xl': '96em' },
    extend: {},
  },
  plugins: [],
}
