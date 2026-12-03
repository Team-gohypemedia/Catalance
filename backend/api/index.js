import app from "../src/index.js";
import { handleCampusRequest, isCampusRequest } from "../src/lib/campus-mount.js";

// /campus/* is the Catalance Campus API (see src/lib/campus-mount.js); everything else is the main API.
export default function handler(req, res) {
  if (isCampusRequest(req)) return handleCampusRequest(req, res);
  return app(req, res);
}
