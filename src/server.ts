/** Serves the API to this computer only. The Vite dev server proxies /api here. */

import "./env.js";
import { createServer } from "node:http";
import { createApi } from "./api.js";
import { Store } from "./db.js";

const PORT = Number(process.env.MODUS_PORT ?? 4321);
const DB_PATH = process.env.MODUS_DB ?? "modus.db";
const canRead = Boolean(process.env.ANTHROPIC_API_KEY ?? process.env.ANTHROPIC_AUTH_TOKEN);

createServer(createApi(new Store(DB_PATH), { canRead })).listen(PORT, "127.0.0.1", () => {
  console.log(`modus API on http://127.0.0.1:${PORT} (db: ${DB_PATH}; web page reading ${canRead ? "on" : "off: no ANTHROPIC_API_KEY"})`);
});
