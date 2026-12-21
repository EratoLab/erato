import tailwindcss from "tailwindcss";

import appLayout from "./postcss/appLayout.mjs";

/** @type {import('postcss-load-config').Config} */
const config = {
  // After Tailwind, so its breakpoint variants follow the app's arrangement
  // too (postcss/appLayout.mjs).
  plugins: [tailwindcss(), appLayout()],
};

export default config;
