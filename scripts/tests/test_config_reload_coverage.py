import sys
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from config_reload_coverage import coverage, print_report


class ReloadCoverageTests(unittest.TestCase):
    def test_equal_totals_do_not_mask_hidden_downgrade(self):
        implemented = {"runtime_reloadable": "implemented"}
        base = {"hidden": implemented, "new": {"runtime_reloadable": "unreviewed"}}
        current = {
            "hidden": {"hide_in_docs": True, "runtime_reloadable": "not_implemented_yet"},
            "new": implemented,
        }
        with redirect_stdout(StringIO()) as output:
            self.assertEqual(print_report(current, base), 1)
        self.assertIn("\nimplemented: 1\n", output.getvalue())
        self.assertIn("\nimplemented\n  new", output.getvalue())
        self.assertIn("not_implemented_yet\n  hidden", output.getvalue())
        self.assertIn("hidden (implemented -> not_implemented_yet)", output.getvalue())

    def test_removals_are_separate_and_pre_annotation_base_is_supported(self):
        report = coverage(
            {"existing": {"runtime_reloadable": "unreviewed"}},
            {"existing": {}, "old": {"runtime_reloadable": "implemented"}},
        )
        self.assertEqual(report["Removed (review for renames)"], ["old"])
        self.assertEqual(report["Downgraded"], [])
