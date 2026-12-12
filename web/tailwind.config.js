/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Vazirmatn", "system-ui", "Segoe UI", "Tahoma", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "JetBrains Mono", "Menlo", "monospace"],
      },
      colors: {
        /* Signal Deck surfaces */
        ink: { 950: "#080B0F", 900: "#0B0F14", 850: "#0E141B", 800: "#111820", 700: "#161F29", 600: "#1D2833" },
        /* one accent: live signal green */
        brand: { 300: "#7FEBC8", 400: "#5FE0B6", 500: "#3FD1A0", 600: "#2FB489", 700: "#249070" },
        /* neutrals remapped so every screen shares one ramp */
        slate: {
          50: "#F7FAFC",
          100: "#F3F7FA",
          200: "#E6EDF3",
          300: "#C7D3DD",
          400: "#9DAEBC",
          500: "#7C8B99",
          600: "#5C6A77",
          700: "#3B4753",
          800: "#222D38",
          900: "#111820",
        },
        signal: { warn: "#E8B45C", danger: "#F2777A", info: "#7AB5F5" },
      },
      fontSize: {
        "2xs": ["10.5px", { lineHeight: "1.5" }],
        display: ["30px", { lineHeight: "1.25", letterSpacing: "-0.02em" }],
      },
      borderRadius: { card: "10px", control: "8px" },
      boxShadow: {
        card: "0 1px 0 rgba(255,255,255,.035) inset, 0 18px 40px -32px rgba(0,0,0,.95)",
        lift: "0 24px 60px -32px rgba(0,0,0,.9)",
      },
      keyframes: {
        shimmer: { "100%": { transform: "translateX(-100%)" } },
        rise: { "0%": { opacity: "0", transform: "translateY(4px)" }, "100%": { opacity: "1", transform: "none" } },
      },
      animation: { rise: "rise .24s ease-out both" },
    },
  },
  plugins: [],
};
