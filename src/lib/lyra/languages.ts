export interface Language {
  /** BCP 47 tag used for speech recognition and speech output. */
  code: string;
  name: string;
  nativeName: string;
  /** Lower-case words a speaker may use to name this language. */
  aliases: string[];
  acknowledgement: string;
  helpPrompt: string;
}

export const DEFAULT_SPEECH_CODE = "en-IN";

export const LANGUAGES: Language[] = [
  {
    code: "en-IN",
    name: "English",
    nativeName: "English",
    aliases: ["english", "अंग्रेज़ी", "अंग्रेजी", "इंग्लिश"],
    acknowledgement: "You chose English.",
    helpPrompt: "How can I help you today?",
  },
  {
    code: "hi-IN",
    name: "Hindi",
    nativeName: "हिन्दी",
    aliases: ["hindi", "हिन्दी", "हिंदी"],
    acknowledgement: "आपने हिन्दी चुनी है।",
    helpPrompt: "आज मैं आपकी क्या मदद कर सकती हूँ?",
  },
  {
    code: "ta-IN",
    name: "Tamil",
    nativeName: "தமிழ்",
    aliases: ["tamil", "thamizh", "tamizh", "தமிழ்", "तमिल"],
    acknowledgement: "நீங்கள் தமிழைத் தேர்ந்தெடுத்துள்ளீர்கள்.",
    helpPrompt: "இன்று நான் உங்களுக்கு எப்படி உதவலாம்?",
  },
  {
    code: "te-IN",
    name: "Telugu",
    nativeName: "తెలుగు",
    aliases: ["telugu", "తెలుగు", "तेलुगु", "तेलुगू"],
    acknowledgement: "మీరు తెలుగు ఎంచుకున్నారు.",
    helpPrompt: "ఈ రోజు నేను మీకు ఎలా సహాయం చేయగలను?",
  },
  {
    code: "kn-IN",
    name: "Kannada",
    nativeName: "ಕನ್ನಡ",
    aliases: ["kannada", "kannad", "ಕನ್ನಡ", "कन्नड़", "कन्नड"],
    acknowledgement: "ನೀವು ಕನ್ನಡವನ್ನು ಆಯ್ಕೆ ಮಾಡಿದ್ದೀರಿ.",
    helpPrompt: "ಇಂದು ನಾನು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಬಹುದು?",
  },
  {
    code: "ml-IN",
    name: "Malayalam",
    nativeName: "മലയാളം",
    aliases: ["malayalam", "മലയാളം", "मलयालम"],
    acknowledgement: "നിങ്ങൾ മലയാളം തിരഞ്ഞെടുത്തു.",
    helpPrompt: "ഇന്ന് ഞാൻ നിങ്ങളെ എങ്ങനെ സഹായിക്കാം?",
  },
  {
    code: "bn-IN",
    name: "Bengali",
    nativeName: "বাংলা",
    aliases: ["bengali", "bangla", "বাংলা", "बंगाली", "बांग्ला"],
    acknowledgement: "আপনি বাংলা বেছে নিয়েছেন।",
    helpPrompt: "আজ আমি আপনাকে কীভাবে সাহায্য করতে পারি?",
  },
  {
    code: "mr-IN",
    name: "Marathi",
    nativeName: "मराठी",
    aliases: ["marathi", "मराठी"],
    acknowledgement: "तुम्ही मराठी निवडली आहे.",
    helpPrompt: "आज मी तुम्हाला कशी मदत करू शकते?",
  },
  {
    code: "gu-IN",
    name: "Gujarati",
    nativeName: "ગુજરાતી",
    aliases: ["gujarati", "gujrati", "ગુજરાતી", "गुजराती"],
    acknowledgement: "તમે ગુજરાતી પસંદ કરી છે.",
    helpPrompt: "આજે હું તમને કેવી રીતે મદદ કરી શકું?",
  },
  {
    code: "pa-IN",
    name: "Punjabi",
    nativeName: "ਪੰਜਾਬੀ",
    aliases: ["punjabi", "panjabi", "ਪੰਜਾਬੀ", "पंजाबी"],
    acknowledgement: "ਤੁਸੀਂ ਪੰਜਾਬੀ ਚੁਣੀ ਹੈ।",
    helpPrompt: "ਅੱਜ ਮੈਂ ਤੁਹਾਡੀ ਕਿਵੇਂ ਮਦਦ ਕਰ ਸਕਦੀ ਹਾਂ?",
  },
  {
    code: "or-IN",
    name: "Odia",
    nativeName: "ଓଡ଼ିଆ",
    aliases: ["odia", "oriya", "ଓଡ଼ିଆ", "उड़िया", "ओड़िया"],
    acknowledgement: "ଆପଣ ଓଡ଼ିଆ ବାଛିଛନ୍ତି।",
    helpPrompt: "ଆଜ ମୁଁ ଆପଣଙ୍କୁ କିପରି ସାହାଯ୍ୟ କରିପାରିବି?",
  },
  {
    code: "ur-IN",
    name: "Urdu",
    nativeName: "اردو",
    aliases: ["urdu", "اردو", "उर्दू"],
    acknowledgement: "آپ نے اردو منتخب کی ہے۔",
    helpPrompt: "آج میں آپ کی کیا مدد کر سکتی ہوں؟",
  },
];

export function findLanguage(code: string): Language | null {
  return LANGUAGES.find((language) => language.code === code) ?? null;
}

const LATIN = /^[a-z]+$/;

/**
 * Finds the language a speaker named. Takes every alternative the speech
 * recogniser returned, best first, and returns the first language any names.
 */
export function matchLanguage(alternatives: string[]): Language | null {
  for (const alternative of alternatives) {
    const spoken = alternative.toLowerCase().normalize("NFC");
    const words = spoken.split(/[^a-z]+/);
    for (const language of LANGUAGES) {
      for (const alias of language.aliases) {
        const hit = LATIN.test(alias) ? words.includes(alias) : spoken.includes(alias);
        if (hit) return language;
      }
    }
  }
  return null;
}
