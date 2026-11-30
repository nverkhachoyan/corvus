# Home page

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

`#/` is where Corvus opens. It lists the notebooks, each with its own sources,
chats and library ([ADR-0010](../adrs/0010-notebooks.md)), and nothing else:
no rail, no Library panel, no chat.

```
┌ ◆ Corvus ───────────────────────────── ◐ ☀ ☾ ┐
│                                              │
│  Notebooks                   [+ New notebook]│
│  ┌──────────────────────────────────────────┐│
│  │ Systems programming               [✎] [🗑]││
│  │ 3 sources · 26 chats · 2 in the library  ││
│  │ Active 2h ago                            ││
│  ├──────────────────────────────────────────┤│
│  │ Operating systems                 [✎] [🗑]││
│  │ Empty · Created just now                 ││
│  └──────────────────────────────────────────┘│
└──────────────────────────────────────────────┘
```

- **Bar:** the Corvus wordmark and the theme switch, which otherwise lives in
  the rail footer.
- **List:** one row per notebook, most recently used first. The whole row is a
  link to the notebook's new chat (`#/n/:id/chat`). It shows the name, what it
  holds (sources, chats, items in the library, leaving out what's empty) and
  when it was last used, or created if nothing has happened in it yet.
- **New notebook** opens a name field above the list (Enter creates it, Esc
  cancels). Creating one opens it. Its id is made from the name and shows only
  in URLs.
- **Rename** turns the name into a field in place: Enter or leaving it saves,
  Esc cancels.
- **Delete** asks first, saying that the chats, quizzes and decks go and the
  sources are removed from Corvus while repositories and folders stay on disk.
- Under `(pointer: coarse)` the row's buttons are 44px.
- A link to a notebook that doesn't exist (`#/n/gone/…`) shows one line saying
  so, with a link to all notebooks.

Inside a notebook, the rail's wordmark is the notebook's name with an
up-down chevron, and it leads back here.
