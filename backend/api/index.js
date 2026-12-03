import app from "../src/index.js";

// The Campus API (/campus/*) is mounted inside the app itself (src/index.js), so Vercel and a plain
// Node server (npm start) behave the same.
export default app;
