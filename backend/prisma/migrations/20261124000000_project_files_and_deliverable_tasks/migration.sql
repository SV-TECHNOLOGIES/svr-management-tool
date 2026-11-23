-- CreateEnum
CREATE TYPE "ProjectFileKind" AS ENUM ('PROJECT_BRIEF', 'ASSIGNMENT_BRIEF', 'OTHER');

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "projectDeliverableId" TEXT;

-- CreateTable
CREATE TABLE "ProjectFile" (
    "id" TEXT NOT NULL,
    "mscProjectId" TEXT NOT NULL,
    "kind" "ProjectFileKind" NOT NULL DEFAULT 'PROJECT_BRIEF',
    "fileName" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "s3Key" TEXT NOT NULL,
    "extractedText" TEXT,
    "uploadedByAdminId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectFile_s3Key_key" ON "ProjectFile"("s3Key");

-- CreateIndex
CREATE INDEX "ProjectFile_mscProjectId_idx" ON "ProjectFile"("mscProjectId");

-- CreateIndex
CREATE UNIQUE INDEX "Task_projectDeliverableId_key" ON "Task"("projectDeliverableId");

-- AddForeignKey
ALTER TABLE "ProjectFile" ADD CONSTRAINT "ProjectFile_mscProjectId_fkey" FOREIGN KEY ("mscProjectId") REFERENCES "MscProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectFile" ADD CONSTRAINT "ProjectFile_uploadedByAdminId_fkey" FOREIGN KEY ("uploadedByAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_projectDeliverableId_fkey" FOREIGN KEY ("projectDeliverableId") REFERENCES "ProjectDeliverable"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: every existing project deliverable gets its work item on the My Work board.
INSERT INTO "Task" ("id", "mscProjectId", "projectDeliverableId", "title", "description", "status", "order", "dueDate", "createdAt", "updatedAt")
SELECT 'dlv' || substr(md5(random()::text || d."id"), 1, 22), d."mscProjectId", d."id", d."title", d."description",
       CASE WHEN EXISTS (SELECT 1 FROM "Delivery" x WHERE x."projectDeliverableId" = d."id")
             AND NOT EXISTS (SELECT 1 FROM "Delivery" x WHERE x."projectDeliverableId" = d."id" AND x."status" = 'PLANNED')
            THEN 'DONE'::"TaskStatus" ELSE 'TODO'::"TaskStatus" END,
       0, d."dueDate", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "ProjectDeliverable" d
WHERE NOT EXISTS (SELECT 1 FROM "Task" t WHERE t."projectDeliverableId" = d."id");
