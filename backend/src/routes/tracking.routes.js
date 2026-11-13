import { Router } from "express";
import { trackMetaEventHandler } from "../controllers/tracking.controller.js";

export const trackingRouter = Router();

// Public: browser-side Lead / CompleteRegistration mirrored to Meta CAPI.
trackingRouter.post("/meta-event", trackMetaEventHandler);
