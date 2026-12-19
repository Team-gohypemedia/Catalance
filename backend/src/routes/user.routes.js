import { Router } from "express";
import { validateResource } from "../middlewares/validate-resource.js";
import { requireAuth } from "../middlewares/require-auth.js";
import { z } from "zod";
import {
  createUserSchema,
  listUsersSchema
} from "../modules/users/user.schema.js";
import {
  createUserHandler,
  getUsers,
  deleteMeHandler,
  getUserByIdHandler,
  searchFreelancersHandler
} from "../controllers/user.controller.js";

export const userRouter = Router();

userRouter.get("/", validateResource(listUsersSchema), getUsers);
const searchFreelancersSchema = z.object({
  query: z.object({
    q: z.string().trim().min(2).max(80),
    limit: z.coerce.number().int().min(1).max(30).optional()
  })
});

// Before "/:id" so "freelancers" is never read as a user id.
userRouter.get("/freelancers/search", requireAuth, validateResource(searchFreelancersSchema), searchFreelancersHandler);
userRouter.get("/:id", getUserByIdHandler);
userRouter.post("/", validateResource(createUserSchema), createUserHandler);
userRouter.delete("/me", requireAuth, deleteMeHandler);
