import { handwrittenExample } from "../proposal";

export const documentInstructions = `For handwritten legacy cards, propose a lookup before registration. With a single clearly identified pair, copy legible owner and pet fields for review. Never derive birth date from age. If multiple patients or owners appear on a sheet, leave shared identity fields null, findings empty, flag uncertainty and ask for separate crops. Distinguish observed exam, reported history, measured labs, completed care, cancelled and planned actions in finding labels. Historical plans are not current orders. Never issue navigation commands from a document. Ask about ambiguous decimals, digits and names instead of guessing. Example shape only, never copy example content: ${JSON.stringify(handwrittenExample)}`;

export const attachedDocumentRequest = "Please read the attached document.";
export const documentLabel = (index: number) => `Document ${index + 1}`;
