// Restty took whole blocks for emoji (U+2300–23FF, U+2600–27BF and more), so a
// character that Unicode shows as text, one cell wide, was drawn by the color
// emoji font over the next letter: Claude Code's ⏺, say. Ask Unicode instead.
// Without a text glyph in any font, the color one is still used.
//
// The text glyph often comes from Noto Sans Symbols 2, whose glyphs were raised
// by its taller ascender. Fonts share the baseline, not the ascender: only color
// emoji keep that adjustment.
export const emojiPresentationCorrections = [
  {
    original: `  for (let i = 0;i < chars.length; i += 1) {
    const cp = chars[i].codePointAt(0) ?? 0;
    if (isLikelyEmojiCodepoint2(cp))
      return "emoji";
  }
  return "auto";`,
    corrected: `  if (chars.some((char) => /\\p{Emoji_Presentation}/u.test(char)))
    return "emoji";
  return /^\\p{Extended_Pictographic}/u.test(text) ? "text" : "auto";`,
  },
  {
    original: `      regularTextFallback: !preserveNaturalSymbolScale && !isColorEmojiFont(entry)`,
    corrected: `      regularTextFallback: !isColorEmojiFont(entry)`,
    occurrences: 2,
  },
];
