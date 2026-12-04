# Language packs run the tools the user already has, instead of WASM plugins

## Context and Problem Statement

ADR 0001 planned language support as tree-sitter grammars and queries, extended by WASM component plugins hosted
with wasmtime (#8). Only highlighting has been built so far (`crates/highlight`). Import analysis, packages and the
import graph that guessing layers needs (#47) are still to come.

Building that analysis on tree-sitter means reimplementing each language's build system. ADR 0001 already named the
cost for Go: build constraints, `go.work`, `replace` directives and `vendor/` would all have to be redone, and every
other language has its own equivalents (cargo workspaces, `tsconfig` paths, Python's import system). The tools that
get this right already exist and are on the machine of anyone who works in that language: `go list`, `cargo
metadata`, gopls, rust-analyzer, the TypeScript server. Editors and agents such as Claude Code use them through
small plugins that say which tool to run for which files.

Vugent also reviews more than the working tree: each commit, the staged changes and the branch since its merge base
(ADR 0005, 0006). For each of these, the canvas should show the import edges between boxes and which of them the
change added or removed, because an agent quietly making `handlers` import `storage` directly is exactly what a
reviewer needs to see. That needs an import graph of both sides of every review, not only of the working tree.

How is language support structured, how does it analyze revisions other than the working tree, and what does it
promise about the user's repository and machine? This ADR replaces the "Source analysis" and "Language
extensibility" rows of ADR 0001, the "External requirements" row's "nothing else", and answers #8.

## Considered Options

How language support is built:

* Tree-sitter grammars and queries, extended by WASM component plugins (ADR 0001)
* Language packs: manifests that point at tools the user has installed, such as language servers and build tools

What analyzes revisions other than the working tree:

* Nothing: the working tree's import graph is used for every review
* A language server started on a `git worktree` of each revision
* A one-off graph command run on a snapshot of each revision's files, cached by their contents

Dependencies missing from the machine:

* Let the tools download them
* Never download; a graph that can't be completed is shown as missing, with the reason

## Decision Outcome

Chosen options: **language packs**, **a graph command run on a snapshot of each revision, cached**, and **never
download**.

* Packs reuse the tools that already understand each language, so vugent never reimplements a build system, and
  adding a language is writing a manifest rather than a WASM component against a public interface.
* Each pack has two independent parts. The **graph** part is a one-off command that can run on any revision and is
  safe to run on code nobody has reviewed yet. The **server** part is a language server that only ever runs on the
  working tree, for live features. Splitting them keeps language servers, which are slow to start, heavy, and
  sometimes run the repository's own code, away from old revisions.
* A snapshot holds only the files the pack needs, taken without touching the repository, so analyzing a commit
  leaves no trace in `git worktree list` or anywhere else.
* Vugent treats the reviewed repository as read-only. Downloading dependencies writes to the machine and reaches
  the network behind the user's back, so tools run offline and a missing dependency shows as an incomplete graph.

### Packs

A pack is a TOML manifest:

```toml
name = "go"
version = 1
files = ["**/*.go", "go.mod", "go.sum", "go.work", "vendor/modules.txt"]
highlight = "go"

[graph]
adapter = "go-list"            # or: command = ["my-tool", "--json"]

[server]
command = ["gopls"]

[roles]
storage = ["database/sql", "go.mongodb.org/mongo-driver/**", "github.com/jackc/pgx/**"]
entry = ["net/http", "github.com/gin-gonic/gin", "github.com/gorilla/mux"]
```

| | Decision |
|---|---|
| `files` | Pathspecs of the files the pack reads. They decide which files go into a snapshot and which changes in the working tree make the graph run again. |
| `highlight` | The name of a tree-sitter grammar built into vugent. Highlighting stays as it is (ADR 0001, 0010): tree-sitter is fast, runs in process and works on any blob at any revision, including the old side of a diff, which a language server can't see. A pack can only name grammars vugent ships. |
| `graph` | Either a built-in `adapter`, Rust code in vugent that runs a known tool and reads its output (`go-list` runs `go list -deps -json ./...`, `cargo-metadata` runs `cargo metadata`), or a `command` that prints vugent's graph JSON: the packages, the files in each, and each package's imports, both within the repository and outside it. Optional. |
| `server` | The language server to start on the working tree, with any settings it needs. Optional. |
| `roles` | Libraries by layer role, matched against a package's imports from outside the repository, for guessing layers (#47). |
| Where | First-party packs (Go first) are built into the binary. A user can add packs or replace a built-in one by name with a manifest in `~/.config/vugent/packs/`. |
| Missing tools | A pack whose tool isn't on `PATH` is skipped, with a note in the UI naming the tool. Its files are still highlighted and still fall back to folders as boxes (ADR 0011). |

Vugent still needs only `git` to start. Everything a pack adds degrades to today's behavior when its tool is
missing.

### Graphs for every revision

* Every review has two sides (ADR 0002): a parent and a commit, the merge base and the working tree, `HEAD` and the
  index, the index and the working tree. The graph is built for both.
* For a commit or merge base, vugent lists the pack's files with `git ls-tree -r <rev> -- <pathspecs>`, and writes
  only those into a new folder in vugent's cache with `git archive <rev> -- <pathspecs>`. For the index it uses
  `git checkout-index --prefix=<folder>/` on the same pathspecs. Neither writes to the repository or `.git`.
* The graph command runs in that folder, the result is stored in the cache, and the folder is deleted.
* The cache key is a hash of the `ls-tree` (or `ls-files -s`) listing with the pack's name and version. Commits
  never change, so each commit is analyzed at most once, and a commit that touched no Go files reuses its parent's
  graph without running anything.
* The working tree is analyzed in place, since its files are already there. The graph runs again, after changes
  settle, on a `files` event (ADR 0008) whose paths match the pack's `files`, and is kept in memory only.
* The cache lives in the user's cache folder (`$XDG_CACHE_HOME/vugent/` or its equivalent), never in the repository.

### Read-only and offline

* Graph commands run offline and may not change files: Go with `GOFLAGS=-mod=readonly` and `GOPROXY=off`, cargo with
  `--frozen`. Built-in adapters set these; packs with their own `command` are expected to.
* Snapshots hold no `node_modules`, so TypeScript graphs of past revisions resolve only what the snapshot holds.
  That is accepted for now.
* When a graph command fails, for example a missing module or a half-written `go.mod`, that side of the review
  falls back to folders with the error shown, rather than drawing a graph that is wrong.
* The graph part runs tools that read code without running it: `go list` and `cargo metadata` don't run build
  scripts. Language servers may (rust-analyzer runs `build.rs` and proc macros), which is one more reason they
  only see the working tree, the code the user is already working in, and are started with settings that turn off
  running code and writing to the repository where the server allows it.

### Edges

* Boxes are connected by the imports between them, from the target side's graph, joined with the base side's.
* An edge only in the target is green (added), one only in the base is red (removed), and one in both is gray,
  matching the change colors of ADR 0004.
* An edge between boxes inside a collapsed or closed box is drawn from the nearest box that is shown, so the edges
  between top-level boxes sum up the imports within them.

### Packages as boxes

Where a graph exists, its packages replace folders as boxes (ADR 0012). For languages with one package per folder,
such as Go, a package's id is its folder's path, so `.vugent.yaml` is unchanged. Languages where packages don't
follow folders are decided when their pack is written.

### Left for later

* What the language server is used for: diagnostics on boxes while following the agent (#30), references and call
  hierarchy to show what a change affects, semantic tokens over tree-sitter highlighting.
* Installing packs from a URL or an index, rather than copying a file.
* Using a language server's results for the working tree's graph when the graph command is slower.

### Consequences

* Good, because vugent gets each language's real package and import semantics without reimplementing build
  systems.
* Good, because adding a language is a manifest, and a third party can add one with a script that prints JSON.
* Good, because every review shows which imports it added or removed, including commits far back in history.
* Good, because analyzing a revision never touches the repository, and each revision is analyzed at most once.
* Good, because the WASM host, the WIT interface and its versioning promise are gone.
* Bad, because vugent no longer works the same on every machine: the canvas depends on which tools are installed.
* Bad, because packs aren't sandboxed. A pack runs whatever command it names, as the user. Packs are trusted the
  way editor plugins are.
* Bad, because graphs of past revisions are only as complete as the dependencies already on the machine, and
  TypeScript's are weaker until `node_modules` is solved.
* Bad, because the first visit to a branch with many commits runs the graph command once for each of them.
* Bad, because highlighting can only be added by changing vugent, since grammars are compiled in.
