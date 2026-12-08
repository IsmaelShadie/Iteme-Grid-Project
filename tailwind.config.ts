import type { Config } from "tailwindcss";
const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: { extend: { colors: { iteme: { green: "#0B6B4F", navy: "#102A43", gold: "#D5A642" } } } },
  plugins: [],
};
export default config;
