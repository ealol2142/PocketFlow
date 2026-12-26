const vocabularyLimit = 60000;

export function rememberWords(lines, words) {
  // Learn spellings from intact words only, scoped to this conversion.
  for (const l of lines) {
    if (words.size >= vocabularyLimit) break;
    const prose = l.text.replace(/(?:https?:\/\/|www\.)\S+/giu, " ");
    for (const [word] of prose.matchAll(/\p{L}+(?:[-‐]\p{L}+)*/gu)) {
      if (word.length >= 4 && word.length <= 64) words.add(word.toLowerCase().replaceAll("‐", "-"));
    }
  }
}

// Only call at a physical line break inside prose. Keep punctuation within
// a line, non-breaking hyphens, identifiers and mixed-script terms intact.
function discretionary(left, right, words) {
  if (!/[-‐]$/u.test(left)) return false;
  if (/(?:https?:\/\/|www\.)\S+$/iu.test(left)) return false;
  const a = /(?:^|[\s([«“"‘/‐-])(\p{L}+)[-‐]$/u.exec(left)?.[1];
  const b = /^(\p{Ll}+)(?![\p{L}\p{N}_])/u.exec(right)?.[1];
  if (!a || !b) return false;
  const first = a.toLowerCase();
  if (words?.has(first + "-" + b)) return false;
  if (words?.has(first + b) && /^[a-zа-яё]+$/u.test(first + b) && !/^\p{Lu}{2,}$/u.test(a)) return true;
  if (!/^[а-яё]+$/u.test(first + b) || /^[А-ЯЁ]{2,}$/u.test(a)) return false;
  // Common compounds and particles may occur only once in the book.
  if (
    /^(?:веб|интернет|онлайн|офлайн|бизнес|контент|прокси|мини|макси|экс|вице|северо|юго|научно|объектно|учебно|программно|аппаратно|информационно)$/u.test(
      first,
    )
  )
    return false;
  if (first === "клиент" && b.startsWith("сервер")) return false;
  if (
    /^(?:либо|нибудь|таки)$/u.test(b) ||
    (b === "то" &&
      /^(?:кто|что|как|где|когда|куда|откуда|почему|зачем|так|как(?:о[йем]|ая|ие|ую|их|им|ого|ому|ими)|чем|чего|чему|кого|кому|кем|сколько|всё|наконец)$/u.test(
        first,
      ))
  )
    return false;
  if (
    (first === "из" && /^(за|под)$/u.test(b)) ||
    first === "кое" ||
    (b === "ка" && /(?:й|те|ь|смотри|скажи|погляди)$/u.test(first)) ||
    (first === "по" && /(?:ски|цки|ьи|ому|ему)$/u.test(b)) ||
    (/^во?$/u.test(first) && /(?:ых|их)$/u.test(b))
  )
    return false;
  return true;
}

// Return the left side including any space or hyphen that must survive.
// A page-break anchor can then be inserted without splitting the word by a space.
export function lineEnding(left, right, words) {
  if (!left) return "";
  if (left.endsWith("\u00ad") || discretionary(left, right, words)) return left.slice(0, -1);
  if (/\p{L}[-‐]$/u.test(left) && /^\p{L}/u.test(right)) return left;
  return left + " ";
}

export function joinLines(left, right, words) {
  return lineEnding(left, right, words) + right;
}
