import { Router } from "express";
import { validateResource } from "../middlewares/validate-resource.js";
import { requireAuth } from "../middlewares/require-auth.js";
import { requireAdmin } from "../middleware/admin.middleware.js";
import { z } from "zod";
import {
  createUserSchema,
  listUsersSchema,
  usernameAvailabilitySchema
} from "../modules/users/user.schema.js";
import {
  createUserHandler,
  getUsers,
  deleteMeHandler,
  getUserByIdHandler,
  searchFreelancersHandler,
  checkUsernameAvailabilityHandler,
  requireStaffAccess
} from "../controllers/user.controller.js";

export const userRouter = Router();

// The full list carries every user's email and phone: staff only (Admin, Subadmin, Project Manager).
userRouter.get("/", requireAuth, requireStaffAccess, validateResource(listUsersSchema), getUsers);
// Public, before "/:id": answers only { available }.
userRouter.get(
  "/username-available",
  validateResource(usernameAvailabilitySchema),
  checkUsernameAvailabilityHandler
);
const searchFreelancersSchema = z.object({
  query: z.object({
    q: z.string().trim().min(2).max(80),
    limit: z.coerce.number().int().min(1).max(30).optional()
  })
});

// Before "/:id" so "freelancers" is never read as a user id.
userRouter.get("/freelancers/search", requireAuth, validateResource(searchFreelancersSchema), searchFreelancersHandler);
// Signed-in users only; contact details only for the user themself and staff (see the handler).
userRouter.get("/:id", requireAuth, getUserByIdHandler);
// Creates an account with any role (ADMIN included) and an active status: admin only. The site's
// sign-up is POST /auth/signup.
userRouter.post("/", requireAuth, requireAdmin, validateResource(createUserSchema), createUserHandler);
userRouter.delete("/me", requireAuth, deleteMeHandler);
