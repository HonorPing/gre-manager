/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./admin.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Vazirmatn", "system-ui", "Segoe UI", "Tahoma", "sans-serif"],
      },
      colors: {
        void: { 950: "#06080C", 900: "#0A0D13", 850: "#0D1219", 800: "#111823", 700: "#18202C", 600: "#222C3A" },
        accent: { 200: "#B6F5D8", 300: "#7FE9BC", 400: "#46D9A0", 500: "#23C089", 600: "#159A6B" },
        amberish: { 400: "#E8B85C" },
      },
      boxShadow: {
        card: "0 1px 0 rgba(255,255,255,0.04) inset, 0 12px 32px -20px rgba(0,0,0,0.9)",
        lift: "0 18px 44px -22px rgba(0,0,0,0.95)",
        glow: "0 0 0 1px rgba(70,217,160,0.18), 0 12px 40px -18px rgba(35,192,137,0.55)",
      },
      borderRadius: { xl2: "20px", xl3: "26px" },
    },
  },
  plugins: [],
};
