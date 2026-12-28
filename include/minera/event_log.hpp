#pragma once

#include <algorithm>
#include <array>
#include <compare>
#include <concepts>
#include <cstddef>
#include <atomic>
#include <cstdint>
#include <cmath>
#include <optional>
#include <ostream>
#include <stdexcept>
#include <initializer_list>
#include <iterator>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <type_traits>
#include <unordered_set>
#include <utility>
#include <variant>
#include <vector>

namespace minera {

// The scalar attribute type an event attribute round-trips as. Most kinds map
// to XES values; kNA is a native-only scalar extension for pandas.NA. The text
// projection remains available in value for compatibility with existing
// consumers; typed_value carries a validated native representation when one
// is available.
enum class AttributeKind { kString, kDate, kInt, kFloat, kBoolean, kId, kBytes, kNA };

enum class AttributeContainerKind { kScalar, kList, kContainer, kTuple, kSet, kFrozenSet };

enum class FirstClassAttributeState { kMissing, kPresent, kNull };

// Public value of an imported XES <list>/<container> element where the public
// iterparse importers do not store it as the plain list or dict that the
// native container suggests. kWrapper: {'value': None, 'children': ...} with
// a mapping (kContainer) or ordered (key, value) pairs (kList) of the
// children; kNone: None (a list without child elements); kAbsent: the
// element is not stored at all (any <container>). kNative: no override.
enum class XesPublicShape : std::uint8_t { kNative, kWrapper, kNone, kAbsent };

// Flat adapters attach this role to the value cell that represents a
// first-class event field.  It is transport metadata on the cell itself, so
// adapters do not have to inject collision-prone synthetic columns or mutate
// user metadata to remember custom source-key spellings.
enum class FirstClassAttributeRole {
  kNone,
  kCaseId,
  kActivity,
  kTimestamp,
  kResource,
  kLifecycle,
};

// A std::vector kept behind one pointer: 8 bytes instead of 24 (round LX: an
// attribute's children, empty for every plain cell, sat in every cell of a
// table and every attribute of an event). Reads and writes like the vector and
// binds to `const std::vector<T>&` without a copy; `vec()` hands code that
// takes a `std::vector<T>&` the vector itself (allocating it first). Once
// allocated the vector stays put (clear() keeps it), so such references stay
// valid as long as the owner. Converting an rvalue to std::vector<T> moves.
template <class T>
class HeapVector {
 public:
  using Vector = std::vector<T>;
  using value_type = T;
  using size_type = std::size_t;
  using difference_type = std::ptrdiff_t;
  using reference = T&;
  using const_reference = const T&;
  using pointer = T*;
  using const_pointer = const T*;
  using iterator = typename Vector::iterator;
  using const_iterator = typename Vector::const_iterator;
  using reverse_iterator = typename Vector::reverse_iterator;
  using const_reverse_iterator = typename Vector::const_reverse_iterator;

  HeapVector() noexcept = default;
  HeapVector(const Vector& items) { assign_vector(items); }        // NOLINT: implicit like the vector
  HeapVector(Vector&& items) { assign_vector(std::move(items)); }  // NOLINT
  HeapVector(std::initializer_list<T> items) { assign_vector(Vector(items)); }
  template <class It>
    requires(!std::is_integral_v<It>)
  HeapVector(It first, It last) {
    assign_vector(Vector(first, last));
  }
  HeapVector(const HeapVector& other) {
    if (other.items_ && !other.items_->empty()) items_ = std::make_unique<Vector>(*other.items_);
  }
  HeapVector(HeapVector&& other) noexcept = default;
  HeapVector& operator=(const HeapVector& other) {
    if (this != &other) assign_vector(other.get());
    return *this;
  }
  HeapVector& operator=(HeapVector&& other) noexcept = default;
  HeapVector& operator=(const Vector& items) {
    assign_vector(items);
    return *this;
  }
  HeapVector& operator=(Vector&& items) {
    assign_vector(std::move(items));
    return *this;
  }
  HeapVector& operator=(std::initializer_list<T> items) {
    assign_vector(Vector(items));
    return *this;
  }
  ~HeapVector() = default;

  [[nodiscard]] const Vector& get() const noexcept { return items_ ? *items_ : none(); }
  operator const Vector&() const& noexcept { return get(); }  // NOLINT
  operator Vector() && {                                      // NOLINT
    if (!items_) return Vector();
    return std::move(*items_);
  }
  // The vector itself, allocated if need be.
  Vector& vec() {
    if (!items_) items_ = std::make_unique<Vector>();
    return *items_;
  }

  [[nodiscard]] bool empty() const noexcept { return !items_ || items_->empty(); }
  [[nodiscard]] size_type size() const noexcept { return items_ ? items_->size() : 0; }
  [[nodiscard]] size_type max_size() const noexcept { return none().max_size(); }
  [[nodiscard]] size_type capacity() const noexcept { return items_ ? items_->capacity() : 0; }
  void reserve(size_type count) {
    if (count > 0) vec().reserve(count);
  }
  void shrink_to_fit() {
    if (items_) items_->shrink_to_fit();
  }
  void clear() noexcept {
    if (items_) items_->clear();
  }

  iterator begin() noexcept { return items_ ? items_->begin() : spare().begin(); }
  iterator end() noexcept { return items_ ? items_->end() : spare().end(); }
  const_iterator begin() const noexcept { return get().begin(); }
  const_iterator end() const noexcept { return get().end(); }
  const_iterator cbegin() const noexcept { return get().cbegin(); }
  const_iterator cend() const noexcept { return get().cend(); }
  reverse_iterator rbegin() noexcept { return reverse_iterator(end()); }
  reverse_iterator rend() noexcept { return reverse_iterator(begin()); }
  const_reverse_iterator rbegin() const noexcept { return get().rbegin(); }
  const_reverse_iterator rend() const noexcept { return get().rend(); }
  const_reverse_iterator crbegin() const noexcept { return get().crbegin(); }
  const_reverse_iterator crend() const noexcept { return get().crend(); }

  T& operator[](size_type index) { return (*items_)[index]; }
  const T& operator[](size_type index) const { return (*items_)[index]; }
  T& at(size_type index) { return vec().at(index); }
  const T& at(size_type index) const { return get().at(index); }
  T& front() { return items_->front(); }
  const T& front() const { return items_->front(); }
  T& back() { return items_->back(); }
  const T& back() const { return items_->back(); }
  T* data() noexcept { return items_ ? items_->data() : nullptr; }
  const T* data() const noexcept { return items_ ? items_->data() : nullptr; }

  void push_back(const T& item) { vec().push_back(item); }
  void push_back(T&& item) { vec().push_back(std::move(item)); }
  template <class... Args>
  T& emplace_back(Args&&... args) {
    return vec().emplace_back(std::forward<Args>(args)...);
  }
  void pop_back() { items_->pop_back(); }
  void resize(size_type count) {
    if (count > 0 || items_) vec().resize(count);
  }
  void resize(size_type count, const T& item) {
    if (count > 0 || items_) vec().resize(count, item);
  }
  template <class It>
    requires(!std::is_integral_v<It>)
  void assign(It first, It last) {
    vec().assign(first, last);
  }
  void assign(size_type count, const T& item) { vec().assign(count, item); }
  void assign(std::initializer_list<T> items) { vec().assign(items); }

  // Positions are offsets into whichever vector the iterator came from (the
  // shared empty one before the first insert).
  iterator insert(const_iterator at, const T& item) {
    const auto offset = at - cbegin();
    return vec().insert(items_->cbegin() + offset, item);
  }
  iterator insert(const_iterator at, T&& item) {
    const auto offset = at - cbegin();
    return vec().insert(items_->cbegin() + offset, std::move(item));
  }
  iterator insert(const_iterator at, size_type count, const T& item) {
    const auto offset = at - cbegin();
    return vec().insert(items_->cbegin() + offset, count, item);
  }
  template <class It>
    requires(!std::is_integral_v<It>)
  iterator insert(const_iterator at, It first, It last) {
    const auto offset = at - cbegin();
    return vec().insert(items_->cbegin() + offset, first, last);
  }
  iterator insert(const_iterator at, std::initializer_list<T> items) {
    const auto offset = at - cbegin();
    return vec().insert(items_->cbegin() + offset, items);
  }
  template <class... Args>
  iterator emplace(const_iterator at, Args&&... args) {
    const auto offset = at - cbegin();
    return vec().emplace(items_->cbegin() + offset, std::forward<Args>(args)...);
  }
  iterator erase(const_iterator at) {
    if (!items_) return begin();
    return items_->erase(at);
  }
  iterator erase(const_iterator first, const_iterator last) {
    if (!items_) return begin();
    return items_->erase(first, last);
  }
  void swap(HeapVector& other) noexcept { items_.swap(other.items_); }
  friend void swap(HeapVector& left, HeapVector& right) noexcept { left.swap(right); }

  friend bool operator==(const HeapVector& left, const HeapVector& right) { return left.get() == right.get(); }
  friend bool operator==(const HeapVector& left, const Vector& right) { return left.get() == right; }

 private:
  void assign_vector(const Vector& items) {
    if (items.empty()) {
      clear();
      return;
    }
    if (items_) *items_ = items;
    else items_ = std::make_unique<Vector>(items);
  }
  void assign_vector(Vector&& items) {
    if (items.empty() && !items_) return;
    if (items_) *items_ = std::move(items);
    else items_ = std::make_unique<Vector>(std::move(items));
  }
  static const Vector& none() noexcept {
    static const Vector empty;
    return empty;
  }
  // The iterators a mutable empty HeapVector hands out: never written through
  // (an insert at one allocates the real vector at the same offset).
  static Vector& spare() noexcept {
    static Vector empty;
    return empty;
  }
  std::unique_ptr<Vector> items_;
};

// A seldom-set value kept behind one pointer and copied with its owner
// (round LX: an attribute's typed dict key, 8 bytes instead of a 16-byte
// shared_ptr in every cell). Reads like a pointer to const; assigns from a
// shared_ptr (copying the value) or nullptr.
template <class T>
class HeapCopy {
 public:
  HeapCopy() noexcept = default;
  HeapCopy(std::nullptr_t) noexcept {}  // NOLINT
  HeapCopy(const std::shared_ptr<const T>& item) { assign(item.get()); }  // NOLINT
  HeapCopy(const HeapCopy& other) { assign(other.get()); }
  HeapCopy(HeapCopy&&) noexcept = default;
  HeapCopy& operator=(const HeapCopy& other) {
    if (this != &other) assign(other.get());
    return *this;
  }
  HeapCopy& operator=(HeapCopy&&) noexcept = default;
  HeapCopy& operator=(const std::shared_ptr<const T>& item) {
    assign(item.get());
    return *this;
  }
  HeapCopy& operator=(std::nullptr_t) noexcept {
    item_.reset();
    return *this;
  }
  ~HeapCopy() = default;

  explicit operator bool() const noexcept { return item_ != nullptr; }
  const T& operator*() const noexcept { return *item_; }
  const T* operator->() const noexcept { return item_.get(); }
  [[nodiscard]] const T* get() const noexcept { return item_.get(); }
  void reset() noexcept { item_.reset(); }
  friend bool operator==(const HeapCopy& left, std::nullptr_t) noexcept { return left.item_ == nullptr; }

 private:
  void assign(const T* item) { item_ = item ? std::make_unique<T>(*item) : nullptr; }
  std::unique_ptr<T> item_;
};

// An optional cell kept behind one pointer: an event without the cell holds
// eight bytes instead of the cell's 272. The four selected first-class cells
// of an Event are seldom all set (a CSV log sets none), and each copy of a log
// paid for them per event (round LO: 1.1 GB of empty cells per copy of BPIC
// 2017's 771k events). Reads and writes like std::optional, and binds to
// `const std::optional<T>&` without a copy: the cell lives in a heap
// std::optional whose address stays fixed once allocated (assigning, emplacing
// or resetting reuses it), so such references stay valid as long as the event.
template <class T>
class HeapOptional {
 public:
  using value_type = T;
  HeapOptional() noexcept = default;
  HeapOptional(std::nullopt_t) noexcept {}  // NOLINT: implicit like std::optional
  HeapOptional(const T& value) : cell_(std::make_unique<std::optional<T>>(value)) {}  // NOLINT
  HeapOptional(T&& value) : cell_(std::make_unique<std::optional<T>>(std::move(value))) {}  // NOLINT
  // Anything T converts from implicitly ("UTC" for a std::string).
  template <class U>
    requires(!std::is_same_v<std::remove_cvref_t<U>, T> &&
             !std::is_same_v<std::remove_cvref_t<U>, HeapOptional> &&
             !std::is_same_v<std::remove_cvref_t<U>, std::optional<T>> &&
             !std::is_same_v<std::remove_cvref_t<U>, std::nullopt_t> &&
             std::is_convertible_v<U&&, T>)
  HeapOptional(U&& value) : cell_(std::make_unique<std::optional<T>>(T(std::forward<U>(value)))) {}  // NOLINT
  HeapOptional(const std::optional<T>& value) {  // NOLINT
    if (value) cell_ = std::make_unique<std::optional<T>>(value);
  }
  HeapOptional(std::optional<T>&& value) {  // NOLINT
    if (value) cell_ = std::make_unique<std::optional<T>>(std::move(value));
  }
  HeapOptional(const HeapOptional& other) {
    if (other.has_value()) cell_ = std::make_unique<std::optional<T>>(*other.cell_);
  }
  HeapOptional(HeapOptional&& other) noexcept = default;
  ~HeapOptional() = default;

  HeapOptional& operator=(const HeapOptional& other) {
    if (this != &other) assign(other.as_optional());
    return *this;
  }
  HeapOptional& operator=(HeapOptional&& other) noexcept {
    if (this == &other) return *this;
    if (!cell_ || !other.has_value()) {
      if (!other.has_value()) reset();
      else cell_ = std::move(other.cell_);
    } else {
      **this = std::move(*other);
    }
    return *this;
  }
  HeapOptional& operator=(std::nullopt_t) noexcept {
    reset();
    return *this;
  }
  HeapOptional& operator=(const std::optional<T>& value) {
    assign(value);
    return *this;
  }
  HeapOptional& operator=(std::optional<T>&& value) {
    if (!value) reset();
    else if (cell_) *cell_ = std::move(value);
    else cell_ = std::make_unique<std::optional<T>>(std::move(value));
    return *this;
  }
  HeapOptional& operator=(const T& value) {
    if (cell_) *cell_ = value;
    else cell_ = std::make_unique<std::optional<T>>(value);
    return *this;
  }
  HeapOptional& operator=(T&& value) {
    if (cell_) *cell_ = std::move(value);
    else cell_ = std::make_unique<std::optional<T>>(std::move(value));
    return *this;
  }

  template <class U>
    requires(!std::is_same_v<std::remove_cvref_t<U>, T> &&
             !std::is_same_v<std::remove_cvref_t<U>, HeapOptional> &&
             !std::is_same_v<std::remove_cvref_t<U>, std::optional<T>> &&
             !std::is_same_v<std::remove_cvref_t<U>, std::nullopt_t> &&
             std::is_convertible_v<U&&, T>)
  HeapOptional& operator=(U&& value) {
    return *this = T(std::forward<U>(value));
  }

  template <class... Args>
  T& emplace(Args&&... args) {
    if (!cell_) cell_ = std::make_unique<std::optional<T>>();
    return cell_->emplace(std::forward<Args>(args)...);
  }
  void reset() noexcept {
    if (cell_) cell_->reset();
  }
  void swap(HeapOptional& other) noexcept { cell_.swap(other.cell_); }

  [[nodiscard]] bool has_value() const noexcept { return cell_ && cell_->has_value(); }
  explicit operator bool() const noexcept { return has_value(); }

  T& operator*() & noexcept { return **cell_; }
  const T& operator*() const& noexcept { return **cell_; }
  T&& operator*() && noexcept { return std::move(**cell_); }
  T* operator->() noexcept { return &**cell_; }
  const T* operator->() const noexcept { return &**cell_; }
  T& value() & {
    if (!has_value()) throw std::bad_optional_access();
    return **cell_;
  }
  const T& value() const& {
    if (!has_value()) throw std::bad_optional_access();
    return **cell_;
  }
  T&& value() && {
    if (!has_value()) throw std::bad_optional_access();
    return std::move(**cell_);
  }
  template <class U>
  T value_or(U&& fallback) const& {
    return has_value() ? **cell_ : static_cast<T>(std::forward<U>(fallback));
  }

  [[nodiscard]] const std::optional<T>& as_optional() const noexcept {
    return cell_ ? *cell_ : none();
  }
  operator const std::optional<T>&() const noexcept { return as_optional(); }  // NOLINT

  friend bool operator==(const HeapOptional& left, const HeapOptional& right) {
    return left.as_optional() == right.as_optional();
  }
  friend bool operator==(const HeapOptional& left, const std::optional<T>& right) {
    return left.as_optional() == right;
  }
  friend bool operator==(const HeapOptional& left, const T& right) {
    return left.as_optional() == right;
  }
  // A value T compares with ("UTC" for a std::string), as std::optional does.
  template <class U>
    requires(!std::is_same_v<U, T> && !std::is_same_v<U, HeapOptional> &&
             !std::is_same_v<U, std::optional<T>> && !std::is_same_v<U, std::nullopt_t> &&
             requires(const T& held, const U& other) {
               { held == other } -> std::convertible_to<bool>;
             })
  friend bool operator==(const HeapOptional& left, const U& right) {
    return left.has_value() && *left == right;
  }
  friend bool operator==(const HeapOptional& left, std::nullopt_t) noexcept {
    return !left.has_value();
  }

 private:
  void assign(const std::optional<T>& value) {
    if (!value) reset();
    else if (cell_) *cell_ = value;
    else cell_ = std::make_unique<std::optional<T>>(value);
  }
  static const std::optional<T>& none() noexcept {
    static const std::optional<T> empty;
    return empty;
  }
  std::unique_ptr<std::optional<T>> cell_;
};

// The one shared copy of a text for CompactString: texts are kept for the
// life of the process (attribute and column names, a few per log), so a
// CompactString is one pointer that copies without allocating. Each thread
// keeps a small cache of the texts it met (by hash), so a reader setting the
// same keys on every event or cell takes no lock. The pool is bounded
// (kCompactPoolTexts texts, kCompactPoolBytes bytes): once full it answers
// null for a text it does not hold, and CompactString keeps its own copy
// instead (round LX: every attribute key is a CompactString, and a key can
// come from data, a dict argument's keys, a list's positions).
inline constexpr std::size_t kCompactPoolTexts = std::size_t{1} << 20;
inline constexpr std::size_t kCompactPoolBytes = std::size_t{64} << 20;

inline const std::string* intern_compact_text(std::string_view text) {
  constexpr std::size_t kCache = 256;
  thread_local std::array<const std::string*, kCache> cache{};
  const std::size_t hash = std::hash<std::string_view>{}(text);
  auto& slot = cache[hash % kCache];
  if (slot != nullptr && std::string_view(*slot) == text) return slot;
  struct Pool {
    std::mutex mutex;
    std::unordered_set<std::string> texts;
    std::size_t bytes = 0;
  };
  static Pool* const pool = new Pool;
  const std::string* found = nullptr;
  {
    std::lock_guard<std::mutex> lock(pool->mutex);
    if (auto known = pool->texts.find(std::string(text)); known != pool->texts.end()) {
      found = &*known;
    } else if (pool->texts.size() < kCompactPoolTexts && pool->bytes + text.size() <= kCompactPoolBytes) {
      found = &*pool->texts.emplace(text).first;
      pool->bytes += text.size() + sizeof(std::string);
    }
  }
  if (found != nullptr) slot = found;
  return found;
}

// A name string kept as one pointer to its shared copy (see
// intern_compact_text): 8 bytes instead of std::string's 32, and no
// allocation when copied (round LW for first-class source keys; round LX for
// every attribute's and cell's key). Reads like a const std::string (binds to
// `const std::string&` and std::string_view) and assigns from strings. Meant
// for names: every distinct text is kept until the process ends, up to the
// pool's bound; past it a text is held as its own copy (low pointer bit set),
// which copies like a std::string. Equal texts are either both shared (one
// pointer) or both own copies, so equality compares pointers when shared.
class CompactString {
 public:
  using size_type = std::string::size_type;
  static constexpr size_type npos = std::string::npos;

  CompactString() noexcept = default;
  // Implicit like std::string's (round LX: attribute keys are built from
  // strings everywhere). A ternary between a CompactString and a std::string
  // is therefore ambiguous: write `.str()` on the CompactString side.
  CompactString(const std::string& text) { assign(text); }  // NOLINT
  explicit CompactString(std::string_view text) { assign(text); }
  CompactString(const char* text) { assign(std::string_view(text)); }  // NOLINT: implicit like std::string
  CompactString(const CompactString& other) : bits_(other.copy_bits()) {}
  CompactString(CompactString&& other) noexcept : bits_(other.bits_) { other.bits_ = 0; }
  CompactString& operator=(const CompactString& other) {
    if (this != &other) reset(other.copy_bits());
    return *this;
  }
  CompactString& operator=(CompactString&& other) noexcept {
    if (this != &other) {
      reset(other.bits_);
      other.bits_ = 0;
    }
    return *this;
  }
  ~CompactString() { release(); }
  CompactString& operator=(const std::string& text) {
    assign(text);
    return *this;
  }
  CompactString& operator=(const char* text) {
    assign(std::string_view(text));
    return *this;
  }
  CompactString& operator=(std::string_view text) {
    assign(text);
    return *this;
  }

  [[nodiscard]] const std::string& str() const noexcept { return bits_ ? *text() : none(); }
  operator const std::string&() const noexcept { return str(); }  // NOLINT
  operator std::string_view() const noexcept { return str(); }    // NOLINT

  [[nodiscard]] bool empty() const noexcept { return bits_ == 0; }
  [[nodiscard]] std::size_t size() const noexcept { return bits_ ? text()->size() : 0; }
  [[nodiscard]] std::size_t length() const noexcept { return size(); }
  [[nodiscard]] const char* c_str() const noexcept { return str().c_str(); }
  [[nodiscard]] const char* data() const noexcept { return str().data(); }
  [[nodiscard]] auto begin() const noexcept { return str().begin(); }
  [[nodiscard]] auto end() const noexcept { return str().end(); }
  [[nodiscard]] auto rbegin() const noexcept { return str().rbegin(); }
  [[nodiscard]] auto rend() const noexcept { return str().rend(); }
  [[nodiscard]] char front() const { return str().front(); }
  [[nodiscard]] char back() const { return str().back(); }
  [[nodiscard]] char operator[](std::size_t index) const { return str()[index]; }
  [[nodiscard]] char at(std::size_t index) const { return str().at(index); }
  [[nodiscard]] std::size_t find(std::string_view text, std::size_t from = 0) const noexcept {
    return str().find(text, from);
  }
  [[nodiscard]] std::size_t find(char c, std::size_t from = 0) const noexcept { return str().find(c, from); }
  [[nodiscard]] std::size_t rfind(std::string_view text, std::size_t from = npos) const noexcept {
    return str().rfind(text, from);
  }
  [[nodiscard]] std::size_t rfind(char c, std::size_t from = npos) const noexcept { return str().rfind(c, from); }
  [[nodiscard]] std::size_t find_first_of(std::string_view chars, std::size_t from = 0) const noexcept {
    return str().find_first_of(chars, from);
  }
  [[nodiscard]] std::size_t find_first_of(char c, std::size_t from = 0) const noexcept {
    return str().find_first_of(c, from);
  }
  [[nodiscard]] std::size_t find_last_of(std::string_view chars, std::size_t from = npos) const noexcept {
    return str().find_last_of(chars, from);
  }
  [[nodiscard]] std::size_t find_last_of(char c, std::size_t from = npos) const noexcept {
    return str().find_last_of(c, from);
  }
  [[nodiscard]] std::size_t find_first_not_of(std::string_view chars, std::size_t from = 0) const noexcept {
    return str().find_first_not_of(chars, from);
  }
  [[nodiscard]] std::size_t find_last_not_of(std::string_view chars, std::size_t from = npos) const noexcept {
    return str().find_last_not_of(chars, from);
  }
  [[nodiscard]] std::string substr(std::size_t from = 0, std::size_t count = std::string::npos) const {
    return str().substr(from, count);
  }
  [[nodiscard]] bool starts_with(std::string_view text) const noexcept { return str().starts_with(text); }
  [[nodiscard]] bool starts_with(char c) const noexcept { return str().starts_with(c); }
  [[nodiscard]] bool ends_with(std::string_view text) const noexcept { return str().ends_with(text); }
  [[nodiscard]] bool ends_with(char c) const noexcept { return str().ends_with(c); }
  [[nodiscard]] bool contains(std::string_view text) const noexcept {
    return str().find(text) != std::string::npos;
  }
  [[nodiscard]] bool contains(char c) const noexcept { return str().find(c) != std::string::npos; }
  [[nodiscard]] int compare(std::string_view text) const noexcept { return str().compare(text); }
  [[nodiscard]] int compare(std::size_t from, std::size_t count, std::string_view text) const {
    return str().compare(from, count, text);
  }
  void clear() noexcept { reset(0); }
  CompactString& erase(std::size_t from = 0, std::size_t count = npos) {
    edit([&](std::string& text) { text.erase(from, count); });
    return *this;
  }
  // Rewrites the text through a callback taking std::string&.
  template <class F>
  void edit(F&& rewrite) {
    std::string text = str();
    rewrite(text);
    assign(text);
  }
  void swap(CompactString& other) noexcept { std::swap(bits_, other.bits_); }
  friend void swap(CompactString& left, CompactString& right) noexcept { left.swap(right); }

  friend bool operator==(const CompactString& left, const CompactString& right) noexcept {
    if (left.bits_ == right.bits_) return true;
    if (!left.owned() && !right.owned()) return false;  // one shared copy per text
    return left.str() == right.str();
  }
  friend bool operator==(const CompactString& left, std::string_view right) noexcept {
    return std::string_view(left.str()) == right;
  }
  friend bool operator==(const CompactString& left, const std::string& right) noexcept {
    return left.str() == right;
  }
  friend bool operator==(const CompactString& left, const char* right) noexcept {
    return std::string_view(left.str()) == right;
  }
  friend auto operator<=>(const CompactString& left, const CompactString& right) noexcept {
    return left.str() <=> right.str();
  }
  friend auto operator<=>(const CompactString& left, std::string_view right) noexcept {
    return std::string_view(left.str()) <=> right;
  }
  friend auto operator<=>(const CompactString& left, const std::string& right) noexcept {
    return left.str() <=> right;
  }
  friend auto operator<=>(const CompactString& left, const char* right) noexcept {
    return std::string_view(left.str()) <=> std::string_view(right);
  }
  friend std::string operator+(const CompactString& left, std::string_view right) {
    std::string out(left.str());
    out.append(right);
    return out;
  }
  friend std::string operator+(const CompactString& left, const std::string& right) {
    return left.str() + right;
  }
  friend std::string operator+(const CompactString& left, const char* right) {
    return left.str() + right;
  }
  friend std::string operator+(const CompactString& left, char right) {
    return left.str() + right;
  }
  friend std::string operator+(const CompactString& left, const CompactString& right) {
    return left.str() + right.str();
  }
  friend std::string operator+(const std::string& left, const CompactString& right) {
    return left + right.str();
  }
  friend std::string operator+(std::string&& left, const CompactString& right) {
    left += right.str();
    return std::move(left);
  }
  friend std::string operator+(const char* left, const CompactString& right) {
    return left + right.str();
  }
  friend std::string operator+(char left, const CompactString& right) {
    return left + right.str();
  }
  friend std::string operator+(std::string_view left, const CompactString& right) {
    std::string out(left);
    out += right.str();
    return out;
  }
  friend std::ostream& operator<<(std::ostream& out, const CompactString& text) {
    return out << text.str();
  }

 private:
  [[nodiscard]] bool owned() const noexcept { return (bits_ & 1u) != 0; }
  [[nodiscard]] const std::string* text() const noexcept {
    return reinterpret_cast<const std::string*>(bits_ & ~std::uintptr_t{1});
  }
  [[nodiscard]] std::uintptr_t copy_bits() const {
    if (!owned()) return bits_;
    return reinterpret_cast<std::uintptr_t>(new std::string(*text())) | 1u;
  }
  void release() noexcept {
    if (owned()) delete text();
    bits_ = 0;
  }
  void reset(std::uintptr_t bits) noexcept {
    release();
    bits_ = bits;
  }
  void assign(std::string_view text) {
    if (text.empty()) {
      reset(0);
      return;
    }
    if (const auto* shared = intern_compact_text(text)) {
      reset(reinterpret_cast<std::uintptr_t>(shared));
      return;
    }
    // The pool is full: keep an own copy (new first, so a throw leaves this as it was).
    const auto bits = reinterpret_cast<std::uintptr_t>(new std::string(text)) | 1u;
    reset(bits);
  }
  static const std::string& none() noexcept {
    static const std::string empty;
    return empty;
  }
  std::uintptr_t bits_ = 0;
};

// A text kept behind one pointer (8 bytes instead of std::string's 32), its
// own copy, never shared: CompactString's reading interface without its
// name pool, for values that are seldom set but sit in every attribute's
// typed value (round LY: a date's text, which made every attribute 24 bytes
// larger whether it held a date or not). Empty holds no allocation.
class HeapString {
 public:
  using size_type = std::string::size_type;
  static constexpr size_type npos = std::string::npos;

  HeapString() noexcept = default;
  // Implicit like std::string's (round LX: attribute keys are built from
  // strings everywhere). A ternary between a HeapString and a std::string
  // is therefore ambiguous: write `.str()` on the HeapString side.
  // Explicit, unlike CompactString's, so a ternary between a HeapString and
  // a std::string reads the HeapString as its text.
  explicit HeapString(const std::string& text) { assign(std::string_view(text)); }
  explicit HeapString(std::string&& text) { assign(std::move(text)); }
  explicit HeapString(std::string_view text) { assign(text); }
  explicit HeapString(const char* text) { assign(std::string_view(text)); }
  HeapString(const HeapString& other) : bits_(other.copy_bits()) {}
  HeapString(HeapString&& other) noexcept : bits_(other.bits_) { other.bits_ = 0; }
  HeapString& operator=(const HeapString& other) {
    if (this != &other) reset(other.copy_bits());
    return *this;
  }
  HeapString& operator=(HeapString&& other) noexcept {
    if (this != &other) {
      reset(other.bits_);
      other.bits_ = 0;
    }
    return *this;
  }
  ~HeapString() { release(); }
  HeapString& operator=(const std::string& text) {
    assign(std::string_view(text));
    return *this;
  }
  HeapString& operator=(std::string&& text) {
    assign(std::move(text));
    return *this;
  }
  HeapString& operator=(const char* text) {
    assign(std::string_view(text));
    return *this;
  }
  HeapString& operator=(std::string_view text) {
    assign(text);
    return *this;
  }

  [[nodiscard]] const std::string& str() const noexcept { return bits_ ? *text() : none(); }
  operator const std::string&() const noexcept { return str(); }  // NOLINT
  operator std::string_view() const noexcept { return str(); }    // NOLINT

  [[nodiscard]] bool empty() const noexcept { return bits_ == 0; }
  [[nodiscard]] std::size_t size() const noexcept { return bits_ ? text()->size() : 0; }
  [[nodiscard]] std::size_t length() const noexcept { return size(); }
  [[nodiscard]] const char* c_str() const noexcept { return str().c_str(); }
  [[nodiscard]] const char* data() const noexcept { return str().data(); }
  [[nodiscard]] auto begin() const noexcept { return str().begin(); }
  [[nodiscard]] auto end() const noexcept { return str().end(); }
  [[nodiscard]] auto rbegin() const noexcept { return str().rbegin(); }
  [[nodiscard]] auto rend() const noexcept { return str().rend(); }
  [[nodiscard]] char front() const { return str().front(); }
  [[nodiscard]] char back() const { return str().back(); }
  [[nodiscard]] char operator[](std::size_t index) const { return str()[index]; }
  [[nodiscard]] char at(std::size_t index) const { return str().at(index); }
  [[nodiscard]] std::size_t find(std::string_view text, std::size_t from = 0) const noexcept {
    return str().find(text, from);
  }
  [[nodiscard]] std::size_t find(char c, std::size_t from = 0) const noexcept { return str().find(c, from); }
  [[nodiscard]] std::size_t rfind(std::string_view text, std::size_t from = npos) const noexcept {
    return str().rfind(text, from);
  }
  [[nodiscard]] std::size_t rfind(char c, std::size_t from = npos) const noexcept { return str().rfind(c, from); }
  [[nodiscard]] std::size_t find_first_of(std::string_view chars, std::size_t from = 0) const noexcept {
    return str().find_first_of(chars, from);
  }
  [[nodiscard]] std::size_t find_first_of(char c, std::size_t from = 0) const noexcept {
    return str().find_first_of(c, from);
  }
  [[nodiscard]] std::size_t find_last_of(std::string_view chars, std::size_t from = npos) const noexcept {
    return str().find_last_of(chars, from);
  }
  [[nodiscard]] std::size_t find_last_of(char c, std::size_t from = npos) const noexcept {
    return str().find_last_of(c, from);
  }
  [[nodiscard]] std::size_t find_first_not_of(std::string_view chars, std::size_t from = 0) const noexcept {
    return str().find_first_not_of(chars, from);
  }
  [[nodiscard]] std::size_t find_last_not_of(std::string_view chars, std::size_t from = npos) const noexcept {
    return str().find_last_not_of(chars, from);
  }
  [[nodiscard]] std::string substr(std::size_t from = 0, std::size_t count = std::string::npos) const {
    return str().substr(from, count);
  }
  [[nodiscard]] bool starts_with(std::string_view text) const noexcept { return str().starts_with(text); }
  [[nodiscard]] bool starts_with(char c) const noexcept { return str().starts_with(c); }
  [[nodiscard]] bool ends_with(std::string_view text) const noexcept { return str().ends_with(text); }
  [[nodiscard]] bool ends_with(char c) const noexcept { return str().ends_with(c); }
  [[nodiscard]] bool contains(std::string_view text) const noexcept {
    return str().find(text) != std::string::npos;
  }
  [[nodiscard]] bool contains(char c) const noexcept { return str().find(c) != std::string::npos; }
  [[nodiscard]] int compare(std::string_view text) const noexcept { return str().compare(text); }
  [[nodiscard]] int compare(std::size_t from, std::size_t count, std::string_view text) const {
    return str().compare(from, count, text);
  }
  void clear() noexcept { reset(0); }
  HeapString& erase(std::size_t from = 0, std::size_t count = npos) {
    edit([&](std::string& text) { text.erase(from, count); });
    return *this;
  }
  // Rewrites the text through a callback taking std::string&.
  template <class F>
  void edit(F&& rewrite) {
    std::string text = str();
    rewrite(text);
    assign(std::move(text));
  }
  void swap(HeapString& other) noexcept { std::swap(bits_, other.bits_); }
  friend void swap(HeapString& left, HeapString& right) noexcept { left.swap(right); }

  friend bool operator==(const HeapString& left, const HeapString& right) noexcept {
    if (left.bits_ == right.bits_) return true;
    if (!left.owned() && !right.owned()) return false;  // one shared copy per text
    return left.str() == right.str();
  }
  friend bool operator==(const HeapString& left, std::string_view right) noexcept {
    return std::string_view(left.str()) == right;
  }
  friend bool operator==(const HeapString& left, const std::string& right) noexcept {
    return left.str() == right;
  }
  friend bool operator==(const HeapString& left, const char* right) noexcept {
    return std::string_view(left.str()) == right;
  }
  friend auto operator<=>(const HeapString& left, const HeapString& right) noexcept {
    return left.str() <=> right.str();
  }
  friend auto operator<=>(const HeapString& left, std::string_view right) noexcept {
    return std::string_view(left.str()) <=> right;
  }
  friend auto operator<=>(const HeapString& left, const std::string& right) noexcept {
    return left.str() <=> right;
  }
  friend auto operator<=>(const HeapString& left, const char* right) noexcept {
    return std::string_view(left.str()) <=> std::string_view(right);
  }
  friend std::string operator+(const HeapString& left, std::string_view right) {
    std::string out(left.str());
    out.append(right);
    return out;
  }
  friend std::string operator+(const HeapString& left, const std::string& right) {
    return left.str() + right;
  }
  friend std::string operator+(const HeapString& left, const char* right) {
    return left.str() + right;
  }
  friend std::string operator+(const HeapString& left, char right) {
    return left.str() + right;
  }
  friend std::string operator+(const HeapString& left, const HeapString& right) {
    return left.str() + right.str();
  }
  friend std::string operator+(const std::string& left, const HeapString& right) {
    return left + right.str();
  }
  friend std::string operator+(std::string&& left, const HeapString& right) {
    left += right.str();
    return std::move(left);
  }
  friend std::string operator+(const char* left, const HeapString& right) {
    return left + right.str();
  }
  friend std::string operator+(char left, const HeapString& right) {
    return left + right.str();
  }
  friend std::string operator+(std::string_view left, const HeapString& right) {
    std::string out(left);
    out += right.str();
    return out;
  }
  friend std::ostream& operator<<(std::ostream& out, const HeapString& text) {
    return out << text.str();
  }

 private:
  [[nodiscard]] bool owned() const noexcept { return (bits_ & 1u) != 0; }
  [[nodiscard]] const std::string* text() const noexcept {
    return reinterpret_cast<const std::string*>(bits_ & ~std::uintptr_t{1});
  }
  [[nodiscard]] std::uintptr_t copy_bits() const {
    if (!owned()) return bits_;
    return reinterpret_cast<std::uintptr_t>(new std::string(*text())) | 1u;
  }
  void release() noexcept {
    if (owned()) delete text();
    bits_ = 0;
  }
  void reset(std::uintptr_t bits) noexcept {
    release();
    bits_ = bits;
  }
  void assign(std::string_view text) {
    if (text.empty()) {
      reset(0);
      return;
    }
    reset(reinterpret_cast<std::uintptr_t>(new std::string(text)) | 1u);
  }
  void assign(std::string&& text) {
    if (text.empty()) {
      reset(0);
      return;
    }
    reset(reinterpret_cast<std::uintptr_t>(new std::string(std::move(text))) | 1u);
  }
  static const std::string& none() noexcept {
    static const std::string empty;
    return empty;
  }
  std::uintptr_t bits_ = 0;
};

// Dates are kept as a validated, normalized lexical instant.  Keeping a
// distinct wrapper (rather than a bare string) means a date cannot be
// confused with a regular string when an attribute is copied between
// adapters.
enum class NativeDateResolution { kMicrosecond, kNanosecond };

struct NativeDate {
  NativeDate() = default;
  // Built like the aggregate it was: NativeDate{text, resolution, zone}.
  NativeDate(std::string value_text,  // NOLINT: implicit, as the aggregate was
             NativeDateResolution resolution_kind = NativeDateResolution::kMicrosecond,
             HeapOptional<std::string> zone = std::nullopt)
      : value(std::move(value_text)), resolution(resolution_kind), timezone(std::move(zone)) {}

  HeapString value;
  // Source precision is transport metadata; value equality ignores it.
  NativeDateResolution resolution = NativeDateResolution::kMicrosecond;
  // Optional named timezone identity carried by dataframe datetime columns.
  // The lexical value remains authoritative for the resolved instant; this
  // metadata is used only when projecting a homogeneous datetime dtype.
  // Seldom set, so kept behind one pointer (round LW: 8 bytes, not 40, in
  // every attribute's typed value).
  HeapOptional<std::string> timezone = std::nullopt;

  bool operator==(const NativeDate& other) const { return value == other.value; }
};

// pandas.NA is a present scalar missing marker. It is distinct from None,
// floating NaN, and every string value, including "NA" and "<NA>".
struct NativeNA {
  bool operator==(const NativeNA&) const = default;
};

// Scalar identity follows copies independently of value equality. This is
// needed for alias-sensitive NaN comparisons without sharing heap storage.
// Replace scalars through assignment or emplace to renew that identity.
// Mutating a held value through get/get_if/visit or a Base reference cannot
// renew identity and therefore does not preserve replacement alias semantics.
class NativeAttributeValue
    : public std::variant<std::monostate, std::int64_t, double, bool, NativeDate,
                          std::uint64_t, NativeNA> {
 public:
  // Keep the existing alternative indexes stable. uint64 and NativeNA were
  // appended after the original monostate/int64/double/bool/NativeDate
  // alternatives so existing variant-compatible clients retain their indexes.
  using Base = std::variant<std::monostate, std::int64_t, double, bool, NativeDate,
                            std::uint64_t, NativeNA>;
  using Base::Base;

  NativeAttributeValue() = default;
  // Adding uint64 as a distinct alternative makes a direct construction from
  // narrower integral types ambiguous in std::variant. Preserve the old
  // int64 representation for narrower unsigned values. Signed values and
  // exact int64/uint64 values remain on the inherited variant constructor;
  // adding an overload for those exact types would make MSVC report an
  // ambiguity with that constructor.
  template <class T>
    requires (std::is_integral_v<std::remove_cvref_t<T>> &&
              std::is_unsigned_v<std::remove_cvref_t<T>> &&
              !std::is_same_v<std::remove_cvref_t<T>, bool> &&
              (sizeof(std::remove_cvref_t<T>) < sizeof(std::uint64_t)))
  NativeAttributeValue(T value)
      : Base(integral_base(value)), scalar_identity_(next_identity()) {}
  NativeAttributeValue(const NativeAttributeValue&) = default;
  NativeAttributeValue(NativeAttributeValue&&) noexcept = default;
  NativeAttributeValue& operator=(const NativeAttributeValue&) = default;
  NativeAttributeValue& operator=(NativeAttributeValue&&) noexcept = default;

  template <class T>
    requires (std::is_integral_v<std::remove_cvref_t<T>> &&
              !std::is_same_v<std::remove_cvref_t<T>, bool>)
  NativeAttributeValue& operator=(T value) {
    scalar_identity_ = next_identity();
    Base::operator=(integral_base(value));
    return *this;
  }

  template <class T>
    requires (!std::is_same_v<std::remove_cvref_t<T>, NativeAttributeValue> &&
              (!std::is_integral_v<std::remove_cvref_t<T>> ||
               std::is_same_v<std::remove_cvref_t<T>, bool>) &&
              std::is_assignable_v<Base&, T&&>)
  NativeAttributeValue& operator=(T&& value) {
    scalar_identity_ = next_identity();
    Base::operator=(std::forward<T>(value));
    return *this;
  }

  template <class T, class... Args>
  decltype(auto) emplace(Args&&... args) {
    scalar_identity_ = next_identity();
    return Base::template emplace<T>(std::forward<Args>(args)...);
  }
  template <std::size_t Index, class... Args>
  decltype(auto) emplace(Args&&... args) {
    scalar_identity_ = next_identity();
    return Base::template emplace<Index>(std::forward<Args>(args)...);
  }
  template <class T, class U, class... Args>
  decltype(auto) emplace(std::initializer_list<U> values, Args&&... args) {
    scalar_identity_ = next_identity();
    return Base::template emplace<T>(values, std::forward<Args>(args)...);
  }
  template <std::size_t Index, class U, class... Args>
  decltype(auto) emplace(std::initializer_list<U> values, Args&&... args) {
    scalar_identity_ = next_identity();
    return Base::template emplace<Index>(values, std::forward<Args>(args)...);
  }

  void swap(NativeAttributeValue& other) noexcept(noexcept(std::declval<Base&>().swap(std::declval<Base&>()))) {
    Base::swap(other);
    std::swap(scalar_identity_, other.scalar_identity_);
  }
  // The class is still incomplete here for clang with libc++ (Apple's
  // toolchain), so the condition names the complete Base rather than
  // left.swap(right).
  friend void swap(NativeAttributeValue& left, NativeAttributeValue& right) noexcept(
      noexcept(std::declval<Base&>().swap(std::declval<Base&>()))) {
    left.swap(right);
  }
  [[nodiscard]] std::uint64_t scalar_identity() const noexcept { return scalar_identity_; }

  friend bool operator==(const NativeAttributeValue& left, const NativeAttributeValue& right) {
    return static_cast<const Base&>(left) == static_cast<const Base&>(right);
  }

 private:
  template <class T>
  static Base integral_base(T value) {
    using Integral = std::remove_cvref_t<T>;
    if constexpr (std::is_signed_v<Integral>) {
      return Base(std::in_place_type<std::int64_t>,
                  static_cast<std::int64_t>(value));
    } else if constexpr (sizeof(Integral) < sizeof(std::uint64_t)) {
      return Base(std::in_place_type<std::int64_t>,
                  static_cast<std::int64_t>(value));
    } else {
      return Base(std::in_place_type<std::uint64_t>,
                  static_cast<std::uint64_t>(value));
    }
  }

  // Every value takes a new identity, so readers building cells on several
  // threads shared one counter's cache line for each (round LY: millions of
  // cells on Road Traffic Fines). Each thread now takes a block of 4,096 at a
  // time; identities stay unique, which is all that is compared.
  static std::uint64_t next_identity() noexcept {
    static std::atomic<std::uint64_t> sequence{1};
    constexpr std::uint64_t kBlock = 4096;
    thread_local std::uint64_t next = 0, end = 0;
    if (next == end) {
      next = sequence.fetch_add(kBlock, std::memory_order_relaxed);
      end = next + kBlock;
    }
    return next++;
  }
  std::uint64_t scalar_identity_ = next_identity();
};

// One generic event attribute beyond the four first-class fields: any extra
// CSV column, or any XES event attribute other than the activity, timestamp,
// and resource keys.
struct EventAttribute {
  // Round LX: one pointer to the shared copy of the name (CompactString), not
  // a std::string: every cell of a table and every attribute of an event
  // repeated its column's name (32 bytes, and a heap block past 15 characters).
  CompactString key;
  std::string value;
  AttributeKind kind = AttributeKind::kString;
  // A present null differs from a missing attribute and from an empty string.
  // Text formats that cannot represent null values may omit such attributes;
  // the XES adapter uses an explicit null marker.
  bool is_null = false;
  // Round LW: the small fields sit together after is_null (a cell was 264
  // bytes, 200 now; every event attribute and every table cell pays it). The
  // enums keep their int width: the native raw-JSON routes keep any index
  // they are given, also one outside the enum.
  AttributeContainerKind container = AttributeContainerKind::kScalar;

  // Adapter-only role/state data. These fields travel with stream/table cells.
  // XES and analysis JSON omit them from semantic attribute payloads; the
  // lossless conversion JSON exposes them as adapter metadata.
  FirstClassAttributeRole first_class_role = FirstClassAttributeRole::kNone;
  FirstClassAttributeState first_class_state =
      FirstClassAttributeState::kMissing;

  // A scalar represented as a value/children wrapper retains its identity
  // even when the child mapping is empty. Nonempty children imply wrapping.
  bool scalar_wrapper = false;
  // Ordered key/value child pairs, including duplicate keys; implies wrapping.
  bool scalar_children_list = false;
  // Set by the XES importer only; native containers keep their structure.
  XesPublicShape xes_public_shape = XesPublicShape::kNative;

  // Numeric, date, and boolean XES values are validated on import and retained
  // here without changing the source-compatible text projection above.  A
  // monostate means that a manually constructed attribute has not supplied a
  // native value; exporters validate its lexical text before writing it.
  NativeAttributeValue typed_value{};
  // Children are ordered.  Their keys are retained because container values
  // may use either positional keys or meaningful nested names.
  // Round LX: one pointer (HeapVector), not a 24-byte vector.
  HeapVector<EventAttribute> children;

  CompactString first_class_source_key;

  // A dict entry's key when it is not a str (an int, float, bool, None or
  // tuple key of a Python dict argument): `key` keeps its text, this its
  // typed value. Null for a str key and outside dict arguments.
  // Round LX: one pointer (HeapCopy), copied with the attribute.
  HeapCopy<EventAttribute> typed_key;

  bool operator==(const EventAttribute& other) const {
    if (key != other.key || value != other.value || kind != other.kind ||
        is_null != other.is_null || container != other.container ||
        children != other.children || scalar_wrapper != other.scalar_wrapper ||
        scalar_children_list != other.scalar_children_list ||
        xes_public_shape != other.xes_public_shape ||
        first_class_role != other.first_class_role ||
        first_class_state != other.first_class_state ||
        first_class_source_key != other.first_class_source_key)
      return false;
    if (static_cast<bool>(typed_key) != static_cast<bool>(other.typed_key) ||
        (typed_key && !(*typed_key == *other.typed_key)))
      return false;
    if (const auto* left = std::get_if<double>(&typed_value)) {
      const auto* right = std::get_if<double>(&other.typed_value);
      if (right && std::isnan(*left) && std::isnan(*right)) return true;
    }
    return typed_value == other.typed_value;
  }
};

// The writing accessors of SharedCell and AttributeList. Defining
// MINERA_AUDIT_SHARED_CELLS deletes them, so that a compile lists every place
// that writes (or reads through a non-const cell, which may copy the value).
#ifdef MINERA_AUDIT_SHARED_CELLS
#define MINERA_SHARED_CELL_WRITE(...) = delete;
#else
#define MINERA_SHARED_CELL_WRITE(...) __VA_ARGS__
#endif

// One cell of a table row or attribute of an event, shared until it is changed
// (round ML). A cell is 128 bytes, and a log's columns mostly repeat a few
// values: a table's row and the event read from it held each cell twice, every
// copy of the log once more (1.6 million purchase order events with ten
// further columns needed 14 GB, 4 GB without the columns). A cell is now one
// pointer to its value, which the row, the event, the log's copies and other
// rows with the same value share; the value is copied when one of them is
// changed through its own cell. Reads and writes like
// std::optional<EventAttribute> and binds to `const std::optional<
// EventAttribute>&` without a copy.
//
// Reading through a non-const cell copies a shared value first. Read through a
// const one (std::as_const) where the cell may be shared, and always where
// several threads read the same cell. A reference or pointer is to the value,
// not the cell: it does not follow a later assignment, and ends with the
// value's last holder.
class SharedCell {
 public:
  using value_type = EventAttribute;
  SharedCell() noexcept = default;
  SharedCell(std::nullopt_t) noexcept {}  // NOLINT: implicit like std::optional
  SharedCell(const EventAttribute& value) : body_(new Body(value)) {}        // NOLINT
  SharedCell(EventAttribute&& value) : body_(new Body(std::move(value))) {}  // NOLINT
  SharedCell(const std::optional<EventAttribute>& value) : body_(value ? new Body(*value) : nullptr) {}  // NOLINT
  SharedCell(std::optional<EventAttribute>&& value)  // NOLINT
      : body_(value ? new Body(std::move(*value)) : nullptr) {}
  SharedCell(const SharedCell& other) noexcept : body_(other.body_) { retain(); }
  SharedCell(SharedCell&& other) noexcept : body_(std::exchange(other.body_, nullptr)) {}
  ~SharedCell() { release(); }

  SharedCell& operator=(const SharedCell& other) noexcept {
    if (body_ != other.body_) {
      release();
      body_ = other.body_;
      retain();
    }
    return *this;
  }
  SharedCell& operator=(SharedCell&& other) noexcept {
    if (this != &other) {
      release();
      body_ = std::exchange(other.body_, nullptr);
    }
    return *this;
  }
  SharedCell& operator=(std::nullopt_t) noexcept {
    reset();
    return *this;
  }
  SharedCell& operator=(const EventAttribute& value) { return *this = SharedCell(value); }
  SharedCell& operator=(EventAttribute&& value) { return *this = SharedCell(std::move(value)); }
  SharedCell& operator=(const std::optional<EventAttribute>& value) { return *this = SharedCell(value); }
  SharedCell& operator=(std::optional<EventAttribute>&& value) { return *this = SharedCell(std::move(value)); }

  template <class... Args>
  EventAttribute& emplace(Args&&... args) {
    *this = SharedCell(EventAttribute{std::forward<Args>(args)...});
    return *body_->value;
  }
  void reset() noexcept {
    release();
    body_ = nullptr;
  }
  void swap(SharedCell& other) noexcept { std::swap(body_, other.body_); }
  friend void swap(SharedCell& left, SharedCell& right) noexcept { left.swap(right); }

  [[nodiscard]] bool has_value() const noexcept { return body_ != nullptr; }
  explicit operator bool() const noexcept { return body_ != nullptr; }

  const EventAttribute& operator*() const noexcept { return *body_->value; }
  // The value for reading, also of a cell that is not const: copies nothing.
  [[nodiscard]] const EventAttribute& read() const noexcept { return *body_->value; }
  const EventAttribute* operator->() const noexcept { return &*body_->value; }
  EventAttribute& operator*() MINERA_SHARED_CELL_WRITE({ return own(); })
  EventAttribute* operator->() MINERA_SHARED_CELL_WRITE({ return &own(); })
  const EventAttribute& value() const {
    if (!body_) throw std::bad_optional_access();
    return *body_->value;
  }
  EventAttribute& value() MINERA_SHARED_CELL_WRITE({
    if (!body_) throw std::bad_optional_access();
    return own();
  })
  // The value out of a cell that is no longer needed: moved when it is the
  // only holder, copied otherwise.
  [[nodiscard]] EventAttribute take() {
    if (!body_) throw std::bad_optional_access();
    EventAttribute out = sole() ? std::move(*body_->value) : *body_->value;
    reset();
    return out;
  }
  // The value for writing: its own copy first when other cells share it.
  EventAttribute& own() {
    if (!sole()) *this = SharedCell(*body_->value);
    return *body_->value;
  }
  template <class U>
  EventAttribute value_or(U&& fallback) const {
    return body_ ? *body_->value : static_cast<EventAttribute>(std::forward<U>(fallback));
  }

  [[nodiscard]] const std::optional<EventAttribute>& as_optional() const noexcept {
    static const std::optional<EventAttribute> none;
    return body_ ? body_->value : none;
  }
  operator const std::optional<EventAttribute>&() const noexcept { return as_optional(); }  // NOLINT

  // Whether both hold the same value in memory (or none): equal without a look.
  [[nodiscard]] bool shares(const SharedCell& other) const noexcept { return body_ == other.body_; }
  // Whether another cell holds the value too.
  [[nodiscard]] bool shared() const noexcept { return body_ && !sole(); }
  friend bool operator==(const SharedCell& left, const SharedCell& right) {
    return left.body_ == right.body_ || left.as_optional() == right.as_optional();
  }
  friend bool operator==(const SharedCell& left, const std::optional<EventAttribute>& right) {
    return left.as_optional() == right;
  }
  friend bool operator==(const SharedCell& left, const EventAttribute& right) { return left.as_optional() == right; }
  friend bool operator==(const SharedCell& left, std::nullopt_t) noexcept { return !left.body_; }

 private:
  struct Body {
    explicit Body(const EventAttribute& item) : value(item) {}
    explicit Body(EventAttribute&& item) : value(std::move(item)) {}
    std::atomic<std::uint32_t> holders{1};
    std::optional<EventAttribute> value;  // always set; an optional for as_optional()
  };
  [[nodiscard]] bool sole() const noexcept { return body_->holders.load(std::memory_order_acquire) == 1; }
  void retain() const noexcept {
    if (body_) body_->holders.fetch_add(1, std::memory_order_relaxed);
  }
  void release() noexcept {
    if (body_ && body_->holders.fetch_sub(1, std::memory_order_acq_rel) == 1) delete body_;
  }
  Body* body_ = nullptr;
};

// The attributes of an event, in input order: a list of SharedCells that reads
// and writes like std::vector<EventAttribute> (its iterators and [] give the
// attribute). Copying the list shares every value. As with SharedCell, reading
// through a non-const list copies the shared values it touches.
class AttributeList {
  template <bool Const>
  class Iterator {
    using Cell = std::conditional_t<Const, const SharedCell, SharedCell>;

   public:
    using iterator_category = std::random_access_iterator_tag;
    using value_type = EventAttribute;
    using difference_type = std::ptrdiff_t;
    using reference = std::conditional_t<Const, const EventAttribute&, EventAttribute&>;
    using pointer = std::conditional_t<Const, const EventAttribute*, EventAttribute*>;
    Iterator() noexcept = default;
    explicit Iterator(Cell* cell) noexcept : cell_(cell) {}
    template <bool Other>
      requires(Const && !Other)
    Iterator(const Iterator<Other>& other) noexcept : cell_(other.cell()) {}  // NOLINT: as a vector's
    reference operator*() const { return **cell_; }
    pointer operator->() const { return &**cell_; }
    reference operator[](difference_type offset) const { return *cell_[offset]; }
    Iterator& operator++() noexcept { ++cell_; return *this; }
    Iterator& operator--() noexcept { --cell_; return *this; }
    Iterator operator++(int) noexcept { return Iterator(cell_++); }
    Iterator operator--(int) noexcept { return Iterator(cell_--); }
    Iterator& operator+=(difference_type offset) noexcept { cell_ += offset; return *this; }
    Iterator& operator-=(difference_type offset) noexcept { cell_ -= offset; return *this; }
    friend Iterator operator+(Iterator at, difference_type offset) noexcept { return at += offset; }
    friend Iterator operator+(difference_type offset, Iterator at) noexcept { return at += offset; }
    friend Iterator operator-(Iterator at, difference_type offset) noexcept { return at -= offset; }
    friend difference_type operator-(const Iterator& left, const Iterator& right) noexcept { return left.cell_ - right.cell_; }
    friend bool operator==(const Iterator& left, const Iterator& right) noexcept { return left.cell_ == right.cell_; }
    friend auto operator<=>(const Iterator& left, const Iterator& right) noexcept { return left.cell_ <=> right.cell_; }
    // The cell itself, to share or move it whole.
    [[nodiscard]] Cell* cell() const noexcept { return cell_; }

   private:
    Cell* cell_ = nullptr;
  };

 public:
  using value_type = EventAttribute;
  using size_type = std::size_t;
  using difference_type = std::ptrdiff_t;
  using reference = EventAttribute&;
  using const_reference = const EventAttribute&;
  using iterator = Iterator<false>;
  using const_iterator = Iterator<true>;
  using reverse_iterator = std::reverse_iterator<iterator>;
  using const_reverse_iterator = std::reverse_iterator<const_iterator>;

  AttributeList() noexcept = default;
  AttributeList(const std::vector<EventAttribute>& items) : cells_(items.begin(), items.end()) {}  // NOLINT
  AttributeList(std::vector<EventAttribute>&& items)  // NOLINT
      : cells_(std::make_move_iterator(items.begin()), std::make_move_iterator(items.end())) {}
  AttributeList(std::initializer_list<EventAttribute> items) : cells_(items.begin(), items.end()) {}
  template <class It>
    requires(!std::is_integral_v<It>)
  AttributeList(It first, It last) {
    for (; first != last; ++first) push_back(*first);
  }

  // A plain vector of the attributes, each copied.
  [[nodiscard]] std::vector<EventAttribute> to_vector() const { return {begin(), end()}; }

  // The cells behind the attributes: to add a table row's cell without a copy.
  [[nodiscard]] const std::vector<SharedCell>& cells() const noexcept { return cells_; }
  void push_back_cell(const SharedCell& cell) { cells_.push_back(cell); }
  void push_back_cell(SharedCell&& cell) { cells_.push_back(std::move(cell)); }
  void set_cell(size_type index, SharedCell cell) { cells_[index] = std::move(cell); }
  [[nodiscard]] SharedCell take_cell(size_type index) { return std::move(cells_[index]); }

  [[nodiscard]] bool empty() const noexcept { return cells_.empty(); }
  [[nodiscard]] size_type size() const noexcept { return cells_.size(); }
  [[nodiscard]] size_type capacity() const noexcept { return cells_.capacity(); }
  void reserve(size_type count) { cells_.reserve(count); }
  void shrink_to_fit() { cells_.shrink_to_fit(); }
  void clear() noexcept { cells_.clear(); }

  iterator begin() MINERA_SHARED_CELL_WRITE({ return iterator(cells_.data()); })
  iterator end() MINERA_SHARED_CELL_WRITE({ return iterator(cells_.data() + cells_.size()); })
  const_iterator begin() const noexcept { return const_iterator(cells_.data()); }
  const_iterator end() const noexcept { return const_iterator(cells_.data() + cells_.size()); }
  const_iterator cbegin() const noexcept { return begin(); }
  const_iterator cend() const noexcept { return end(); }
  reverse_iterator rbegin() MINERA_SHARED_CELL_WRITE({ return reverse_iterator(end()); })
  reverse_iterator rend() MINERA_SHARED_CELL_WRITE({ return reverse_iterator(begin()); })
  const_reverse_iterator rbegin() const noexcept { return const_reverse_iterator(end()); }
  const_reverse_iterator rend() const noexcept { return const_reverse_iterator(begin()); }

  EventAttribute& operator[](size_type index) MINERA_SHARED_CELL_WRITE({ return *cells_[index]; })
  const EventAttribute& operator[](size_type index) const { return *cells_[index]; }
  EventAttribute& at(size_type index) MINERA_SHARED_CELL_WRITE({ return *cells_.at(index); })
  const EventAttribute& at(size_type index) const { return *cells_.at(index); }
  EventAttribute& front() MINERA_SHARED_CELL_WRITE({ return *cells_.front(); })
  const EventAttribute& front() const { return *cells_.front(); }
  EventAttribute& back() MINERA_SHARED_CELL_WRITE({ return *cells_.back(); })
  const EventAttribute& back() const { return *cells_.back(); }

  // The position of the first attribute of that key, or size(): a look that
  // copies nothing, for a list about to be changed.
  [[nodiscard]] size_type find(std::string_view key) const {
    size_type at = 0;
    while (at < cells_.size() && std::as_const(cells_[at])->key != key) ++at;
    return at;
  }
  // Sets the attribute of the item's key, or adds it.
  void upsert(EventAttribute item) {
    const auto at = find(std::string_view(item.key));
    if (at == cells_.size()) cells_.emplace_back(std::move(item));
    else cells_[at] = std::move(item);
  }

  // As upsert, sharing the cell.
  void upsert_cell(SharedCell cell) {
    const auto at = find(std::string_view(cell.read().key));
    if (at == cells_.size()) cells_.push_back(std::move(cell));
    else cells_[at] = std::move(cell);
  }

  // Calls change(attribute) for each attribute that where(attribute) picks;
  // the others stay shared.
  template <class Where, class Change>
  void change_where(Where where, Change change) {
    for (auto& cell : cells_)
      if (where(*std::as_const(cell))) change(cell.own());
  }

  void push_back(const EventAttribute& item) { cells_.emplace_back(item); }
  void push_back(EventAttribute&& item) { cells_.emplace_back(std::move(item)); }
  template <class... Args>
  EventAttribute& emplace_back(Args&&... args) {
    return cells_.emplace_back(EventAttribute{std::forward<Args>(args)...}).own();
  }
  void pop_back() { cells_.pop_back(); }
  void resize(size_type count) {
    const auto before = cells_.size();
    cells_.resize(count);
    for (auto i = before; i < count; ++i) cells_[i] = EventAttribute{};
  }
  template <class It>
    requires(!std::is_integral_v<It>)
  void assign(It first, It last) {
    *this = AttributeList(first, last);
  }

  iterator insert(const_iterator at, const EventAttribute& item) { return emplace_cell(at, SharedCell(item)); }
  iterator insert(const_iterator at, EventAttribute&& item) { return emplace_cell(at, SharedCell(std::move(item))); }
  template <class It>
    requires(!std::is_integral_v<It>)
  iterator insert(const_iterator at, It first, It last) {
    AttributeList added(first, last);
    const auto offset = at - cbegin();
    cells_.insert(cells_.begin() + offset, std::make_move_iterator(added.cells_.begin()),
                  std::make_move_iterator(added.cells_.end()));
    return iterator(cells_.data() + offset);
  }
  iterator erase(const_iterator at) { return erase(at, at + 1); }
  iterator erase(const_iterator first, const_iterator last) {
    const auto offset = first - cbegin();
    cells_.erase(cells_.begin() + offset, cells_.begin() + (last - cbegin()));
    return iterator(cells_.data() + offset);
  }
  void swap(AttributeList& other) noexcept { cells_.swap(other.cells_); }
  friend void swap(AttributeList& left, AttributeList& right) noexcept { left.swap(right); }

  friend bool operator==(const AttributeList& left, const AttributeList& right) { return left.cells_ == right.cells_; }
  friend bool operator==(const AttributeList& left, const std::vector<EventAttribute>& right) {
    return std::equal(left.begin(), left.end(), right.begin(), right.end());
  }

 private:
  iterator emplace_cell(const_iterator at, SharedCell cell) {
    const auto offset = at - cbegin();
    cells_.insert(cells_.begin() + offset, std::move(cell));
    return iterator(cells_.data() + offset);
  }
  std::vector<SharedCell> cells_;
};

// Reads the attributes of an event, a case or a log alike: a vector of them or
// an AttributeList, looked at without a copy (pass it by value). It must not
// outlive the list.
class AttributeView {
 public:
  class const_iterator {
   public:
    using iterator_category = std::random_access_iterator_tag;
    using value_type = EventAttribute;
    using difference_type = std::ptrdiff_t;
    using reference = const EventAttribute&;
    using pointer = const EventAttribute*;
    const_iterator() noexcept = default;
    const_iterator(const AttributeView& view, difference_type at) noexcept
        : flat_(view.flat_), cells_(view.cells_), at_(at) {}
    reference operator*() const noexcept { return cells_ ? *cells_[at_] : flat_[at_]; }
    pointer operator->() const noexcept { return &**this; }
    reference operator[](difference_type offset) const noexcept { return *(*this + offset); }
    const_iterator& operator++() noexcept { ++at_; return *this; }
    const_iterator& operator--() noexcept { --at_; return *this; }
    const_iterator operator++(int) noexcept { auto before = *this; ++at_; return before; }
    const_iterator operator--(int) noexcept { auto before = *this; --at_; return before; }
    const_iterator& operator+=(difference_type offset) noexcept { at_ += offset; return *this; }
    const_iterator& operator-=(difference_type offset) noexcept { at_ -= offset; return *this; }
    friend const_iterator operator+(const_iterator at, difference_type offset) noexcept { return at += offset; }
    friend const_iterator operator+(difference_type offset, const_iterator at) noexcept { return at += offset; }
    friend const_iterator operator-(const_iterator at, difference_type offset) noexcept { return at -= offset; }
    friend difference_type operator-(const const_iterator& left, const const_iterator& right) noexcept { return left.at_ - right.at_; }
    friend bool operator==(const const_iterator& left, const const_iterator& right) noexcept { return left.at_ == right.at_; }
    friend auto operator<=>(const const_iterator& left, const const_iterator& right) noexcept { return left.at_ <=> right.at_; }

   private:
    const EventAttribute* flat_ = nullptr;
    const SharedCell* cells_ = nullptr;
    difference_type at_ = 0;
  };
  using iterator = const_iterator;
  using value_type = EventAttribute;

  AttributeView(const std::vector<EventAttribute>& items) noexcept  // NOLINT: implicit by design
      : flat_(items.data()), size_(items.size()) {}
  AttributeView(const HeapVector<EventAttribute>& items) noexcept : AttributeView(items.get()) {}  // NOLINT
  AttributeView(const AttributeList& items) noexcept  // NOLINT
      : cells_(items.cells().data()), size_(items.size()) {}
  // An event's case_row_attributes (CaseRowCells, below).
  template <class Cells>
    requires requires(const Cells& items) {
      { items.cells() } -> std::same_as<const std::vector<EventAttribute>&>;
    }
  AttributeView(const Cells& items) noexcept : AttributeView(items.cells()) {}  // NOLINT

  // A plain vector of the attributes, each copied.
  [[nodiscard]] std::vector<EventAttribute> to_vector() const { return {begin(), end()}; }

  [[nodiscard]] const_iterator begin() const noexcept { return {*this, 0}; }
  [[nodiscard]] const_iterator end() const noexcept { return {*this, static_cast<std::ptrdiff_t>(size_)}; }
  [[nodiscard]] auto rbegin() const noexcept { return std::reverse_iterator(end()); }
  [[nodiscard]] auto rend() const noexcept { return std::reverse_iterator(begin()); }
  [[nodiscard]] bool empty() const noexcept { return size_ == 0; }
  [[nodiscard]] std::size_t size() const noexcept { return size_; }
  const EventAttribute& operator[](std::size_t index) const noexcept { return begin()[static_cast<std::ptrdiff_t>(index)]; }
  const EventAttribute& front() const noexcept { return (*this)[0]; }
  const EventAttribute& back() const noexcept { return (*this)[size_ - 1]; }

 private:
  const EventAttribute* flat_ = nullptr;
  const SharedCell* cells_ = nullptr;
  std::size_t size_ = 0;
};

// std::erase_if's counterpart: a value left out is not copied first.
template <class Predicate>
std::size_t erase_if(AttributeList& list, Predicate predicate) {
  std::size_t kept = 0;
  const auto size = list.size();
  for (std::size_t at = 0; at < size; ++at) {
    if (predicate(std::as_const(list)[at])) continue;
    if (kept != at) list.set_cell(kept, list.take_cell(at));
    ++kept;
  }
  while (list.size() > kept) list.pop_back();
  return size - kept;
}

// A scalar cell with its native value: what `EventAttribute{key, value, kind,
// is_null, typed_value}` built before round LW moved the one-byte fields
// ahead of typed_value.
inline EventAttribute typed_event_attribute(std::string key, std::string value, AttributeKind kind,
                                            bool is_null, NativeAttributeValue typed_value) {
  EventAttribute attribute{std::move(key), std::move(value), kind, is_null};
  attribute.typed_value = std::move(typed_value);
  return attribute;
}

// The Python key of a dict entry: its typed key when it has one, else the
// str its key text names.
inline EventAttribute dict_entry_key(const EventAttribute& entry) {
  if (!entry.typed_key) return EventAttribute{"", entry.key};
  EventAttribute out = *entry.typed_key;
  out.key.clear();
  return out;
}

// True when the attribute's kind or native payload marks the pandas.NA
// extension value. Transport writers validate that these two markers agree.
inline bool is_native_na_attribute(const EventAttribute& attribute) noexcept {
  return attribute.kind == AttributeKind::kNA ||
         std::holds_alternative<NativeNA>(attribute.typed_value);
}

inline std::string_view event_attribute_lexical_value(
    const EventAttribute& attribute) noexcept {
  return is_native_na_attribute(attribute) ? std::string_view("<NA>")
                                           : std::string_view(attribute.value);
}

inline void validate_native_na_attribute(const EventAttribute& attribute,
                                         std::string_view context) {
  const bool kind_na = attribute.kind == AttributeKind::kNA;
  const bool typed_na =
      std::holds_alternative<NativeNA>(attribute.typed_value);
  if (kind_na != typed_na ||
      (kind_na &&
       (attribute.is_null ||
        attribute.first_class_state == FirstClassAttributeState::kNull ||
        attribute.container != AttributeContainerKind::kScalar ||
        attribute.scalar_wrapper || attribute.scalar_children_list ||
        !attribute.children.empty() ||
        (!attribute.value.empty() && attribute.value != "<NA>")))) {
    throw std::invalid_argument(std::string(context) +
                                ": inconsistent native NA attribute");
  }
}

inline bool contains_native_na_attribute(const EventAttribute& attribute) {
  if (is_native_na_attribute(attribute)) return true;
  for (const auto& child : attribute.children)
    if (contains_native_na_attribute(child)) return true;
  return false;
}

inline EventAttribute make_native_na_attribute(std::string key) {
  EventAttribute result{std::move(key), "<NA>", AttributeKind::kNA};
  result.typed_value = NativeNA{};
  return result;
}

// Byte cells store hexadecimal octets in value so all JSON transports remain
// UTF-8 safe. These helpers accept/return the original binary byte sequence.
inline EventAttribute make_bytes_attribute(std::string key, std::string_view bytes) {
  EventAttribute result{std::move(key), "", AttributeKind::kBytes};
  constexpr char hex[] = "0123456789abcdef";
  result.value.reserve(bytes.size() * 2);
  for (const unsigned char byte : bytes) {
    result.value += hex[byte >> 4];
    result.value += hex[byte & 15];
  }
  return result;
}

inline std::string decode_bytes_attribute(const EventAttribute& attribute) {
  if (attribute.kind != AttributeKind::kBytes || attribute.value.size() % 2 != 0)
    throw std::invalid_argument("invalid hexadecimal byte attribute");
  const auto digit = [](char value) {
    if (value >= '0' && value <= '9') return value - '0';
    if (value >= 'a' && value <= 'f') return value - 'a' + 10;
    if (value >= 'A' && value <= 'F') return value - 'A' + 10;
    throw std::invalid_argument("invalid hexadecimal byte attribute");
  };
  std::string result;
  result.reserve(attribute.value.size() / 2);
  for (std::size_t i = 0; i < attribute.value.size(); i += 2)
    result += static_cast<char>((digit(attribute.value[i]) << 4) | digit(attribute.value[i + 1]));
  return result;
}

struct LogExtension {
  std::string name;
  std::string prefix;
  std::string uri;

  bool operator==(const LogExtension&) const = default;
};

struct LogClassifier {
  std::string name;
  std::vector<std::string> keys;

  bool operator==(const LogClassifier&) const = default;
};

struct LogGlobal {
  std::string scope;
  std::vector<EventAttribute> attributes;

  bool operator==(const LogGlobal&) const = default;
};

// Metadata shared by trace logs, flat streams, and tabular event data.
struct EventDataMetadata {
  std::vector<LogExtension> extensions;
  std::vector<LogClassifier> classifiers;
  std::vector<EventAttribute> trace_globals;
  std::vector<EventAttribute> event_globals;
  std::vector<EventAttribute> properties;
  // Every global declaration in document order, including repeated scopes.
  // trace_globals and event_globals remain compatibility projections formed
  // by concatenating attributes from matching scopes in that same order.
  std::vector<LogGlobal> globals;

  // Importers retain a private synchronization baseline so an adapter can
  // distinguish a deliberate edit to one compatibility projection from an
  // edit to the document-order globals.  These fields are transport state,
  // not additional metadata, and are intentionally omitted from JSON/XES.
  bool compatibility_snapshot_valid = false;
  std::vector<LogGlobal> compatibility_globals_snapshot;
  std::vector<EventAttribute> compatibility_trace_globals_snapshot;
  std::vector<EventAttribute> compatibility_event_globals_snapshot;

  bool operator==(const EventDataMetadata& other) const {
    return extensions == other.extensions && classifiers == other.classifiers &&
           trace_globals == other.trace_globals &&
           event_globals == other.event_globals && properties == other.properties &&
           globals == other.globals;
  }
};

// The `case:` cells of one flat row (Event::case_row_attributes): an
// immutable list that the rows carrying the same cells share, so a log and
// its copies hold each distinct list once. Reads like a const vector; equality
// compares the cells.
class CaseRowCells {
 public:
  CaseRowCells() = default;
  CaseRowCells(std::vector<EventAttribute> cells)  // NOLINT: implicit by design
      : cells_(cells.empty() ? nullptr
                             : std::make_shared<const std::vector<EventAttribute>>(std::move(cells))) {}
  CaseRowCells& operator=(std::vector<EventAttribute> cells) {
    return *this = CaseRowCells(std::move(cells));
  }

  [[nodiscard]] const std::vector<EventAttribute>& cells() const noexcept {
    static const std::vector<EventAttribute> none;
    return cells_ ? *cells_ : none;
  }
  operator const std::vector<EventAttribute>&() const noexcept { return cells(); }  // NOLINT
  [[nodiscard]] auto begin() const noexcept { return cells().begin(); }
  [[nodiscard]] auto end() const noexcept { return cells().end(); }
  [[nodiscard]] bool empty() const noexcept { return !cells_ || cells_->empty(); }
  [[nodiscard]] std::size_t size() const noexcept { return cells_ ? cells_->size() : 0; }
  [[nodiscard]] const EventAttribute& operator[](std::size_t index) const { return cells()[index]; }
  void clear() noexcept { cells_.reset(); }
  // Whether both name the same shared list (equal cells, without comparing).
  [[nodiscard]] bool shares(const CaseRowCells& other) const noexcept {
    return cells_ == other.cells_;
  }
  bool operator==(const CaseRowCells& other) const {
    return cells_ == other.cells_ || cells() == other.cells();
  }

 private:
  std::shared_ptr<const std::vector<EventAttribute>> cells_;
};

struct Event {
  std::string case_id;
  std::string activity;
  std::string timestamp;
  std::string resource;  // who performed the activity; empty when unknown
  std::size_t input_order = 0;
  AttributeList attributes;  // in input order
  // XES lifecycle:transition ("start", "complete", …); empty when the log
  // records atomic events. Kept last so aggregate initializers without it
  // stay valid.
  std::string lifecycle;

  // Presence and source spelling for first-class projections.  Existing code
  // may continue to use the string fields; non-empty manually constructed
  // values are treated as present by the helper methods below.
  FirstClassAttributeState case_id_state = FirstClassAttributeState::kMissing;
  FirstClassAttributeState activity_state = FirstClassAttributeState::kMissing;
  FirstClassAttributeState timestamp_state = FirstClassAttributeState::kMissing;
  FirstClassAttributeState resource_state = FirstClassAttributeState::kMissing;
  FirstClassAttributeState lifecycle_state = FirstClassAttributeState::kMissing;
  // Source spellings, set only when a first-class column had another name
  // (round LW: 8 bytes each instead of 32).
  CompactString case_id_source_key;
  CompactString activity_source_key;
  CompactString timestamp_source_key;
  CompactString resource_source_key;
  CompactString lifecycle_source_key;

  // The selected XES cells are retained separately from the convenient text
  // projections above.  A first-class selector may point at an int, float,
  // date, id, or boolean attribute, and this metadata is what lets flat
  // adapters and XES export preserve that parent type and its nested
  // children without changing the long-standing string fields.
  // Round ML: SharedCells, one pointer each as in round LO, so that the events
  // of a log (and its copies) that name one step hold its cell once.
  SharedCell activity_attribute;
  SharedCell timestamp_attribute;
  SharedCell resource_attribute;
  SharedCell lifecycle_attribute;

  // Source document positions of the selected activity, timestamp, resource
  // and lifecycle cells (in that order) among the event's attributes before
  // the importer moved them into the fields above: the index each had in the
  // complete attribute list.  kUnknownSourcePosition when the source has no
  // order or the cell was not read from one.  Flat adapters use them to emit
  // columns in document order, as the reference dict does; only the XES
  // importer sets them.
  static constexpr std::uint32_t kUnknownSourcePosition = 0xFFFFFFFFu;
  std::array<std::uint32_t, 4> first_class_source_positions{
      kUnknownSourcePosition, kUnknownSourcePosition, kUnknownSourcePosition,
      kUnknownSourcePosition};

  // The `case:` cells of the flat row this event was read from (keys without
  // the prefix), set by the batch CSV import and, for a case merged from XES
  // traces whose attributes differ, by merge_dataframe_cases. A DataFrame
  // keeps a case column per row, so its case filters and statistics test
  // every row; the Trace keeps one collapsed value for display and
  // conversion. A blank or NA cell is stored as an explicit null. Other
  // native logs leave this empty: their case attributes live on the Trace
  // only. Rows with the same cells share one immutable list.
  CaseRowCells case_row_attributes;

  [[nodiscard]] bool has_case_id() const noexcept {
    return case_id_state != FirstClassAttributeState::kMissing ||
           !case_id.empty();
  }
  [[nodiscard]] bool has_activity() const noexcept {
    return activity_state != FirstClassAttributeState::kMissing ||
           !activity.empty();
  }
  [[nodiscard]] bool has_timestamp() const noexcept {
    return timestamp_state != FirstClassAttributeState::kMissing ||
           !timestamp.empty();
  }
  [[nodiscard]] bool has_resource() const noexcept {
    return resource_state != FirstClassAttributeState::kMissing ||
           !resource.empty();
  }
  [[nodiscard]] bool has_lifecycle() const noexcept {
    return lifecycle_state != FirstClassAttributeState::kMissing ||
           !lifecycle.empty();
  }

  // The value of the named generic attribute, or nullptr when it is missing
  // or explicitly null. Linear, but events carry only a handful of attributes.
  [[nodiscard]] const std::string* attribute(std::string_view key) const {
    for (const auto& entry : attributes) {
      if (entry.key == key) return entry.is_null ? nullptr : &entry.value;
    }
    return nullptr;
  }
};

// The events of a case: reads and writes like the std::vector<Event> it was, and
// binds to `const std::vector<Event>&` without a copy.
//
// Round PH: two logs can hold a case's events once. A filter that keeps whole
// cases stood beside the whole log with a second copy of their events, 560
// bytes each: leaving out one case of 6.8 million events took 3.8 GB. Only
// `share` does this; an ordinary copy is one of its own, as with a vector. The
// events are copied when they are written through one of the lists that share
// them, and reading through a list that is not const counts as writing: read
// shared events through a const one (std::as_const), and always where several
// threads read the same case.
class EventList {
 public:
  using Vector = std::vector<Event>;
  using value_type = Event;
  using size_type = std::size_t;
  using difference_type = std::ptrdiff_t;
  using reference = Event&;
  using const_reference = const Event&;
  using pointer = Event*;
  using const_pointer = const Event*;
  using iterator = Vector::iterator;
  using const_iterator = Vector::const_iterator;
  using reverse_iterator = Vector::reverse_iterator;
  using const_reverse_iterator = Vector::const_reverse_iterator;

  EventList() noexcept = default;
  EventList(const Vector& items) { if (!items.empty()) items_ = std::make_shared<Vector>(items); }  // NOLINT: implicit like the vector
  EventList(Vector&& items) { if (items.capacity() > 0) items_ = std::make_shared<Vector>(std::move(items)); }  // NOLINT
  EventList(std::initializer_list<Event> items) : EventList(Vector(items)) {}
  template <class It>
    requires(!std::is_integral_v<It>)
  EventList(It first, It last) : EventList(Vector(first, last)) {}
  EventList(const EventList& other) : EventList(other.get()) {}
  EventList(EventList&& other) noexcept = default;
  EventList& operator=(const EventList& other) {
    if (this != &other) *this = other.get();
    return *this;
  }
  EventList& operator=(EventList&& other) noexcept = default;
  EventList& operator=(const Vector& items) {
    if (items_ && sole()) *items_ = items;
    else *this = EventList(items);
    return *this;
  }
  EventList& operator=(Vector&& items) {
    if (items_ && sole()) *items_ = std::move(items);
    else *this = EventList(std::move(items));
    return *this;
  }
  EventList& operator=(std::initializer_list<Event> items) { return *this = Vector(items); }
  ~EventList() = default;

  // Holds the events of `other` with it, without a copy.
  void share(const EventList& other) noexcept { items_ = other.items_; }
  // Whether both hold the same events in memory (or none).
  [[nodiscard]] bool shares(const EventList& other) const noexcept { return items_ == other.items_; }
  // Whether another list holds the events too.
  [[nodiscard]] bool shared() const noexcept { return items_ && !sole(); }

  [[nodiscard]] const Vector& get() const noexcept { return items_ ? *items_ : none(); }
  operator const Vector&() const& noexcept { return get(); }  // NOLINT
  // Moved out where no other list holds them, else copied.
  operator Vector() && {  // NOLINT
    if (!items_) return Vector();
    auto items = std::exchange(items_, nullptr);
    if (items.use_count() > 1) return *items;
    std::atomic_thread_fence(std::memory_order_acquire);
    return std::move(*items);
  }
  // The vector itself, for writing: its own copy first when it is shared.
  Vector& vec() {
    if (!items_) items_ = std::make_shared<Vector>();
    else if (!sole()) items_ = std::make_shared<Vector>(std::as_const(*items_));
    return *items_;
  }

  [[nodiscard]] bool empty() const noexcept { return !items_ || items_->empty(); }
  [[nodiscard]] size_type size() const noexcept { return items_ ? items_->size() : 0; }
  [[nodiscard]] size_type max_size() const noexcept { return none().max_size(); }
  [[nodiscard]] size_type capacity() const noexcept { return items_ ? items_->capacity() : 0; }
  void reserve(size_type count) { if (count > capacity()) vec().reserve(count); }
  void shrink_to_fit() { if (items_ && sole()) items_->shrink_to_fit(); }
  void clear() noexcept {
    if (items_ && sole()) items_->clear();
    else items_.reset();
  }

  iterator begin() { return vec().begin(); }
  iterator end() { return vec().end(); }
  const_iterator begin() const noexcept { return get().begin(); }
  const_iterator end() const noexcept { return get().end(); }
  const_iterator cbegin() const noexcept { return get().cbegin(); }
  const_iterator cend() const noexcept { return get().cend(); }
  reverse_iterator rbegin() { return vec().rbegin(); }
  reverse_iterator rend() { return vec().rend(); }
  const_reverse_iterator rbegin() const noexcept { return get().rbegin(); }
  const_reverse_iterator rend() const noexcept { return get().rend(); }
  const_reverse_iterator crbegin() const noexcept { return get().crbegin(); }
  const_reverse_iterator crend() const noexcept { return get().crend(); }

  Event& operator[](size_type index) { return vec()[index]; }
  const Event& operator[](size_type index) const { return (*items_)[index]; }
  Event& at(size_type index) { return vec().at(index); }
  const Event& at(size_type index) const { return get().at(index); }
  Event& front() { return vec().front(); }
  const Event& front() const { return items_->front(); }
  Event& back() { return vec().back(); }
  const Event& back() const { return items_->back(); }
  Event* data() { return vec().data(); }
  const Event* data() const noexcept { return get().data(); }

  void push_back(const Event& item) { vec().push_back(item); }
  void push_back(Event&& item) { vec().push_back(std::move(item)); }
  template <class... Args>
  Event& emplace_back(Args&&... args) { return vec().emplace_back(std::forward<Args>(args)...); }
  void pop_back() { vec().pop_back(); }
  void resize(size_type count) { if (count != size()) vec().resize(count); }
  void resize(size_type count, const Event& item) { if (count != size()) vec().resize(count, item); }
  template <class It>
    requires(!std::is_integral_v<It>)
  void assign(It first, It last) { *this = Vector(first, last); }
  void assign(size_type count, const Event& item) { *this = Vector(count, item); }
  void assign(std::initializer_list<Event> items) { *this = Vector(items); }

  // Positions count from the start of the events the iterator was taken from,
  // which a write may be about to copy.
  template <class... Args>
  iterator insert(const_iterator at, Args&&... args) {
    const auto offset = at - cbegin();
    auto& items = vec();
    return items.insert(items.cbegin() + offset, std::forward<Args>(args)...);
  }
  iterator insert(const_iterator at, std::initializer_list<Event> added) { return insert(at, added.begin(), added.end()); }
  template <class... Args>
  iterator emplace(const_iterator at, Args&&... args) {
    const auto offset = at - cbegin();
    auto& items = vec();
    return items.emplace(items.cbegin() + offset, std::forward<Args>(args)...);
  }
  iterator erase(const_iterator at) {
    const auto offset = at - cbegin();
    auto& items = vec();
    return items.erase(items.cbegin() + offset);
  }
  iterator erase(const_iterator first, const_iterator last) {
    const auto offset = first - cbegin(), count = last - first;
    auto& items = vec();
    return items.erase(items.cbegin() + offset, items.cbegin() + offset + count);
  }
  void swap(EventList& other) noexcept { items_.swap(other.items_); }
  friend void swap(EventList& left, EventList& right) noexcept { left.swap(right); }

 private:
  static const Vector& none() noexcept {
    static const Vector empty;
    return empty;
  }
  [[nodiscard]] bool sole() const noexcept {
    if (items_.use_count() > 1) return false;
    std::atomic_thread_fence(std::memory_order_acquire);  // after the last write of a list that let go
    return true;
  }
  std::shared_ptr<Vector> items_;
};

struct Trace {
  std::string case_id;
  EventList events;
  // Case-level attributes beyond the id: any other scalar XES trace attribute,
  // or a `case:`-prefixed CSV column (constant per case, first value wins).
  std::vector<EventAttribute> attributes;
  std::vector<EventAttribute> properties;
  FirstClassAttributeState case_id_state = FirstClassAttributeState::kMissing;
  CompactString case_id_source_key;  // round LW: see Event
  // See Event's first-class attribute metadata. This is the selected trace
  // cell before it is projected into case_id.
  std::optional<EventAttribute> case_id_attribute;
  // Index the selected case cell had among the trace attributes in the
  // source document (see Event::first_class_source_positions).
  std::uint32_t case_id_source_position = Event::kUnknownSourcePosition;

  [[nodiscard]] bool has_case_id() const noexcept {
    return case_id_state != FirstClassAttributeState::kMissing ||
           !case_id.empty();
  }

  // The value of the named case attribute, or nullptr when it is missing or
  // explicitly null. Linear, but traces carry only a handful of attributes.
  [[nodiscard]] const std::string* attribute(std::string_view key) const {
    for (const auto& entry : attributes) {
      if (entry.key == key) return entry.is_null ? nullptr : &entry.value;
    }
    return nullptr;
  }
};

// Copy the trace-level context when a transformation rebuilds a trace's event
// vector.  Keeping this operation in one place is important for custom
// selectors: case_id_attribute carries the selected XES/flat cell's native
// kind, nested children, and lexical source key in addition to the convenient
// string projection in case_id.
inline void copy_trace_context(const Trace& source, Trace& target) {
  target.case_id = source.case_id;
  target.attributes = source.attributes;
  target.properties = source.properties;
  target.case_id_state = source.case_id_state;
  target.case_id_source_key = source.case_id_source_key;
  target.case_id_attribute = source.case_id_attribute;
  target.case_id_source_position = source.case_id_source_position;
}

// Update a projected trace id and keep its selected first-class attribute in
// sync.  A derived id (for example, a subcase suffix) is no longer guaranteed
// to satisfy the source scalar type, so typed numeric/date/boolean/byte metadata is
// safely represented as a string rather than leaving a stale native payload.
inline void set_trace_case_id(Trace& trace, std::string value) {
  trace.case_id = std::move(value);
  trace.case_id_state = trace.case_id.empty()
                            ? FirstClassAttributeState::kMissing
                            : FirstClassAttributeState::kPresent;
  if (trace.case_id_attribute) {
    auto& selected = *trace.case_id_attribute;
    selected.key = trace.case_id_source_key.empty()
                       ? selected.key
                       : trace.case_id_source_key;
    selected.value = trace.case_id;
    selected.is_null = false;
    selected.container = AttributeContainerKind::kScalar;
    selected.children.clear();
    selected.scalar_wrapper = false;
    selected.scalar_children_list = false;
    if (selected.kind == AttributeKind::kDate ||
        selected.kind == AttributeKind::kInt ||
        selected.kind == AttributeKind::kFloat ||
        selected.kind == AttributeKind::kBoolean ||
        selected.kind == AttributeKind::kBytes ||
        selected.kind == AttributeKind::kNA) {
      selected.kind = AttributeKind::kString;
    }
    selected.typed_value = std::monostate{};
  }
  for (auto& event : trace.events) {
    event.case_id = trace.case_id;
    event.case_id_state = trace.case_id_state;
    event.case_id_source_key = trace.case_id_source_key;
  }
}

// Copy the first-class case projection onto a newly materialized event.  Event
// records repeat the case id for flat consumers, so an inserted/projected event
// must carry the same presence state and source spelling as its trace.
inline void copy_event_case_context(const Trace& source, Event& target) {
  target.case_id = source.case_id;
  target.case_id_state = source.case_id_state;
  target.case_id_source_key = source.case_id_source_key;
}

// Copy the timestamp projection, including selected typed metadata, onto a
// newly materialized event.  The caller remains responsible for choosing the
// source event whose timestamp should be inherited.
inline void copy_event_timestamp_context(const Event& source, Event& target) {
  target.timestamp = source.timestamp;
  target.timestamp_state = source.timestamp_state;
  target.timestamp_source_key = source.timestamp_source_key;
  target.timestamp_attribute = source.timestamp_attribute;
}

// Materialize a model activity while retaining the configured source key.  A
// model label is a new value, so a copied numeric/date/boolean selector cannot
// keep its old native payload; degrade that selected cell to a string payload
// rather than emitting a stale typed value under the custom key.
inline void set_event_activity_context(const Event& source, std::string value,
                                       Event& target) {
  const std::string source_key =
      !source.activity_source_key.empty()
          ? source.activity_source_key.str()
          : (source.activity_attribute ? source.activity_attribute->key.str()
                                        : std::string("concept:name"));
  target.activity = std::move(value);
  target.activity_state = FirstClassAttributeState::kPresent;
  target.activity_source_key = source_key;
  target.activity_attribute.reset();
  if (!source.activity_attribute) return;
  auto selected = *source.activity_attribute;
  selected.key = source_key;
  selected.value = target.activity;
  selected.is_null = false;
  selected.container = AttributeContainerKind::kScalar;
  selected.children.clear();
  selected.scalar_wrapper = false;
  selected.scalar_children_list = false;
  if (selected.kind != AttributeKind::kString &&
      selected.kind != AttributeKind::kId) {
    selected.kind = AttributeKind::kString;
  }
  selected.typed_value = std::monostate{};
  target.activity_attribute = std::move(selected);
}

// Orders a trace's events by their parsed timestamp instant (normalized to UTC
// via parse_timestamp), so events recorded with different timezone offsets or
// formats still sort by the moment they actually occurred. Document order
// (input_order) breaks ties. When any event's timestamp is not a recognizable
// instant, the function falls back to a stable lexicographic order so the
// comparison stays a consistent strict weak ordering.
void order_events_by_time(std::vector<Event>& events);
inline void order_events_by_time(EventList& events) { order_events_by_time(events.vec()); }

// order_events_by_time on the exact instants (whole UTC seconds and
// nanoseconds, parse_timestamp_exact) instead of epoch doubles, as pandas
// sorts datetime64 values: events a few nanoseconds apart (or microseconds
// apart far from 1970, where doubles merge them) keep their true order. Same
// tie and fallback rules.
void order_events_by_exact_time(std::vector<Event>& events);
inline void order_events_by_exact_time(EventList& events) { order_events_by_exact_time(events.vec()); }

struct DataFrameColumns;

struct EventLog {
  std::vector<Trace> traces;
  // Scalar log-level XES attributes and derived-model projection markers.
  // Kept after traces so existing aggregate initializers that provide only
  // the trace vector remain source-compatible.
  std::vector<EventAttribute> attributes;
  EventDataMetadata metadata;
  // A log read from a CSV file on pm4py's DataFrame path: the frame's event
  // columns and their dtypes (see dataframe_columns.hpp). Copies of the log
  // (filters, projections) keep it, as a filtered frame keeps its dtypes.
  std::shared_ptr<const DataFrameColumns> dataframe_columns;

  [[nodiscard]] const std::string* attribute(std::string_view key) const {
    for (const auto& entry : attributes) {
      if (entry.key == key) return entry.is_null ? nullptr : &entry.value;
    }
    return nullptr;
  }

  [[nodiscard]] std::size_t trace_count() const noexcept {
    return traces.size();
  }

  [[nodiscard]] std::size_t event_count() const noexcept {
    std::size_t count = 0;
    for (const auto& trace : traces) {
      count += trace.events.size();
    }
    return count;
  }
};

// The cases of pm4py's read_xes frame: the frame holds one row per event, so
// a trace without events has no case, and traces that share a present case
// id are one case (its events in file order, the trace attributes of the
// first such trace, as converting the frame to a log takes them). Cases keep
// the order of their first trace; traces with a null or missing id are kept
// apart (pm4py refuses such a frame).
//
// The frame's rows keep their own trace's `case:` cells, so when the traces
// of a case differ in their attributes, each event of that case carries its
// trace's cells in Event::case_row_attributes (every key any of those traces
// holds, null where its trace lacks it): row-wise DataFrame consumers (case
// filters, attribute statistics) then read them as pm4py does. When
// frame_rows is given, it receives for each case the frame row of each of
// its events: the event's position among all events of the log as imported
// (file order).
void merge_dataframe_cases(
    EventLog& log, std::vector<std::vector<std::size_t>>* frame_rows = nullptr);

// The positions of the log's traces in the stable order in which pandas sorts
// a frame's case column: the order in which pm4py's DataFrame conformance
// lists (log skeleton, Declare, token replay, alignments) give their cases,
// and in which its log-skeleton discovery meets them. String ids follow
// code-point order. Typed ids (an XES int, float, boolean or date
// case:concept:name, read from Trace::case_id_attribute) come before the
// strings, by value: numbers (booleans as 0 and 1) numerically, dates by
// instant, numbers before dates (pandas cannot compare those; pm4py raises).
// A trace without an id comes first (pm4py refuses such a frame), a float
// NaN id after the numbers.
[[nodiscard]] std::vector<std::size_t> case_id_order(const EventLog& log);

// Puts the log's traces in case_id_order. pm4py's token replay and alignment
// diagnostics of a frame list the cases in that order (and its fitness sums
// their values in it); a CSV import is already in it, an XES one keeps file
// order (merge_dataframe_cases).
void order_cases_by_id(EventLog& log);

inline void copy_event_log_context(const EventLog& source, EventLog& target) {
  target.attributes = source.attributes;
  target.metadata = source.metadata;
  target.dataframe_columns = source.dataframe_columns;
}

}  // namespace minera

namespace std {
template <>
struct variant_size<minera::NativeAttributeValue>
    : variant_size<minera::NativeAttributeValue::Base> {};

template <size_t Index>
struct variant_alternative<Index, minera::NativeAttributeValue>
    : variant_alternative<Index, minera::NativeAttributeValue::Base> {};
}  // namespace std

template <>
struct std::hash<minera::CompactString> {
  std::size_t operator()(const minera::CompactString& text) const noexcept {
    return std::hash<std::string_view>{}(std::string_view(text));
  }
};
