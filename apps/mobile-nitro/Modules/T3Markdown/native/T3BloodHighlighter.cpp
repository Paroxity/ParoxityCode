#include <strings.h>

#include <mutex>
#include <optional>

#include "../vendor/enrm/cpp/highlight/CodeBlockHighlighter.hpp"

extern "C" int64_t T3BloodLineRecords(const uint8_t* source, size_t length, const uint32_t** records);

namespace Markdown {

namespace {

// The @pierre/highlights token IDs blood_lexer.h emits.
std::optional<HighlightTokenType> tokenType(uint32_t token) {
  switch (token) {
    case 1: return HighlightTokenType::Attribute;
    case 3:
    case 6: return HighlightTokenType::Constant;
    case 4:
    case 5: return HighlightTokenType::Comment;
    case 14:
    case 15:
    case 16: return HighlightTokenType::Function;
    case 17:
    case 18:
    case 19: return HighlightTokenType::Keyword;
    case 23:
    case 58:
    case 60: return HighlightTokenType::Variable;
    case 24: return HighlightTokenType::Number;
    case 25: return HighlightTokenType::Operator;
    case 29: return HighlightTokenType::Property;
    case 32:
    case 35:
    case 40: return HighlightTokenType::Punctuation;
    case 44:
    case 45: return HighlightTokenType::String;
    case 55:
    case 56: return HighlightTokenType::Type;
    default: return std::nullopt;
  }
}

} // namespace

std::vector<HighlightToken> highlightCodeOrBlood(const std::string& code, const std::string& language) {
  if (strcasecmp(language.c_str(), "blood") != 0) return highlightCode(code, language);

  static std::mutex mutex;
  std::lock_guard lock(mutex);
  const uint32_t* records = nullptr;
  const int64_t count =
      T3BloodLineRecords(reinterpret_cast<const uint8_t*>(code.data()), code.size(), &records);
  std::vector<HighlightToken> tokens;
  uint32_t start = 0;
  for (int64_t at = 0; at + 1 < count; at += 2) {
    const uint32_t end = records[at];
    if (const auto type = tokenType(records[at + 1])) tokens.push_back({start, end, *type});
    start = end;
  }
  return tokens;
}

} // namespace Markdown
