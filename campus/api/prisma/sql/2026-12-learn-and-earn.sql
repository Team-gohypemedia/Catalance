-- Learn & Earn launch (Dec 2026): batches, cart, cart checkouts. ADDITIVE ONLY (new tables, nullable columns, indexes, FKs).
-- For review. Generated offline (no database contact) with:
--   git show HEAD:campus/api/prisma/schema.prisma > old.prisma
--   npx prisma migrate diff --from-schema-datamodel old.prisma --to-schema-datamodel prisma/schema.prisma --script
-- Applying: see docs/DATA_MODEL.md "Migration plan" (Neon branch first, then `npm run prisma:push`).
-- Before applying, confirm against the live DB that nothing else drifted:
--   npx prisma migrate diff --from-url "$CAMPUS_DIRECT_URL" --to-schema-datamodel prisma/schema.prisma --script
-- should print exactly the statements below.

-- AlterTable
ALTER TABLE "campus"."Course" ADD COLUMN     "serviceKey" TEXT;

-- AlterTable
ALTER TABLE "campus"."Enrollment" ADD COLUMN     "batchId" TEXT;

-- AlterTable
ALTER TABLE "campus"."CourseOrder" ADD COLUMN     "batchId" TEXT,
ADD COLUMN     "checkoutId" TEXT;

-- CreateTable
CREATE TABLE "campus"."CourseBatch" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "seats" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CourseBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campus"."CartItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CartItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campus"."CartCheckout" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "subtotalINR" INTEGER NOT NULL,
    "gstINR" INTEGER NOT NULL DEFAULT 0,
    "totalINR" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "provider" "campus"."PaymentProvider" NOT NULL,
    "status" "campus"."OrderStatus" NOT NULL DEFAULT 'PENDING',
    "providerOrderId" TEXT,
    "providerPaymentId" TEXT,
    "offlineReference" TEXT,
    "failureReason" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CartCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CourseBatch_courseId_startDate_idx" ON "campus"."CourseBatch"("courseId", "startDate");

-- CreateIndex
CREATE INDEX "CartItem_batchId_idx" ON "campus"."CartItem"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "CartItem_userId_courseId_key" ON "campus"."CartItem"("userId", "courseId");

-- CreateIndex
CREATE UNIQUE INDEX "CartCheckout_providerOrderId_key" ON "campus"."CartCheckout"("providerOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "CartCheckout_providerPaymentId_key" ON "campus"."CartCheckout"("providerPaymentId");

-- CreateIndex
CREATE INDEX "CartCheckout_userId_createdAt_idx" ON "campus"."CartCheckout"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "CartCheckout_status_createdAt_idx" ON "campus"."CartCheckout"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Course_serviceKey_idx" ON "campus"."Course"("serviceKey");

-- CreateIndex
CREATE INDEX "Enrollment_batchId_idx" ON "campus"."Enrollment"("batchId");

-- CreateIndex
CREATE INDEX "CourseOrder_batchId_status_idx" ON "campus"."CourseOrder"("batchId", "status");

-- CreateIndex
CREATE INDEX "CourseOrder_checkoutId_idx" ON "campus"."CourseOrder"("checkoutId");

-- AddForeignKey
ALTER TABLE "campus"."Enrollment" ADD CONSTRAINT "Enrollment_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "campus"."CourseBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus"."CourseOrder" ADD CONSTRAINT "CourseOrder_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "campus"."CourseBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus"."CourseOrder" ADD CONSTRAINT "CourseOrder_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "campus"."CartCheckout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus"."CourseBatch" ADD CONSTRAINT "CourseBatch_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "campus"."Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus"."CartItem" ADD CONSTRAINT "CartItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "campus"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus"."CartItem" ADD CONSTRAINT "CartItem_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "campus"."Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus"."CartItem" ADD CONSTRAINT "CartItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "campus"."CourseBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus"."CartCheckout" ADD CONSTRAINT "CartCheckout_userId_fkey" FOREIGN KEY ("userId") REFERENCES "campus"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

