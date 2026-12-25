## 6 Root

`DetermineRoot(cwd)`, *cwd* the working directory of the command (§13.4), returns the Root and the
*Configuration directory*, which is the Root or a directory below it:

1. Let *dir* be *cwd*.
2. Repeat:
   1. If *dir* contains an entry named by any of the Configuration file names of §9.1, return
      `? ReadRoot(dir)`.
   2. If *dir* is the filesystem root, stop this loop.
   3. Set *dir* to the parent of *dir*.
3. Let *dir* be *cwd*.
4. Repeat:
   1. If *dir* contains an entry named `.git`, of any kind, return *dir* as both.
   2. If *dir* is the filesystem root, raise `E_CONFIG_MISSING`.
   3. Set *dir* to the parent of *dir*.

`ReadRoot(home)`:

1. Let *value* be the normalized value of the Configuration file of *home*, by steps 2 to 4 of §9.3,
   raising as they do.
2. If *value* has no key `root`, return *home* as both.
3. If `root` is not a String of one or more segments `..` joined by `/` (`..`, `../..`), raise
   « `E_CONFIG` », `[[Subject]]` `root`, whose message says to write such a path or remove the key.
4. Let *root* be *home*. For each segment of `root`: if *root* is the filesystem root, raise
   « `E_CONFIG` », `[[Subject]]` `root`, whose message says that the value goes above the top of the
   file system; else set *root* to the parent of *root*.
5. If *root* contains an entry named by a Configuration file name of §9.1, raise
   « `E_CONFIG_AMBIGUOUS` », `[[Subject]]` those names, then the RepoPath of the Configuration file of
   *home*, joined with `, `.
6. Return *root*, and *home* as the Configuration directory.

The *Configuration path* is the RepoPath of the Configuration directory, empty when it is the Root:
each segment is the name as the listing of its parent directory has it (the given one, else the one
equal to it in NFC and lowercase), in NFC. It prefixes the RepoPath of the Configuration file and
of the Lockfile wherever one is named.

NOTE: A Configuration file in any ancestor wins over a nearer `.git`. The entry `.git` may be a
file, as in a linked work tree or a submodule. A Root found by step 4 has no Configuration file, so
the defaults of §5.2 apply (§9.3 step 2). The Root is *cwd* or one of its ancestors, so every
file argument that §13.4 resolves inside Root has a relative path from *cwd* to Root.

NOTE: `root` lets the Configuration file, the Lockfile and whatever runs the check live in a
subfolder, while the dependencies may be anywhere in an ancestor of it. Every file key, pattern,
ignore rule and reported path stays relative to the Root; only the Configuration file and the
Lockfile are read and written in the Configuration directory. With the Configuration file
`docs/docstamp.yaml`:

```yaml
version: 2
root: ..
files:
  docs/guide.md:
    dependencies: [src]
```

`docs/guide.md` depends on `src/` beside `docs/`, and `docstamp update` writes
`docs/docstamp-lock.yaml`.

NOTE: The search goes upward only. A command run at the Root, or anywhere outside the Configuration
directory and below the Root, does not find that Configuration file: it is run from that directory,
or with `--cwd` naming it. Such a run finds its Root by the rules above, and may check inline files
alone, without the Configuration.
