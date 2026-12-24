// Runs blood_lexer.h over a whole file and returns the records of t3_highlights_tokenize.
#ifndef BLOOD_LINE_RECORDS_H
#define BLOOD_LINE_RECORDS_H

#include <stdlib.h>

#include "blood_lexer.h"

typedef struct {
  const uint8_t* source;
  uint32_t* records;
  size_t count;
  size_t capacity;
  uint32_t byte_offset;
  uint32_t utf16_offset;
  bool line_has_token;
  bool failed;
} blood_output;

static blood_output blood_out;

static void blood_push_record(uint32_t end, uint32_t token) {
  if (blood_out.count + 2 > blood_out.capacity) {
    size_t capacity = blood_out.capacity ? blood_out.capacity * 2 : 4096;
    uint32_t* grown = realloc(blood_out.records, capacity * sizeof(uint32_t));
    if (!grown) {
      blood_out.failed = true;
      return;
    }
    blood_out.records = grown;
    blood_out.capacity = capacity;
  }
  blood_out.records[blood_out.count++] = end;
  blood_out.records[blood_out.count++] = token;
}

static void blood_emit(uint32_t end, uint16_t token) {
  // The lexer emits line breaks alone, as BLOOD_NONE ending in `\n`.
  bool line_break = token == BLOOD_NONE && blood_out.source[end - 1] == '\n';
  for (; blood_out.byte_offset < end; blood_out.byte_offset++) {
    uint8_t byte = blood_out.source[blood_out.byte_offset];
    if ((byte & 0xc0) != 0x80) blood_out.utf16_offset += byte >= 0xf0 ? 2 : 1;
  }
  if (line_break) {
    blood_push_record(blood_out.utf16_offset, UINT32_MAX);
    blood_out.line_has_token = false;
    return;
  }
  uint32_t* last = blood_out.records + blood_out.count - 2;
  if (blood_out.line_has_token && (token == BLOOD_BLANK || last[1] == token)) {
    last[0] = blood_out.utf16_offset;
    return;
  }
  blood_push_record(blood_out.utf16_offset, token == BLOOD_BLANK ? BLOOD_NONE : token);
  blood_out.line_has_token = !blood_out.failed;
}

static int64_t blood_line_records(const uint8_t* source, size_t length, const uint32_t** records) {
  // Like the generated lexers' instance, a buffer grown by a large file is not kept.
  if (blood_out.capacity > (1u << 18)) {
    free(blood_out.records);
    blood_out.records = NULL;
    blood_out.capacity = 0;
  }
  blood_out = (blood_output){.source = source,
                             .records = blood_out.records,
                             .capacity = blood_out.capacity};
  blood_state state = {0};
  blood_lex(source, (uint32_t)length, &state);
  if (blood_out.failed) return -1;
  *records = blood_out.records;
  return (int64_t)blood_out.count;
}

#endif
