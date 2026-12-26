/** Keep separate identity review after multiple attachments across turns. */
export function shouldSeparateDocumentIdentities(previousReview: boolean, hadDocuments: boolean, currentFiles: number): boolean {
  return previousReview || currentFiles > 1 || (hadDocuments && currentFiles > 0);
}


/** An unreviewed local plan or a durable pending plan still needs attention. */
export function documentReviewNeedsAttention(hasEditablePlan: boolean, draftId: string | null, status?: "pending" | "completed" | "expired"): boolean {
  return (hasEditablePlan && !draftId) || (Boolean(draftId) && status !== "completed" && status !== "expired");
}
