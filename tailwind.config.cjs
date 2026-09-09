/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#f8f0dc",
        surface: "#fffdf7",
        ink: "#302719",
        muted: "#796b54",
        line: "#e5d7b7",
        gold: {
          50: "#fff5d3",
          100: "#f0dfa6",
          200: "#dbc17c",
          300: "#b28a36",
          500: "#d4af37",
          600: "#946914",
          700: "#77500e",
          800: "#62400b"
        }
      },
      boxShadow: {
        soft: "0 1px 0 rgba(255, 255, 255, .65) inset, 0 8px 30px rgba(125, 88, 24, .06)",
        lift: "0 24px 70px rgba(102, 74, 27, .18)"
      },
      borderRadius: {
        xl: "0.9rem",
        "2xl": "1.15rem"
      }
    }
  },
  plugins: []
};
