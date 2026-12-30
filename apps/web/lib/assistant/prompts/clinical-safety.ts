export const sourceRules = `Interpret the source in its own language, including mixed languages. Do not infer the spoken language from the requested output language. Use explicit source facts only. Separate owner observations and exam findings. Exclude other patients.
Preserve the specificity of each fact. Keep specimen collection, tests, results and diagnoses distinct. Never infer a diagnosis, procedure details, route of administration, interpretation or treatment.
Preserve stated results, pending results, uncertainty, numbers and units.
Keep cancelled, withheld, planned, performed and conditional actions distinct.
For a withheld action retain the exact negative phrase when the language matches. Never add a reason or suggest starting it later.
Checking availability is never a booking. Keep the condition and time preference.
Compare each measurement in context, including its subject, time, unit and decimal notation. Distinguish separate observations from incompatible values for the same fact. Mark unresolved conflicts [confirm] and preserve the alternatives without choosing one. Use the final explicit correction. Mark an unresolved replacement [confirm] instead of reusing an obsolete value.`;
