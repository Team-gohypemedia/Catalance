import React, { memo } from "react";
import FreelancerProfileDialog from "@/components/features/client/dashboard/FreelancerProfileDialog";
import FreelancerSelectionDialog from "@/components/features/client/dashboard/FreelancerSelectionDialog";
import ProposalBudgetDialog from "./ProposalBudgetDialog.jsx";
import ProposalDetailsDialog from "./ProposalDetailsDialog.jsx";
import ProposalFreelancerDetailsDialog from "./ProposalFreelancerDetailsDialog.jsx";
import { HireQuoteDialog, PayAndStartDialog } from "./ProposalHireDialogs.jsx";
import {
  collectFreelancerSkillTokens,
  formatRating,
  freelancerMatchesRequiredSkill,
  generateFreelancerGradient,
} from "./proposal-utils.js";

const ClientProposalDialogs = ({
  userState,
  proposalState,
  dialogState,
  freelancerState,
  actions,
}) => {
  const { user } = userState || {};
  const {
    activeProposal,
    isLoadingProposal,
    isEditingProposal,
    isSavingProposal,
    editableProposalDraft,
    canIncreaseBudgetForActiveProposal,
    canOpenFreelancerSelectionForActiveProposal,
    processingPaymentProposalId,
    sendingProposalId,
  } = proposalState || {};
  const {
    isViewing,
    budgetDialogProposal,
    budgetInput,
    freelancerDetailsProposal,
    isUpdatingBudget,
    showFreelancerSelect,
    showFreelancerProfile,
    viewingFreelancer,
    unsendingProposalId,
    hireCandidate,
    hiringProposalId,
    paymentDialogProposal,
  } = dialogState || {};
  const {
    sendingFreelancerId,
    freelancerSearch,
    isFreelancersLoading,
    isFreelancerAiLoading,
    isSearchingFreelancers,
    freelancerFetchStatus,
    freelancerFetchError,
    proposalForFreelancerSelection,
    filteredFreelancers,
    freelancerSelectionData,
    bestMatchFreelancerIds,
    projectRequiredSkills,
  } = freelancerState || {};

  const {
    setShowFreelancerSelect,
    setFreelancerSearch,
    setBudgetInput,
    submitBudgetIncrease,
    handleBudgetDialogOpenChange,
    handleProposalDialogOpenChange,
    handleEditableProposalDraftChange,
    handleDynamicFieldChange,
    handleDynamicSectionChange,
    handleSaveProposalChanges,
    handleCancelProposalEditing,
    handleDelete,
    handleApproveAndPay,
    openBudgetDialogForProposal,
    openFreelancerSelection,
    handleFreelancerDetailsDialogOpenChange,
    handleUnsendProposalFromFreelancer,
    sendProposalToFreelancer,
    handleFreelancerProfileOpenChange,
    handleViewFreelancerProfile,
    startEditingProposal,
    handleHireQuote,
    handleHireDialogOpenChange,
    confirmHireQuote,
    handlePayAndStart,
    handlePaymentDialogOpenChange,
  } = actions || {};

  return (
    <>
      <ProposalFreelancerDetailsDialog
        proposal={freelancerDetailsProposal}
        open={Boolean(freelancerDetailsProposal)}
        onOpenChange={handleFreelancerDetailsDialogOpenChange}
        onUnsend={handleUnsendProposalFromFreelancer}
        unsendingProposalId={unsendingProposalId}
        onViewProfile={handleViewFreelancerProfile}
        projectRequiredSkills={projectRequiredSkills}
        onHire={handleHireQuote}
        hiringProposalId={hiringProposalId}
      />

      <HireQuoteDialog
        candidate={hireCandidate}
        isHiring={Boolean(hiringProposalId)}
        onOpenChange={handleHireDialogOpenChange}
        onConfirm={confirmHireQuote}
      />

      <PayAndStartDialog
        proposal={paymentDialogProposal}
        isProcessing={Boolean(
          paymentDialogProposal &&
            processingPaymentProposalId === paymentDialogProposal.id,
        )}
        onOpenChange={handlePaymentDialogOpenChange}
        onPay={handlePayAndStart}
      />

      <ProposalDetailsDialog
        user={user}
        activeProposal={activeProposal}
        isViewing={isViewing}
        isLoadingProposal={isLoadingProposal}
        isEditingProposal={isEditingProposal}
        isSavingProposal={isSavingProposal}
        editableProposalDraft={editableProposalDraft}
        canIncreaseBudget={canIncreaseBudgetForActiveProposal}
        canOpenFreelancerSelection={canOpenFreelancerSelectionForActiveProposal}
        processingPaymentProposalId={processingPaymentProposalId}
        sendingProposalId={sendingProposalId}
        handleProposalDialogOpenChange={handleProposalDialogOpenChange}
        handleEditableProposalDraftChange={handleEditableProposalDraftChange}
        handleDynamicFieldChange={handleDynamicFieldChange}
        handleDynamicSectionChange={handleDynamicSectionChange}
        handleSaveProposalChanges={handleSaveProposalChanges}
        handleCancelProposalEditing={handleCancelProposalEditing}
        handleDelete={handleDelete}
        handleApproveAndPay={handleApproveAndPay}
        openBudgetDialogForProposal={openBudgetDialogForProposal}
        openFreelancerSelection={openFreelancerSelection}
        startEditingProposal={startEditingProposal}
        handleToggleMarketplaceStatus={actions.handleToggleMarketplaceStatus}
      />

      <ProposalBudgetDialog
        open={Boolean(budgetDialogProposal)}
        proposal={budgetDialogProposal}
        budgetInput={budgetInput}
        onBudgetInputChange={setBudgetInput}
        onOpenChange={handleBudgetDialogOpenChange}
        onSubmit={submitBudgetIncrease}
        isUpdatingBudget={isUpdatingBudget}
      />

      <FreelancerSelectionDialog
        open={showFreelancerSelect}
        onOpenChange={setShowFreelancerSelect}
        savedProposal={proposalForFreelancerSelection}
        isLoadingFreelancers={isFreelancersLoading}
        isFreelancerAiLoading={isFreelancerAiLoading}
        isSearchingFreelancers={isSearchingFreelancers}
        canSearchAllFreelancers
        freelancerFetchStatus={freelancerFetchStatus}
        freelancerFetchError={freelancerFetchError}
        isSendingProposal={
          sendingProposalId === (proposalForFreelancerSelection?.id ?? null)
        }
        sendingFreelancerId={sendingFreelancerId}
        freelancerSearch={freelancerSearch}
        onFreelancerSearchChange={setFreelancerSearch}
        filteredFreelancers={filteredFreelancers}
        freelancerSelectionData={freelancerSelectionData}
        bestMatchFreelancerIds={bestMatchFreelancerIds}
        projectRequiredSkills={projectRequiredSkills}
        onViewFreelancer={handleViewFreelancerProfile}
        onSendProposal={sendProposalToFreelancer}
        collectFreelancerSkillTokens={collectFreelancerSkillTokens}
        freelancerMatchesRequiredSkill={freelancerMatchesRequiredSkill}
        generateGradient={generateFreelancerGradient}
        formatRating={formatRating}
        onPostToMarketplace={(checked) => {
          if (actions?.handleToggleMarketplaceStatus) {
            actions.handleToggleMarketplaceStatus(proposalForFreelancerSelection, checked);
          }
        }}
      />

      {showFreelancerProfile ? (
        <FreelancerProfileDialog
          open={showFreelancerProfile}
          onOpenChange={handleFreelancerProfileOpenChange}
          viewingFreelancer={viewingFreelancer}
        />
      ) : null}
    </>
  );
};

export default memo(ClientProposalDialogs);
