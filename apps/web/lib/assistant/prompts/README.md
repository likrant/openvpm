# Agentic UI prompts

| Task | Instructions | Contract or data |
| --- | --- | --- |
| Chat and navigation | assistant.ts | proposal.ts and voice-command.ts in the parent directory |
| Reviewable task planning | planning.ts | Numbered transcript references resolved by plan.ts in the parent directory |
| Clinical commands | voice-command.ts | clinical-actions.ts |
| Documents | document-import.ts | handwrittenExample in proposal.ts |
| Proposed corrections | visit-correction.ts | scribe/visit-correction.ts |
| Owner handout | owner-instructions.ts | scribe/visit-correction.ts |
| Evidence and language extensions | visit-soap.ts | scribe/source-review.ts |
| Verbatim speech | transcription.ts | scribe/transcribe.ts |
| Semantic audit and ordinal selection | meaning.ts | assistant/meaning.ts |
| Shared source rules | clinical-safety.ts | SOAP and owner instructions |

Only fork additions live here. Upstream Scribe templates stay in place. Model routing, validation and untrusted input stay at the call sites. Edit examples with their typed contracts. Keep examples separate from actual patient data.

For chat, define examples alongside the response schema in proposal.ts. The prompt serializes one complete, parsed response for the active context. The same schema constrains generation and parses the result. Stored proposals remain readable when older chats lack navigation or clinical actions. Never maintain a second JSON body in prompt text.

Run the prompt-contracts test and TypeScript checks after changing a response field. The model policy uses AI_DOCUMENT_MODEL for document conversations and AI_COMMAND_MODEL for ordinary commands. Scribe audio remains independent.

The model interprets intent, corrections, measurements and clinical meaning. The server validates types, source references, permissions and operation state. A failed structural or semantic review of a plan, clinical action, note, correction or summary allows one regeneration before returning an error. Chart comparisons in the clinician review UI never route a command. Never add vocabulary or transcript matching to route commands.

Planning and semantic review share taskRules in planning.ts and the same selection flags, appointment status, SOAP draft presence and original positions of editable cards. Context contains no record IDs and never authorizes an action. Describe user outcomes there. The application resolves prerequisites separately. The second planning attempt asks the model to reconsider the original source and citations. After a semantic rejection, the data contains only the prior action codes, task kinds and support verdicts as review feedback. The regenerated plan receives a fresh audit.

The proposed plan uses separate numbered message lines and file quotations. Only resolved evidence is stored. Both representations use planContract in plan.ts.

The semantic reviewer selects fact rules for notes and summaries and action rules for proposed tasks and commands. Both use the same numbered evidence and verdict contract.
