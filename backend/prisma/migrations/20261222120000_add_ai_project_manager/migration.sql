-- CreateTable
CREATE TABLE "ai_pm_sops" (
    "id" TEXT NOT NULL,
    "serviceKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phases" JSONB NOT NULL DEFAULT '[]',
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_pm_sops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_pm_projects" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "serviceKey" TEXT,
    "sopSource" TEXT,
    "proposalRef" TEXT,
    "freelancerId" TEXT,
    "clientId" TEXT,
    "humanPmId" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endDate" TIMESTAMP(3),
    "clientMessageMode" TEXT NOT NULL DEFAULT 'DRAFT',
    "freelancerMessageMode" TEXT NOT NULL DEFAULT 'AUTO',
    "takeoverById" TEXT,
    "takeoverAt" TIMESTAMP(3),
    "chatCursorAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastDailyRunDate" TEXT,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_pm_projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_pm_phases" (
    "id" TEXT NOT NULL,
    "aiProjectId" TEXT NOT NULL,
    "sopPhaseId" TEXT,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "revisionRounds" INTEGER NOT NULL DEFAULT 0,
    "weeklyTargets" JSONB NOT NULL DEFAULT '[]',
    "approvalRequestedAt" TIMESTAMP(3),
    "clientApprovedAt" TIMESTAMP(3),
    "paymentStepStatus" TEXT NOT NULL DEFAULT 'NONE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_pm_phases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_pm_tasks" (
    "id" TEXT NOT NULL,
    "aiProjectId" TEXT NOT NULL,
    "phaseId" TEXT NOT NULL,
    "sopTaskKey" TEXT,
    "sopStep" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "doneDefinition" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "dueDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "waitingOn" TEXT NOT NULL DEFAULT 'FREELANCER',
    "lastStatusReply" TEXT,
    "lastStatusNote" TEXT,
    "workLink" TEXT,
    "verification" TEXT,
    "verificationNote" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "clientApprovedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "isChangeRequest" BOOLEAN NOT NULL DEFAULT false,
    "revisionRound" INTEGER,
    "carriedOverCount" INTEGER NOT NULL DEFAULT 0,
    "rejectionCount" INTEGER NOT NULL DEFAULT 0,
    "lastAssignedAt" TIMESTAMP(3),
    "sourceMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_pm_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_pm_message_tags" (
    "id" TEXT NOT NULL,
    "aiProjectId" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'CHAT',
    "messageRef" TEXT NOT NULL,
    "senderId" TEXT,
    "senderRole" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "linkedTaskId" TEXT,
    "summary" TEXT,
    "confidence" DOUBLE PRECISION,
    "needsAnswer" BOOLEAN NOT NULL DEFAULT false,
    "answeredAt" TIMESTAMP(3),
    "messageAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_pm_message_tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_pm_outbox" (
    "id" TEXT NOT NULL,
    "aiProjectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "toRole" TEXT NOT NULL,
    "toUserId" TEXT,
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "scheduledFor" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "deliveries" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "dedupeKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_pm_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_pm_escalations" (
    "id" TEXT NOT NULL,
    "aiProjectId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "whatHappened" TEXT NOT NULL,
    "triedSoFar" TEXT,
    "decisionNeeded" TEXT NOT NULL,
    "sourceMessageId" TEXT,
    "relatedTaskId" TEXT,
    "relatedPhaseId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "pmDecision" TEXT,
    "pmInstruction" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_pm_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_pm_run_logs" (
    "id" TEXT NOT NULL,
    "aiProjectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "trigger" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "read" JSONB NOT NULL DEFAULT '{}',
    "changes" JSONB NOT NULL DEFAULT '[]',
    "messages" JSONB NOT NULL DEFAULT '[]',
    "escalations" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,

    CONSTRAINT "ai_pm_run_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_pm_sops_serviceKey_key" ON "ai_pm_sops"("serviceKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_pm_projects_projectId_key" ON "ai_pm_projects"("projectId");

-- CreateIndex
CREATE INDEX "ai_pm_projects_status_idx" ON "ai_pm_projects"("status");

-- CreateIndex
CREATE INDEX "ai_pm_projects_humanPmId_idx" ON "ai_pm_projects"("humanPmId");

-- CreateIndex
CREATE INDEX "ai_pm_projects_freelancerId_idx" ON "ai_pm_projects"("freelancerId");

-- CreateIndex
CREATE INDEX "ai_pm_projects_clientId_idx" ON "ai_pm_projects"("clientId");

-- CreateIndex
CREATE INDEX "ai_pm_phases_aiProjectId_order_idx" ON "ai_pm_phases"("aiProjectId", "order");

-- CreateIndex
CREATE INDEX "ai_pm_tasks_aiProjectId_status_idx" ON "ai_pm_tasks"("aiProjectId", "status");

-- CreateIndex
CREATE INDEX "ai_pm_tasks_phaseId_idx" ON "ai_pm_tasks"("phaseId");

-- CreateIndex
CREATE INDEX "ai_pm_message_tags_aiProjectId_messageAt_idx" ON "ai_pm_message_tags"("aiProjectId", "messageAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_pm_message_tags_aiProjectId_messageRef_key" ON "ai_pm_message_tags"("aiProjectId", "messageRef");

-- CreateIndex
CREATE INDEX "ai_pm_outbox_aiProjectId_status_idx" ON "ai_pm_outbox"("aiProjectId", "status");

-- CreateIndex
CREATE INDEX "ai_pm_outbox_status_scheduledFor_idx" ON "ai_pm_outbox"("status", "scheduledFor");

-- CreateIndex
CREATE UNIQUE INDEX "ai_pm_outbox_aiProjectId_dedupeKey_key" ON "ai_pm_outbox"("aiProjectId", "dedupeKey");

-- CreateIndex
CREATE INDEX "ai_pm_escalations_status_idx" ON "ai_pm_escalations"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_pm_escalations_aiProjectId_dedupeKey_key" ON "ai_pm_escalations"("aiProjectId", "dedupeKey");

-- CreateIndex
CREATE INDEX "ai_pm_run_logs_aiProjectId_startedAt_idx" ON "ai_pm_run_logs"("aiProjectId", "startedAt");

-- AddForeignKey
ALTER TABLE "ai_pm_projects" ADD CONSTRAINT "ai_pm_projects_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "OnGoingProjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_pm_phases" ADD CONSTRAINT "ai_pm_phases_aiProjectId_fkey" FOREIGN KEY ("aiProjectId") REFERENCES "ai_pm_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_pm_tasks" ADD CONSTRAINT "ai_pm_tasks_aiProjectId_fkey" FOREIGN KEY ("aiProjectId") REFERENCES "ai_pm_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_pm_tasks" ADD CONSTRAINT "ai_pm_tasks_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "ai_pm_phases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_pm_message_tags" ADD CONSTRAINT "ai_pm_message_tags_aiProjectId_fkey" FOREIGN KEY ("aiProjectId") REFERENCES "ai_pm_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_pm_outbox" ADD CONSTRAINT "ai_pm_outbox_aiProjectId_fkey" FOREIGN KEY ("aiProjectId") REFERENCES "ai_pm_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_pm_escalations" ADD CONSTRAINT "ai_pm_escalations_aiProjectId_fkey" FOREIGN KEY ("aiProjectId") REFERENCES "ai_pm_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_pm_run_logs" ADD CONSTRAINT "ai_pm_run_logs_aiProjectId_fkey" FOREIGN KEY ("aiProjectId") REFERENCES "ai_pm_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

