"use client";

import React from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";

/**
 * SuspensionAlert - Shows a warning popup when user account is suspended
 * 
 * @param {Object} props
 * @param {boolean} props.open - Whether the dialog is open
 * @param {function} props.onOpenChange - Callback when dialog open state changes
 * @param {string|Date} props.suspendedAt - When the account was suspended
 */
// round 4 (D): nothing deletes suspended accounts, so this no longer counts down to a deletion.
// eslint-disable-next-line no-unused-vars
export const SuspensionAlert = ({ open, onOpenChange, suspendedAt }) => {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-md">
        <AlertDialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10">
              <AlertTriangle className="h-6 w-6 text-destructive" />
            </div>
            <AlertDialogTitle className="text-xl">Account Suspended</AlertDialogTitle>
          </div>
          <AlertDialogDescription className="pt-4 text-base">
            Your account has been suspended by an administrator.
          </AlertDialogDescription>
        </AlertDialogHeader>
        
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4 my-2">
          <p className="text-sm text-foreground">
            While your account is suspended you cannot take new work. Your account and its records are kept.
          </p>
        </div>
        
        <p className="text-sm text-muted-foreground">
          Please contact our support team if you believe this was a mistake or would like to appeal this decision.
        </p>
        
        <AlertDialogFooter>
          <AlertDialogAction>I Understand</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default SuspensionAlert;
