/** Keep separate identity review after multiple attachments across turns. */
export function shouldSeparateDocumentIdentities(previousReview: boolean, hadDocuments: boolean, currentFiles: number): boolean {
  return previousReview || currentFiles > 1 || (hadDocuments && currentFiles > 0);
}
