-- AlterEnum
-- Freelancer quotes: a freelancer who agrees to an auto-sent proposal moves it
-- to QUOTED. The client then hires one quote (ACCEPTED) and pays.
ALTER TYPE "ProposalStatus" ADD VALUE IF NOT EXISTS 'QUOTED';
