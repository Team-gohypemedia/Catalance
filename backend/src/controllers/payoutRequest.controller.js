import { prisma } from "../lib/prisma.js";
import { sendNotificationToUser } from "../lib/notification-util.js";
import {
  checkPayoutRequestLimit,
  describeRequestParts,
  loadFreelancerEarnings,
  loadRequestPartsForAdmin,
  payoutStatusChangeBlock,
  presentEarningsForFreelancer,
} from "../modules/projects/payout-earnings.js";
import { APPROVAL_SELECT, PENDING_SELF_MESSAGE } from "../modules/experts/approval.js";

// Payouts are tied to approvals (modules/projects/project-payout-plan.js): a request can never be more
// than the expert's share of the parts the client approved and paid for, minus what was already
// requested or paid out. One request at a time per expert (advisory lock, namespace 90213) so two quick
// clicks can't both pass the check.

/** The account fields the approval gate needs (null when the user row can't be read). */
const loadPayoutAccount = async (userId) => {
  try {
    return await prisma.user.findUnique({ where: { id: String(userId) }, select: { id: true, ...APPROVAL_SELECT } });
  } catch {
    return null;
  }
};

/**
 * Lead fix: only an account still PENDING_APPROVAL is held back from NEW payout requests. An ACTIVE expert
 * keeps asking for money already earned even if its onboarding flag was never set (older accounts).
 */
const isPayoutHeld = (account) => String(account?.status || "").toUpperCase() === "PENDING_APPROVAL";

class PayoutLimitError extends Error {
  constructor(message, limit, code = null) {
    super(message);
    this.name = "PayoutLimitError";
    this.limit = limit;
    this.code = code; // round 6 (R1): INTERNAL_PROJECT on an internal project
  }
}

/**
 * Get the current freelancer's earnings, part by part (what is payable now)
 */
export const getMyPayoutEarnings = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const earnings = await loadFreelancerEarnings({ prisma, freelancerId: userId });
    // Round 4: the earnings stay visible; a pending expert is told why "Request money" is closed.
    const account = await loadPayoutAccount(userId);
    res.json({
      success: true,
      data: {
        ...presentEarningsForFreelancer(earnings),
        payoutEligible: !isPayoutHeld(account),
        ...(isPayoutHeld(account) ? { payoutBlockedReason: PENDING_SELF_MESSAGE } : {}),
      },
    });
  } catch (error) {
    console.error("Error fetching payout earnings:", error);
    res.status(500).json({ success: false, message: "Failed to load your earnings" });
  }
};

/**
 * Get saved payment details for current freelancer
 */
export const getFreelancerPaymentDetails = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const profile = await prisma.freelancerProfile.findUnique({
      where: { userId },
      select: { paymentDetails: true }
    });

    res.json({
      success: true,
      data: profile?.paymentDetails || {}
    });
  } catch (error) {
    console.error("Error fetching payment details:", error);
    res.status(500).json({ success: false, message: "Failed to fetch payment details" });
  }
};

/**
 * Save or update payment details for current freelancer
 */
export const updateFreelancerPaymentDetails = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const {
      upiId,
      upiQrCode,
      bankName,
      accountNumber,
      ifscCode,
      accountHolderName,
      bankBranch
    } = req.body;

    const paymentDetails = {
      upiId: (upiId || "").trim(),
      upiQrCode: (upiQrCode || "").trim(),
      bankName: (bankName || "").trim(),
      accountNumber: (accountNumber || "").trim(),
      ifscCode: (ifscCode || "").trim().toUpperCase(),
      accountHolderName: (accountHolderName || "").trim(),
      bankBranch: (bankBranch || "").trim(),
      updatedAt: new Date().toISOString()
    };

    const updatedProfile = await prisma.freelancerProfile.upsert({
      where: { userId },
      update: { paymentDetails },
      create: {
        userId,
        paymentDetails
      },
      select: { paymentDetails: true }
    });

    res.json({
      success: true,
      data: updatedProfile.paymentDetails,
      message: "Payment details saved successfully"
    });
  } catch (error) {
    console.error("Error updating payment details:", error);
    res.status(500).json({ success: false, message: "Failed to save payment details" });
  }
};

/**
 * Submit a new payout / money request
 */
export const createPayoutRequest = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const { projectId, amount, notes } = req.body;
    const numericAmount = Math.round(Number(amount) || 0);

    if (numericAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid requested amount greater than zero"
      });
    }

    // Round 4 approval gate: no NEW payout request until the account is approved (requests already
    // made stay as they are; approved experts keep payout eligibility whatever their KYC shows).
    const account = await loadPayoutAccount(userId);
    if (isPayoutHeld(account)) {
      return res.status(403).json({ success: false, code: "EXPERT_NOT_APPROVED", message: PENDING_SELF_MESSAGE });
    }

    // Get current saved payment details
    const profile = await prisma.freelancerProfile.findUnique({
      where: { userId },
      select: { paymentDetails: true }
    });

    const paymentInfo = profile?.paymentDetails || {};

    if (!paymentInfo.upiId && !paymentInfo.accountNumber) {
      return res.status(400).json({
        success: false,
        message: "Please fill in your payment details (UPI ID or Bank Account) before requesting money."
      });
    }

    let payoutRequest;
    try {
      payoutRequest = await prisma.$transaction(async (tx) => {
        // Literal namespace 90213, like proposal-auto-send.service.js: a bound
        // number could reach Postgres as bigint and miss the (int, int) lock function.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(90213, hashtext(${String(userId)}))`;
        const earnings = await loadFreelancerEarnings({ prisma: tx, freelancerId: userId });
        const check = checkPayoutRequestLimit(earnings, { projectId: projectId || null, amount: numericAmount });
        if (!check.ok) throw new PayoutLimitError(check.message, check.limit, check.code || null);
        return tx.payoutRequest.create({
          data: {
            freelancerId: userId,
            projectId: projectId || null,
            amount: numericAmount,
            notes: notes ? String(notes).trim() : null,
            upiId: paymentInfo.upiId || null,
            upiQrCode: paymentInfo.upiQrCode || null,
            bankName: paymentInfo.bankName || null,
            accountNumber: paymentInfo.accountNumber || null,
            ifscCode: paymentInfo.ifscCode || null,
            accountHolderName: paymentInfo.accountHolderName || null,
            bankBranch: paymentInfo.bankBranch || null,
            status: "PENDING"
          },
          include: {
            project: {
              select: { id: true, title: true }
            }
          }
        });
      }, { maxWait: 10000, timeout: 20000 });
    } catch (limitError) {
      if (limitError instanceof PayoutLimitError) {
        return res.status(400).json({
          success: false,
          message: limitError.message,
          ...(limitError.code ? { code: limitError.code } : {}),
          data: { payableAmount: limitError.limit },
        });
      }
      throw limitError;
    }

    try {
      const earningsAfter = await loadFreelancerEarnings({ prisma, freelancerId: userId });
      payoutRequest = { ...payoutRequest, parts: describeRequestParts(earningsAfter, payoutRequest.id) };
    } catch {
      // the parts are only a label; the request is saved
    }

    // Notify admins about new payout request
    try {
      const admins = await prisma.user.findMany({
        where: { role: "ADMIN" },
        select: { id: true }
      });
      const freelancer = await prisma.user.findUnique({
        where: { id: userId },
        select: { fullName: true }
      });
      for (const admin of admins) {
        void sendNotificationToUser(admin.id, {
          type: "payout_request",
          title: "New Freelancer Payout Request",
          message: `${freelancer?.fullName || "A freelancer"} submitted a money request for Rs.${numericAmount.toLocaleString("en-IN")}.`,
          data: { requestId: payoutRequest.id }
        });
      }
    } catch (notifErr) {
      console.warn("Could not dispatch admin payout notification:", notifErr);
    }

    res.status(201).json({
      success: true,
      data: payoutRequest,
      message: "Money request submitted successfully. Admin will review and process your payout."
    });
  } catch (error) {
    console.error("Error creating payout request:", error);
    res.status(500).json({ success: false, message: "Failed to submit money request" });
  }
};

/**
 * Get current freelancer's payout requests
 */
export const getMyPayoutRequests = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const requests = await prisma.payoutRequest.findMany({
      where: { freelancerId: userId },
      orderBy: { createdAt: "desc" },
      include: {
        project: {
          select: { id: true, title: true }
        }
      }
    });

    // Which part (and approval) each request belongs to.
    let withParts = requests;
    try {
      const earnings = await loadFreelancerEarnings({ prisma, freelancerId: userId });
      withParts = requests.map((request) => ({ ...request, parts: describeRequestParts(earnings, request.id) }));
    } catch (partsError) {
      console.warn("Could not match payout requests to parts:", partsError?.message || partsError);
    }

    res.json({ success: true, data: withParts });
  } catch (error) {
    console.error("Error fetching my payout requests:", error);
    res.status(500).json({ success: false, message: "Failed to fetch money requests" });
  }
};

/**
 * Get all payout requests for Admin Dashboard
 */
export const getAdminPayoutRequests = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true }
    });

    if (currentUser?.role !== "ADMIN") {
      return res.status(403).json({ success: false, message: "Only admins can view payout requests" });
    }

    const { status } = req.query;
    const where = {};
    if (status && ["PENDING", "APPROVED", "REJECTED", "PAID"].includes(String(status).toUpperCase())) {
      where.status = String(status).toUpperCase();
    }

    const requests = await prisma.payoutRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        freelancer: {
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            avatar: true
          }
        },
        project: {
          select: { id: true, title: true }
        }
      }
    });

    // Which part (and approval) each payout belongs to, and what is payable on the project now.
    let withParts = requests;
    try {
      const partsByRequest = await loadRequestPartsForAdmin({ prisma, requests });
      withParts = requests.map((request) => ({
        ...request,
        parts: partsByRequest.get(request.id)?.parts || [],
        projectPayable: partsByRequest.get(request.id)?.projectPayable ?? null,
        internalProject: Boolean(partsByRequest.get(request.id)?.internalProject), // round 6 (R1)
      }));
    } catch (partsError) {
      console.warn("Could not match payout requests to parts:", partsError?.message || partsError);
    }

    res.json({ success: true, data: withParts });
  } catch (error) {
    console.error("Error fetching admin payout requests:", error);
    res.status(500).json({ success: false, message: "Failed to fetch payout requests" });
  }
};

/**
 * Update payout request status (Admin only)
 */
export const updateAdminPayoutRequestStatus = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?.sub;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true }
    });

    if (currentUser?.role !== "ADMIN") {
      return res.status(403).json({ success: false, message: "Only admins can update request status" });
    }

    const { id } = req.params;
    const { status, adminNote } = req.body;

    const validStatuses = ["PENDING", "APPROVED", "REJECTED", "PAID"];
    const upperStatus = String(status || "").toUpperCase();

    if (!validStatuses.includes(upperStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${validStatuses.join(", ")}`
      });
    }

    // A rejected request that is brought back must still fit what is payable on its project now.
    if (upperStatus !== "REJECTED") {
      const current = await prisma.payoutRequest.findUnique({
        where: { id },
        select: { id: true, status: true, amount: true, projectId: true, freelancerId: true, project: { select: { isInternal: true } } }
      });
      // Round 6 (R1): a request on an internal project can't be approved or paid (no payout on internal projects).
      const blocked = payoutStatusChangeBlock({ project: current?.project, status: upperStatus });
      if (blocked) {
        return res.status(400).json({ success: false, code: blocked.code, message: blocked.message });
      }
      if (current && current.status === "REJECTED" && current.projectId) {
        const earnings = await loadFreelancerEarnings({ prisma, freelancerId: current.freelancerId });
        const check = checkPayoutRequestLimit(earnings, { projectId: current.projectId, amount: current.amount });
        if (!check.ok) {
          return res.status(400).json({ success: false, message: `This request can't be reopened: ${check.message}`, data: { payableAmount: check.limit } });
        }
      }
    }

    const updateData = {
      status: upperStatus,
      adminNote: adminNote ? String(adminNote).trim() : null,
      processedAt: new Date()
    };

    const updatedRequest = await prisma.payoutRequest.update({
      where: { id },
      data: updateData,
      include: {
        freelancer: {
          select: { id: true, fullName: true, email: true }
        },
        project: {
          select: { id: true, title: true }
        }
      }
    });

    // If marked as PAID, sync with Payment model if applicable
    if (upperStatus === "PAID" && updatedRequest.projectId) {
      try {
        await prisma.payment.create({
          data: {
            projectId: updatedRequest.projectId,
            freelancerId: updatedRequest.freelancerId,
            amount: updatedRequest.amount,
            platformFee: 0,
            freelancerAmount: updatedRequest.amount,
            status: "COMPLETED",
            description: `Payout request ${updatedRequest.id} marked as PAID by Admin`,
            paidAt: new Date()
          }
        });
      } catch (paymentErr) {
        console.warn("Could not create linked Payment record:", paymentErr.message);
      }
    }

    // Notify freelancer about payout request status update
    try {
      const statusMessage = upperStatus === "PAID"
        ? `Your payout request for Rs.${updatedRequest.amount.toLocaleString("en-IN")} has been marked as PAID by Admin.`
        : upperStatus === "APPROVED"
          ? `Your payout request for Rs.${updatedRequest.amount.toLocaleString("en-IN")} has been APPROVED.`
          : upperStatus === "REJECTED"
            ? `Your payout request for Rs.${updatedRequest.amount.toLocaleString("en-IN")} was rejected.${adminNote ? ` Reason: ${adminNote}` : ""}`
            : `Your payout request status changed to ${upperStatus}.`;

      void sendNotificationToUser(updatedRequest.freelancerId, {
        type: "payout_request",
        title: `Payout Request ${upperStatus}`,
        message: statusMessage,
        data: { requestId: updatedRequest.id, status: upperStatus }
      });
    } catch (notifErr) {
      console.warn("Could not dispatch freelancer payout notification:", notifErr);
    }

    res.json({
      success: true,
      data: updatedRequest,
      message: `Payout request updated to ${upperStatus}`
    });
  } catch (error) {
    console.error("Error updating payout request status:", error);
    if (error.code === "P2025") {
      return res.status(404).json({ success: false, message: "Payout request not found" });
    }
    res.status(500).json({ success: false, message: "Failed to update payout request" });
  }
};
