-- The learner's own decks of cards made while reading a book (add_flashcards). The book's
-- newest deck takes new cards until it is full; then the next number starts a new one.
CREATE TABLE book_card_decks (
  deck_id TEXT PRIMARY KEY REFERENCES artifacts(id) ON DELETE CASCADE,
  notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_book_card_decks_book ON book_card_decks(book_id, notebook_id, number);
CREATE INDEX idx_book_card_decks_notebook ON book_card_decks(notebook_id);
