import cron from 'node-cron';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { sendEmail } from '../lib/email-service.js';
import { resend } from '../lib/resend.js';
import { reconcileFreelancerOpenToWorkStatuses } from '../lib/freelancer-open-to-work.js';
import { generateAndPublishDailyQuestionSet } from "../modules/engagement/services/engagement.service.js";
import { calculateFreelancerProfileCompletion } from "../utils/freelancer-profile-completion.js";
import { sendFreelancerProfileReminderWhatsapp } from "../lib/whatsapp.js";
import { flushEmailGroups } from "../modules/admin-ops/emails/email-gate.js";
import { isInternalProjectSafe } from "../modules/admin-ops/exclusions.js";
import { buildBudgetReminderWords, buildFollowupWords, buildExpiryWords } from "../modules/admin-ops/emails/proposal-reminder-words.js";

const CRON_DB_COOLDOWN_MS = 5 * 60 * 1000;
let skipCronUntil = 0;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const FIVE_DAYS_MS = 5 * TWENTY_FOUR_HOURS_MS;
const SEVEN_DAYS_MS = 7 * TWENTY_FOUR_HOURS_MS;


const isDatabaseConnectivityError = (error) => {
    const code = error?.code;
    if (code === 'P1001' || code === 'P1017') {
        return true;
    }

    const message = String(error?.message || '').toLowerCase();
    return (
        message.includes("can't reach database server") ||
        message.includes('connection was forcibly closed') ||
        message.includes('error in postgresql connection')
    );
};

const shouldSkipCronRun = (jobName) => {
    const now = Date.now();
    if (now >= skipCronUntil) {
        return false;
    }

    const remainingSeconds = Math.max(1, Math.ceil((skipCronUntil - now) / 1000));
    console.warn(
        `[Cron] Skipping "${jobName}" because database connectivity is in cooldown (${remainingSeconds}s remaining).`
    );
    return true;
};

const handleCronError = (jobName, error) => {
    if (isDatabaseConnectivityError(error)) {
        skipCronUntil = Date.now() + CRON_DB_COOLDOWN_MS;
        console.error(
            `[Cron] Database unavailable during "${jobName}". Pausing cron DB work for ${Math.round(
                CRON_DB_COOLDOWN_MS / 1000
            )}s.`
        );
        return;
    }

    console.error(`[Cron] Error in ${jobName}:`, error);
};

export const startCronJobs = () => {
    console.log('Starting cron jobs...');

    void reconcileFreelancerOpenToWorkStatuses()
        .then((result) => {
            if (result?.updatedCount > 0) {
                console.log(
                    `[Cron] Startup reconciliation adjusted openToWork for ${result.updatedCount}/${result.checkedCount} freelancer profiles.`
                );
            }
        })
        .catch((error) => {
            handleCronError('freelancer availability startup reconciliation', error);
        });

    void generateAndPublishDailyQuestionSet()
        .then((dailySet) => {
            if (dailySet?.dayKey) {
                console.log(
                    `[Cron] Engagement daily set ready for ${dailySet.dayKey} via ${dailySet.generatedBy || "unknown"}.`
                );
            }
        })
        .catch((error) => {
            handleCronError('engagement daily generation startup', error);
        });

    // Run every minute
    cron.schedule('* * * * *', async () => {
        // Round 4 (E2): merged repeat emails whose window ended (Admin → Emails). No database needed.
        void flushEmailGroups();

        if (shouldSkipCronRun('meeting reminder cron')) {
            return;
        }

        try {
            const now = new Date();
            // Look for meetings in the upcoming window covering ~10 minutes
            // We'll check for meetings starting between 9 and 11 minutes from now
            // to catch the "10 minutes before" mark.
            const startWindow = new Date(now.getTime() + 9 * 60000);
            const endWindow = new Date(now.getTime() + 11 * 60000);

            const disputes = await prisma.dispute.findMany({
                where: {
                    status: { not: 'RESOLVED' },
                    meetingDate: {
                        gte: startWindow,
                        lte: endWindow
                    },
                    meetingReminderSent: false
                },
                include: {
                    project: {
                        include: {
                            owner: true,
                            proposals: {
                                where: { status: 'ACCEPTED' },
                                include: { freelancer: true }
                            }
                        }
                    },
                    raisedBy: true
                }
            });

            if (disputes.length > 0) {
                console.log(`Found ${disputes.length} disputes for meeting reminders.`);
            }

            for (const dispute of disputes) {
                let link = dispute.meetingLink;

                // Auto-generate Jitsi link if missing
                if (!link) {
                    link = `https://meet.jit.si/Catalance-Dispute-${dispute.id}`;
                    // Save the generated link
                    await prisma.dispute.update({
                        where: { id: dispute.id },
                        data: { meetingLink: link }
                    });
                    console.log(`Generated auto-link for dispute ${dispute.id}: ${link}`);
                }

                // Identify recipients
                const recipients = [];
                // Client (Project Owner)
                if (dispute.project.owner?.email) recipients.push(dispute.project.owner.email);

                // Freelancer (from accepted proposal)
                const freelancer = dispute.project.proposals?.[0]?.freelancer;
                if (freelancer?.email && !recipients.includes(freelancer.email)) {
                    recipients.push(freelancer.email);
                }

                if (recipients.length === 0) {
                    console.log(`No recipients found for dispute ${dispute.id}`);
                    continue;
                }

                // Send email
                if (resend) {
                    await resend.emails.send({
                        from: env.RESEND_FROM_EMAIL || 'onboarding@resend.dev',
                        to: recipients,
                        subject: `Meeting Reminder: ${dispute.project.title}`,
                        html: `
                            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
                                <h2>Meeting Reminder</h2>
                                <p>This is a reminder that your dispute resolution meeting for <strong>${dispute.project.title}</strong> is scheduled to start in approximately 10 minutes.</p>
                                
                                <div style="background-color: #f3f4f6; padding: 16px; border-radius: 8px; margin: 20px 0;">
                                    <p style="margin: 0; font-weight: bold;">Time: ${new Date(dispute.meetingDate).toLocaleString()}</p>
                                    <p style="margin: 10px 0 0 0;">
                                        <strong>Link:</strong> <a href="${link}" style="color: #2563eb;">Join Meeting</a>
                                    </p>
                                    <p style="font-size: 12px; color: #6b7280; margin-top: 5px;">${link}</p>
                                </div>
                                
                                <p>Please join on time to resolve the issue promptly.</p>
                            </div>
                        `
                    });
                    console.log(`Sent meeting reminder emails to: ${recipients.join(', ')}`);
                } else {
                    console.log(`[Mock Email] To: ${recipients.join(', ')}`);
                    console.log(`Subject: Meeting Reminder: ${dispute.project.title}`);
                    console.log(`Link: ${link}`);
                }

                // Update status to prevent duplicate sending
                await prisma.dispute.update({
                    where: { id: dispute.id },
                    data: { meetingReminderSent: true }
                });
            }
        } catch (error) {
            handleCronError('meeting reminder cron', error);
        }
    }, { noOverlap: true });

    cron.schedule('5 0 * * *', async () => {
        if (shouldSkipCronRun('engagement daily generation cron')) {
            return;
        }

        try {
            const nextDay = new Date();
            const dayKey = nextDay.toISOString().slice(0, 10);
            const dailySet = await generateAndPublishDailyQuestionSet(dayKey, {
                forceRegenerate: false
            });
            console.log(
                `[Cron] Engagement daily set ensured for ${dayKey} via ${dailySet?.generatedBy || "unknown"}.`
            );
        } catch (error) {
            handleCronError('engagement daily generation cron', error);
        }
    }, { noOverlap: true, timezone: 'UTC' });

    // ============================================================
    // Proposal Follow-up Guidance: Run every hour to notify clients when a proposal
    // has been pending for more than 24 hours but is still within the 5-day window.
    // ============================================================
    cron.schedule('0 * * * *', async () => {
        if (shouldSkipCronRun('proposal follow-up guidance cron')) {
            return;
        }

        try {
            const twentyFourHoursAgo = new Date(Date.now() - TWENTY_FOUR_HOURS_MS);
            const fiveDaysAgo = new Date(Date.now() - FIVE_DAYS_MS);

            const pendingProposals = await prisma.proposal.findMany({
                where: {
                    status: 'PENDING',
                    followupGuidanceSent: false,
                    createdAt: {
                        lt: twentyFourHoursAgo,
                        gt: fiveDaysAgo
                    }
                },
                include: {
                    project: {
                        include: {
                            owner: true
                        }
                    },
                    freelancer: {
                        select: { fullName: true, email: true }
                    }
                }
            });

            if (pendingProposals.length > 0) {
                console.log(`[Cron] Found ${pendingProposals.length} proposals pending >24hrs for follow-up guidance.`);
            }

            for (const proposal of pendingProposals) {
                const owner = proposal.project?.owner;
                if (!owner?.email) {
                    console.log(`[Cron] No owner email found for proposal ${proposal.id}`);
                    continue;
                }

                const projectTitle = proposal.project?.title || 'your project';
                // Round 4 (E2): neutral words (nothing about the expert being busy), no emojis; Admin → Emails.
                const followupWords = buildFollowupWords({ owner, projectTitle });

                console.log(`[Cron] Sending follow-up guidance email for proposal ${proposal.id}`);
                const emailResult = await sendEmail({
                    to: owner.email,
                    ...followupWords.email,
                    emailKey: 'client.proposal_followup',
                    groupScope: proposal.projectId
                });

                if (emailResult) {
                    console.log(`[Cron] ✅ Follow-up guidance email sent successfully to: ${owner.email}`);
                } else {
                    console.log(`[Cron] ⚠️ Follow-up guidance email failed for: ${owner.email}`);
                }

                try {
                    const { sendNotificationToUser } = await import('../lib/notification-util.js');
                    const notifResult = await sendNotificationToUser(owner.id, {
                        audience: 'client',
                        type: 'proposal_followup',
                        title: followupWords.notification.title,
                        message: followupWords.notification.message,
                        data: {
                            projectId: proposal.projectId,
                            proposalId: proposal.id,
                            followUpStage: '24h'
                        }
                    }, false);
                    console.log(`[Cron] ✅ Follow-up guidance notification sent for proposal ${proposal.id}, result:`, notifResult);
                } catch (notifyErr) {
                    console.error(`[Cron] ❌ Failed to send follow-up guidance notification for proposal ${proposal.id}:`, notifyErr);
                }

                await prisma.proposal.update({
                    where: { id: proposal.id },
                    data: { followupGuidanceSent: true }
                });
            }
        } catch (error) {
            handleCronError('proposal follow-up guidance cron', error);
        }
    }, { noOverlap: true });

    // ============================================================
    // Budget Increase Reminder: Run every hour to check for proposals
    // that have been pending for more than 5 days without acceptance
    // ============================================================
    cron.schedule('0 * * * *', async () => {
        if (shouldSkipCronRun('budget reminder cron')) {
            return;
        }

        try {
            const fiveDaysAgo = new Date(Date.now() - FIVE_DAYS_MS);

            // Find proposals that are PENDING, older than 5 days, and haven't had a reminder sent
            const pendingProposals = await prisma.proposal.findMany({
                where: {
                    status: 'PENDING',
                    budgetReminderSent: false,
                    createdAt: {
                        lt: fiveDaysAgo
                    }
                },
                include: {
                    project: {
                        include: {
                            owner: true
                        }
                    },
                    freelancer: {
                        select: { fullName: true, email: true }
                    }
                }
            });

            if (pendingProposals.length > 0) {
                console.log(`[Cron] Found ${pendingProposals.length} proposals pending >5d for budget reminder.`);
            }

            for (const proposal of pendingProposals) {
                const owner = proposal.project?.owner;
                if (!owner?.email) {
                    console.log(`[Cron] No owner email found for proposal ${proposal.id}`);
                    continue;
                }

                const projectTitle = proposal.project?.title || 'your project';
                // Round 4 (E2): a neutral "we are still finding experts" note (never "raise your budget"),
                // switched off by default in Admin → Emails (key client.budget_reminder).
                const reminderWords = buildBudgetReminderWords({ owner, projectTitle });

                console.log(`[Cron] Sending 5-day "still finding experts" email for proposal ${proposal.id}`);
                const emailResult = await sendEmail({
                    to: owner.email,
                    ...reminderWords.email,
                    emailKey: 'client.budget_reminder',
                    groupScope: proposal.projectId
                });
                if (emailResult) {
                    console.log(`[Cron] ✅ Budget reminder email sent successfully to: ${owner.email}`);
                } else {
                    console.log(`[Cron] ⚠️ Budget reminder email failed for: ${owner.email}`);
                }

                // Send in-app notification (persisted to DB + socket + push)
                try {
                    const { sendNotificationToUser } = await import('../lib/notification-util.js');
                    const notifResult = await sendNotificationToUser(owner.id, {
                        audience: 'client',
                        type: 'proposal_followup',
                        title: reminderWords.notification.title,
                        message: reminderWords.notification.message,
                        data: {
                            projectId: proposal.projectId,
                            proposalId: proposal.id,
                            followUpStage: '5d'
                        }
                    }, false); // Don't send another email (already sent above)
                    console.log(`[Cron] ✅ In-app notification sent for proposal ${proposal.id}, result:`, notifResult);
                } catch (notifyErr) {
                    console.error(`[Cron] ❌ Failed to send in-app notification for proposal ${proposal.id}:`, notifyErr);
                }

                // Mark as sent to prevent duplicate reminders
                await prisma.proposal.update({
                    where: { id: proposal.id },
                    data: { budgetReminderSent: true }
                });
            }
        } catch (error) {
            handleCronError('budget reminder cron', error);
        }
    }, { noOverlap: true });

    // ============================================================
    // Auto-Reject Proposals: Run every hour to auto-reject proposals
    // that have been pending for more than 7 days without acceptance
    // ============================================================
    cron.schedule('0 * * * *', async () => {
        if (shouldSkipCronRun('auto-reject proposals cron')) {
            return;
        }

        try {
            const sevenDaysAgo = new Date(Date.now() - SEVEN_DAYS_MS);

            // Find proposals that are PENDING and older than 7 days
            const expiredProposals = await prisma.proposal.findMany({
                where: {
                    status: 'PENDING',
                    createdAt: {
                        lt: sevenDaysAgo
                    }
                },
                include: {
                    project: {
                        include: {
                            owner: true
                        }
                    },
                    freelancer: {
                        select: { fullName: true, email: true }
                    }
                }
            });

            if (expiredProposals.length > 0) {
                console.log(`[Cron] Found ${expiredProposals.length} proposals to auto-reject (>7d).`);
            }

            for (const proposal of expiredProposals) {
                // Round 4 (E2): internal projects have no 7-day expiry.
                if (await isInternalProjectSafe(prisma, proposal.project)) {
                    continue;
                }
                const owner = proposal.project?.owner;
                const projectTitle = proposal.project?.title || 'your project';
                const expiryWords = buildExpiryWords({ owner, projectTitle });

                // Update proposal status to REJECTED
                await prisma.proposal.update({
                    where: { id: proposal.id },
                    data: { status: 'REJECTED' }
                });
                console.log(`[Cron] ✅ Auto-rejected proposal ${proposal.id} for project "${projectTitle}"`);

                // Send email notification to client
                if (owner?.email) {
                    await sendEmail({
                        to: owner.email,
                        ...expiryWords.email,
                        emailKey: 'client.proposal_expired',
                        groupScope: proposal.projectId
                    });
                    console.log(`[Cron] Sent expiry notification email for proposal ${proposal.id}`);
                }

                // Send in-app notification
                if (owner?.id) {
                    try {
                        const { sendNotificationToUser } = await import('../lib/notification-util.js');
                        await sendNotificationToUser(owner.id, {
                            audience: 'client',
                            type: 'proposal_expired',
                            title: expiryWords.notification.title,
                            message: expiryWords.notification.message,
                            data: {
                                projectId: proposal.projectId,
                                proposalId: proposal.id
                            }
                        }, false);
                    } catch (notifyErr) {
                        console.error(`[Cron] ❌ Failed to send in-app notification:`, notifyErr);
                    }
                }
            }
        } catch (error) {
            handleCronError('auto-reject proposals cron', error);
        }
    }, { noOverlap: true });

    // ============================================================
    // Freelancer Availability Reconciliation: Run every hour to re-sync
    // openToWork against the current active project count.
    // ============================================================
    cron.schedule('17 * * * *', async () => {
        if (shouldSkipCronRun('freelancer availability reconciliation cron')) {
            return;
        }

        // Round 4 (E2): the AI monthly budget alerts (80% / 100%, once each per month).
        void import('../modules/admin-ops/ai-cost/ai-cost-report.js')
            .then(({ runAiBudgetCheck }) => runAiBudgetCheck())
            .catch(() => null);

        try {
            const result = await reconcileFreelancerOpenToWorkStatuses();
            if (result.updatedCount > 0) {
                console.log(
                    `[Cron] Reconciled openToWork for ${result.updatedCount}/${result.checkedCount} freelancer profiles.`
                );
            }
        } catch (error) {
            handleCronError('freelancer availability reconciliation cron', error);
        }
    }, { noOverlap: true });

    // ============================================================
    // Auto-Delete Rejected Proposals: Run every hour to delete proposals
    // that have been REJECTED for more than 48 hours
    // ============================================================
    cron.schedule('0 * * * *', async () => {
        if (shouldSkipCronRun('auto-delete rejected proposals cron')) {
            return;
        }

        try {
            const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);

            // Delete proposals that are REJECTED and were last updated >48 hours ago
            const result = await prisma.proposal.deleteMany({
                where: {
                    status: 'REJECTED',
                    updatedAt: {
                        lt: fortyEightHoursAgo
                    }
                }
            });

            if (result.count > 0) {
                 console.log(`[Cron] 🗑️ Permanently deleted ${result.count} rejected proposals older than 48hrs.`);
            }
        } catch (error) {
            handleCronError('auto-delete rejected proposals cron', error);
        }
    }, { noOverlap: true });

    // ============================================================
    // PM Morning Summary: daily at 09:00 IST, one message per project manager with their stuck, late
    // and waiting projects (every project, not only AI ones; once per PM per IST date).
    // ============================================================
    cron.schedule('0 9 * * *', async () => {
        if (shouldSkipCronRun('pm morning summary cron')) {
            return;
        }
        try {
            const { sendPmMorningSummaries } = await import('../modules/projects/pm-morning-summary.js');
            await sendPmMorningSummaries();
        } catch (error) {
            handleCronError('pm morning summary cron', error);
        }
    }, { noOverlap: true, timezone: 'Asia/Kolkata' });

    // ============================================================
    // PM Silent Projects: 10:00 and 16:00 IST. A running project waiting on a client quiet for 7 days
    // or an expert quiet for 2 days raises ONE alert to its PM per silence period (project-health.js).
    // ============================================================
    cron.schedule('0 10,16 * * *', async () => {
        if (shouldSkipCronRun('pm silent projects cron')) {
            return;
        }
        try {
            const { runSilentProjectAlerts } = await import('../modules/projects/silent-projects.js');
            const result = await runSilentProjectAlerts();
            if (result.decisions || result.notices || result.errors) {
                console.log(
                    `[Cron] Silent projects: ${result.silent} silent of ${result.checked}; ${result.decisions} AI decisions, ${result.notices} notices, ${result.errors} errors.`
                );
            }
        } catch (error) {
            handleCronError('pm silent projects cron', error);
        }
    }, { noOverlap: true, timezone: 'Asia/Kolkata' });

    // ============================================================
    // Freelancer Profile Completion Reminder: Run daily at 10:00 AM
    // ============================================================
    cron.schedule('0 10 * * *', async () => {
        if (shouldSkipCronRun('freelancer profile completion reminder cron')) {
            return;
        }
        try {
            await sendDailyFreelancerProfileReminders();
        } catch (error) {
            handleCronError('freelancer profile completion reminder cron', error);
        }
    }, { noOverlap: true });
};

export const sendDailyFreelancerProfileReminders = async () => {
    try {
        console.log('[Cron] 🚀 Starting alternate-day freelancer profile completion reminder check...');
        // Real-time query of user, profile, skills, and marketplace details from DB
        const freelancers = await prisma.user.findMany({
            where: {
                role: 'FREELANCER',
                status: 'ACTIVE'
            },
            include: {
                freelancerProfile: true,
                freelancerSkills: true,
                marketplace: true
            }
        });

        // 48-hour window for alternate-day frequency (every 2 days)
        const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
        let checked = 0;
        let sent = 0;
        let skipped = 0;

        for (const freelancer of freelancers) {
            checked++;
            const phone = freelancer.phoneNumber || freelancer.phone;
            if (!phone) {
                skipped++;
                continue;
            }

            // Calculate real-time completion percentage and missing items
            const { percent, missingCriteria = [] } = calculateFreelancerProfileCompletion(freelancer);
            const missingText = missingCriteria.length > 0 ? missingCriteria.slice(0, 3).join(", ") : "profile info";

            // Target freelancers with incomplete profiles (< 90%)
            if (percent < 90) {
                // Check if reminder was sent within last 48 hours (alternate days)
                const recentNotif = await prisma.notification.findFirst({
                    where: {
                        userId: freelancer.id,
                        type: 'PROFILE_COMPLETION_REMINDER',
                        createdAt: { gte: fortyEightHoursAgo }
                    }
                });

                if (recentNotif) {
                    skipped++;
                    continue;
                }

                // Send WhatsApp Notification
                const result = await sendFreelancerProfileReminderWhatsapp({
                    to: phone,
                    userName: freelancer.fullName || 'Freelancer',
                    completionPercent: percent,
                    missingItems: missingText,
                    profileUrl: 'https://catalance.in/freelancer/profile'
                });

                // Persist notification in DB
                await prisma.notification.create({
                    data: {
                        userId: freelancer.id,
                        type: 'PROFILE_COMPLETION_REMINDER',
                        title: `Complete Your Profile (${percent}% Done)`,
                        message: `Your profile is ${percent}% complete. Complete your profile information to start receiving client project requests on Catalance. Tap below to update your profile details: https://catalance.in/freelancer/profile`,
                        data: {
                            completionPercent: percent,
                            profileUrl: 'https://catalance.in/freelancer/profile'
                        },
                        read: false
                    }
                });

                if (result?.delivered) {
                    sent++;
                    console.log(`[Cron] 📲 Profile completion reminder sent to ${freelancer.fullName} (${percent}% complete - Alternate Days)`);
                }
            } else {
                skipped++;
            }
        }

        console.log(`[Cron] ✅ Alternate-day profile completion reminder check complete. Checked: ${checked}, Sent: ${sent}, Skipped: ${skipped}`);
        return { checked, sent, skipped };
    } catch (error) {
        handleCronError('freelancer profile reminder cron', error);
        throw error;
    }
};

