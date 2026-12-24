// Lexer for the Blood language (https://blood-lang.org), adapted from its official TextMate grammar,
// editors/textmate/blood.tmLanguage.json at anomalyco/blood@effeb005f428.
//
// MIT License, Copyright (c) 2026 Anomaly; see blood_lexer.LICENSE.
//
// Web runs this as WebAssembly (blood_lexer_wasm.c) and mobile compiles it into t3_highlights.c.
// After a change, run `vp run --filter @t3tools/mobile generate:blood-lexer`.
//
// The including file defines `blood_emit(end, token)`, which receives the end of each token in order.
// BLOOD_BLANK extends the token before it: a span per space would double what clients render.
#ifndef BLOOD_LEXER_H
#define BLOOD_LEXER_H

#include <stdbool.h>
#include <stdint.h>

static void blood_emit(uint32_t end, uint16_t token);

// @pierre/highlights token IDs. The list grows after 60, so these mean the same in every version.
enum {
  BLOOD_NONE = 0,
  BLOOD_ATTRIBUTE = 1,
  BLOOD_BOOLEAN = 3,
  BLOOD_COMMENT = 4,
  BLOOD_COMMENT_DOC = 5,
  BLOOD_CONSTANT = 6,
  BLOOD_FUNCTION = 14,
  BLOOD_FUNCTION_DEFINITION = 15,
  BLOOD_FUNCTION_METHOD = 16,
  BLOOD_KEYWORD = 17,
  BLOOD_KEYWORD_CONTROL = 18,
  BLOOD_KEYWORD_DECLARATION = 19,
  BLOOD_NAMESPACE = 23,
  BLOOD_NUMBER = 24,
  BLOOD_OPERATOR = 25,
  BLOOD_PROPERTY = 29,
  BLOOD_BRACKET = 32,
  BLOOD_DELIMITER = 35,
  BLOOD_PUNCTUATION_SPECIAL = 40,
  BLOOD_STRING = 44,
  BLOOD_STRING_ESCAPE = 45,
  BLOOD_TYPE = 55,
  BLOOD_TYPE_BUILTIN = 56,
  BLOOD_VARIABLE = 58,
  BLOOD_VARIABLE_SPECIAL = 60,
  BLOOD_BLANK = 0xffff,
};

enum {
  BLOOD_IN_CODE,       // The file, or `${...}`; `count` is the open brace depth.
  BLOOD_IN_ATTRIBUTE,  // `@name(...)`; `count` is the open parenthesis depth.
  BLOOD_IN_STRING,
  BLOOD_IN_BLOCK_STRING,
  BLOOD_IN_BYTES,       // `b"..."` and `c"..."`, which do not interpolate.
  BLOOD_IN_RAW_STRING,  // `count` is the number of `#`.
};

typedef struct {
  uint8_t mode;
  // Between `if`/`while`/`match`/`for` and `{`, where `race {` is a name and then a block.
  uint8_t in_head;
  uint8_t head_nesting;
  uint8_t reserved;
  uint32_t count;
} blood_frame;

// Interpolation nests strings in code in strings. Deeper input stays in the last frame.
#define BLOOD_MAX_FRAMES 32

// Everything that crosses a line break, so an editor can resume at any line. Unused frames stay
// zero: hosts compare the bytes.
typedef struct {
  uint32_t depth;
  uint32_t started;
  blood_frame frames[BLOOD_MAX_FRAMES];
} blood_state;

typedef enum {
  BLOOD_WORD_NONE,
  BLOOD_WORD_RESERVED,
  // Also a legal name, as in `type: str` or `layer.build()`.
  BLOOD_WORD_CONTEXTUAL,
  // `if`, `while`, `match`, `for`, `requires`, `ensures`.
  BLOOD_WORD_HEAD,
  // `fork`, `all`, `race`, `race_ok`: keywords only before `{`.
  BLOOD_WORD_BLOCK,
  // `scope` and `with_timeout`: keywords before `{` or `(`.
  BLOOD_WORD_CALL_BLOCK,
  BLOOD_WORD_TYPE,
  // `simd` and `buf`: types only before `<`.
  BLOOD_WORD_GENERIC_TYPE,
} blood_word_kind;

typedef struct {
  const char* text;
  uint8_t kind;
  uint8_t token;
} blood_word;

static const blood_word blood_words[] = {
    {"namespace", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_DECLARATION},
    {"fn", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_DECLARATION},
    {"struct", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_DECLARATION},
    {"enum", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_DECLARATION},
    {"test", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_DECLARATION},
    {"let", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_DECLARATION},
    {"const", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_DECLARATION},
    {"trait", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_DECLARATION},
    {"impl", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_DECLARATION},
    {"service", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_DECLARATION},
    {"layer", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_DECLARATION},
    {"bundle", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_DECLARATION},
    {"type", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_DECLARATION},
    {"prop", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_DECLARATION},
    {"priv", BLOOD_WORD_RESERVED, BLOOD_KEYWORD},
    {"mut", BLOOD_WORD_RESERVED, BLOOD_KEYWORD},
    {"move", BLOOD_WORD_RESERVED, BLOOD_KEYWORD},
    {"region", BLOOD_WORD_RESERVED, BLOOD_KEYWORD},
    {"pub", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"view", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"linear", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"shareable", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"extern", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"default", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"dyn", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"needs", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"fails", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"where", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"from", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"is", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"as", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"assert", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"quote", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD},
    {"requires", BLOOD_WORD_HEAD, BLOOD_KEYWORD},
    {"ensures", BLOOD_WORD_HEAD, BLOOD_KEYWORD},
    {"if", BLOOD_WORD_HEAD, BLOOD_KEYWORD_CONTROL},
    {"while", BLOOD_WORD_HEAD, BLOOD_KEYWORD_CONTROL},
    {"match", BLOOD_WORD_HEAD, BLOOD_KEYWORD_CONTROL},
    {"for", BLOOD_WORD_HEAD, BLOOD_KEYWORD_CONTROL},
    {"else", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_CONTROL},
    {"loop", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_CONTROL},
    {"recur", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_CONTROL},
    {"continue", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_CONTROL},
    {"return", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_CONTROL},
    {"break", BLOOD_WORD_RESERVED, BLOOD_KEYWORD_CONTROL},
    {"in", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_CONTROL},
    {"try", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_CONTROL},
    {"catch", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_CONTROL},
    {"fail", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_CONTROL},
    {"defer", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_CONTROL},
    {"errdefer", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_CONTROL},
    {"provide", BLOOD_WORD_CONTEXTUAL, BLOOD_KEYWORD_CONTROL},
    {"fork", BLOOD_WORD_BLOCK, BLOOD_KEYWORD_CONTROL},
    {"all", BLOOD_WORD_BLOCK, BLOOD_KEYWORD_CONTROL},
    {"race", BLOOD_WORD_BLOCK, BLOOD_KEYWORD_CONTROL},
    {"race_ok", BLOOD_WORD_BLOCK, BLOOD_KEYWORD_CONTROL},
    {"scope", BLOOD_WORD_CALL_BLOCK, BLOOD_KEYWORD_CONTROL},
    {"with_timeout", BLOOD_WORD_CALL_BLOCK, BLOOD_KEYWORD_CONTROL},
    {"true", BLOOD_WORD_RESERVED, BLOOD_BOOLEAN},
    {"false", BLOOD_WORD_RESERVED, BLOOD_BOOLEAN},
    {"self", BLOOD_WORD_RESERVED, BLOOD_VARIABLE_SPECIAL},
    {"Self", BLOOD_WORD_RESERVED, BLOOD_VARIABLE_SPECIAL},
    {"bool", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"str", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"u8", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"u16", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"u32", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"u64", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"i8", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"i16", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"i32", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"i64", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"f16", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"f32", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"f64", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"Vec", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"Map", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"Set", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"Option", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"Result", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"Bytes", BLOOD_WORD_TYPE, BLOOD_TYPE_BUILTIN},
    {"simd", BLOOD_WORD_GENERIC_TYPE, BLOOD_TYPE_BUILTIN},
    {"buf", BLOOD_WORD_GENERIC_TYPE, BLOOD_TYPE_BUILTIN},
};

typedef struct {
  const uint8_t* text;
  uint32_t length;
  blood_state* state;
  // Line-local context. It resets at each line break, so whole files and single lines lex alike.
  uint8_t last;           // The last byte that is not a space, or 0 at the start of a line.
  bool last_word_upper;   // The last word started with an upper-case letter.
  bool expect_function;   // After `fn`.
  bool expect_namespace;  // After `namespace`.
} blood_lexer;

static bool blood_is_digit(uint8_t c) { return c >= '0' && c <= '9'; }
static bool blood_is_upper(uint8_t c) { return c >= 'A' && c <= 'Z'; }
static bool blood_is_lower(uint8_t c) { return c >= 'a' && c <= 'z'; }
static bool blood_is_hex(uint8_t c) {
  return blood_is_digit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}
static bool blood_is_word_start(uint8_t c) {
  return blood_is_lower(c) || blood_is_upper(c) || c == '_';
}
static bool blood_is_word(uint8_t c) { return blood_is_word_start(c) || blood_is_digit(c); }

static uint8_t blood_at(const blood_lexer* lexer, uint32_t at) {
  return at < lexer->length ? lexer->text[at] : 0;
}

static uint32_t blood_skip_word(const blood_lexer* lexer, uint32_t at) {
  while (blood_is_word(blood_at(lexer, at))) at++;
  return at;
}

static uint32_t blood_skip_blanks(const blood_lexer* lexer, uint32_t at) {
  while (blood_at(lexer, at) == ' ' || blood_at(lexer, at) == '\t') at++;
  return at;
}

static bool blood_at_line_end(const blood_lexer* lexer, uint32_t at) {
  return at >= lexer->length || lexer->text[at] == '\n' ||
         (lexer->text[at] == '\r' && (at + 1 >= lexer->length || lexer->text[at + 1] == '\n'));
}

static uint32_t blood_skip_line(const blood_lexer* lexer, uint32_t at) {
  while (!blood_at_line_end(lexer, at)) at++;
  return at;
}

static bool blood_starts_with(const blood_lexer* lexer, uint32_t at, const char* text) {
  for (; *text; text++, at++) {
    if (blood_at(lexer, at) != (uint8_t)*text) return false;
  }
  return true;
}

static blood_frame* blood_top(blood_lexer* lexer) {
  return &lexer->state->frames[lexer->state->depth];
}

static void blood_push(blood_lexer* lexer, uint8_t mode, uint32_t count) {
  if (lexer->state->depth + 1 >= BLOOD_MAX_FRAMES) return;
  lexer->state->depth++;
  blood_frame* frame = blood_top(lexer);
  frame->mode = mode;
  frame->count = count;
}

static void blood_pop(blood_lexer* lexer) {
  if (lexer->state->depth == 0) return;
  *blood_top(lexer) = (blood_frame){0, 0, 0, 0, 0};
  lexer->state->depth--;
}

static const blood_word* blood_find_word(const blood_lexer* lexer, uint32_t from, uint32_t to) {
  for (uint32_t i = 0; i < sizeof(blood_words) / sizeof(blood_words[0]); i++) {
    const char* text = blood_words[i].text;
    uint32_t at = from;
    while (at < to && *text && lexer->text[at] == (uint8_t)*text) at++, text++;
    if (at == to && !*text) return &blood_words[i];
  }
  return 0;
}

// Whether `name` ends at a call: `name(` or `name<T>(`.
static bool blood_is_call(const blood_lexer* lexer, uint32_t at) {
  if (blood_at(lexer, at) == '<') {
    uint32_t depth = 0;
    // A comparison can look like type arguments, so the scan is bounded.
    for (uint32_t limit = at + 128; at < limit; at++) {
      uint8_t c = blood_at(lexer, at);
      if (c == '<') {
        depth++;
      } else if (c == '>') {
        if (--depth == 0) return blood_at(lexer, at + 1) == '(';
      } else if (!blood_is_word(c) && c != '.' && c != ',' && c != ' ' && c != '[' && c != ']') {
        return false;
      }
    }
    return false;
  }
  return blood_at(lexer, blood_skip_blanks(lexer, at)) == '(';
}

// Whether a contextual keyword is a name here, from what follows it.
static bool blood_names_value(const blood_lexer* lexer, uint32_t at) {
  uint8_t adjacent = blood_at(lexer, at);
  if (adjacent == '.') return blood_is_lower(blood_at(lexer, at + 1));
  uint8_t next = blood_at(lexer, blood_skip_blanks(lexer, at));
  return next == ':' || next == '=' || next == ',' || next == ')' || next == ']' || next == ';' ||
         next == '+';
}

static bool blood_is_keyword(blood_lexer* lexer, const blood_word* word, uint32_t end) {
  blood_frame* frame = blood_top(lexer);
  uint8_t next = blood_at(lexer, blood_skip_blanks(lexer, end));
  bool block_allowed = !frame->in_head || frame->head_nesting > 0;
  switch (word->kind) {
    case BLOOD_WORD_CONTEXTUAL:
      return !blood_names_value(lexer, end);
    case BLOOD_WORD_BLOCK:
      return block_allowed && next == '{';
    case BLOOD_WORD_CALL_BLOCK:
      return block_allowed && (next == '{' || next == '(');
    case BLOOD_WORD_GENERIC_TYPE:
      return next == '<';
    default:
      return true;
  }
}

static uint16_t blood_name_token(blood_lexer* lexer, uint32_t from, uint32_t end, bool member,
                                 bool path_member) {
  if (blood_is_upper(lexer->text[from])) {
    // `.Some` and `Option.Some` are variants; `std.json.Value` is a type.
    if (member && !path_member) return BLOOD_CONSTANT;
    bool constant = false;
    for (uint32_t at = from; at < end; at++) {
      if (blood_is_lower(lexer->text[at])) return BLOOD_TYPE;
      if (lexer->text[at] == '_') constant = true;
    }
    return constant ? BLOOD_CONSTANT : BLOOD_TYPE;
  }
  if (blood_is_call(lexer, end)) return member ? BLOOD_FUNCTION_METHOD : BLOOD_FUNCTION;
  return member ? BLOOD_PROPERTY : BLOOD_VARIABLE;
}

static uint32_t blood_lex_word(blood_lexer* lexer, uint32_t from, bool member, bool path_member) {
  bool raw = blood_starts_with(lexer, from, "r#") && blood_is_word_start(blood_at(lexer, from + 2));
  uint32_t name = raw ? from + 2 : from;
  uint32_t end = blood_skip_word(lexer, name);
  blood_frame* frame = blood_top(lexer);
  const blood_word* word = raw || member ? 0 : blood_find_word(lexer, from, end);
  bool function = lexer->expect_function;
  bool namespace_path = lexer->expect_namespace;
  lexer->expect_function = false;
  lexer->last_word_upper = blood_is_upper(lexer->text[name]);

  if (function && blood_at(lexer, end) == '.') {
    // `fn Terminal.new()` defines `new`.
    blood_emit(end, lexer->last_word_upper ? BLOOD_TYPE : BLOOD_NAMESPACE);
    lexer->expect_function = true;
  } else if (function) {
    blood_emit(end, BLOOD_FUNCTION_DEFINITION);
  } else if (namespace_path) {
    blood_emit(end, BLOOD_NAMESPACE);
  } else if (word && (frame->mode != BLOOD_IN_ATTRIBUTE || word->token == BLOOD_BOOLEAN ||
                      word->token == BLOOD_TYPE_BUILTIN) &&
             blood_is_keyword(lexer, word, end)) {
    blood_emit(end, word->token);
    if (word->kind == BLOOD_WORD_HEAD) {
      frame->in_head = 1;
      frame->head_nesting = 0;
    }
    // `fn(T) -> U` is a type and names nothing.
    lexer->expect_function =
        word->text[0] == 'f' && word->text[1] == 'n' && blood_at(lexer, end) != '(';
    lexer->expect_namespace = word->text[0] == 'n' && word->text[1] == 'a';
  } else {
    blood_emit(end, blood_name_token(lexer, name, end, member, path_member));
  }
  return end;
}

static uint32_t blood_lex_number(blood_lexer* lexer, uint32_t at, bool member) {
  uint8_t radix = blood_at(lexer, at) == '0' ? blood_at(lexer, at + 1) | 0x20 : 0;
  bool decimal = radix != 'x' && radix != 'o' && radix != 'b';
  while (true) {
    uint8_t c = blood_at(lexer, at);
    uint8_t next = blood_at(lexer, at + 1);
    // `1.5` but not `0..n`, `1.max(2)` or the tuple path `pair.0.1`.
    if (decimal && !member && c == '.' && blood_is_digit(next)) {
      at += 2;
    } else if (decimal && (c | 0x20) == 'e' && (next == '+' || next == '-') &&
               blood_is_digit(blood_at(lexer, at + 2))) {
      at += 3;
    } else if (blood_is_word(c)) {
      at++;
    } else {
      break;
    }
  }
  blood_emit(at, BLOOD_NUMBER);
  return at;
}

// The end of the escape at `\`, or 0 when it is not one Blood accepts.
static uint32_t blood_escape_end(const blood_lexer* lexer, uint32_t at) {
  switch (blood_at(lexer, at + 1)) {
    case '"':
    case '\'':
    case '\\':
    case 'n':
    case 'r':
    case 't':
    case '0':
      return at + 2;
    case 'x':
      return blood_is_hex(blood_at(lexer, at + 2)) && blood_is_hex(blood_at(lexer, at + 3)) ? at + 4
                                                                                            : 0;
    case 'u': {
      uint32_t end = at + 3;
      if (blood_at(lexer, at + 2) != '{') return 0;
      if (blood_at(lexer, end) == '+') end++;
      uint32_t digits = end;
      while (blood_is_hex(blood_at(lexer, end))) end++;
      return end > digits && blood_at(lexer, end) == '}' ? end + 1 : 0;
    }
    default:
      return 0;
  }
}

// `$name`, `${expr}` and, in quoted code, `$(name)`. Returns `at` when `$` starts none of them.
static uint32_t blood_lex_hole(blood_lexer* lexer, uint32_t at, bool in_code) {
  uint8_t next = blood_at(lexer, at + 1);
  if (next == '{' && lexer->state->depth + 1 < BLOOD_MAX_FRAMES) {
    blood_emit(at + 2, BLOOD_PUNCTUATION_SPECIAL);
    blood_push(lexer, BLOOD_IN_CODE, 0);
    lexer->last = '{';
    return at + 2;
  }
  if (blood_is_word_start(next)) {
    uint32_t end = blood_skip_word(lexer, at + 1);
    blood_emit(end, BLOOD_VARIABLE_SPECIAL);
    return end;
  }
  if (in_code && next == '(' && blood_is_word_start(blood_at(lexer, at + 2))) {
    uint32_t end = blood_skip_word(lexer, at + 2);
    if (blood_at(lexer, end) == ')') {
      blood_emit(end + 1, BLOOD_VARIABLE_SPECIAL);
      return end + 1;
    }
  }
  return at;
}

static bool blood_closes_raw_string(const blood_lexer* lexer, uint32_t at, uint32_t hashes) {
  for (uint32_t i = 0; i < hashes; i++) {
    if (blood_at(lexer, at + 1 + i) != '#') return false;
  }
  return true;
}

// Lexes one line of the string on top of the stack, up to its end, a hole or the line break.
static uint32_t blood_lex_string(blood_lexer* lexer, uint32_t at) {
  blood_frame* frame = blood_top(lexer);
  uint8_t mode = frame->mode;
  if (mode == BLOOD_IN_BLOCK_STRING && (at == 0 || lexer->text[at - 1] == '\n')) {
    uint32_t close = blood_skip_blanks(lexer, at);
    if (blood_starts_with(lexer, close, "\"\"\"") && blood_at(lexer, close + 3) != '"') {
      blood_emit(close + 3, BLOOD_STRING);
      blood_pop(lexer);
      lexer->last = '"';
      return close + 3;
    }
  }
  uint32_t start = at;
  while (!blood_at_line_end(lexer, at)) {
    uint8_t c = lexer->text[at];
    if (mode == BLOOD_IN_RAW_STRING) {
      if (c == '"' && blood_closes_raw_string(lexer, at, frame->count)) {
        at += 1 + frame->count;
        blood_emit(at, BLOOD_STRING);
        blood_pop(lexer);
        lexer->last = '"';
        return at;
      }
    } else if (c == '"' && mode != BLOOD_IN_BLOCK_STRING) {
      blood_emit(at + 1, BLOOD_STRING);
      blood_pop(lexer);
      lexer->last = '"';
      return at + 1;
    } else if (c == '\\') {
      uint32_t end = blood_escape_end(lexer, at);
      if (end) {
        if (at > start) blood_emit(at, BLOOD_STRING);
        blood_emit(end, BLOOD_STRING_ESCAPE);
        return end;
      }
    } else if (c == '$' && mode != BLOOD_IN_BYTES) {
      uint8_t next = blood_at(lexer, at + 1);
      if (next == '$') {
        if (at > start) blood_emit(at, BLOOD_STRING);
        blood_emit(at + 2, BLOOD_STRING_ESCAPE);
        return at + 2;
      }
      if (next == '{' || blood_is_word_start(next)) {
        if (at > start) blood_emit(at, BLOOD_STRING);
        uint32_t end = blood_lex_hole(lexer, at, false);
        if (end > at) return end;
        start = at;
      }
    }
    at++;
  }
  if (at > start) blood_emit(at, BLOOD_STRING);
  return at;
}

// Opens a string at `at`, or returns `at` when none starts there.
static uint32_t blood_open_string(blood_lexer* lexer, uint32_t at) {
  uint8_t c = lexer->text[at];
  uint32_t end = at;
  uint8_t mode = BLOOD_IN_STRING;
  uint32_t hashes = 0;
  if (c == '"') {
    end = at + 1;
    if (blood_starts_with(lexer, at, "\"\"\"") &&
        blood_at_line_end(lexer, blood_skip_blanks(lexer, at + 3))) {
      mode = BLOOD_IN_BLOCK_STRING;
      end = at + 3;
    }
  } else if (c == 'r') {
    while (blood_at(lexer, at + 1 + hashes) == '#') hashes++;
    if (blood_at(lexer, at + 1 + hashes) != '"') return at;
    mode = BLOOD_IN_RAW_STRING;
    end = at + 2 + hashes;
  } else if ((c == 'b' || c == 'c') && blood_at(lexer, at + 1) == '"') {
    mode = BLOOD_IN_BYTES;
    end = at + 2;
  } else {
    return at;
  }
  // Past the nesting limit the quotes color as text rather than losing track of the outer string.
  if (lexer->state->depth + 1 >= BLOOD_MAX_FRAMES) {
    blood_emit(end, BLOOD_STRING);
    return end;
  }
  blood_emit(end, BLOOD_STRING);
  blood_push(lexer, mode, hashes);
  return end;
}

static uint32_t blood_lex_char(blood_lexer* lexer, uint32_t at) {
  uint32_t end = at + 1;
  if (blood_at(lexer, end) == '\\') {
    end = blood_escape_end(lexer, end);
  } else if (!blood_at_line_end(lexer, end) && blood_at(lexer, end) != '\'') {
    end++;
    while ((blood_at(lexer, end) & 0xc0) == 0x80) end++;
  }
  if (end > at + 1 && blood_at(lexer, end) == '\'') {
    blood_emit(end + 1, BLOOD_STRING);
    return end + 1;
  }
  blood_emit(at + 1, BLOOD_NONE);
  return at + 1;
}

static uint32_t blood_lex_attribute(blood_lexer* lexer, uint32_t at) {
  uint32_t end = blood_at(lexer, at + 1) == '#' ? at + 2 : at + 1;
  if (!blood_is_word_start(blood_at(lexer, end))) {
    blood_emit(at + 1, BLOOD_OPERATOR);
    return at + 1;
  }
  end = blood_skip_word(lexer, end);
  while (blood_at(lexer, end) == '.' && blood_is_word_start(blood_at(lexer, end + 1))) {
    end = blood_skip_word(lexer, end + 1);
  }
  blood_emit(end, BLOOD_ATTRIBUTE);
  if (blood_at(lexer, end) != '(') return end;
  blood_emit(end + 1, BLOOD_BRACKET);
  blood_push(lexer, BLOOD_IN_ATTRIBUTE, 1);
  return end + 1;
}

static uint32_t blood_lex_punctuation(blood_lexer* lexer, uint32_t at) {
  blood_frame* frame = blood_top(lexer);
  uint8_t c = lexer->text[at];
  uint8_t next = blood_at(lexer, at + 1);
  bool top_of_head = frame->in_head && frame->head_nesting == 0;
  switch (c) {
    case '{':
      if (frame->mode == BLOOD_IN_CODE) frame->count++;
      if (top_of_head) frame->in_head = 0;
      break;
    case '}':
      if (frame->mode == BLOOD_IN_CODE && frame->count == 0 && lexer->state->depth > 0) {
        blood_emit(at + 1, BLOOD_PUNCTUATION_SPECIAL);
        blood_pop(lexer);
        return at + 1;
      }
      if (frame->mode == BLOOD_IN_CODE && frame->count > 0) frame->count--;
      if (top_of_head) frame->in_head = 0;
      break;
    case '(':
    case '[':
      if (frame->mode == BLOOD_IN_ATTRIBUTE && c == '(') frame->count++;
      if (frame->in_head && frame->head_nesting < UINT8_MAX) frame->head_nesting++;
      break;
    case ')':
    case ']':
      if (frame->mode == BLOOD_IN_ATTRIBUTE && c == ')' && --frame->count == 0) {
        blood_pop(lexer);
        break;
      }
      if (top_of_head) frame->in_head = 0;
      if (frame->head_nesting > 0) frame->head_nesting--;
      break;
    case ';':
    case ',':
    case ':':
      if (c == ';' && top_of_head) frame->in_head = 0;
      blood_emit(at + 1, BLOOD_DELIMITER);
      return at + 1;
    case '.':
      if (next != '.') {
        blood_emit(at + 1, BLOOD_DELIMITER);
        return at + 1;
      }
      at += blood_at(lexer, at + 2) == '.' || blood_at(lexer, at + 2) == '=' ? 3 : 2;
      blood_emit(at, BLOOD_OPERATOR);
      return at;
    case '=':
      if (top_of_head && next != '=') frame->in_head = 0;
      at += next == '=' || next == '>' ? 2 : 1;
      blood_emit(at, BLOOD_OPERATOR);
      return at;
    case '!':
    case '<':
    case '>':
    case '+':
    case '-':
    case '*':
    case '/':
    case '%':
    case '&':
    case '|':
    case '^':
      // Consumes `!=`, `<=` and compound assignment whole, so their `=` does not end a head.
      at += next == '=' || (c == '-' && next == '>') ? 2 : 1;
      blood_emit(at, BLOOD_OPERATOR);
      return at;
    case '~':
    case '?':
      blood_emit(at + 1, BLOOD_OPERATOR);
      return at + 1;
    default:
      at++;
      // Keeps a multi-byte character whole.
      while (c >= 0x80 && (blood_at(lexer, at) & 0xc0) == 0x80) at++;
      blood_emit(at, BLOOD_NONE);
      return at;
  }
  blood_emit(at + 1, BLOOD_BRACKET);
  return at + 1;
}

// Lexes complete lines, or a last line without a break, from the state the previous lines left.
static void blood_lex(const uint8_t* text, uint32_t length, blood_state* state) {
  blood_lexer lexer = {text, length, state, 0, false, false, false};
  uint32_t at = 0;
  if (!state->started && blood_starts_with(&lexer, 0, "#!")) {
    at = blood_skip_line(&lexer, 0);
    blood_emit(at, BLOOD_COMMENT);
  }
  if (length > 0) state->started = 1;
  while (at < length) {
    uint8_t c = text[at];
    if (blood_at_line_end(&lexer, at)) {
      at += c == '\r' && at + 1 < length ? 2 : 1;
      blood_emit(at, BLOOD_NONE);
      lexer.last = 0;
      lexer.last_word_upper = lexer.expect_function = lexer.expect_namespace = false;
      continue;
    }
    if (blood_top(&lexer)->mode >= BLOOD_IN_STRING) {
      at = blood_lex_string(&lexer, at);
      continue;
    }
    if (c == ' ' || c == '\t') {
      at = blood_skip_blanks(&lexer, at);
      blood_emit(at, lexer.last ? BLOOD_BLANK : BLOOD_NONE);
      continue;
    }
    if (c == '/' && blood_at(&lexer, at + 1) == '/') {
      bool doc = blood_at(&lexer, at + 2) == '/';
      at = blood_skip_line(&lexer, at);
      blood_emit(at, doc ? BLOOD_COMMENT_DOC : BLOOD_COMMENT);
      continue;
    }
    uint32_t start = at;
    bool member = lexer.last == '.' && at > 0 && text[at - 1] == '.' &&
                  !(at > 1 && text[at - 2] == '.');
    if (c == '"' || c == 'r' || c == 'b' || c == 'c') {
      at = blood_open_string(&lexer, at);
      if (at > start) {
        lexer.last = '"';
        continue;
      }
    }
    if (blood_is_word_start(c)) {
      bool path_member =
          member && at > 1 && blood_is_word(text[at - 2]) && !lexer.last_word_upper;
      at = blood_lex_word(&lexer, at, member, path_member);
    } else if (blood_is_digit(c)) {
      at = blood_lex_number(&lexer, at, member);
    } else if (c == '\'') {
      at = blood_lex_char(&lexer, at);
    } else if (c == '@') {
      at = blood_lex_attribute(&lexer, at);
    } else if (c == '$' && (at = blood_lex_hole(&lexer, at, true)) > start) {
    } else {
      at = blood_lex_punctuation(&lexer, at);
      if (c != '.') lexer.expect_namespace = false;
    }
    lexer.last = text[at - 1];
  }
}

#endif
