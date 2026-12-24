// The custom lexer interface of @pierre/highlights 0.7 (`registerLanguages`) around blood_lexer.h.
// The control words mirror `HighlightsHighlighter` in its dist/highlighter.js: input length at 2,
// records address at 6, records byte length at 10. A record is a u32 end offset and a u16 token.

#include "../cpp/blood_lexer.h"

#define EXPORT(name) __attribute__((export_name(name)))
#define WASM_PAGE 65536u
#define RECORD_BYTES 6u

// Exported data symbols become Wasm globals that hold their address. The input grows from here, so
// `scripts/generate-blood-lexer.mts` checks that no state follows it.
_Alignas(65536) uint8_t inputPtr[16];
// The host only looks for the name, which marks 6-byte records.
uint8_t recordBytes;

// The input outgrows the array, so its bounds must not reach the optimizer.
static uint8_t* input(void) {
  uint8_t* start = inputPtr;
  __asm__("" : "+r"(start));
  return start;
}

typedef struct __attribute__((packed)) {
  uint32_t end;
  uint16_t token;
} record;

static blood_state state;
static record* records;
static uint32_t record_count;

static uint32_t* control(uint32_t offset) { return (uint32_t*)(uintptr_t)offset; }
static uint32_t read_control(uint32_t offset) {
  uint32_t value;
  __builtin_memcpy(&value, control(offset), 4);
  return value;
}
static void write_control(uint32_t offset, uint32_t value) {
  __builtin_memcpy(control(offset), &value, 4);
}

static void reserve_bytes(uintptr_t end) {
  uintptr_t size = (uintptr_t)__builtin_wasm_memory_size(0) * WASM_PAGE;
  if (end <= size) return;
  if (__builtin_wasm_memory_grow(0, (end - size + WASM_PAGE - 1) / WASM_PAGE) == (uintptr_t)-1) {
    __builtin_trap();
  }
}

static void blood_emit(uint32_t end, uint16_t token) {
  if (record_count > 0) {
    record* last = &records[record_count - 1];
    if (last->token == token || token == BLOOD_BLANK) {
      last->end = end;
      return;
    }
  }
  if (token == BLOOD_BLANK) token = BLOOD_NONE;
  reserve_bytes((uintptr_t)(records + record_count + 1));
  records[record_count].end = end;
  records[record_count].token = token;
  record_count++;
}

EXPORT("lexStream") void lex_stream(int32_t reset) {
  uint32_t length = read_control(2);
  if (reset) __builtin_memset(&state, 0, sizeof(state));
  records = (record*)(((uintptr_t)input() + length + 96 + 15) & ~(uintptr_t)15);
  record_count = 0;
  blood_lex(input(), length, &state);
  write_control(6, (uint32_t)(uintptr_t)records);
  write_control(10, record_count * RECORD_BYTES);
}

EXPORT("lex") void lex(void) { lex_stream(1); }

static uint32_t state_bytes(uint32_t depth) {
  return (uint32_t)(sizeof(state) - sizeof(state.frames) + (depth + 1) * sizeof(blood_frame));
}

// Writes the state after the records and returns its length.
EXPORT("saveState") uint32_t save_state(void) {
  uint32_t length = state_bytes(state.depth);
  uint8_t* out = (uint8_t*)(records + record_count);
  reserve_bytes((uintptr_t)out + length);
  __builtin_memcpy(out, &state, length);
  return length;
}

EXPORT("loadState") void load_state(void) {
  uint32_t depth;
  __builtin_memcpy(&depth, input(), 4);
  if (depth >= BLOOD_MAX_FRAMES) __builtin_trap();
  __builtin_memset(&state, 0, sizeof(state));
  __builtin_memcpy(&state, input(), state_bytes(depth));
}
