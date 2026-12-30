import { prisma } from "../lib/prisma.js";
import { presentPaymentForFreelancer } from "../modules/projects/freelancer-view.js";
import { resolveFreelancerPayFromClientPrice } from "../modules/projects/project-pricing.js";

// Who may read payout rows: admins and project managers see them all; an expert sees only their own
// (their own amount, never the client's amount or the platform fee); a client sees none (the client
// never sees the expert's share).
const STAFF_ROLES = new Set(["ADMIN", "PROJECT_MANAGER"]);
const viewerOf = async (req) => {
  const userId = req.user?.sub || req.user?.id || null;
  if (!userId) return { userId: null, isStaff: false };
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  return { userId, isStaff: STAFF_ROLES.has(String(user?.role || "").toUpperCase()) };
};

/**
 * Get all payments for a specific project
 */
export const getPaymentsByProject = async (req, res) => {
  try {
    const { projectId } = req.params;
    const viewer = await viewerOf(req);
    if (!viewer.userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    
    const payments = await prisma.payment.findMany({
      where: viewer.isStaff ? { projectId } : { projectId, freelancerId: viewer.userId },
      orderBy: { createdAt: "desc" },
      include: {
        freelancer: {
          select: { id: true, fullName: true, email: true, avatar: true }
        }
      }
    });

    res.json({ success: true, data: viewer.isStaff ? payments : payments.map(presentPaymentForFreelancer) });
  } catch (error) {
    console.error("Error fetching project payments:", error);
    res.status(500).json({ success: false, message: "Failed to fetch payments" });
  }
};

/**
 * Get all payments for a specific freelancer
 */
export const getPaymentsByFreelancer = async (req, res) => {
  try {
    const { freelancerId } = req.params;
    const viewer = await viewerOf(req);
    if (!viewer.userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    if (!viewer.isStaff && String(freelancerId) !== String(viewer.userId)) {
      return res.status(403).json({ success: false, message: "You can only see your own payouts" });
    }
    
    const payments = await prisma.payment.findMany({
      where: { freelancerId },
      orderBy: { createdAt: "desc" },
      include: {
        project: {
          select: { id: true, title: true, status: true }
        }
      }
    });

    res.json({ success: true, data: viewer.isStaff ? payments : payments.map(presentPaymentForFreelancer) });
  } catch (error) {
    console.error("Error fetching freelancer payments:", error);
    res.status(500).json({ success: false, message: "Failed to fetch payments" });
  }
};

/**
 * Get current user's payments (for freelancers)
 */
export const getMyPayments = async (req, res) => {
  try {
    const userId = req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const payments = await prisma.payment.findMany({
      where: { freelancerId: userId },
      orderBy: { createdAt: "desc" },
      include: {
        project: {
          select: { id: true, title: true, status: true }
        }
      }
    });

    // Calculate totals
    const totalPaid = payments
      .filter(p => p.status === "COMPLETED")
      .reduce((sum, p) => sum + p.freelancerAmount, 0);

    const totalPending = payments
      .filter(p => p.status === "PENDING" || p.status === "PROCESSING")
      .reduce((sum, p) => sum + p.freelancerAmount, 0);

    res.json({ 
      success: true, 
      data: {
        // Only the expert's own amount (no client amount, no platform fee).
        payments: payments.map(presentPaymentForFreelancer),
        totals: {
          paid: totalPaid,
          pending: totalPending
        }
      }
    });
  } catch (error) {
    console.error("Error fetching my payments:", error);
    res.status(500).json({ success: false, message: "Failed to fetch payments" });
  }
};

/**
 * Create a new payment (Admin only)
 */
export const createPayment = async (req, res) => {
  try {
    const userId = req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    // Verify admin role
    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true }
    });

    if (currentUser?.role !== "ADMIN") {
      return res.status(403).json({ success: false, message: "Only admins can create payments" });
    }

    const { projectId, freelancerId, amount, description } = req.body;

    if (!projectId || !freelancerId || !amount) {
      return res.status(400).json({ 
        success: false, 
        message: "projectId, freelancerId, and amount are required" 
      });
    }

    // The expert's share of the client amount by the project's commission (50% unless the project
    // was made with another commission, see modules/projects/commission.js).
    const commissionProject = await prisma.project.findUnique({ where: { id: projectId }, select: { paymentPlan: true } }).catch(() => null);
    const freelancerAmount = resolveFreelancerPayFromClientPrice(amount, commissionProject || {});
    const platformFee = Math.max(0, Math.round(Number(amount) || 0) - freelancerAmount);

    const payment = await prisma.payment.create({
      data: {
        projectId,
        freelancerId,
        amount,
        platformFee,
        freelancerAmount,
        description: description || null,
        status: "PENDING"
      },
      include: {
        project: { select: { id: true, title: true } },
        freelancer: { select: { id: true, fullName: true, email: true } }
      }
    });

    res.status(201).json({ success: true, data: payment });
  } catch (error) {
    console.error("Error creating payment:", error);
    res.status(500).json({ success: false, message: "Failed to create payment" });
  }
};

/**
 * Update payment status (Admin only)
 */
export const updatePaymentStatus = async (req, res) => {
  try {
    const userId = req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    // Verify admin role
    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true }
    });

    if (currentUser?.role !== "ADMIN") {
      return res.status(403).json({ success: false, message: "Only admins can update payment status" });
    }

    const { id } = req.params;
    const { status } = req.body;

    const validStatuses = ["PENDING", "PROCESSING", "COMPLETED", "FAILED", "REFUNDED"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ 
        success: false, 
        message: `Invalid status. Must be one of: ${validStatuses.join(", ")}` 
      });
    }

    const updateData = { status };
    
    // Set paidAt timestamp when marking as COMPLETED
    if (status === "COMPLETED") {
      updateData.paidAt = new Date();
    }

    const payment = await prisma.payment.update({
      where: { id },
      data: updateData,
      include: {
        project: { select: { id: true, title: true } },
        freelancer: { select: { id: true, fullName: true, email: true } }
      }
    });

    res.json({ success: true, data: payment });
  } catch (error) {
    console.error("Error updating payment status:", error);
    if (error.code === "P2025") {
      return res.status(404).json({ success: false, message: "Payment not found" });
    }
    res.status(500).json({ success: false, message: "Failed to update payment" });
  }
};

/**
 * Get payment summary for a project (total paid to freelancer)
 */
export const getProjectPaymentSummary = async (req, res) => {
  try {
    const { projectId } = req.params;
    const viewer = await viewerOf(req);
    if (!viewer.userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const payments = await prisma.payment.findMany({
      where: viewer.isStaff ? { projectId } : { projectId, freelancerId: viewer.userId },
      select: { status: true, freelancerAmount: true }
    });

    const totalPaid = payments
      .filter(p => p.status === "COMPLETED")
      .reduce((sum, p) => sum + p.freelancerAmount, 0);

    const totalPending = payments
      .filter(p => p.status === "PENDING" || p.status === "PROCESSING")
      .reduce((sum, p) => sum + p.freelancerAmount, 0);

    res.json({ 
      success: true, 
      data: {
        totalPaid,
        totalPending,
        paymentCount: payments.length
      }
    });
  } catch (error) {
    console.error("Error fetching payment summary:", error);
    res.status(500).json({ success: false, message: "Failed to fetch payment summary" });
  }
};
