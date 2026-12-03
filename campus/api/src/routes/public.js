import { Router } from "express";
import { prisma } from "../lib/prisma.js";

const router = Router();

/**
 * Marketing stats: real platform counts only (no baseline padding). Mirrors the demo engine.
 * avgFirstEarningDays is null until it can be measured.
 */
router.get("/api/public/stats", async (_req, res) => {
  const [students, colleges, mentors, done] = await Promise.all([
    prisma.user.count({ where: { role: "STUDENT" } }),
    prisma.college.count(),
    prisma.user.count({ where: { role: "MENTOR" } }),
    prisma.gigApplication.findMany({ where: { status: { in: ["APPROVED", "PAID"] } }, select: { gig: { select: { payoutINR: true } } } }),
  ]);
  const paidOut = done.reduce((n, a) => n + (a.gig?.payoutINR || 0), 0);
  // real counts only: never pad these numbers
  res.json({
    students,
    colleges,
    mentors,
    paidOutINR: paidOut,
    gigsCompleted: done.length,
    avgFirstEarningDays: null,
  });});

export default router;
