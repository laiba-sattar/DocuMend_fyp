-- AlterTable
ALTER TABLE "SharedDocument" ADD COLUMN     "commentRevision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SharedComment" (
    "id" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "parentId" TEXT,
    "keyVersion" INTEGER NOT NULL,
    "iv" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SharedComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SharedComment_shareId_idx" ON "SharedComment"("shareId");

-- AddForeignKey
ALTER TABLE "SharedComment" ADD CONSTRAINT "SharedComment_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "SharedDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharedComment" ADD CONSTRAINT "SharedComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharedComment" ADD CONSTRAINT "SharedComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "SharedComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

