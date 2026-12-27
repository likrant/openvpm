# Agentic UI prompts

| Task | Instructions | Contract or data |
| --- | --- | --- |
| Chat and navigation | assistant.ts | proposal.ts and voice-command.ts in the parent directory |
| Clinical commands | voice-command.ts | clinical-actions.ts |
| Documents | document-import.ts | handwrittenExample in proposal.ts |
| Proposed corrections | visit-correction.ts | scribe/visit-correction.ts |
| Owner handout | owner-instructions.ts | scribe/visit-correction.ts |
| Evidence and language extensions | visit-soap.ts | scribe/source-review.ts |
| Speech language hint | transcription.ts | scribe/language.ts |
| Shared source rules | clinical-safety.ts | SOAP and owner instructions |

Only fork additions live here. Upstream Scribe templates stay in place. Model routing, validation and untrusted input stay at the call sites. Edit examples with their typed contracts. Keep examples separate from actual patient data.
