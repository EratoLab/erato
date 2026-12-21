"""Report internal reload coverage for every generated key, including hidden keys."""
import argparse
import json
from pathlib import Path

from config_metadata import REFERENCE, git

STATUSES = (
    "unreviewed",
    "implemented",
    "not_implemented_yet",
    "not_implemented_intentional",
)


def coverage(current: dict, base: dict) -> dict:
    groups = {status: [] for status in STATUSES}
    downgraded = []
    for key in sorted(current):
        status = current[key].get("runtime_reloadable")
        if status not in STATUSES:
            raise ValueError(f"{key}: missing or invalid runtime_reloadable {status!r}")
        groups[status].append(key)
        # The first baseline may predate reload annotations.
        previous = base.get(key, {}).get("runtime_reloadable")
        if previous == "implemented" and status != "implemented":
            downgraded.append(f"{key} (implemented -> {status})")
    return {
        "Downgraded": downgraded,
        "Removed (review for renames)": sorted(base.keys() - current.keys()),
        **groups,
    }


def print_report(current: dict, base: dict) -> int:
    report = coverage(current, base)
    print(f"Runtime reload coverage ({len(current)} keys)")
    for title, keys in report.items():
        print(f"{title}: {len(keys)}")
    for title, keys in report.items():
        if not keys:
            continue
        print(f"\n{title}")
        for key in keys:
            print(f"  {key}")
    return int(bool(report["Downgraded"]))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Git revision to compare against")
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[1]
    current = json.loads((repo / REFERENCE).read_text())
    base = json.loads(git(repo, "show", f"{args.base}:{REFERENCE}")) if args.base else {}
    return print_report(current, base)


if __name__ == "__main__":
    raise SystemExit(main())
