#!/usr/bin/env python3

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

MAX_LEN = 79

TYPES = ("feat", "fix", "docs", "style", "refactor", "perf", "test",
         "build", "ci", "chore", "revert")

SUBJECT = re.compile(r"^(?P<type>[a-z]+)(\((?P<scope>[a-z0-9._\-/]+)\))?: (?P<desc>\S.*)$")
ITEM = re.compile(r"^(?P<num>\d+)\. (?P<text>\S.*)$")
SUB_ITEM = re.compile(r"^   (?P<letter>[a-z])\. (?P<text>\S.*)$")
BULLET = re.compile(r"^\s*[*+-]\s")
CITATION = re.compile(r"\[\d+\]")
QUOTED = re.compile(r"`[^`]*`")
GENERATED = re.compile(r'^(Merge |Revert "|fixup! |squash! )')

def non_ascii_spans(line: str) -> list[str]:
    return sorted({ch for ch in QUOTED.sub("", line) if ord(ch) > 127})

def validate(text: str, *, strict: bool = False) -> list[str]:
    errors: list[str] = []
    lines = [line for line in text.splitlines() if not line.lstrip().startswith("#")]
    while lines and not lines[-1].strip():
        lines.pop()

    if not lines:
        return ["message is empty"]

    subject = lines[0].strip()
    if not strict and GENERATED.match(subject):
        return []

    if len(subject) > MAX_LEN:
        errors.append(f"line 1: subject is {len(subject)} characters, the limit is {MAX_LEN}")
    if not (found := SUBJECT.match(subject)):
        errors.append("line 1: subject must read `<type>(<scope>): <description>` "
                      f"with type one of {', '.join(TYPES)}")
    else:
        if found["type"] not in TYPES:
            errors.append(f"line 1: unknown type `{found['type']}`, expected one of {', '.join(TYPES)}")
        if found["desc"].endswith("."):
            errors.append("line 1: subject ends with a period; the scope of the change is the sentence")
        if (bad := non_ascii_spans(subject)):
            errors.append(f"line 1: subject is not English: {''.join(bad)}")

    if len(lines) > 1 and lines[1].strip():
        errors.append("line 2: a blank line has to separate the subject from the body")

    expected = 1
    for offset, line in enumerate(lines[2:], start=3):
        if not line.strip():
            continue
        if len(line) > MAX_LEN:
            errors.append(f"line {offset}: {len(line)} characters, the limit is {MAX_LEN}: {line[:32]}...")
        if (bad := non_ascii_spans(line)):
            errors.append(f"line {offset}: not English outside a backtick span: {''.join(bad)}")
        if CITATION.search(line):
            errors.append(f"line {offset}: citation marker `{CITATION.search(line).group(0)}` "
                          "means nothing outside the window it came from")
        if BULLET.match(line):
            errors.append(f"line {offset}: bullets are not used here, number the item instead")
            continue
        if found := ITEM.match(line):
            if (num := int(found["num"])) != expected:
                errors.append(f"line {offset}: item is numbered {num}. where the next number is {expected}.")
            expected = num + 1
            continue
        if SUB_ITEM.match(line):
            continue
        errors.append(f"line {offset}: neither an item (`1. `) nor a sub-item (`   a. `): "
                      "this reads like a wrapped continuation of the line above")

    return errors

def from_history(rev: str) -> list[tuple[str, str]]:
    listing = subprocess.run(["git", "rev-list", "--reverse", rev],
                             capture_output=True, text=True, check=True).stdout.split()
    out = []
    for sha in listing:
        body = subprocess.run(["git", "log", "-1", "--format=%B", sha],
                              capture_output=True, text=True, check=True).stdout
        out.append((sha[:7], body))
    return out

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="check_commit_msg.py",
                                     description="check a commit message against the shape this repo agreed on")
    parser.add_argument("file", nargs="?", type=Path,
                        help="message file to check (the path commit-msg passes in)")
    parser.add_argument("--history", metavar="REV",
                        help="check every commit in this range instead, e.g. main or origin/main..main")
    parser.add_argument("--strict", action="store_true",
                        help="also check the messages git writes for you: merge, Revert, fixup")
    args = parser.parse_args(argv)

    if bool(args.history) == bool(args.file):
        print("give either one message file or --history REV", file=sys.stderr)
        return 2

    if args.history:
        rejected = checked = 0
        for sha, body in from_history(args.history):
            checked += 1
            if problems := validate(body, strict=args.strict):
                rejected += 1
                print(f"{sha}  rejected")
                for problem in problems:
                    print(f"    - {problem}")
        print(f"{checked - rejected}/{checked} commits follow the shape")
        return 1 if rejected else 0

    if not args.file.is_file():
        print(f"no such message file: {args.file}", file=sys.stderr)
        return 2
    try:
        text = args.file.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as err:
        print(f"cannot read {args.file}: {err}", file=sys.stderr)
        return 2

    if problems := validate(text, strict=args.strict):
        print("commit message rejected:", file=sys.stderr)
        for problem in problems:
            print(f"  - {problem}", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
