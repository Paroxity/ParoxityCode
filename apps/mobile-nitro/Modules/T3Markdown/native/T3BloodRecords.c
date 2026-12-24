#include "blood_line_records.h"

int64_t T3BloodLineRecords(const uint8_t* source, size_t length, const uint32_t** records) {
  return blood_line_records(source, length, records);
}
