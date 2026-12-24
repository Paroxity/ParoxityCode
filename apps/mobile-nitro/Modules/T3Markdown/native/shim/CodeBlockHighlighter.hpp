#pragma once

// Stands in for the fork's header in ENRMCodeBlockHighlighter.mm, so `blood` fences, which have no
// vendored tree-sitter grammar, use T3's lexer. The fork's own sources still include the original.
#include_next "CodeBlockHighlighter.hpp"

namespace Markdown {
std::vector<HighlightToken> highlightCodeOrBlood(const std::string& code, const std::string& language);
}

#define highlightCode highlightCodeOrBlood
