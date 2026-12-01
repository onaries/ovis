# Ovis's layout on herdr-core

herdr-core (`hc`) has terminals, labels and documents, but no workspaces, tabs or splits. On a
core no Herdr app arranges (its `herdr-app` document was never written, or was deleted), Ovis
keeps them itself, in the two places below. Any hc client may read them; a client that writes
them keeps to the rules here, so Ovis and it do not undo each other's changes.

Ovis never writes the Herdr app's `herdr-app` document. Where it exists, the app arranges the
core and Ovis only reads it.

Pane display titles can still be changed or cleared using the terminal's `ovis.pane` label.
The independent `paneRename` capability offers this without enabling workspace or tab renaming.
Agent call names remain separate and keep their process-identity checks.

Ovis may resize the panes it displays over that arrangement. It saves only resized tabs in
`ovis-pane-sizes`, using the same schema as `ovis-layout`. The app's document remains unchanged.
A saved tree supplies ratios only when its pane IDs, order and split directions match the live
app tree; a changed arrangement falls back to the app's sizes. The `resize` capability enables
the separator without enabling `arrange` actions such as swaps or zoom. Writes use the document
version and retry one conflict so other Ovis viewers keep their changes.

Ovis can also split a pane in an app-owned tab. The new terminal carries `ovis.split-parent`
and `ovis.split-direction` (`right` or `down`) beside its workspace and tab labels. Until the
app places it, Ovis inserts it beside that parent, preserving the saved proportions in
`ovis-pane-sizes`. These labels are resolved parent-first, independent of terminal list order.

## Terminal labels

Which workspace and tab a terminal is in, and the names a person gave, are labels on the
terminal (`hc label`, `terminal.label`; a label set to the empty string is removed):

| Label | Value | Set by |
|---|---|---|
| `herdr.space` | the workspace's id | Ovis, on every terminal it starts; the Herdr app groups by it too |
| `herdr.tab` | the tab's id | Ovis, as above |
| `herdr.seen`, `herdr.pinned` | as the Herdr app's `docs/labels.md` says | every Herdr client |
| `ovis.workspace` | the workspace's name | Ovis, on each terminal of a renamed workspace |
| `ovis.tab` | the tab's name | Ovis, on each terminal of a renamed tab |
| `ovis.pane` | the pane's name (else the terminal's own `name`) | Ovis, on a renamed pane |
| `ovis.opencode` | the OpenCode sessions the terminal reported, newest last, space separated | Ovis, while OpenCode runs there; removed once it is gone |

`ovis.*` labels hold only small facts about one terminal. Approvals, prompt answers and
conversations stay outside hc. Agent call names use the document described below.

## The `ovis-layout` document

The order of workspaces and tabs, each tab's splits and the pane it shows alone live in one hc
document, `ovis-layout` (`hc doc get ovis-layout`, `doc.get` / `doc.set`):

```json
{
  "schema": 1,
  "workspaces": [
    { "id": "ovis-3f…", "tabs": [
      { "id": "ovis-9a…", "zoomed": null, "root":
        { "split": "right", "ratio": 0.5,
          "first": { "split": "down", "ratio": 0.5, "first": { "leaf": "t1" }, "second": { "leaf": "t3" } },
          "second": { "leaf": "t2" } } }
    ] }
  ]
}
```

- `workspaces` and each workspace's `tabs` are in display order; `id`s are the `herdr.space` and
  `herdr.tab` label values.
- `root` is a node: `{ "leaf": "<terminal address>" }`, or `{ "split": "right" | "down",
  "ratio": 0.1..0.9, "first": node, "second": node }`. `right` puts `first` on the left, `down`
  puts it on top; `ratio` is `first`'s share.
- `zoomed` is the terminal address the tab shows alone, or `null`.

Labels stay the truth for membership. A pane Ovis moves into another tab is relabeled first, then
placed beside its target in one write of the document. Every time Ovis reads the core it reconciles
the document with them: a leaf whose terminal is gone or labeled into another tab is dropped (its sibling takes
the space), a terminal labeled into a tab the document does not place is added to that tab's
right, and a workspace or tab the document does not list follows the ones it does, in hc's
terminal order. A tab the document does not know shows its terminals side by side.

Geometry comes from the tree alone: a tab is cut top down by the ratios, never from the
terminals' sizes. A viewer then sizes each terminal to its pane.

### Writing it

1. `doc.get ovis-layout`, and keep its `version`.
2. Reconcile it with the labels as above, and make the change.
3. `doc.set ovis-layout` with that `version`. On `conflict` someone wrote first: start again from
   step 1 (Ovis does so once, then reports the conflict).

A document whose `schema` is not one a client knows is neither read nor overwritten by it: Ovis
then lays tabs out from the labels and refuses layout changes.

## Agent call names

Core 0.1.17 cannot rename its native terminal names after launch. Ovis's compatibility socket
implements `agent.rename`, `agent.list`, `agent.get` and `agent.prompt` using the separate
`ovis.agent-names` document. These aliases work through that socket, not in raw `hc get` or
`hc send` commands. Display names in `ovis.pane` remain independent.

Use `bun scripts/ovis-agent.ts list`, `bun scripts/ovis-agent.ts get review`, or
`bun scripts/ovis-agent.ts send review "Please check the change"` from this checkout to
address Ovis call names. The command uses the running Ovis compatibility socket and its
process-owner checks; it does not change hc. `OVIS_STATE_DIR` selects the server's state
directory, or `OVIS_AGENT_SOCKET` selects its socket explicitly. Ovis must be running.
To expose it as `ovis-agent` on a Unix shell, make the script executable and link it into a
directory on PATH. Run the same `list`, `get` and `send` subcommands through that link.
`hc label` changes metadata only, so a label named `name` does not create a native call name.

The schema-1 document stores `bindings`, each with `terminal`, `created` (terminal creation
time), `pid`, `start` (kernel process start identity), `agent` and `name`. Names use Herdr's
lowercase-name rules. A rename reads the document before the terminal list, drops stale
bindings, rejects duplicate names and terminal addresses, then writes at the version it read.
Conflicts are retried twice with the original agent identity pinned. Unknown schemas are never
overwritten. Snapshot reads validate each binding again; prompts validate the same owner after
waiting for earlier input and refuse while that agent is suspended behind its shell.

Process identities are verified only on local Linux and macOS. A bridged machine or Windows
cannot use this naming implementation. Core has no conditional send tied to a process identity,
so validation cannot eliminate a process replacement between the final check and the native send.
