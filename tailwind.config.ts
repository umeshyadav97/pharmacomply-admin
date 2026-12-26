import type { Config } from 'tailwindcss';
const config: Config = { content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'], theme: { extend: { colors: { brand: {50:'#eff8f5',100:'#d9eee6',500:'#27856b',600:'#1e725b',700:'#185b4a',900:'#123b33'}}, boxShadow:{soft:'0 8px 30px rgba(20,50,42,.06)'} } }, plugins: [] };
export default config;
