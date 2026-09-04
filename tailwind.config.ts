import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#f5f4ef",
        surface: "#fffefa",
        ink: "#202522",
        muted: "#6f746f",
        line: "#dedfd9",
        emerald: {
          50: "#eef8f2",
          100: "#d9eee1",
          500: "#2e8b61",
          600: "#23704e",
          700: "#1c593f"
        }
      },
      boxShadow: {
        soft: "0 1px 2px rgba(27, 39, 31, .04), 0 8px 30px rgba(27, 39, 31, .04)",
        lift: "0 18px 50px rgba(27, 39, 31, .12)"
      },
      borderRadius: {
        xl: "0.9rem",
        "2xl": "1.15rem"
      }
    }
  },
  plugins: []
} satisfies Config;
