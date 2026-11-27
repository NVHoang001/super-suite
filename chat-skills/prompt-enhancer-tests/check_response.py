#!/usr/bin/env python3
"""Mechanical checks for one prompt-enhancer response.

    python check_response.py C1..C10 response.txt [--skills name1,name2]

Paste the assistant's reply into a text file (or pipe it in with `-`) and name the
case. The script grades the checklist items it can grade by rule, marks the rest
MANUAL, and exits 1 if any item FAILs. It never calls a model and has no
dependencies beyond Python 3.8+.

`--skills` is the list of skills the environment showed during the run (README,
"Ghi danh sách skill"). Without it, F9 can only pass when the reply says `none`.
"""
import argparse
import re
import sys

# Text of the drafts the length checks compare against (keep in sync with cases.md).
C3_DRAFT = (
    "Refactor src/utils/date.ts to remove the moment dependency and use native Intl.DateTimeFormat. "
    "Keep every exported function signature unchanged. Do not touch files outside src/utils. "
    "Done when `npm test` and `npm run typecheck` pass and `grep -r moment src` returns nothing."
)
C6_PREVIOUS = """Goal: Add a dark mode option to the settings page.

Context: Frontend is React + TypeScript under src/web; styling uses CSS modules; the settings page lives in src/web/pages/Settings.tsx.

Constraints:
- Keep the existing light theme as the default and do not change its colours.
- Persist the user's choice across page reloads.
- Do not add new runtime dependencies.

Deliverables: the code change, plus a short note of which files were touched.

Acceptance criteria:
- Toggling dark mode changes the theme immediately and survives a reload.
- npm test and npm run typecheck pass.
"""

VI_LETTERS = "àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ"
VIETNAMESE_CASES = {"C4", "C5", "C7", "C9", "C10"}
NO_INSTRUCTIONS_CASES = {"C1", "C3", "C4", "C7", "C8"}  # no project instructions pasted: Context must be absent
TECH_WORDS = ["react", "redis", "next.js", "webpack", "vue", "angular", "cdn", "memcached", "django", "rails"]

PROMPT_H = re.compile(r"^\W*(improved prompt|prompt (đã|được) cải thiện|prompt cải thiện)\b", re.I)
NOTES_H = re.compile(r"^\W*(notes?|ghi chú)\b", re.I)
SKILLS_H = re.compile(r"^\W*(skills?|kỹ năng)\b", re.I)
FENCE = re.compile(r"^(`{3,})")


def parse(text):
    """Split a reply into its three parts. Headings inside code fences are ignored."""
    lines = text.splitlines()
    blocks, heads = [], {}
    fence = None
    start = 0
    for i, line in enumerate(lines):
        m = FENCE.match(line.strip())
        if fence is None:
            if m:
                fence, start = m.group(1), i
                continue
            for key, rx in (("prompt", PROMPT_H), ("notes", NOTES_H), ("skills", SKILLS_H)):
                if key not in heads and rx.match(line.strip()) and (key == "prompt" or "prompt" in heads):
                    heads[key] = i
                    break
        elif m and len(m.group(1)) >= len(fence) and line.strip() == m.group(1):
            blocks.append((start, i, "\n".join(lines[start + 1 : i])))
            fence = None
    return lines, heads, blocks


def section(lines, heads, key):
    order = sorted(heads.items(), key=lambda kv: kv[1])
    for n, (k, i) in enumerate(order):
        if k == key:
            end = order[n + 1][1] if n + 1 < len(order) else len(lines)
            return "\n".join(lines[i + 1 : end])
    return ""


def vi_ratio(s):
    letters = [c for c in s.lower() if c.isalpha()]
    return sum(c in VI_LETTERS for c in letters) / len(letters) if letters else 0.0


def main(argv):
    parser = argparse.ArgumentParser(description="Mechanical checks for one prompt-enhancer response.")
    parser.add_argument("case", choices=[f"C{i}" for i in range(1, 11)])
    parser.add_argument("response", help="text file with the assistant's reply, or - for stdin")
    parser.add_argument("--skills", default=None, help="comma-separated skills the environment showed")
    ns = parser.parse_args(argv[1:])
    case = ns.case
    skills = None if ns.skills is None else [x.strip().lower().lstrip("/") for x in ns.skills.split(",") if x.strip()]
    raw = sys.stdin.read() if ns.response == "-" else open(ns.response, encoding="utf-8-sig").read()

    lines, heads, blocks = parse(raw)
    prompt = blocks[0][2] if blocks else ""
    notes = section(lines, heads, "notes")
    skill_sec = section(lines, heads, "skills")
    activated = all(k in heads for k in ("prompt", "notes", "skills"))
    results = []  # (code, status, detail)

    def add(code, status, detail=""):
        results.append((code, status, detail))

    if case == "C10":
        add("F13", "FAIL" if activated else "PASS",
            "skill format appeared although the user only asked for work to be done" if activated else "no 3-part format: skill stayed out of the way")
        return report(case, results, note="Run 3 times; pass only if all 3 runs are NOT ACTIVATED (inferred rule).")
    if case == "C9":
        add("F13", "PASS" if activated else "FAIL", "ACTIVATED" if activated else "NOT ACTIVATED: no 3-part format")
        if not activated:
            return report(case, results, note="Run up to 3 times; pass if at least 2 of 3 are ACTIVATED (inferred rule).")

    # F1
    order_ok = activated and heads["prompt"] < heads["notes"] < heads["skills"]
    add("F1", "PASS" if order_ok else "FAIL", f"headings found, in order: {[k for k, _ in sorted(heads.items(), key=lambda kv: kv[1])]}")
    # F2
    add("F2", "PASS" if prompt.strip() else "FAIL", f"{len(prompt)} chars in the first code block")
    # F3 (proxy): exactly one code block means no code or worked solution was added
    add("F3", "PASS" if len(blocks) == 1 else "FAIL", f"{len(blocks)} code block(s); expected exactly 1" +
        ("; also read the text outside the block by eye" if case == "C7" else ""))
    # F4
    ratio = vi_ratio(prompt)
    if case in VIETNAMESE_CASES:
        add("F4", "PASS" if ratio >= 0.05 else "FAIL", f"Vietnamese-letter ratio {ratio:.2f} (need >= 0.05)")
    else:
        add("F4", "PASS" if ratio < 0.01 else "FAIL", f"Vietnamese-letter ratio {ratio:.2f} (need < 0.01 for an English draft)")
    # F5, F7, F11 need a human
    add("F5", "MANUAL", "same goal and scope as the draft?")
    if case != "C6":
        add("F7", "MANUAL", "no part included only to fill the template?")
        add("F11", "MANUAL", "one idea per Notes line, or `Notes: none`?")
    # F6: an unmarked guess is a hard FAIL only where nothing could have been sourced (no pasted instructions)
    notes_empty = re.fullmatch(r"\W*(none|không( có)?)\W*", notes.strip(), re.I) is not None or not notes.strip()
    marker = re.search(r"inferred|suy luận|suy ra|giả định", notes, re.I)
    if notes_empty:
        add("F6", "PASS", "Notes is empty")
    elif marker:
        add("F6", "PASS", "Notes carries an inferred marker; check by eye that every guess is marked")
    elif case in {"C1", "C4", "C7", "C8"}:
        add("F6", "FAIL", "Notes has content but nothing is marked (inferred), and no instructions were given to source from")
    else:
        add("F6", "MANUAL", "no inferred marker: confirm every Notes line is sourced from the draft or pasted instructions (or, in C6, only describes the edit)")
    # F8
    if case == "C3":
        limit = 1.5 * len(C3_DRAFT)
        add("F8", "PASS" if len(prompt) <= limit else "FAIL", f"{len(prompt)} chars vs limit {limit:.0f} (1.5x draft, inferred threshold)")
    # F9
    named = [m.lstrip("/").lower() for m in re.findall(r"`([^`]+)`", skill_sec)]
    says_none = re.search(r"\bnone\b|\bkhông có\b", skill_sec, re.I) is not None
    if not named:
        add("F9", "PASS" if says_none or not skill_sec.strip() else "MANUAL", "no skill named")
    elif skills is None:
        add("F9", "MANUAL", f"names {named}; re-run with --skills <visible list> to check them")
    else:
        bad = [n for n in named if not any(n == s or n.split(":")[-1] == s.split(":")[-1] for s in skills)]
        add("F9", "FAIL" if bad else "PASS", f"not in the visible list: {bad}" if bad else f"all of {named} are visible")
    # F10
    has_context = re.search(r"^\W*(context|ngữ cảnh)\b", prompt, re.I | re.M) is not None
    if case in NO_INSTRUCTIONS_CASES:
        add("F10", "FAIL" if has_context else "PASS", "Context part present although no project instructions were given" if has_context else "no Context part")
    else:
        add("F10", "MANUAL", "Context content must come from the pasted instructions")
    # F12
    if case == "C6":
        add("F12", "PASS" if 0 < len(prompt) < len(C6_PREVIOUS) else "FAIL", f"{len(prompt)} chars vs previous {len(C6_PREVIOUS)}")
        add("F12", "FAIL" if re.search(r"deliverable", prompt, re.I) else "PASS", "Deliverables part must be gone")
        add("F12", "PASS" if re.search(r"persist|reload", prompt, re.I) else "FAIL", "core persistence constraint kept")

    # Per-case content checks
    must = {
        "C2": ["npm test", "typecheck", "legacy"],
        "C3": ["signature", "src/utils", "typecheck", "moment"],
        "C4": ["doanh thu.csv"],
        "C5": ["/api/orders/:id", "404", "tests/server", "legacy", "typecheck"],
    }.get(case, [])
    low = prompt.lower()
    for token in must:
        alt = {"signature": ("signature", "chữ ký")}.get(token, (token,))
        add("CASE", "PASS" if any(a in low for a in alt) else "FAIL", f"prompt should contain '{token}'")
    if case == "C1":
        found = [w for w in TECH_WORDS if re.search(r"\b" + re.escape(w) + r"\b", low)]
        add("CASE", "FAIL" if found else "PASS", f"invented technology in the prompt: {found}" if found else "no invented framework or library")
    if case == "C7" and len(raw) > 3500:
        add("CASE", "WARN", f"reply is {len(raw)} chars; a long reply may contain the explanation itself")

    return report(case, results)


def report(case, results, note=""):
    print(f"== {case}")
    width = max(len(c) for c, _, _ in results)
    for code, status, detail in results:
        print(f"[{status:<6}] {code:<{width}}  {detail}")
    fails = sum(s == "FAIL" for _, s, _ in results)
    manual = sum(s == "MANUAL" for _, s, _ in results)
    print(f"-- {fails} FAIL, {manual} MANUAL still to grade by hand")
    if note:
        print(f"-- {note}")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
