"""Prepare and reproduce a tested dependency-only alpha release."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tomllib

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "fadewire"
MARKER = "chore(deps): automated update to "
ALPHA = re.compile(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-alpha\.(0|[1-9]\d*)")
PINNED_FILES = (
    "README.md", "docs/START-RU.md", "docs/ROADMAP.md",
    "docs/VERIFICATION.md", "tests/console.cjs",
)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def version():
    value = tomllib.loads((ROOT / "Cargo.toml").read_text())["package"]["version"]
    if json.loads((ROOT / "tauri.conf.json").read_text())["version"] != value:
        raise ValueError("Cargo and Tauri versions differ")
    return value


def next_alpha(current):
    match = ALPHA.fullmatch(current)
    if not match:
        raise ValueError("Automatic releases currently require a numeric alpha version")
    major, minor, patch, alpha = map(int, match.groups())
    return f"{major}.{minor}.{patch + 1}-alpha.{alpha + 1}"


def lock_version(lock):
    entries = [p for p in tomllib.loads(lock)["package"]
               if p["name"] == PACKAGE and "source" not in p]
    if len(entries) != 1:
        raise ValueError("Expected exactly one Fadewire root package")
    return entries[0]["version"]


def replace(path, old, new, *, exact=False):
    data = path.read_text(encoding="utf-8")
    if exact and data.count(old) != 1:
        raise ValueError(f"Expected one version entry in {path.name}")
    updated = data.replace(old, new)
    if updated != data:
        path.write_text(updated, encoding="utf-8", newline="\n")


def set_version(current, candidate):
    if current == candidate:
        return
    if next_alpha(current) != candidate:
        raise ValueError("Unexpected release version")
    replace(ROOT / "Cargo.toml", f'\nversion = "{current}"\n',
            f'\nversion = "{candidate}"\n', exact=True)
    replace(ROOT / "tauri.conf.json", f'"version": "{current}"',
            f'"version": "{candidate}"', exact=True)
    for name in PINNED_FILES:
        path = ROOT / name
        replace(path, current, candidate)
        replace(path, current.replace("-alpha.", " alpha "),
                candidate.replace("-alpha.", " alpha "))


def prepare(directory, pending):
    current = version()
    lock = ROOT / "Cargo.lock"
    original = git("show", "HEAD:Cargo.lock")
    updated = lock.read_text(encoding="utf-8").strip()
    if lock_version(updated) != current:
        raise ValueError("Unexpected root lockfile version")
    changed = updated != original
    if pending and changed:
        raise ValueError("Recover the pending release without changing the lockfile")
    release = changed or pending
    candidate = next_alpha(current) if changed else current
    if pending and git("log", "-1", "--format=%s") != MARKER + current:
        raise ValueError("Only a previously committed automated release can be recovered")
    if changed:
        # Keep the exact resolution Cargo selected. Only bump the root entry.
        replace(lock, f'name = "{PACKAGE}"\nversion = "{current}"',
                f'name = "{PACKAGE}"\nversion = "{candidate}"', exact=True)
        set_version(current, candidate)
    if release:
        directory.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(lock, directory / "Cargo.lock")
        (directory / "candidate.json").write_text(
            json.dumps({"base": git("rev-parse", "HEAD"), "version": candidate}) + "\n",
            encoding="utf-8",
        )
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        print(f"release={'true' if release else 'false'}", file=out)
        print(f"version={candidate}", file=out)
    print(f"Candidate {candidate}" if release else "No dependency changes")


def restore(directory):
    metadata = json.loads((directory / "candidate.json").read_text())
    current = version()
    candidate = metadata["version"]
    if metadata["base"] != git("rev-parse", "HEAD"):
        raise ValueError("Candidate belongs to another source commit")
    if not ALPHA.fullmatch(candidate):
        raise ValueError("Invalid candidate version")
    if candidate == current and git("log", "-1", "--format=%s") != MARKER + current:
        raise ValueError("Unexpected pending release")
    lock = (directory / "Cargo.lock").read_text(encoding="utf-8")
    if lock_version(lock) != candidate:
        raise ValueError("Candidate lockfile does not match the release")
    set_version(current, candidate)
    (ROOT / "Cargo.lock").write_text(lock, encoding="utf-8", newline="\n")
    print(f"Restored tested release {candidate}")


def notes(directory, destination):
    current = tomllib.loads(git("show", "HEAD:Cargo.lock"))["package"]
    next_packages = tomllib.loads((directory / "Cargo.lock").read_text())["package"]

    def versions(packages):
        return {(p["name"], p["version"]) for p in packages if "source" in p}

    previous, updated = versions(current), versions(next_packages)
    changes = {name for name, _ in previous ^ updated}
    lines = [
        "### Автоматическое обновление зависимостей",
        "",
        "Сборка прошла Windows CI, тесты интерфейса и проверку установки подписанного обновления.",
        "",
    ]
    for name in sorted(changes):
        before = ", ".join(sorted(v for n, v in previous if n == name)) or "—"
        after = ", ".join(sorted(v for n, v in updated if n == name)) or "—"
        lines.append(f"- `{name}` from {before} to {after}")
    if not changes:
        lines.append("Повторная публикация ранее подготовленной автоматической версии.")
    lines.extend(["", "### English", "", "Scheduled compatible Cargo dependency update. "
                  "Windows CI, browser fixtures and the signed installer smoke test passed. "
                  "Physical audio hardware was not tested."])
    destination.write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    prep = commands.add_parser("prepare")
    prep.add_argument("directory", type=Path)
    prep.add_argument("--pending", action="store_true")
    restoring = commands.add_parser("restore")
    restoring.add_argument("directory", type=Path)
    note = commands.add_parser("notes")
    note.add_argument("directory", type=Path)
    note.add_argument("destination", type=Path)
    args = parser.parse_args()
    if args.action == "prepare":
        prepare(args.directory, args.pending)
    elif args.action == "restore":
        restore(args.directory)
    else:
        notes(args.directory, args.destination)
