/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Phase 4.0 — Strata design tokens. Slate base + 9 semantic
        // accents (one per metric category) + 4 state colors. Mirrors
        // the design system pinned in
        // docs/adr/0005-symbol-centric-dashboard.md.
        strata: {
          // 9-step slate base (dark theme).
          canvas: "#0a0d12", // page background
          surface: "#0e1116", // cards / panels
          raise: "#141923", // raised / hover
          line: "#1f2630", // hairline rules
          border: "#2a3343", // card border
          muted: "#7a8494", // meta / labels: 4.5:1 or more on canvas, surface and raise (axe, 2026-12-20; was #5a6473, 2.9-3.3:1)
          dim: "#8892a0", // secondary text
          fg: "#e6e9ef", // body text
          hi: "#f5f7fb", // headings

          // 9 category accents — same chroma + lightness, hue rotation.
          // Locked to backend metric categories so colors carry meaning.
          valuation: "#6cb6ff",
          quality: "#7ad0a6",
          growth: "#c2d97a",
          cashflow: "#e8c277",
          balance: "#e89c6f",
          earnings: "#d68dc6",
          peers: "#9b8ddb",
          macro: "#7e9ad4",
          risk: "#e57c6e",

          // 4 state colors.
          pos: "#5fbf8a",
          neg: "#e57c6e",
          neutral: "#8892a0",
          highlight: "#7e9ad4",
        },
        // Confidence-tier palette — kept for the existing
        // ConfidenceBadge until 4.1+ replaces it with state-color usage.
        confidence: {
          high: "#15803d",
          medium: "#b45309",
          low: "#b91c1c",
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      // The small end of the type scale. Nothing is drawn under 12 px, chart
      // text included (the browser tests check it). Until 2026-12 labels were
      // 10 px spaced capitals in JetBrains Mono and captions 10-11 px mono.
      fontSize: {
        // A tile's or panel's name, in sentence case.
        label: ["12px", { lineHeight: "16px", fontWeight: "500" }],
        // The words under or beside a figure, in Inter.
        caption: ["13px", { lineHeight: "18px" }],
      },
    },
  },
  plugins: [],
};
