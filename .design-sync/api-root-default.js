// design-sync: the frontend reads window.API_ROOT_URL for its backend base URL
// (frontend/src/app/env.ts) and throws without it. The app's index.html and
// frontend/.storybook/preview-head.html both set "/api/"; a design has no such
// page, so the bundle sets the same default before any library code runs.
if (typeof window !== "undefined" && window.API_ROOT_URL == null) {
  window.API_ROOT_URL = "/api/";
}
