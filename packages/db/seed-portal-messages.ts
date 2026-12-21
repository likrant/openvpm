/** Localized fictional messages for database seeding only. */
const portalMessageFixtures = {
  "en": [
    [
      "Question about Luna's medication",
      "Is it okay to give Luna her Rimadyl with food? She seems to have an upset stomach after taking it on an empty stomach."
    ],
    [
      "Rescheduling Tuesday appointment",
      "Hi — my work schedule changed. Can we move Tuesday's appointment to later in the week?"
    ],
    [
      "Vaccination records needed for boarding",
      "We're boarding Max next weekend. Can you send his vaccination records to the kennel?"
    ]
  ],
  "uk": [
    [
      "Запитання про ліки для Луни",
      "Чи можна давати Луні Рімадил разом із їжею? Здається, після прийому натщесерце в неї розлад шлунка."
    ],
    [
      "Перенесення візиту у вівторок",
      "Вітаю! У мене змінився робочий графік. Чи можна перенести візит із вівторка на інший день цього тижня?"
    ],
    [
      "Записи про щеплення для перетримки",
      "Наступних вихідних Макс буде в готелі для тварин. Чи можете надіслати туди його записи про щеплення?"
    ]
  ],
  "ro": [
    [
      "Întrebare despre medicamentele Lunei",
      "Îi pot administra Lunei Rimadyl împreună cu mâncarea? Pare să aibă tulburări de stomac după ce îl ia pe nemâncate."
    ],
    [
      "Reprogramarea vizitei de marți",
      "Bună ziua! Mi s-a schimbat programul de lucru. Putem muta vizita de marți mai târziu în cursul săptămânii?"
    ],
    [
      "Fișa de vaccinare pentru cazare",
      "Max va sta la o pensiune pentru animale weekendul viitor. Puteți trimite fișa lui de vaccinare la pensiune?"
    ]
  ],
  "es-419": [
    [
      "Consulta sobre el medicamento de Luna",
      "¿Puedo darle a Luna su Rimadyl con comida? Parece tener malestar estomacal después de tomarlo con el estómago vacío."
    ],
    [
      "Reprogramar la cita del martes",
      "¡Hola! Cambió mi horario de trabajo. ¿Podemos mover la cita del martes para más adelante en la semana?"
    ],
    [
      "Registro de vacunación para la guardería",
      "Max se quedará en una pensión para mascotas el próximo fin de semana. ¿Pueden enviar su registro de vacunación a la pensión?"
    ]
  ],
  "it": [
    [
      "Domanda sul farmaco di Luna",
      "Posso dare a Luna il Rimadyl insieme al cibo? Sembra avere disturbi di stomaco dopo averlo preso a digiuno."
    ],
    [
      "Spostare l’appuntamento di martedì",
      "Buongiorno! Il mio orario di lavoro è cambiato. Possiamo spostare l’appuntamento di martedì a un giorno più avanti nella settimana?"
    ],
    [
      "Documenti delle vaccinazioni per la pensione",
      "Max sarà in una pensione per animali il prossimo fine settimana. Potete inviare alla pensione il suo certificato vaccinale?"
    ]
  ]
} as const;

export type SeedLanguage = keyof typeof portalMessageFixtures;

export function getSeedPortalMessages(language = "en") {
  if (!Object.prototype.hasOwnProperty.call(portalMessageFixtures, language)) {
    throw new Error(`Unsupported OPENVPM_SEED_LANGUAGE: ${language}`);
  }
  return portalMessageFixtures[language as SeedLanguage].map(([subject, content]) => ({
    subject,
    content,
  }));
}
