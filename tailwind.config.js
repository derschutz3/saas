/** @type {import('tailwindcss').Config} */

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    container: {
      center: true,
    },
    extend: {
      colors: {
        app: {
          bg: "#0A0E14",
          s1: "#111722",
          s2: "#1A2330",
          s3: "#242F3E",
          border: "#1E2836",
          borderStrong: "#2D3A4E",
          text: "#DDE3EC",
          muted: "#7A8699",
          faint: "#525C6E",
          primary: "#6366F1",
          primaryHover: "#7C7FF7",
          accent: "#F59E0B",
          success: "#22C55E",
          danger: "#EF4444",
          info: "#3B82F6",
        },
      },
      borderRadius: {
        panel: "12px",
      },
      fontFamily: {
        sans: [
          '"IBM Plex Sans"',
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          '"Segoe UI"',
          '"Noto Sans"',
          "Helvetica",
          "Arial",
          "sans-serif",
        ],
        mono: ['"IBM Plex Mono"', "ui-monospace", "SFMono-Regular", "Menlo", "Monaco", "Consolas", '"Liberation Mono"', "monospace"],
      },
    },
  },
  plugins: [],
};
