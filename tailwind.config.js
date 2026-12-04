/** @type {import('tailwindcss').Config} */
export default {
  content: ["./client/index.html", "./client/src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '"Inter"', "system-ui", "sans-serif"],
        display: ['"Outfit"', '"Plus Jakarta Sans"', "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "Menlo", "monospace"],
      },
      colors: {
        brand: {
          red: "#E31E38",
          redDark: "#BA152B",
          redSoft: "#FFF0F2",
          leaf: "#10491E",
          leafSoft: "#EAF5ED",
          emerald: "#059649",
          lime: "#C8DB2A",
          cream: "#FCFBF7",
        },
      },
    },
  },
  plugins: [],
};
