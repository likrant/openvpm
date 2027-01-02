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
| Semantic audit (shared transcript numbering followed by original files) and ordinal selection | meaning.ts | assistant/meaning.ts |
| Shared source rules | clinical-safety.ts | SOAP and owner instructions |

Only fork additions live here. Upstream Scribe templates stay in place. Model routing, validation and untrusted input stay at the call sites. Edit examples with their typed contracts. Keep examples separate from actual patient data.

For chat, define examples alongside the response schema in proposal.ts. The prompt serializes one complete, parsed response for the active context. The same schema constrains generation and parses the result. Stored proposals remain readable when older chats lack navigation or clinical actions. Never maintain a second JSON body in prompt text.

Run the prompt-contracts test and TypeScript checks after changing a response field. The model policy uses AI_DOCUMENT_MODEL for document conversations and AI_COMMAND_MODEL for ordinary commands. Scribe audio remains independent.

Only the clinician can select clinic lab work during review. Uploaded reports default to external.

The model interprets intent, corrections, measurements and clinical meaning. The server validates types, source references, permissions and operation state. A failed structural or semantic review of a plan, clinical action, note, correction or summary allows one regeneration before returning an error. Chart comparisons in the clinician review UI never route a command. Never add vocabulary or transcript matching to route commands.

File-only messages propose one independently sourced review per upload. The reviewer checks summaries and editable rows against the corresponding original. Registration suggestions are checked against the supplied facts.

A staged visit is planned after the clinician confirms the owner, patient and active examination. This action requests a draft SOAP and separate reviews of included attachments. During identification the planner receives only the follow-up message.

Planning and semantic review use the current interface language for generated prose while preserving source evidence. During a visit, a named patient can trigger a read-only lookup and a question about the owner. A follow-up name can trigger owner search. Neither authorizes a write.

Planning and semantic review share taskRules in planning.ts and the same selection flags, appointment status, SOAP draft presence and original positions of editable cards. Context contains no record IDs and never authorizes an action. Describe user outcomes there. The application resolves prerequisites separately. The second planning attempt asks the model to reconsider the original source and citations. After a semantic rejection, the data contains only the prior action codes, task kinds and support verdicts as review feedback. The regenerated plan receives a fresh audit.

The proposed plan uses separate numbered message lines and file quotations. Only resolved evidence is stored. Both representations use planContract in plan.ts.

The semantic reviewer selects fact rules for notes and summaries and action rules for proposed tasks and commands. Both use the same numbered evidence and verdict contract.

- `history.ts` ranks current patient chart entries for read-only questions. Only source records are displayed.
