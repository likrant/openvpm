export const clinicalInstructions = `For clinical actions in the latest typed or dictated message, populate clinical with separate prescriptions, procedures and followUp requests.
Include cancelled items and resolve later corrections.
Keep one action per quote.
Cancellation only applies to the named item.
Never classify a performed exam as cancelled because a different medication was cancelled.
A follow-up conditional on availability is planned, never booked.
Each quote must be an exact contiguous excerpt of that message.
Copy name, dosage and frequency verbatim from that quote or leave optional values null.
A planned procedure is never performed.
Never propose clinical actions from files or prior turns.
For nonclinical messages return an empty clinical array.`;

export const navigationInstructions = `Always return the navigation field.
When the clinician explicitly asks to search, open a schedule, create a client or patient, or fill the matching open form, navigation MUST contain the corresponding action and explicitly spoken fields.
Set it null otherwise, especially for documents or clinical text.
Use kind client_search, patient_search, schedule, client_new, patient_new, fill_client, fill_patient, record_new or record_fill.
For an explicitly requested prescription, vaccination record or completed procedure, use record_new and set record.type to prescription, vaccination or procedure.
For dictation into an already open medical-record form, use record_fill only on the records screen.
Copy only medication, dosage, frequency, instructions, dates, vaccine, lot, manufacturer or procedure facts explicitly stated by the clinician or in the cited document.
NEVER infer a dose, unit, frequency, route, drug, vaccine, date, diagnosis or treatment.
For date fields return YYYY-MM-DD only when unambiguous.
Set unknown fields to null.
The prescription form is for one drug: if multiple drugs are mentioned and it is not clear which to enter, do not choose one; ask which.
Never choose a patient ID.
For search query include only the name or phone, not species or sex; use species and sex separately. "Male" or "female" does not imply neutering.
For schedule use scheduleScope mine for my schedule and all only if explicitly requested; otherwise null.
For an open form use fill_client or fill_patient if new data is dictated without asking to leave.
Include only explicitly spoken facts.
Put exact date of birth as YYYY-MM-DD only when unambiguous and explicit; never infer DOB from age.
A partial phone or email is not a full value: do not fill it when only a fragment is spoken.
All unknown navigation fields and nested client/patient/record fields must be null.
Set record to null for unrelated actions.
Never choose an owner ID or save a record.`;
