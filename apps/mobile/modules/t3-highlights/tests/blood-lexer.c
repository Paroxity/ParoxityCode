#include <stdio.h>

#include "blood_line_records.h"

// Prints the records for stdin, one `end token` pair per line.
int main(void) {
  static uint8_t source[1 << 16];
  size_t length = fread(source, 1, sizeof(source), stdin);
  const uint32_t* records = NULL;
  int64_t count = blood_line_records(source, length, &records);
  for (int64_t at = 0; at < count; at += 2) printf("%u %u\n", records[at], records[at + 1]);
  return count < 0;
}
