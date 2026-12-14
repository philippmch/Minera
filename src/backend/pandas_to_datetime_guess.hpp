#pragma once

// Round KK: pd.to_datetime of an OCEL CSV time column whose format pandas
// guesses from a chosen text rather than the column's first one.

#include "pandas_to_datetime.hpp"

#include <optional>
#include <string_view>
#include <vector>

namespace minera::pandas_to_datetime {

// to_datetime(texts) with the format guessed from `guess_text` (one of the
// texts). A column of European dates ("05.01.2026 08:00", "26.01.2026
// 19:31") whose first text is ambiguous otherwise gets pandas' month-first
// guess, which misreads the early cells or refuses the later ones; guessing
// from a cell that can only be read day-first reads the whole column that way.
std::optional<Result> to_datetime_guessing_from(const std::vector<std::string_view>& texts,
                                                std::string_view guess_text);

}  // namespace minera::pandas_to_datetime
