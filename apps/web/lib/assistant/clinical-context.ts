// These are vetoes, never positive authorization. Keep source language intact.
const negation = /(?<![\p{L}])(?:no|not|never|without|не|ні|нет|без|ніколи|никогда)(?![\p{L}])|n['’]t\b|hold(?:ing)? off|withheld|withhold|передум|скасу|скасова|отмен|cancel|withdraw|відмін|відмов|отказ/iu;
const conditional = /\b(?:if|unless|would|might|consider|possibly|maybe|should we|in case)\b|якщо|если|за умови|при ухудш|при погірш|можливо|возможно/iu;
const history = /\b(?:yesterday|previously|previous visit|last (?:week|month|year|visit)|historical|used to)\b|вчора|вчера|раніше|раньше|минул|прошл|попередн|прошедш/iu;
const correction = /\b(?:sorry|i mean|correction|mistake|actually|instead|changed my mind|wrong patient|another (?:pet|patient|dog|cat))\b|перепрош|вибач|помил|ошиб|виправ|исправ|точніше|точнее|інш(?:ого|ої|ий|а) (?:пацієнт|кіт|кот|собак|тварин)|друг(?:ого|ой|ая) (?:пациент|кот|собак|животн)/iu;
export const needsClarification = (source: string) => correction.test(source);
export const unsafeClinicalContext = (source: string, availability = false) => {
  const relevant = availability ? source.replace(/(?:only )?if (?:it['’]s )?(?:free|available)\b|(?:якщо|если) (?:буде |будет )?(?:вільно|свободно)/giu, "") : source;
  return (!availability && (/\?|(?:^|\s)(?:не|not|no|без)\s*[\d.,]|(?:^|\s)(?:может|чи варто|возможно|ні,)/iu.test(relevant))) ||
    negation.test(relevant) || conditional.test(relevant) || history.test(relevant) || needsClarification(relevant);
};
